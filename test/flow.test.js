import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, openSqlite, ensureSchema, toDate } from '../server/db.js';
import { createApp, normaliseMobile } from '../server/app.js';
import { uid, hashPassword, checkPassword, limiter } from '../server/security.js';

const DAY = 86400000;

test('normaliseMobile handles Indian and international numbers', () => {
  assert.equal(normaliseMobile('98765 43210'), '+919876543210');
  assert.equal(normaliseMobile('098765-43210'), '+919876543210');
  assert.equal(normaliseMobile('+91 (98765) 43210'), '+919876543210');
  assert.throws(() => normaliseMobile('123'));
});

test('password hashing and verification (including malformed/oversized)', () => {
  const hash = hashPassword('correct-horse-1');
  assert.equal(checkPassword('correct-horse-1', hash), true);
  assert.equal(checkPassword('wrong-password', hash), false);
  assert.equal(checkPassword('a'.repeat(200), hash), false);
  assert.equal(checkPassword('correct-horse-1', 'bad:hash'), false);
  assert.equal(checkPassword('correct-horse-1', ''), false);
});

test('rate limiter counts failures only and bounds memory', () => {
  let t = 1000;
  const lim = limiter(2, 5000, () => t, 5);
  lim.fail('k');
  assert.equal(lim.blocked('k'), false);
  lim.fail('k');
  assert.equal(lim.blocked('k'), true);
  t += 6000;
  assert.equal(lim.blocked('k'), false);
  for (let i = 0; i < 20; i++) lim.fail(`ip-${i}`);
  assert.equal(lim.blocked('ip-0'), false);
});

