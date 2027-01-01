# Gaming Card - digital membership cards for a gaming cafe

Admin registers players, each player activates a card once, points expire after 50 days.
Backed by **Supabase Postgres** via `pg` (`DATABASE_URL`).

## Setup & Run

Requires Node.js 22.13+ (tested on Node 24).

1. Install dependencies:

       npm install

2. Copy `.env.example` to `.env` and set `DATABASE_URL` to your Supabase Postgres **Session pooler** connection string (IPv4-compatible):
   - Open your project `gaming-card` (`oxvzvbhvrpgzwwdrggqz`) in the [Supabase Dashboard](https://supabase.com/dashboard/project/oxvzvbhvrpgzwwdrggqz?showConnect=true&method=session)
   - Click **Connect** -> **Session pooler**
   - Replace `[YOUR-DATABASE-PASSWORD]` with your database password (if you don't have it, click **Reset database password**).

3. Verify syntax and run tests:

       npm run build
       npm test

   To run the full Postgres integration test suite against an isolated temporary schema (automatically dropped afterward):

       # Windows PowerShell
       $env:TEST_DATABASE_URL="postgresql://..."; npm test

4. Start the server:

       npm start          # http://localhost:3000

   If `DATABASE_URL` is not set, the server automatically falls back to local SQLite (`data/cards.db`) so you can run and test immediately. Adding `DATABASE_URL` to `.env` switches it to Supabase Postgres.

The first start creates the initial admin account and prints the email and password (unless `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set in `.env`). Staff sign in at `/#/admin`.

## Daily use
1. Register user: name, mobile, email.
2. Send the Card ID and one-time code (WhatsApp button or copy).
3. Player opens the link and taps Activate. The device stays signed in.
4. New phone, logged out or code expired: All users > New code.

## Database & Security
- Schema migration lives in `supabase/migrations/0001_initial_gaming_card_schema.sql`.
- Row Level Security (RLS) is enabled on all tables with privileges revoked from `anon` and `authenticated`, so the public Supabase Data API cannot read or write any data. Only this Node.js server connects via `DATABASE_URL`.
- Never commit `.env` (already in `.gitignore`).

## Going live
- Host on a server or VPS behind HTTPS (Caddy or Nginx).
- Set `COOKIE_SECURE=1`. Behind a single reverse proxy also set `TRUST_PROXY=1`.
- Set `DATABASE_SSL_CA` to the Supabase root CA certificate path to enforce `verify-full` TLS.
- Open the admin panel using the public address, so activation links point to it.
