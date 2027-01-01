import postgres from 'postgres';
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';

const DAY = 86400000;
const DEFAULTS = { brand_name: 'GameZone', default_points: 10, referral_points: 10, points_days: 50, card_days: 50, code_hours: 48 };
const cleanCardId = (v: unknown) => {
  const raw = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 10 ? `GC-${raw.slice(2, 6)}-${raw.slice(6)}` : raw;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const dbUrl = Deno.env.get('SUPABASE_DB_URL');
if (!dbUrl) {
  throw new Error('SUPABASE_DB_URL is not set');
}
const rootSql = postgres(dbUrl, { prepare: false, max: 1, idle_timeout: 20 });

// --- crypto / security helpers ---
const uid = () => randomUUID();
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const randomCode = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const DUMMY_HASH = hashPassword(randomBytes(24).toString('hex'));

function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPassword(pw: string, stored: string) {
  if (typeof pw !== 'string' || pw.length > 128) return false;
  const target = typeof stored === 'string' && stored.includes(':') ? stored : DUMMY_HASH;
  const [salt, hash] = target.split(':');
  if (!salt || !hash || !/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(hash)) return false;
  const derived = scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected) && target === stored;
}
function dummyCheck(pw: string) {
  if (typeof pw !== 'string' || pw.length > 128) return;
  checkPassword(pw, DUMMY_HASH);
}

function limiter(max: number, windowMs: number, maxKeys = 2000) {
  const hits = new Map<string, number[]>();
  const prune = () => {
    const t = Date.now();
    for (const [k, arr] of hits) {
      const kept = arr.filter((ts) => t - ts < windowMs);
      if (kept.length) hits.set(k, kept);
      else hits.delete(k);
    }
    while (hits.size > maxKeys) hits.delete(hits.keys().next().value!);
  };
  const live = (k: string) => (hits.get(k) ?? []).filter((t) => Date.now() - t < windowMs);
  return {
    blocked: (k: string) => live(k).length >= max,
    fail: (k: string) => {
      if (hits.size > 500) prune();
      const next = [...live(k), Date.now()];
      hits.delete(k);
      hits.set(k, next);
      if (hits.size > maxKeys) hits.delete(hits.keys().next().value!);
    },
    clear: (k: string) => hits.delete(k),
  };
}
const loginLimit = limiter(5, 15 * 60000);
const loginEmailLimit = limiter(8, 15 * 60000);
const activateLimit = limiter(10, 15 * 60000);

// --- db helpers ---
type SqlLike = ReturnType<typeof postgres>;
const toDate = (ms: number | null | undefined) => (ms == null ? null : new Date(ms));

function normalizeRow(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? v.getTime() : v;
  }
  return out;
}

function wrapDb(sql: SqlLike) {
  return {
    async one(q: string, params: unknown[] = []) {
      const rows = await sql.unsafe(q, params as never[]);
      return rows[0] ? normalizeRow(rows[0] as Record<string, unknown>) : undefined;
    },
    async all(q: string, params: unknown[] = []) {
      const rows = await sql.unsafe(q, params as never[]);
      return rows.map((r) => normalizeRow(r as Record<string, unknown>));
    },
    async run(q: string, params: unknown[] = []) {
      const res = await sql.unsafe(q, params as never[]);
      return { rowCount: res.count ?? 0 };
    },
  };
}
const db = wrapDb(rootSql);
type DbLike = ReturnType<typeof wrapDb>;

const tx = <T>(fn: (conn: DbLike) => Promise<T>) =>
  rootSql.begin((t) => fn(wrapDb(t as unknown as SqlLike)));

