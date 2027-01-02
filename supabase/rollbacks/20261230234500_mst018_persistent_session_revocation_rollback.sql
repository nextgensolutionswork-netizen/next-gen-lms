-- Fail-closed rollback for MST-018 persistent session revocation.
-- Note: In live Supabase mode, removing public.revoked_auth_sessions causes
-- isAuthSessionRevokedPersistent() to fail closed (rejecting custom sessions)
-- rather than silently accepting revoked sessions.

DROP FUNCTION IF EXISTS public.cleanup_expired_revoked_auth_sessions();
DROP TABLE IF EXISTS public.revoked_auth_sessions;
