import { ensureSchema, openDb, toDate } from '../server/db.js';
import { createHandler } from '../server/app.js';
import { uid, hashPassword, newToken } from '../server/security.js';

let handlerPromise;

async function readProxyBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  let preParsed;
  try { preParsed = req.body; } catch { return '{'; }
  if (preParsed !== undefined) {
    const buf = Buffer.isBuffer(preParsed)
      ? preParsed
      : Buffer.from(typeof preParsed === 'string' ? preParsed : JSON.stringify(preParsed), 'utf8');
    if (buf.length > 10000) throw Object.assign(new Error('Request too large'), { status: 413 });
    return buf;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 10000) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function proxyToSupabaseEdge(req, res, supabaseUrl) {
  const targetUrl = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/gaming-card-api${req.url}`;
  const fwdHeaders = new Headers();
  const contentType = req.headers['content-type'];
  if (contentType) fwdHeaders.set('Content-Type', contentType);
  const cookie = req.headers.cookie;
  if (cookie) fwdHeaders.set('Cookie', cookie);

  const body = await readProxyBody(req);
  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers: fwdHeaders,
    body,
    redirect: 'manual',
  });

  res.statusCode = upstream.status;
  res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  for (const sc of upstream.headers.getSetCookie()) {
    res.appendHeader('Set-Cookie', sc);
  }
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

async function initDirectPg(dbUrl) {
  const db = openDb(dbUrl, { max: 1 });

  let hasAdmin = false;
  try {
    hasAdmin = !!(await db.one('SELECT 1 AS ok FROM admins LIMIT 1'));
  } catch (e) {
    if (e.code !== '42P01') throw e;
    await ensureSchema(db);
    hasAdmin = !!(await db.one('SELECT 1 AS ok FROM admins LIMIT 1'));
  }

  if (!hasAdmin) {
    const email = (process.env.ADMIN_EMAIL ?? 'admin@gamezone.local').toLowerCase();
    const password = process.env.ADMIN_PASSWORD ?? newToken().slice(0, 14);
    await db.run(
      'INSERT INTO admins (id, name, email, password_hash, created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING',
      [uid(), 'Admin', email, hashPassword(password), toDate(Date.now())],
    );
    console.log(`Initial admin ensured for ${email}${process.env.ADMIN_PASSWORD ? ' (from ADMIN_PASSWORD)' : ` | generated password: ${password}`}`);
  }

  return createHandler(db, {
    secureCookie: process.env.COOKIE_SECURE !== '0',
    trustProxy: true,
  });
}

export default async function handler(req, res) {
  try {
    const dbUrl = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
    if (dbUrl) {
      if (!handlerPromise) {
        handlerPromise = initDirectPg(dbUrl).catch((e) => {
          handlerPromise = undefined;
          throw e;
        });
      }
      const handle = await handlerPromise;
      return await handle(req, res);
    }

    const supabaseUrl = process.env.SUPABASE_URL ?? 'https://oxvzvbhvrpgzwwdrggqz.supabase.co';
    return await proxyToSupabaseEdge(req, res, supabaseUrl);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    }
    res.end(JSON.stringify({ error: e.status ? e.message : 'Something went wrong' }));
  }
}
