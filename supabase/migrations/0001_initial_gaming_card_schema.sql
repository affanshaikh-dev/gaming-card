CREATE TABLE IF NOT EXISTS public.admins (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY,
  full_name text NOT NULL,
  mobile_number text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  card_id text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  registered_by uuid NOT NULL REFERENCES public.admins(id),
  registered_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.cards (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id),
  activation_status text NOT NULL DEFAULT 'pending' CHECK (activation_status IN ('pending', 'claimed')),
  activated_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.activation_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id),
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.points_transactions (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.users(id),
  transaction_type text NOT NULL CHECK (transaction_type IN ('credit', 'debit', 'expiry')),
  points integer NOT NULL CHECK (points > 0),
  description text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.points_allocations (
  tx_id uuid NOT NULL REFERENCES public.points_transactions(id),
  credit_id uuid NOT NULL REFERENCES public.points_transactions(id),
  points integer NOT NULL CHECK (points > 0),
  PRIMARY KEY (tx_id, credit_id)
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('admin', 'user')),
  subject_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS public.settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id uuid NOT NULL REFERENCES public.admins(id),
  action text NOT NULL,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_users_registered_by ON public.users(registered_by);
CREATE INDEX IF NOT EXISTS ix_users_registered_at ON public.users(registered_at DESC);
CREATE INDEX IF NOT EXISTS ix_cards_expires_at ON public.cards(expires_at);
CREATE INDEX IF NOT EXISTS ix_tok_user ON public.activation_tokens(user_id);
CREATE INDEX IF NOT EXISTS ix_tok_active ON public.activation_tokens(user_id, expires_at) WHERE used_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_pt_user ON public.points_transactions(user_id);
CREATE INDEX IF NOT EXISTS ix_pt_credits_open ON public.points_transactions(user_id, expires_at) WHERE transaction_type = 'credit';
CREATE INDEX IF NOT EXISTS ix_alloc_credit ON public.points_allocations(credit_id);
CREATE INDEX IF NOT EXISTS ix_sessions_subject ON public.sessions(role, subject_id);
CREATE INDEX IF NOT EXISTS ix_audit_admin ON public.audit_log(admin_id);

ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.admins,
  public.users,
  public.cards,
  public.activation_tokens,
  public.points_transactions,
  public.points_allocations,
  public.sessions,
  public.settings,
  public.audit_log
FROM anon, authenticated;
