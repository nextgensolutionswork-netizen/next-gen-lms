-- ==============================================================================
-- ROLLBACK FOR: 20261229130000_mst003_harden_profile_provisioning_trigger.sql
-- WARNING: Applying this rollback reintroduces MST-003 (CRITICAL privilege
--          escalation via untrusted raw_user_meta_data). Only use in an
--          isolated emergency rollback if trigger execution itself breaks, and
--          consider disabling the trigger instead of trusting user metadata.
-- ==============================================================================

-- Safer emergency alternative (keeps untrusted privilege escalation closed):
-- DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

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

  -- Fail-closed rollback: still defaults to student/default without trusting raw_user_meta_data
  v_role := COALESCE(NULLIF(TRIM(NEW.raw_app_meta_data->>'role'), ''), 'student');
  IF v_role NOT IN (
    'super_admin','admin','accountant','counsellor','counsellor_lead',
    'trainer','placement_coordinator','support','onboarding_team','student'
  ) THEN
    v_role := 'student';
  END IF;

  v_tenant := COALESCE(NULLIF(TRIM(NEW.raw_app_meta_data->>'tenant_id'), ''), 'default');
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), SPLIT_PART(NEW.email, '@', 1));

  INSERT INTO public.profiles (id, email, full_name, role, tenant_id, is_active, created_at, updated_at)
  VALUES (NEW.id, LOWER(NEW.email), v_full_name, v_role, v_tenant, true, NOW(), NOW())
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION crm_private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
