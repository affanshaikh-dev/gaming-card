import { ensureSchema, openDb, openSqlite, toDate } from './db.js';
import { createApp } from './app.js';
import { expirePoints } from './points.js';
import { uid, hashPassword, newToken } from './security.js';

const dbUrl = process.env.DATABASE_URL;
const db = dbUrl ? openDb(dbUrl) : await openSqlite(process.env.DB_FILE ?? 'data/cards.db');
const mode = dbUrl ? 'Supabase Postgres' : 'local SQLite (data/cards.db)';

if (!dbUrl) {
  console.warn('\n[dev fallback] DATABASE_URL is not set — running on local SQLite (data/cards.db).');
  console.warn('Add DATABASE_URL to .env to connect to Supabase Postgres (project oxvzvbhvrpgzwwdrggqz).\n');
}

await ensureSchema(db);

if (!(await db.one('SELECT 1 AS ok FROM admins LIMIT 1'))) {
  const email = (process.env.ADMIN_EMAIL ?? 'admin@gamezone.local').toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? newToken().slice(0, 14);
  await db.run(
    'INSERT INTO admins (id, name, email, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)',
    [uid(), 'Admin', email, hashPassword(password), toDate(Date.now())],
  );
  console.log(`\nFirst run - admin account created\n  Email:    ${email}\n  Password: ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : password}\n`);
}

await expirePoints(db, Date.now());
setInterval(() => expirePoints(db, Date.now()).catch((e) => console.error('expirePoints failed:', e)), 3600000).unref();

const port = Number(process.env.PORT ?? 3000);
const server = createApp(db, {
  secureCookie: process.env.COOKIE_SECURE === '1',
  trustProxy: process.env.TRUST_PROXY === '1',
}).listen(port, () => console.log(`Running on http://localhost:${port} (${mode})`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => db.close().finally(() => process.exit(0)));
  });
}