// --- HTTP error & validation helpers ---
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
const text = (v: unknown, label: string, max = 80) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > max) fail(400, `${label} is required (max ${max} characters)`);
  return s;
};
const intVal = (v: unknown, label: string, min: number, max: number) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    fail(400, `${label} must be a whole number from ${min} to ${max}`);
  }
  return v as number;
};
function normaliseMobile(v: unknown) {
  let s = String(v ?? '').replace(/[\s\-()]/g, '');
  if (/^0?[6-9]\d{9}$/.test(s)) s = '+91' + s.slice(-10);
  if (/^91[6-9]\d{9}$/.test(s)) s = '+' + s;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) fail(400, 'Enter a valid mobile number');
  return s;
}
const profile = (b: Record<string, unknown>) => {
  const full_name = text(b.full_name, 'Full name');
  const email = text(b.email, 'Email', 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail(400, 'Enter a valid email address');
  return { full_name, email, mobile_number: normaliseMobile(b.mobile_number) };
};
const requireUuid = (id: string) => {
  if (!UUID_RE.test(id)) fail(404, 'User not found');
  return id;
};

// --- points ledger ---
const OPEN_CREDITS = `
  SELECT t.id, t.user_id, t.expires_at,
         (t.points - COALESCE((SELECT SUM(a.points) FROM points_allocations a WHERE a.credit_id = t.id), 0))::int AS remaining
  FROM points_transactions t
  WHERE t.transaction_type = 'credit'`;

async function addRow(
  conn: DbLike,
  userId: string,
  type: string,
  points: number,
  description: string,
  at: number,
  expiresAt: number | null = null,
) {
  const id = uid();
  await conn.run(
    'INSERT INTO points_transactions (id, user_id, transaction_type, points, description, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, userId, type, points, description, toDate(at), toDate(expiresAt)],
  );
  return id;
}
const allocate = (conn: DbLike, txId: string, creditId: string, points: number) =>
  conn.run('INSERT INTO points_allocations (tx_id, credit_id, points) VALUES ($1,$2,$3)', [txId, creditId, points]);

async function expirePoints(now: number) {
  const nowDate = toDate(now);
  return tx(async (t) => {
    const userRows = await t.all(
      `SELECT DISTINCT user_id FROM points_transactions
       WHERE transaction_type = 'credit' AND expires_at <= $1
       ORDER BY user_id`,
      [nowDate],
    );
    if (!userRows.length) return 0;
    await t.all(
      'SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [userRows.map((r) => r.user_id)],
    );
    const due = await t.all(
      `SELECT * FROM (${OPEN_CREDITS}) o WHERE o.expires_at <= $1 AND o.remaining > 0 ORDER BY o.expires_at, o.id`,
      [nowDate],
    );
    for (const c of due) {
      const expId = await addRow(t, String(c.user_id), 'expiry', Number(c.remaining), 'Points expired', now);
      await allocate(t, expId, String(c.id), Number(c.remaining));
    }
    return due.length;
  });
}

async function balance(conn: DbLike, userId: string, now: number) {
  const row = await conn.one(
    `SELECT COALESCE(SUM(remaining), 0)::int AS n FROM (${OPEN_CREDITS}) o WHERE o.user_id = $1 AND o.expires_at > $2`,
    [userId, toDate(now)],
  );
  return Number(row?.n ?? 0);
}
const credit = (conn: DbLike, userId: string, points: number, description: string, days: number, now: number) =>
  addRow(conn, userId, 'credit', points, description, now, now + days * DAY);

async function debit(conn: DbLike, userId: string, points: number, description: string, now: number) {
  await conn.one('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  if (points > (await balance(conn, userId, now))) return false;
  const id = await addRow(conn, userId, 'debit', points, description, now);
  let left = points;
  const open = await conn.all(
    `SELECT * FROM (${OPEN_CREDITS}) o WHERE o.user_id = $1 AND o.expires_at > $2 AND o.remaining > 0 ORDER BY o.expires_at, o.id`,
    [userId, toDate(now)],
  );
  for (const c of open) {
    const take = Math.min(left, Number(c.remaining));
    await allocate(conn, id, String(c.id), take);
    if (!(left -= take)) break;
  }
  return true;
}

const history = (conn: DbLike, userId: string) =>
  conn.all(
    `SELECT transaction_type AS type, points, description, created_at, expires_at
     FROM points_transactions
     WHERE user_id = $1
     ORDER BY created_at DESC, seq DESC`,
    [userId],
  );

const totals = (conn: DbLike, now: number) =>
  conn.one(
    `SELECT
       (SELECT COALESCE(SUM(points), 0)::int FROM points_transactions WHERE transaction_type = 'credit') AS issued,
       (SELECT COALESCE(SUM(remaining), 0)::int FROM (${OPEN_CREDITS}) o WHERE o.expires_at > $1) AS available`,
    [toDate(now)],
  );

// --- app helpers ---
const USER_SQL = `
  SELECT u.id, u.full_name, u.mobile_number, u.email, u.card_id, u.registered_at, u.referred_by,
         (SELECT r.card_id FROM users r WHERE r.id = u.referred_by) AS referred_by_card,
         (SELECT COUNT(*)::int FROM users r WHERE r.referred_by = u.id) AS referrals,
         c.activation_status, c.activated_at, c.expires_at,
         CASE WHEN c.expires_at <= $1 THEN 'expired' ELSE u.status END AS card_status,
         COALESCE((SELECT SUM(o.remaining)::int FROM (${OPEN_CREDITS}) o WHERE o.user_id = u.id AND o.expires_at > $1), 0)::int AS points
  FROM users u JOIN cards c ON c.user_id = u.id`;

const settings = async (conn: DbLike = db) => {
  const out: Record<string, string | number> = { ...DEFAULTS };
  for (const r of await conn.all('SELECT key, value FROM settings')) {
    const k = String(r.key);
    out[k] = k === 'brand_name' ? String(r.value) : Number(r.value);
  }
  return out;
};
const log = (conn: DbLike, admin: string, action: string, detail = '') =>
  conn.run('INSERT INTO audit_log (admin_id, action, detail, created_at) VALUES ($1,$2,$3,$4)', [admin, action, detail, toDate(Date.now())]);

const getUser = async (id: string, conn: DbLike = db) => {
  requireUuid(id);
  const u = await conn.one(`${USER_SQL} WHERE u.id = $2`, [toDate(Date.now()), id]);
  if (!u) fail(404, 'User not found');
  return u!;
};

async function issueCode(conn: DbLike, userId: string) {
  const code = randomCode(10);
  const t = Date.now();
  const cfg = await settings(conn);
  const expires_at = t + Number(cfg.code_hours) * 3600000;
  await conn.run(
    'UPDATE activation_tokens SET expires_at = $1 WHERE user_id = $2 AND used_at IS NULL AND expires_at > $1',
    [toDate(t), userId],
  );
  await conn.run(
    'INSERT INTO activation_tokens (id, user_id, token_hash, expires_at, used_at, created_at) VALUES ($1,$2,$3,$4,NULL,$5)',
    [uid(), userId, sha256(code), toDate(expires_at), toDate(t)],
  );
  return { code, code_expires_at: expires_at };
}

function setCookie(headers: Headers, role: string, token: string, ageMs: number) {
  headers.append(
    'Set-Cookie',
    `gc_${role}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(ageMs / 1000)}; Secure`,
  );
}
async function startSession(headers: Headers, role: string, subject: string) {
  const token = newToken();
  const t = Date.now();
  const age = role === 'admin' ? DAY / 2 : 365 * DAY;
  await db.run(
    'INSERT INTO sessions (token_hash, role, subject_id, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)',
    [sha256(token), role, subject, toDate(t + age), toDate(t)],
  );
  setCookie(headers, role, token, age);
}
const getCookie = (req: Request, name: string) => {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return undefined;
};

async function getSession(req: Request, role: string) {
  const t = getCookie(req, `gc_${role}`);
  if (!t || t.length < 16 || t.length > 128) return null;
  return db.one('SELECT * FROM sessions WHERE token_hash = $1 AND role = $2 AND expires_at > $3', [
    sha256(t),
    role,
    toDate(Date.now()),
  ]);
}

const unique = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e: unknown) {
    const err = e as { code?: string; constraint_name?: string; constraint?: string; detail?: string; message?: string };
    if (err?.code === '23505') {
      const msg = `${err.constraint_name ?? ''} ${err.constraint ?? ''} ${err.detail ?? ''} ${err.message ?? ''}`;
      if (msg.includes('mobile_number')) fail(409, 'This mobile number is already registered');
      if (msg.includes('email')) fail(409, 'This email is already registered');
    }
    throw e;
  }
};

