-- MST-018: Persistent, distributed server-side session revocation store.
-- Stores only non-reusable revocation keys (jti:<uuid> or sig:<sha256>), never raw
-- cookies or bearer tokens. Restricted strictly to service_role with RLS enabled.

CREATE TABLE IF NOT EXISTS public.revoked_auth_sessions (
  revocation_key text PRIMARY KEY,
  user_id text NULL,
  reason text NOT NULL DEFAULT 'logout',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_revoked_auth_sessions_expires_at
  ON public.revoked_auth_sessions (expires_at);

CREATE INDEX IF NOT EXISTS idx_revoked_auth_sessions_user_id
  ON public.revoked_auth_sessions (user_id)
  WHERE user_id IS NOT NULL;

ALTER TABLE public.revoked_auth_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.revoked_auth_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.revoked_auth_sessions TO service_role;

CREATE OR REPLACE FUNCTION public.cleanup_expired_revoked_auth_sessions()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_deleted bigint;
BEGIN
  DELETE FROM public.revoked_auth_sessions
  WHERE expires_at <= now();
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION public.cleanup_expired_revoked_auth_sessions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_revoked_auth_sessions() TO service_role;
