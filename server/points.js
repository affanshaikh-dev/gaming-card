import { toDate, tx } from './db.js';
import { uid } from './security.js';

const OPEN_CREDITS = `
  SELECT t.id, t.user_id, t.expires_at,
         (t.points - COALESCE((SELECT SUM(a.points) FROM points_allocations a WHERE a.credit_id = t.id), 0))::int AS remaining
  FROM points_transactions t
  WHERE t.transaction_type = 'credit'`;

async function addRow(db, userId, type, points, description, at, expiresAt = null) {
  const id = uid();
  await db.run(
    'INSERT INTO points_transactions (id, user_id, transaction_type, points, description, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, userId, type, points, description, toDate(at), toDate(expiresAt)],
  );
  return id;
}

const allocate = (db, txId, creditId, points) =>
  db.run('INSERT INTO points_allocations (tx_id, credit_id, points) VALUES ($1,$2,$3)', [txId, creditId, points]);

/** Writes an 'expiry' row for any unspent points past their date. Safe to run repeatedly. */
export async function expirePoints(db, now) {
  const nowDate = toDate(now);
  return tx(db, async (t) => {
    const userRows = await t.all(
      `SELECT DISTINCT user_id FROM points_transactions
       WHERE transaction_type = 'credit' AND expires_at <= $1
       ORDER BY user_id`,
      [nowDate],
    );
    if (!userRows.length) return 0;

    // Lock affected user rows in deterministic order to avoid deadlocks and double-expiry.
    if (t.dialect === 'pg') {
      await t.all(
        'SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [userRows.map((r) => r.user_id)],
      );
    }

    const due = await t.all(
      `SELECT * FROM (${OPEN_CREDITS}) o WHERE o.expires_at <= $1 AND o.remaining > 0 ORDER BY o.expires_at, o.id`,
      [nowDate],
    );
    for (const c of due) {
      const expId = await addRow(t, c.user_id, 'expiry', c.remaining, 'Points expired', now);
      await allocate(t, expId, c.id, c.remaining);
    }
    return due.length;
  });
}

export async function balance(db, userId, now) {
  const row = await db.one(
    `SELECT COALESCE(SUM(remaining), 0)::int AS n FROM (${OPEN_CREDITS}) o WHERE o.user_id = $1 AND o.expires_at > $2`,
    [userId, toDate(now)],
  );
  return row.n;
}

export async function credit(db, userId, points, description, days, now) {
  await addRow(db, userId, 'credit', points, description, now, now + days * 86400000);
}

/** Spends the soonest-expiring points first. Caller must hold a transaction. */
export async function debit(db, userId, points, description, now) {
  if (db.dialect === 'pg') {
    await db.one('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  }
  if (points > (await balance(db, userId, now))) return false;
  const id = await addRow(db, userId, 'debit', points, description, now);
  let left = points;
  const open = await db.all(
    `SELECT * FROM (${OPEN_CREDITS}) o WHERE o.user_id = $1 AND o.expires_at > $2 AND o.remaining > 0 ORDER BY o.expires_at, o.id`,
    [userId, toDate(now)],
  );
  for (const c of open) {
    const take = Math.min(left, c.remaining);
    await allocate(db, id, c.id, take);
    if (!(left -= take)) break;
  }
  return true;
}

export async function history(db, userId) {
  const orderCol = db.dialect === 'pg' ? 'seq' : 'rowid';
  return db.all(
    `SELECT transaction_type AS type, points, description, created_at, expires_at
     FROM points_transactions
     WHERE user_id = $1
     ORDER BY created_at DESC, ${orderCol} DESC`,
    [userId],
  );
}

export async function totals(db, now) {
  const row = await db.one(
    `SELECT
       (SELECT COALESCE(SUM(points), 0)::int FROM points_transactions WHERE transaction_type = 'credit') AS issued,
       (SELECT COALESCE(SUM(remaining), 0)::int FROM (${OPEN_CREDITS}) o WHERE o.expires_at > $1) AS available`,
    [toDate(now)],
  );
  return row;
}

export { OPEN_CREDITS };
