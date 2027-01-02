-- OBS-MST030-02: Authoritative, persistent server-side mandatory password change flag.
-- Safe default `false` ensures existing authentic accounts are NOT locked out.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

-- Prevent client-role (anon/authenticated) self-clearing of must_change_password.
CREATE OR REPLACE FUNCTION public.guard_profile_must_change_password()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.must_change_password IS DISTINCT FROM OLD.must_change_password THEN
    IF current_setting('request.jwt.claim.role', true) IN ('anon', 'authenticated') THEN
      RAISE EXCEPTION 'Forbidden: must_change_password can only be modified by trusted server operations.'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_must_change_password ON public.profiles;
CREATE TRIGGER trg_guard_profile_must_change_password
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_must_change_password();
