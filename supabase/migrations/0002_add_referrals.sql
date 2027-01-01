ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS referred_by uuid REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS ix_users_referred_by
  ON public.users(referred_by)
  WHERE referred_by IS NOT NULL;