type Ctx = {
  req: Request;
  headers: Headers;
  body: Record<string, unknown>;
  sess: Record<string, unknown> | null;
  ip: string;
  query: URLSearchParams;
  params: string[];
};
type Route = { method: string; re: RegExp; role: string | null; fn: (ctx: Ctx) => Promise<unknown> };

const routes: Route[] = [];
const route = (method: string, path: string, role: string | null, fn: (ctx: Ctx) => Promise<unknown>) =>
  routes.push({ method, re: new RegExp(`^/api${path.replace(':id', '([\\w-]+)')}$`), role, fn });

route('GET', '/session', null, async ({ req, headers }) => {
  const cfg = await settings();
  const out = { brand: cfg.brand_name, admin: !!(await getSession(req, 'admin')), user: false };
  const s = await getSession(req, 'user');
  if (s) {
    out.user = true;
    await db.run('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [
      toDate(Date.now() + 365 * DAY),
      s.token_hash,
    ]);
    setCookie(headers, 'user', getCookie(req, 'gc_user') ?? '', 365 * DAY);
  }
  return out;
});

route('POST', '/admin/login', null, async ({ headers, body, ip }) => {
  const email = String(body.email ?? '').trim().toLowerCase().slice(0, 120);
  const pw = typeof body.password === 'string' ? body.password : '';
  if (loginLimit.blocked(ip) || (email && loginEmailLimit.blocked(email))) {
    fail(429, 'Too many attempts. Try again in 15 minutes.');
  }
  const a = email ? await db.one('SELECT * FROM admins WHERE email = $1', [email]) : null;
  if (!a) {
    dummyCheck(pw);
    loginLimit.fail(ip);
    if (email) loginEmailLimit.fail(email);
    fail(401, 'Wrong email or password');
  }
  if (!checkPassword(pw, String(a!.password_hash))) {
    loginLimit.fail(ip);
    loginEmailLimit.fail(email);
    fail(401, 'Wrong email or password');
  }
  loginLimit.clear(ip);
  loginEmailLimit.clear(email);
  await startSession(headers, 'admin', String(a!.id));
  await log(db, String(a!.id), 'login');
  return { ok: true };
});

