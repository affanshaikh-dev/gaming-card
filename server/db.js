import { mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import pg from 'pg';

const { Pool } = pg;

export const toDate = (ms) => (ms == null ? null : new Date(ms));

const SQLITE_SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  card_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  referred_by TEXT REFERENCES users(id),
  registered_by TEXT NOT NULL REFERENCES admins(id),
  registered_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  activation_status TEXT NOT NULL DEFAULT 'pending' CHECK (activation_status IN ('pending', 'claimed')),
  activated_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activation_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS points_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('credit', 'debit', 'expiry')),
  points INTEGER NOT NULL CHECK (points > 0),
  description TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS points_allocations (
  tx_id TEXT NOT NULL REFERENCES points_transactions(id),
  credit_id TEXT NOT NULL REFERENCES points_transactions(id),
  points INTEGER NOT NULL CHECK (points > 0),
  PRIMARY KEY (tx_id, credit_id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  subject_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id TEXT NOT NULL REFERENCES admins(id),
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_users_registered_by ON users(registered_by);
CREATE INDEX IF NOT EXISTS ix_users_referred_by ON users(referred_by) WHERE referred_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_users_registered_at ON users(registered_at DESC);
CREATE INDEX IF NOT EXISTS ix_cards_expires_at ON cards(expires_at);
CREATE INDEX IF NOT EXISTS ix_tok_user ON activation_tokens(user_id);
CREATE INDEX IF NOT EXISTS ix_tok_active ON activation_tokens(user_id, expires_at) WHERE used_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_pt_user ON points_transactions(user_id);
CREATE INDEX IF NOT EXISTS ix_pt_credits_open ON points_transactions(user_id, expires_at) WHERE transaction_type = 'credit';
CREATE INDEX IF NOT EXISTS ix_alloc_credit ON points_allocations(credit_id);
CREATE INDEX IF NOT EXISTS ix_sessions_subject ON sessions(role, subject_id);
CREATE INDEX IF NOT EXISTS ix_audit_admin ON audit_log(admin_id);
`;

function normalizeRow(row) {
  if (!row) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? v.getTime() : v;
  }
  return out;
}

function wrapPgClient(client) {
  return {
    dialect: 'pg',
    async query(sql, params = []) {
      const res = await client.query(sql, params);
      return { rows: res.rows.map(normalizeRow), rowCount: res.rowCount ?? 0 };
    },
    async one(sql, params = []) {
      const res = await client.query(sql, params);
      return res.rows[0] ? normalizeRow(res.rows[0]) : undefined;
    },
    async all(sql, params = []) {
      const res = await client.query(sql, params);
      return res.rows.map(normalizeRow);
    },
    async run(sql, params = []) {
      const res = await client.query(sql, params);
      return { rowCount: res.rowCount ?? 0 };
    },
  };
}

function convertPgToSqlite(sql, params = []) {
  const expanded = [];
  const converted = sql
    .replace(/\s+FOR\s+UPDATE(?:\s+OF\s+[a-z0-9_.,\s]+)?$/i, '')
    .replace(/::[a-z0-9_[\]]+/gi, '')
    .replace(/\bILIKE\b/gi, 'LIKE')
    .replace(/\$(\d+)/g, (_, idx) => {
      const val = params[Number(idx) - 1];
      expanded.push(val instanceof Date ? val.getTime() : val);
      return '?';
    });
  return { sql: converted, params: expanded };
}

function wrapSqliteClient(conn) {
  return {
    dialect: 'sqlite',
    async query(sql, params = []) {
      const q = convertPgToSqlite(sql, params);
      const rows = conn.prepare(q.sql).all(...q.params);
      return { rows, rowCount: rows.length };
    },
    async one(sql, params = []) {
      const q = convertPgToSqlite(sql, params);
      return conn.prepare(q.sql).get(...q.params);
    },
    async all(sql, params = []) {
      const q = convertPgToSqlite(sql, params);
      return conn.prepare(q.sql).all(...q.params);
    },
    async run(sql, params = []) {
      const q = convertPgToSqlite(sql, params);
      const info = conn.prepare(q.sql).run(...q.params);
      return { rowCount: Number(info.changes ?? 0) };
    },
  };
}

function resolveSsl(connectionString) {
  if (process.env.DATABASE_SSL_CA) {
    return { ca: readFileSync(process.env.DATABASE_SSL_CA, 'utf8'), rejectUnauthorized: true };
  }
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get('sslmode');
    if (mode === 'disable') return false;
    if (['localhost', '127.0.0.1', '::1'].includes(url.hostname) && mode !== 'require') return false;
  } catch {
    // Let pg report malformed URLs on connect
  }
  return { rejectUnauthorized: false };
}

export function openDb(connectionString, { max = process.env.VERCEL ? 1 : 10, schema } = {}) {
  if (!connectionString) {
    throw new Error('DATABASE_URL is required. Copy .env.example to .env and paste your Supabase Postgres connection string.');
  }
  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: resolveSsl(connectionString),
    ...(schema ? { options: `-c search_path=${schema},public` } : {}),
  });

  return {
    ...wrapPgClient(pool),
    pool,
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(wrapPgClient(client));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

export async function openSqlite(file = 'data/cards.db') {
  const { DatabaseSync } = await import('node:sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const conn = new DatabaseSync(file);
  const client = wrapSqliteClient(conn);
  let queue = Promise.resolve();

  return {
    ...client,
    async exec(sql) {
      conn.exec(sql);
    },
    tx(fn) {
      const run = async () => {
        conn.exec('BEGIN IMMEDIATE');
        try {
          const out = await fn(client);
          conn.exec('COMMIT');
          return out;
        } catch (e) {
          try { conn.exec('ROLLBACK'); } catch {}
          throw e;
        }
      };
      const next = queue.then(run, run);
      queue = next.catch(() => {});
      return next;
    },
    async close() {
      conn.close();
    },
  };
}

export async function ensureSchema(db, { schema } = {}) {
  if (db.dialect === 'sqlite') {
    await db.exec(SQLITE_SCHEMA);
    // Migrate existing SQLite DBs created before referrals were added.
    const cols = await db.all('PRAGMA table_info(users)');
    if (!cols.some((c) => c.name === 'referred_by')) {
      await db.exec('ALTER TABLE users ADD COLUMN referred_by TEXT REFERENCES users(id)');
      await db.exec('CREATE INDEX IF NOT EXISTS ix_users_referred_by ON users(referred_by) WHERE referred_by IS NOT NULL');
    }
    return;
  }
  const files = ['0001_initial_gaming_card_schema.sql', '0002_add_referrals.sql'];
  for (const f of files) {
    let sql = await readFile(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8');
    if (schema) {
      if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid schema name');
      sql = sql.replaceAll('public.', `${schema}.`);
    }
    await db.exec(sql);
  }
}

export const tx = (db, fn) => db.tx(fn);