function registerFlowSuite(label, setup, teardown) {
  let clock = Date.now(), server, base, db, ctx;

  before(async () => {
    ({ db, ctx } = await setup());
    await ensureSchema(db, ctx);
    await db.run(
      'INSERT INTO admins (id, name, email, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)',
      [uid(), 'A', 'a@x.com', hashPassword('correct-horse-1'), toDate(clock)],
    );
    server = createApp(db, { now: () => clock });
    await new Promise((r) => server.listen(0, r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });

  after(async () => {
    server?.close();
    await db?.close();
    await teardown?.(ctx);
  });

  function client() {
    const jar = {};
    return async (path, method = 'GET', body, type = 'application/json') => {
      const res = await fetch(base + path, {
        method,
        body: body && JSON.stringify(body),
        headers: { 'Content-Type': type, Cookie: Object.entries(jar).map((p) => p.join('=')).join('; ') },
      });
      for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
      return { status: res.status, ...(await res.json()) };
    };
  }
  const admin = client(), player = client(), other = client();
  const person = (n) => ({ full_name: `Player ${n}`, mobile_number: `987654321${n}`, email: `p${n}@x.com` });
  let first, second;

  test(`[${label}] admin-only operations are closed to visitors`, async () => {
    assert.equal((await other('/admin/users', 'POST', person(9))).status, 401);
    assert.equal((await other('/admin/stats')).status, 401);
    assert.equal((await other('/me')).status, 401);
  });
  test(`[${label}] admin login and registration, no duplicates`, async () => {
    assert.equal((await admin('/admin/login', 'POST', { email: 'a@x.com', password: 'nope' })).status, 401);
    assert.equal((await admin('/admin/login', 'POST', { email: 'a@x.com', password: 'correct-horse-1' })).status, 200);
    first = await admin('/admin/users', 'POST', person(1));
    second = await admin('/admin/users', 'POST', person(2));
    assert.match(first.user.card_id, /^GC-\w{4}-\w{4}$/);
    assert.notEqual(first.user.card_id, second.user.card_id);
    assert.equal(first.user.points, 10);
    assert.equal((await admin('/admin/users', 'POST', { ...person(3), mobile_number: '+91 98765 43211' })).status, 409);
    assert.equal((await admin('/admin/users', 'POST', { ...person(3), email: 'P1@X.com' })).status, 409);
    assert.equal((await admin('/admin/users', 'POST', { ...person(3), mobile_number: '123' })).status, 400);
  });
  test(`[${label}] cross-site form content type is rejected`, async () => {
    assert.equal((await admin('/admin/users', 'POST', person(4), 'text/plain')).status, 415);
  });
  test(`[${label}] activation: wrong code and wrong card rejected, right one works once`, async () => {
    const card_id = first.user.card_id;
    assert.equal((await player('/activate', 'POST', { card_id, code: second.code })).status, 400);
    assert.equal((await player('/activate', 'POST', { card_id: 'GC-AAAA-AAAA', code: first.code })).status, 400);
    assert.equal((await player('/activate', 'POST', { card_id: card_id.toLowerCase(), code: first.code })).status, 200);
    assert.equal((await other('/activate', 'POST', { card_id, code: first.code })).status, 400);
  });
  test(`[${label}] returning player sees only own card; no admin access`, async () => {
    const me = await player('/me');
    assert.equal(me.card.card_id, first.user.card_id);
    assert.equal((await player('/session')).user, true);
    assert.equal((await player(`/admin/users/${second.user.id}`)).status, 401);
  });
  test(`[${label}] points: spend soonest-expiring first, expire after 50 days, keep history`, async () => {
    const url = `/admin/users/${first.user.id}/points`;
    clock += 10 * DAY;
    await admin('/admin/login', 'POST', { email: 'a@x.com', password: 'correct-horse-1' });
    await admin(url, 'POST', { type: 'credit', points: 20, description: 'top up' });
    assert.equal((await admin(url, 'POST', { type: 'debit', points: 31, description: 'too much' })).status, 400);
    assert.equal((await admin(url, 'POST', { type: 'debit', points: 4, description: 'play' })).points, 26);
    clock += 40 * DAY;
    const me = await player('/me');
    assert.equal(me.card.points, 20);
    assert.equal(me.history.find((h) => h.type === 'expiry').points, 6);
    assert.equal(me.history.length, 4);
    assert.equal(me.card.card_status, 'expired');
  });
  test(`[${label}] renew, deactivate, new code revokes old device, codes expire`, async () => {
    await admin('/admin/login', 'POST', { email: 'a@x.com', password: 'correct-horse-1' });
    const url = `/admin/users/${first.user.id}`;
    await admin(url + '/renew', 'POST', {});
    await admin(url + '/status', 'POST', { status: 'inactive' });
    assert.equal((await player('/me')).status, 401);
    const blocked = await admin(url + '/code', 'POST', {});
    assert.equal((await player('/me')).status, 401);
    assert.equal((await player('/activate', 'POST', { card_id: first.user.card_id, code: blocked.code })).status, 400);
    await admin(url + '/status', 'POST', { status: 'active' });
    clock += 3 * DAY;
    await admin('/admin/login', 'POST', { email: 'a@x.com', password: 'correct-horse-1' });
    assert.equal((await player('/activate', 'POST', { card_id: first.user.card_id, code: blocked.code })).status, 400);
    const fresh = await admin(url + '/code', 'POST', {});
    assert.equal((await player('/activate', 'POST', { card_id: first.user.card_id, code: fresh.code })).status, 200);
  });
  test(`[${label}] player login by mobile number works and rejects unknown/inactive numbers`, async () => {
    assert.equal((await other('/login', 'POST', { mobile_number: '9999999999' })).status, 404);
    assert.equal((await other('/login', 'POST', { mobile_number: '123' })).status, 400);
    assert.equal((await player('/login', 'POST', { mobile_number: '98765 43211' })).status, 200);
    const me = await player('/me');
    assert.equal(me.card.card_id, first.user.card_id);
  });
  test(`[${label}] referral credits referrer immediately and rejects bad/inactive codes`, async () => {
    assert.equal((await admin('/admin/users', 'POST', { ...person(5), referral_code: 'GC-ZZZZ-ZZZZ' })).status, 400);
    assert.equal((await admin('/admin/users', 'POST', { ...person(5), referral_code: 12345 })).status, 400);
    assert.equal((await admin('/admin/users', 'POST', { ...person(5), referral_code: 'X'.repeat(40) })).status, 400);
    await admin(`/admin/users/${second.user.id}/status`, 'POST', { status: 'inactive' });
    assert.equal((await admin('/admin/users', 'POST', { ...person(5), referral_code: second.user.card_id })).status, 400);
    await admin(`/admin/users/${second.user.id}/status`, 'POST', { status: 'active' });
    // second's card expired after +53 days in the previous tests
    assert.equal((await admin('/admin/users', 'POST', { ...person(5), referral_code: second.user.card_id })).status, 400);
    await admin(`/admin/users/${second.user.id}/renew`, 'POST', {});

    const beforePts = (await admin(`/admin/users/${second.user.id}`)).card.points;
    const refCodeNoDash = second.user.card_id.toLowerCase().replaceAll('-', '');
    const referred = await admin('/admin/users', 'POST', { ...person(5), referral_code: refCodeNoDash });
    assert.equal(referred.status, 200);
    assert.equal(referred.user.points, 10);
    assert.equal(referred.user.referred_by_card, second.user.card_id);
    assert.equal(referred.referrer.bonus, 10);

    const afterRef = await admin(`/admin/users/${second.user.id}`);
    assert.equal(afterRef.card.points, beforePts + 10);
    assert.equal(afterRef.card.referrals, 1);
    assert.ok(afterRef.history.some((h) => h.description.startsWith('Referral bonus')));
    assert.equal((await admin('/admin/stats')).referrals, 1);
  });
  test(`[${label}] search and stats`, async () => {
    assert.equal((await admin('/admin/users?q=p2%40x&sort=name')).total, 1);
    assert.equal((await admin('/admin/users?q=%25')).total, 0);
    assert.equal((await admin('/admin/stats')).total, 3);
  });
  test(`[${label}] logout rejects invalid role and password rejects whitespace`, async () => {
    assert.equal((await admin('/logout/root', 'POST', {})).status, 404);
    assert.equal((await admin('/admin/password', 'PUT', { current: 'correct-horse-1', next: '            ' })).status, 400);
    assert.equal((await other('/admin/login', 'POST', { email: 'a@x.com', password: 'x'.repeat(200) })).status, 401);
  });
  test(`[${label}] activation attempts are rate limited`, async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await other('/activate', 'POST', { card_id: 'GC-BBBB-BBBB', code: 'x' });
    assert.equal(last.status, 429);
  });
}

registerFlowSuite('sqlite', async () => ({ db: await openSqlite(':memory:') }));

if (process.env.TEST_DATABASE_URL) {
  registerFlowSuite(
    'postgres',
    async () => {
      const schema = `gc_test_${uid().replaceAll('-', '').slice(0, 12)}`;
      const adminDb = openDb(process.env.TEST_DATABASE_URL, { max: 2 });
      await adminDb.exec(`CREATE SCHEMA ${schema}`);
      const db = openDb(process.env.TEST_DATABASE_URL, { max: 5, schema });
      return { db, ctx: { adminDb, schema } };
    },
    async (ctx) => {
      if (ctx?.adminDb && ctx?.schema) {
        await ctx.adminDb.exec(`DROP SCHEMA IF EXISTS ${ctx.schema} CASCADE`);
        await ctx.adminDb.close();
      }
    },
  );
}
