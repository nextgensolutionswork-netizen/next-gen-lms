-- ==============================================================================
-- NEXT-GEN ERP & LMS: MST-003 PRIVILEGED PROFILE PROVISIONING HARDENING
-- Migration: 20261229130000_mst003_harden_profile_provisioning_trigger.sql
-- Resolves: MST-003 (DB-AUTH-001, DB-AUTH-002)
-- Purpose: Ensure untrusted user-supplied raw_user_meta_data can NEVER set
--          public.profiles.role or public.profiles.tenant_id during signup.
--          Only server-controlled raw_app_meta_data (writable only by service
--          role / Admin API) is trusted; all other signups default strictly to
--          role = 'student' and tenant_id = 'default'.
-- Non-destructive: Does not alter or delete existing public.profiles rows.
-- ==============================================================================

CREATE OR REPLACE FUNCTION crm_private.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text;
  v_tenant text;
  v_full_name text;
BEGIN
  IF NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  -- MST-003: NEVER trust NEW.raw_user_meta_data for role or tenant_id.
  -- Only server-controlled NEW.raw_app_meta_data may specify role/tenant.
  v_role := COALESCE(
    NULLIF(TRIM(NEW.raw_app_meta_data->>'role'), ''),
    'student'
  );

  IF v_role NOT IN (
    'super_admin',
    'admin',
    'accountant',
    'counsellor',
    'counsellor_lead',
    'trainer',
    'placement_coordinator',
    'support',
    'onboarding_team',
    'student'
  ) THEN
    v_role := 'student';
  END IF;

  v_tenant := COALESCE(
    NULLIF(TRIM(NEW.raw_app_meta_data->>'tenant_id'), ''),
    'default'
  );

  -- Display name only: safe to read from user metadata with email fallback.
  v_full_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    SPLIT_PART(NEW.email, '@', 1)
  );

  INSERT INTO public.profiles (id, email, full_name, role, tenant_id, is_active, created_at, updated_at)
  VALUES (NEW.id, LOWER(NEW.email), v_full_name, v_role, v_tenant, true, NOW(), NOW())
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION crm_private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace cn ON cn.oid = c.relnamespace
    WHERE cn.nspname = 'auth'
      AND c.relname = 'users'
      AND t.tgname = 'on_auth_user_created'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION crm_private.handle_new_auth_user();
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