route('POST', '/logout/:id', null, async ({ req, headers, params }) => {
  if (params[0] !== 'admin' && params[0] !== 'user') fail(404, 'Not found');
  const role = params[0];
  const t = getCookie(req, `gc_${role}`);
  if (t && t.length <= 128) await db.run('DELETE FROM sessions WHERE token_hash = $1', [sha256(t)]);
  setCookie(headers, role, '', 0);
  return { ok: true };
});

route('POST', '/login', null, async ({ headers, body, ip }) => {
  const mobile = normaliseMobile(body.mobile_number);
  if (activateLimit.blocked(ip) || activateLimit.blocked(`m:${mobile}`)) {
    fail(429, 'Too many attempts. Try again in 15 minutes.');
  }
  const user = await tx(async (conn) => {
    const t = Date.now();
    const u = await conn.one(
      'SELECT u.id, u.status, c.expires_at FROM users u JOIN cards c ON c.user_id = u.id WHERE u.mobile_number = $1 FOR UPDATE OF u, c',
      [mobile],
    );
    if (!u || u.status !== 'active') return null;
    await conn.run(
      "UPDATE cards SET activation_status='claimed', activated_at = COALESCE(activated_at, $1) WHERE user_id = $2",
      [toDate(t), u.id],
    );
    await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id = $1", [u.id]);
    return u;
  });
  if (!user) {
    activateLimit.fail(ip);
    activateLimit.fail(`m:${mobile}`);
    fail(404, 'No active card found for this mobile number. Ask the counter to register you.');
  }
  activateLimit.clear(ip);
  activateLimit.clear(`m:${mobile}`);
  await startSession(headers, 'user', String(user!.id));
  return { ok: true };
});

route('POST', '/activate', null, async ({ headers, body, ip }) => {
  const clean = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const raw = clean(body.card_id);
  const cardId = raw.length === 10 ? `GC-${raw.slice(2, 6)}-${raw.slice(6)}` : raw;
  if (activateLimit.blocked(ip) || activateLimit.blocked(cardId)) fail(429, 'Too many attempts. Try again in 15 minutes.');
  const user = await tx(async (conn) => {
    const t = Date.now();
    const u = await conn.one(
      'SELECT u.id, u.status, c.expires_at FROM users u JOIN cards c ON c.user_id = u.id WHERE u.card_id = $1 FOR UPDATE OF u, c',
      [cardId],
    );
    if (!u || u.status !== 'active' || Number(u.expires_at) <= t) return null;
    const used = await conn.run(
      'UPDATE activation_tokens SET used_at = $1 WHERE user_id = $2 AND token_hash = $3 AND used_at IS NULL AND expires_at > $1',
      [toDate(t), u.id, sha256(clean(body.code))],
    );
    if (used.rowCount !== 1) return null;
    await conn.run(
      "UPDATE cards SET activation_status='claimed', activated_at = COALESCE(activated_at, $1) WHERE user_id = $2",
      [toDate(t), u.id],
    );
    await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id = $1", [u.id]);
    return u;
  });
  if (!user) {
    activateLimit.fail(ip);
    activateLimit.fail(cardId);
    fail(400, 'Card ID or activation code is not valid. Ask the counter for a new code.');
  }
  await startSession(headers, 'user', String(user!.id));
  return { ok: true };
});

