import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { toDate, tx } from './db.js';
import * as P from './points.js';
import { uid, sha256, newToken, randomCode, hashPassword, checkPassword, dummyCheck, limiter } from './security.js';

const DAY = 86400000;
const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const FILES = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
const DEFAULTS = { brand_name: 'GameZone', default_points: 10, referral_points: 10, points_days: 50, card_days: 50, code_hours: 48 };
const cleanCardId = (v) => {
  const raw = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === 10 ? `GC-${raw.slice(2, 6)}-${raw.slice(6)}` : raw;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };

const text = (v, label, max = 80) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > max) fail(400, `${label} is required (max ${max} characters)`);
  return s;
};
const int = (v, label, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) fail(400, `${label} must be a whole number from ${min} to ${max}`);
  return v;
};
export function normaliseMobile(v) {
  let s = String(v ?? '').replace(/[\s\-()]/g, '');
  if (/^0?[6-9]\d{9}$/.test(s)) s = '+91' + s.slice(-10);
  if (/^91[6-9]\d{9}$/.test(s)) s = '+' + s;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) fail(400, 'Enter a valid mobile number');
  return s;
}
const profile = (b) => {
  const full_name = text(b.full_name, 'Full name');
  const email = text(b.email, 'Email', 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail(400, 'Enter a valid email address');
  return { full_name, email, mobile_number: normaliseMobile(b.mobile_number) };
};
const requireUuid = (id) => {
  if (!UUID_RE.test(id)) fail(404, 'User not found');
  return id;
};

export function createHandler(db, { now = Date.now, secureCookie = false, trustProxy = false } = {}) {
  const loginLimit = limiter(5, 15 * 60000, now);
  const loginEmailLimit = limiter(8, 15 * 60000, now);
  const activateLimit = limiter(10, 15 * 60000, now);

  const settings = async (conn = db) => {
    const out = { ...DEFAULTS };
    for (const r of await conn.all('SELECT key, value FROM settings'))
      out[r.key] = r.key === 'brand_name' ? r.value : Number(r.value);
    return out;
  };
  const log = (conn, admin, action, detail = '') =>
    conn.run('INSERT INTO audit_log (admin_id, action, detail, created_at) VALUES ($1,$2,$3,$4)', [admin, action, detail, toDate(now())]);

  const USER_SQL = `
    SELECT u.id, u.full_name, u.mobile_number, u.email, u.card_id, u.registered_at, u.referred_by,
           (SELECT r.card_id FROM users r WHERE r.id = u.referred_by) AS referred_by_card,
           (SELECT COUNT(*)::int FROM users r WHERE r.referred_by = u.id) AS referrals,
           c.activation_status, c.activated_at, c.expires_at,
           CASE WHEN c.expires_at <= $1 THEN 'expired' ELSE u.status END AS card_status,
           COALESCE((SELECT SUM(o.remaining)::int FROM (${P.OPEN_CREDITS}) o WHERE o.user_id = u.id AND o.expires_at > $1), 0)::int AS points
    FROM users u JOIN cards c ON c.user_id = u.id`;

  const getUser = async (id, conn = db) => {
    requireUuid(id);
    return (await conn.one(`${USER_SQL} WHERE u.id = $2`, [toDate(now()), id])) ?? fail(404, 'User not found');
  };

  async function issueCode(conn, userId) {
    const code = randomCode(10);
    const t = now();
    const cfg = await settings(conn);
    const expires_at = t + cfg.code_hours * 3600000;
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

  async function startSession(res, role, subject) {
    const token = newToken();
    const t = now();
    const age = role === 'admin' ? DAY / 2 : 365 * DAY;
    await db.run(
      'INSERT INTO sessions (token_hash, role, subject_id, expires_at, created_at) VALUES ($1,$2,$3,$4,$5)',
      [sha256(token), role, subject, toDate(t + age), toDate(t)],
    );
    setCookie(res, role, token, age);
  }
  function setCookie(res, role, token, age) {
    res.appendHeader('Set-Cookie', `gc_${role}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(age / 1000)}${secureCookie ? '; Secure' : ''}`);
  }
  const cookie = (req, name) => {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
    }
    return undefined;
  };
  async function session(req, role) {
    const t = cookie(req, `gc_${role}`);
    if (!t || t.length < 16 || t.length > 128) return null;
    return db.one('SELECT * FROM sessions WHERE token_hash = $1 AND role = $2 AND expires_at > $3', [sha256(t), role, toDate(now())]);
  }

  // ---- routes: [method, path, role, handler]
  const routes = [];
  const route = (method, path, role, fn) => routes.push({ method, re: new RegExp(`^/api${path.replace(':id', '([\\w-]+)')}$`), role, fn });

  route('GET', '/session', null, async ({ req, res }) => {
    const out = { brand: (await settings()).brand_name, admin: !!(await session(req, 'admin')), user: false };
    const s = await session(req, 'user');
    if (s) {
      out.user = true;
      // sliding expiry: a returning player stays signed in
      await db.run('UPDATE sessions SET expires_at = $1 WHERE token_hash = $2', [toDate(now() + 365 * DAY), s.token_hash]);
      setCookie(res, 'user', cookie(req, 'gc_user'), 365 * DAY);
    }
    return out;
  });

  route('POST', '/admin/login', null, async ({ res, body, ip }) => {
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
    if (!checkPassword(pw, a.password_hash)) {
      loginLimit.fail(ip);
      loginEmailLimit.fail(email);
      fail(401, 'Wrong email or password');
    }
    loginLimit.clear(ip);
    loginEmailLimit.clear(email);
    await startSession(res, 'admin', a.id);
    await log(db, a.id, 'login');
    return { ok: true };
  });

  route('POST', '/logout/:id', null, async ({ req, res, params }) => {
    if (params[0] !== 'admin' && params[0] !== 'user') fail(404, 'Not found');
    const role = params[0];
    const t = cookie(req, `gc_${role}`);
    if (t && t.length <= 128) await db.run('DELETE FROM sessions WHERE token_hash = $1', [sha256(t)]);
    setCookie(res, role, '', 0);
    return { ok: true };
  });

  route('POST', '/login', null, async ({ res, body, ip }) => {
    if (activateLimit.blocked(ip)) fail(429, 'Too many attempts. Try again in 15 minutes.');
    const mobile = normaliseMobile(body.mobile_number);
    if (activateLimit.blocked(ip) || activateLimit.blocked(`m:${mobile}`)) fail(429, 'Too many attempts. Try again in 15 minutes.');
    const user = await tx(db, async (conn) => {
      const t = now();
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
    if (!user) { activateLimit.fail(ip); activateLimit.fail(`m:${mobile}`); fail(404, 'No active card found for this mobile number. Ask the counter to register you.'); }
    activateLimit.clear(ip);
    activateLimit.clear(`m:${mobile}`);
    await startSession(res, 'user', user.id);
    return { ok: true };
  });

  route('POST', '/activate', null, async ({ res, body, ip }) => {
    const clean = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const raw = clean(body.card_id);
    const cardId = raw.length === 10 ? `GC-${raw.slice(2, 6)}-${raw.slice(6)}` : raw;
    if (activateLimit.blocked(ip) || activateLimit.blocked(cardId)) fail(429, 'Too many attempts. Try again in 15 minutes.');
    const user = await tx(db, async (conn) => {
      const t = now();
      const u = await conn.one(
        'SELECT u.id, u.status, c.expires_at FROM users u JOIN cards c ON c.user_id = u.id WHERE u.card_id = $1 FOR UPDATE OF u, c',
        [cardId],
      );
      if (!u || u.status !== 'active' || u.expires_at <= t) return null;
      const used = await conn.run(
        'UPDATE activation_tokens SET used_at = $1 WHERE user_id = $2 AND token_hash = $3 AND used_at IS NULL AND expires_at > $1',
        [toDate(t), u.id, sha256(clean(body.code))],
      );
      if (used.rowCount !== 1) return null;
      await conn.run(
        "UPDATE cards SET activation_status='claimed', activated_at = COALESCE(activated_at, $1) WHERE user_id = $2",
        [toDate(t), u.id],
      );
      await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id = $1", [u.id]); // one device per card
      return u;
    });
    // one message for every failure, so Card IDs cannot be probed
    if (!user) { activateLimit.fail(ip); activateLimit.fail(cardId); fail(400, 'Card ID or activation code is not valid. Ask the counter for a new code.'); }
    await startSession(res, 'user', user.id);
    return { ok: true };
  });

  route('GET', '/me', 'user', async ({ sess }) => {
    await P.expirePoints(db, now());
    const { id, ...card } = await getUser(sess.subject_id);
    return { card, history: await P.history(db, id) };
  });

  route('GET', '/admin/stats', 'admin', async () => {
    const t = now();
    await P.expirePoints(db, t);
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
    return { ...s, ...(await P.totals(db, t)), recent };
  });

  route('GET', '/admin/users', 'admin', async ({ query }) => {
    const t = now();
    await P.expirePoints(db, t);
    const sorts = { name: 'LOWER(full_name)', registered: 'registered_at', points: 'points', expiry: 'expires_at' };
    const sort = sorts[query.get('sort')] ?? 'registered_at';
    const dir = query.get('dir') === 'asc' ? 'ASC' : 'DESC';
    const page = Math.min(10000, Math.max(1, parseInt(query.get('page'), 10) || 1));
    const q = (query.get('q') ?? '').trim().slice(0, 80).replace(/[\\%_]/g, '\\$&');
    const status = ['active', 'inactive', 'expired'].includes(query.get('status')) ? query.get('status') : '';
    const sql = `SELECT * FROM (${USER_SQL}) sub
      WHERE ($2 = '' OR card_status = $2)
        AND (full_name ILIKE $3 ESCAPE '\\' OR mobile_number ILIKE $3 ESCAPE '\\' OR email ILIKE $3 ESCAPE '\\' OR card_id ILIKE $3 ESCAPE '\\')`;
    const args = [toDate(t), status, `%${q}%`];
    const total = (await db.one(`SELECT COUNT(*)::int AS n FROM (${sql}) counted`, args)).n;
    const rows = await db.all(`${sql} ORDER BY ${sort} ${dir} LIMIT 10 OFFSET $4`, [...args, (page - 1) * 10]);
    return { rows, total, page, pages: Math.max(1, Math.ceil(total / 10)) };
  });

  const unique = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e.code === '23505' || /UNIQUE constraint failed/.test(e.message ?? '')) {
        const msg = `${e.constraint ?? ''} ${e.detail ?? ''} ${e.message ?? ''}`;
        if (msg.includes('mobile_number')) fail(409, 'This mobile number is already registered');
        if (msg.includes('email')) fail(409, 'This email is already registered');
      }
      throw e;
    }
  };

  route('POST', '/admin/users', 'admin', ({ body, sess }) => unique(() => tx(db, async (conn) => {
    const p = profile(body), cfg = await settings(conn), id = uid(), t = now();
    let referrer = null;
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
        if (found.status !== 'active') fail(400, 'Referrer card is inactive');
        if (found.expires_at <= t) fail(400, 'Referrer card is expired');
        referrer = found;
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
      [id, p.full_name, p.mobile_number, p.email, cardId, referrer?.id ?? null, sess.subject_id, toDate(t)],
    );
    await conn.run(
      "INSERT INTO cards (id, user_id, activation_status, activated_at, expires_at, created_at) VALUES ($1,$2,'pending',NULL,$3,$4)",
      [uid(), id, toDate(t + cfg.card_days * DAY), toDate(t)],
    );
    if (cfg.default_points > 0) await P.credit(conn, id, cfg.default_points, 'Welcome points', cfg.points_days, t);
    let referral_bonus = 0;
    if (referrer && cfg.referral_points > 0) {
      referral_bonus = cfg.referral_points;
      await P.credit(conn, referrer.id, referral_bonus, `Referral bonus (${p.full_name} · ${cardId})`, cfg.points_days, t);
      await log(conn, sess.subject_id, `referral +${referral_bonus} points`, `${referrer.card_id} <- ${cardId}`);
    }
    await log(conn, sess.subject_id, 'register user', cardId);
    return {
      user: await getUser(id, conn),
      referrer: referrer ? { id: referrer.id, full_name: referrer.full_name, card_id: referrer.card_id, bonus: referral_bonus } : null,
      ...(await issueCode(conn, id)),
    };
  })));

  route('GET', '/admin/users/:id', 'admin', async ({ params }) => {
    await P.expirePoints(db, now());
    const card = await getUser(params[0]);
    return { card, history: await P.history(db, card.id) };
  });

  route('PUT', '/admin/users/:id', 'admin', ({ params, body, sess }) => unique(async () => {
    const u = await getUser(params[0]), p = profile(body);
    await db.run('UPDATE users SET full_name=$1, mobile_number=$2, email=$3, updated_at=$4 WHERE id=$5', [p.full_name, p.mobile_number, p.email, toDate(now()), u.id]);
    await log(db, sess.subject_id, 'edit user', u.card_id);
    return { ok: true };
  }));

  route('POST', '/admin/users/:id/status', 'admin', ({ params, body, sess }) => tx(db, async (conn) => {
    const u = await getUser(params[0], conn);
    if (!['active', 'inactive'].includes(body.status)) fail(400, 'Invalid status');
    await conn.run('UPDATE users SET status=$1, updated_at=$2 WHERE id=$3', [body.status, toDate(now()), u.id]);
    if (body.status === 'inactive') {
      await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id=$1", [u.id]);
    }
    await log(conn, sess.subject_id, body.status === 'active' ? 'activate card' : 'deactivate card', u.card_id);
    return { ok: true };
  }));

  route('POST', '/admin/users/:id/renew', 'admin', async ({ params, sess }) => {
    const u = await getUser(params[0]);
    const cfg = await settings();
    await db.run('UPDATE cards SET expires_at=$1 WHERE user_id=$2', [toDate(now() + cfg.card_days * DAY), u.id]);
    await log(db, sess.subject_id, 'renew card', u.card_id);
    return { ok: true };
  });

  // New code for first-time use, a new phone or a lost session. Signs out the old device.
  route('POST', '/admin/users/:id/code', 'admin', ({ params, sess }) => tx(db, async (conn) => {
    const u = await getUser(params[0], conn);
    await conn.run("DELETE FROM sessions WHERE role='user' AND subject_id=$1", [u.id]);
    await log(conn, sess.subject_id, 'issue activation code', u.card_id);
    return { user: u, ...(await issueCode(conn, u.id)) };
  }));

  route('POST', '/admin/users/:id/points', 'admin', ({ params, body, sess }) => tx(db, async (conn) => {
    const u = await getUser(params[0], conn);
    const t = now();
    const points = int(body.points, 'Points', 1, 1000000);
    const note = text(body.description, 'Reason', 120);
    if (body.type === 'credit') await P.credit(conn, u.id, points, note, (await settings(conn)).points_days, t);
    else if (body.type === 'debit') { if (!(await P.debit(conn, u.id, points, note, t))) fail(400, 'Not enough points available'); }
    else fail(400, 'Invalid transaction type');
    await log(conn, sess.subject_id, `${body.type} ${points} points`, u.card_id);
    return { points: await P.balance(conn, u.id, t) };
  }));

  route('GET', '/admin/settings', 'admin', () => settings());
  route('PUT', '/admin/settings', 'admin', ({ body, sess }) => tx(db, async (conn) => {
    const next = {
      brand_name: text(body.brand_name, 'Brand name', 30),
      default_points: int(body.default_points, 'Default points', 0, 100000),
      referral_points: int(body.referral_points, 'Referral bonus points', 0, 100000),
      points_days: int(body.points_days, 'Points validity', 1, 3650),
      card_days: int(body.card_days, 'Card validity', 1, 3650),
      code_hours: int(body.code_hours, 'Code validity', 1, 720),
    };
    for (const [k, v] of Object.entries(next)) {
      await conn.run('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, String(v)]);
    }
    await log(conn, sess.subject_id, 'change settings');
    return next;
  }));

  route('PUT', '/admin/password', 'admin', async ({ body, sess, res }) => {
    const a = await db.one('SELECT * FROM admins WHERE id=$1', [sess.subject_id]);
    if (!a || !checkPassword(typeof body.current === 'string' ? body.current : '', a.password_hash)) fail(400, 'Current password is wrong');
    const nextPw = typeof body.next === 'string' ? body.next : '';
    if (nextPw.trim().length < 10 || nextPw.length > 128) fail(400, 'New password needs 10 to 128 non-space characters');
    await db.run('UPDATE admins SET password_hash=$1 WHERE id=$2', [hashPassword(nextPw), a.id]);
    await db.run("DELETE FROM sessions WHERE role='admin' AND subject_id=$1", [a.id]);
    await startSession(res, 'admin', a.id);
    await log(db, a.id, 'change password');
    return { ok: true };
  });

  async function readBody(req) {
    if (!/^application\/json/.test(req.headers['content-type'] ?? '')) fail(415, 'JSON required'); // blocks cross-site form posts
    let preParsed;
    try { preParsed = req.body; } catch { fail(400, 'Bad request'); }
    if (preParsed !== undefined) {
      if (Buffer.isBuffer(preParsed)) {
        if (preParsed.length > 10000) fail(413, 'Request too large');
        let v; try { v = JSON.parse(preParsed.toString('utf8') || '{}'); } catch { fail(400, 'Bad request'); }
        return v && typeof v === 'object' && !Array.isArray(v) ? v : fail(400, 'Bad request');
      }
      if (typeof preParsed === 'string') {
        if (preParsed.length > 10000) fail(413, 'Request too large');
        let v; try { v = JSON.parse(preParsed || '{}'); } catch { fail(400, 'Bad request'); }
        return v && typeof v === 'object' && !Array.isArray(v) ? v : fail(400, 'Bad request');
      }
      if (preParsed && typeof preParsed === 'object' && !Array.isArray(preParsed)) {
        if (JSON.stringify(preParsed).length > 10000) fail(413, 'Request too large');
        return preParsed;
      }
      fail(400, 'Bad request');
    }
    let raw = '';
    for await (const chunk of req) if ((raw += chunk).length > 10000) fail(413, 'Request too large');
    let v; try { v = JSON.parse(raw || '{}'); } catch { fail(400, 'Bad request'); }
    return v && typeof v === 'object' && !Array.isArray(v) ? v : fail(400, 'Bad request');
  }

  return async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (secureCookie) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith('/api/')) {
        const f = FILES[url.pathname];
        if (!f) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': `${f[1]}; charset=utf-8` });
        return res.end(await readFile(PUBLIC + f[0]));
      }
      for (const r of routes) {
        const m = r.method === req.method && url.pathname.match(r.re);
        if (!m) continue;
        const sess = r.role ? await session(req, r.role) : null;
        if (r.role && !sess) fail(401, 'Please sign in');
        const body = req.method === 'GET' ? {} : await readBody(req);
        const ip = (trustProxy && (req.headers['x-vercel-forwarded-for']?.split(',')[0].trim() || req.headers['x-real-ip'] || req.headers['x-forwarded-for']?.split(',')[0].trim())) || req.socket?.remoteAddress || 'unknown';
        return send(200, await r.fn({ req, res, body, sess, ip, query: url.searchParams, params: m.slice(1) }));
      }
      fail(404, 'Not found');
    } catch (e) {
      if (!e.status) console.error(e);
      send(e.status ?? 500, { error: e.status ? e.message : 'Something went wrong' });
    }
  };
}

export function createApp(db, opts) {
  return createServer(createHandler(db, opts));
}
