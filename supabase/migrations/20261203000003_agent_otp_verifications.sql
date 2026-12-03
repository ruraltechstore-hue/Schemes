-- Migration: Server-side Agent Email OTP Verification Store
-- Ensures strictly one OTP verification mechanism backed by PostgreSQL + Resend + Supabase Admin API.
-- Table is locked down with RLS (service_role only) so OTP hashes cannot be accessed from client code.

CREATE TABLE IF NOT EXISTS public.agent_otp_verifications (
  email text PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text,
  otp_hash text,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  resend_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_otp_verifications_user_id ON public.agent_otp_verifications(user_id);

ALTER TABLE public.agent_otp_verifications ENABLE ROW LEVEL SECURITY;

-- Revoke all public/anon/authenticated privileges; only service_role (Edge Functions) may read/write OTP records
REVOKE ALL ON public.agent_otp_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.agent_otp_verifications TO service_role;

NOTIFY pgrst, 'reload schema';