route('GET', '/me', 'user', async ({ sess }) => {
  await expirePoints(Date.now());
  const { id, ...card } = await getUser(String(sess!.subject_id));
  return { card, history: await history(db, String(id)) };
});

route('GET', '/admin/stats', 'admin', async () => {
  const t = Date.now();
  await expirePoints(t);
  const s = await db.one(
    `SELECT
       COUNT(*)::int AS total,
       COALESCE(SUM(CASE WHEN c.expires_at > $1 AND u.status='active' THEN 1 ELSE 0 END), 0)::int AS active,
       COALESCE(SUM(CASE WHEN c.expires_at > $1 AND u.status='inactive' THEN 1 ELSE 0 END), 0)::int AS inactive,
       COALESCE(SUM(CASE WHEN c.expires_at <= $1 THEN 1 ELSE 0 END), 0)::int AS expired,
       COALESCE(SUM(CASE WHEN c.activation_status='claimed' THEN 1 ELSE 0 END), 0)::int AS claimed,
       COALESCE(SUM(CASE WHEN u.referred_by IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS referrals
     FROM users u JOIN cards c ON c.user_id = u.id`,
    [toDate(t)],
  );
  const recent = await db.all('SELECT action, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 8');
  return { ...s, ...(await totals(db, t)), recent };
});

route('GET', '/admin/users', 'admin', async ({ query }) => {
  const t = Date.now();
  await expirePoints(t);
  const sorts: Record<string, string> = {
    name: 'LOWER(full_name)',
    registered: 'registered_at',
    points: 'points',
    expiry: 'expires_at',
  };
  const sort = sorts[query.get('sort') ?? ''] ?? 'registered_at';
  const dir = query.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const page = Math.min(10000, Math.max(1, parseInt(query.get('page') ?? '', 10) || 1));
  const q = (query.get('q') ?? '').trim().slice(0, 80).replace(/[\\%_]/g, '\\$&');
  const status = ['active', 'inactive', 'expired'].includes(query.get('status') ?? '') ? query.get('status')! : '';
  const sql = `SELECT * FROM (${USER_SQL}) sub
    WHERE ($2 = '' OR card_status = $2)
      AND (full_name ILIKE $3 ESCAPE '\\' OR mobile_number ILIKE $3 ESCAPE '\\' OR email ILIKE $3 ESCAPE '\\' OR card_id ILIKE $3 ESCAPE '\\')`;
  const args = [toDate(t), status, `%${q}%`];
  const total = Number((await db.one(`SELECT COUNT(*)::int AS n FROM (${sql}) counted`, args))?.n ?? 0);
  const rows = await db.all(`${sql} ORDER BY ${sort} ${dir} LIMIT 10 OFFSET $4`, [...args, (page - 1) * 10]);
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / 10)) };
});

route('POST', '/admin/users', 'admin', ({ body, sess }) =>
  unique(() =>
    tx(async (conn) => {
      const p = profile(body),
        cfg = await settings(conn),
        id = uid(),
        t = Date.now();
      let referrer: Record<string, unknown> | null = null;
      if (body.referral_code !== undefined && body.referral_code !== null && body.referral_code !== '') {
        if (typeof body.referral_code !== 'string' || body.referral_code.trim().length > 32) {
          fail(400, 'Enter a valid Referral Card ID');
        }
        const refInput = body.referral_code.trim();
        if (refInput) {
          const refCode = cleanCardId(refInput);
          const found = await conn.one(
            'SELECT u.id, u.full_name, u.card_id, u.status, c.expires_at FROM users u JOIN cards c ON c.user_id = u.id WHERE u.card_id = $1 FOR UPDATE OF u',
            [refCode],
          );
          if (!found) fail(400, 'Referral Card ID not found');
          if (found!.status !== 'active') fail(400, 'Referrer card is inactive');
          if (Number(found!.expires_at) <= t) fail(400, 'Referrer card is expired');
          referrer = found!;
        }
      }
      let cardId = '';
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = `GC-${randomCode(4)}-${randomCode(4)}`;
        if (!(await conn.one('SELECT 1 AS taken FROM users WHERE card_id = $1', [candidate]))) {
          cardId = candidate;
          break;
        }
      }
      if (!cardId) fail(500, 'Could not generate a unique Card ID. Please retry.');
      await conn.run(
        "INSERT INTO users (id, full_name, mobile_number, email, card_id, status, referred_by, registered_by, registered_at, updated_at) VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8,$8)",
        [id, p.full_name, p.mobile_number, p.email, cardId, referrer?.id ?? null, sess!.subject_id, toDate(t)],
      );
      await conn.run(
        "INSERT INTO cards (id, user_id, activation_status, activated_at, expires_at, created_at) VALUES ($1,$2,'pending',NULL,$3,$4)",
        [uid(), id, toDate(t + Number(cfg.card_days) * DAY), toDate(t)],
      );
      if (Number(cfg.default_points) > 0) {
        await credit(conn, id, Number(cfg.default_points), 'Welcome points', Number(cfg.points_days), t);
      }
      let referral_bonus = 0;
      if (referrer && Number(cfg.referral_points) > 0) {
        referral_bonus = Number(cfg.referral_points);
        await credit(conn, String(referrer.id), referral_bonus, `Referral bonus (${p.full_name} · ${cardId})`, Number(cfg.points_days), t);
        await log(conn, String(sess!.subject_id), `referral +${referral_bonus} points`, `${referrer.card_id} <- ${cardId}`);
      }
      await log(conn, String(sess!.subject_id), 'register user', cardId);
      return {
        user: await getUser(id, conn),
        referrer: referrer
          ? { id: referrer.id, full_name: referrer.full_name, card_id: referrer.card_id, bonus: referral_bonus }
          : null,
        ...(await issueCode(conn, id)),
      };
    }),
  ),
);

route('GET', '/admin/users/:id', 'admin', async ({ params }) => {
  await expirePoints(Date.now());
  const card = await getUser(params[0]);
  return { card, history: await history(db, String(card.id)) };
});

route('PUT', '/admin/users/:id', 'admin', ({ params, body, sess }) =>
  unique(async () => {
    const u = await getUser(params[0]),
      p = profile(body);
    await db.run('UPDATE users SET full_name=$1, mobile_number=$2, email=$3, updated_at=$4 WHERE id=$5', [
      p.full_name,
      p.mobile_number,
      p.email,
      toDate(Date.now()),
      u.id,
    ]);
    await log(db, String(sess!.subject_id), 'edit user', String(u.card_id));
    return { ok: true };
  }),
);

route('POST', '/admin/users/:id/status', 'admin', ({ params, body, sess }) =>
  tx(async (conn) => {
    const u = await getUser(params[0], conn);
    if (!['active', 'inactive'].includes(String(body.status))) fail(400, 'Invalid status');
    await conn.run('UPDATE users SET status=$1, updated_at=$2 WHERE id=$3', [body.status, toDate(Date.now()), u.id]);
    if (body.status === 'inactive') {
      await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id=$1", [u.id]);
    }
    await log(conn, String(sess!.subject_id), body.status === 'active' ? 'activate card' : 'deactivate card', String(u.card_id));
    return { ok: true };
  }),
);

route('POST', '/admin/users/:id/renew', 'admin', async ({ params, sess }) => {
  const u = await getUser(params[0]);
  const cfg = await settings();
  await db.run('UPDATE cards SET expires_at=$1 WHERE user_id=$2', [toDate(Date.now() + Number(cfg.card_days) * DAY), u.id]);
  await log(db, String(sess!.subject_id), 'renew card', String(u.card_id));
  return { ok: true };
});

route('POST', '/admin/users/:id/code', 'admin', ({ params, sess }) =>
  tx(async (conn) => {
    const u = await getUser(params[0], conn);
    await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id=$1", [u.id]);
    await log(conn, String(sess!.subject_id), 'issue activation code', String(u.card_id));
    return { user: u, ...(await issueCode(conn, String(u.id))) };
  }),
);

route('POST', '/admin/users/:id/points', 'admin', ({ params, body, sess }) =>
  tx(async (conn) => {
    const u = await getUser(params[0], conn);
    const t = Date.now();
    const points = intVal(body.points, 'Points', 1, 1000000);
    const note = text(body.description, 'Reason', 120);
    if (body.type === 'credit') {
      await credit(conn, String(u.id), points, note, Number((await settings(conn)).points_days), t);
    } else if (body.type === 'debit') {
      if (!(await debit(conn, String(u.id), points, note, t))) fail(400, 'Not enough points available');
    } else {
      fail(400, 'Invalid transaction type');
    }
    await log(conn, String(sess!.subject_id), `${body.type} ${points} points`, String(u.card_id));
    return { points: await balance(conn, String(u.id), t) };
  }),
);

route('GET', '/admin/settings', 'admin', () => settings());

route('PUT', '/admin/settings', 'admin', ({ body, sess }) =>
  tx(async (conn) => {
    const next = {
      brand_name: text(body.brand_name, 'Brand name', 30),
      default_points: intVal(body.default_points, 'Default points', 0, 100000),
      referral_points: intVal(body.referral_points, 'Referral bonus points', 0, 100000),
      points_days: intVal(body.points_days, 'Points validity', 1, 3650),
      card_days: intVal(body.card_days, 'Card validity', 1, 3650),
      code_hours: intVal(body.code_hours, 'Code validity', 1, 720),
    };
    for (const [k, v] of Object.entries(next)) {
      await conn.run(
        'INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value',
        [k, String(v)],
      );
    }
    await log(conn, String(sess!.subject_id), 'change settings');
    return next;
  }),
);

route('PUT', '/admin/password', 'admin', async ({ body, sess, headers }) => {
  const a = await db.one('SELECT * FROM admins WHERE id=$1', [sess!.subject_id]);
  if (!a || !checkPassword(typeof body.current === 'string' ? body.current : '', String(a.password_hash))) {
    fail(400, 'Current password is wrong');
  }
  const nextPw = typeof body.next === 'string' ? body.next : '';
  if (nextPw.trim().length < 10 || nextPw.length > 128) {
    fail(400, 'New password needs 10 to 128 non-space characters');
  }
  await db.run('UPDATE admins SET password_hash=$1 WHERE id=$2', [hashPassword(nextPw), a!.id]);
  await db.run("DELETE FROM sessions WHERE role='admin' AND subject_id=$1", [a!.id]);
  await startSession(headers, 'admin', String(a!.id));
  await log(db, String(a!.id), 'change password');
  return { ok: true };
});

async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json/.test(req.headers.get('content-type') ?? '')) fail(415, 'JSON required');
  const raw = await req.text();
  if (raw.length > 10000) fail(413, 'Request too large');
  let v: unknown;
  try {
    v = JSON.parse(raw || '{}');
  } catch {
    fail(400, 'Bad request');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'Bad request');
  return v as Record<string, unknown>;
}

Deno.serve(async (req: Request) => {
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  try {
    const url = new URL(req.url);
    const pathname = url.pathname.replace(/^\/gaming-card-api(?=\/|$)/, '') || '/';
    for (const r of routes) {
      const m = r.method === req.method && pathname.match(r.re);
      if (!m) continue;
      const sess = r.role ? await getSession(req, r.role) : null;
      if (r.role && !sess) fail(401, 'Please sign in');
      const body = req.method === 'GET' ? {} : await readBody(req);
      const ip =
        req.headers.get('cf-connecting-ip') ||
        req.headers.get('x-real-ip') ||
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        'unknown';
      const data = await r.fn({ req, headers, body, sess, ip, query: url.searchParams, params: m.slice(1) });
      return new Response(JSON.stringify(data), { status: 200, headers });
    }
    fail(404, 'Not found');
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    if (!err?.status) console.error(e);
    return new Response(JSON.stringify({ error: err?.status ? err.message : 'Something went wrong' }), {
      status: err?.status ?? 500,
      headers,
    });
  }
});
