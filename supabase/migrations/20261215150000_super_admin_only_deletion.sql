-- ============================================================================
-- Migration: 20261215150000_super_admin_only_deletion.sql
-- Purpose:   Global Super Admin Only Deletion — Database Security Layer
--            1. Restrictive FOR DELETE RLS policies on all eligible tables
--            2. Immutable retention triggers on audit_logs & financial ledgers
--            3. Revoke TRUNCATE across all business tables
--            4. Role-escalation guard trigger on public.profiles
--            5. Transactional execute_super_admin_delete() RPC with audit log
-- ============================================================================

BEGIN;

-- Ensure crm_private schema and trusted role lookup exist
CREATE SCHEMA IF NOT EXISTS crm_private;

CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active IS TRUE;
$$;

REVOKE ALL ON FUNCTION crm_private.get_current_user_role() FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA crm_private TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION crm_private.get_current_user_role() TO authenticated, service_role;

-- ============================================================================
-- 1. Role Escalation Protection on public.profiles
-- ============================================================================
CREATE OR REPLACE FUNCTION crm_private.prevent_non_super_admin_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role text;
BEGIN
  -- Allow pure service_role / migration sessions where auth.uid() is NULL
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.role INTO v_caller_role
  FROM public.profiles p
  WHERE p.id = auth.uid() AND p.is_active IS TRUE;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'super_admin' AND COALESCE(v_caller_role, '') <> 'super_admin' THEN
      RAISE EXCEPTION 'Forbidden: Only an active Super Admin can assign the super_admin role.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.role IS DISTINCT FROM OLD.role AND COALESCE(v_caller_role, '') <> 'super_admin' THEN
      RAISE EXCEPTION 'Forbidden: Only an active Super Admin can modify user roles.';
    END IF;
    IF NEW.role = 'super_admin' AND COALESCE(v_caller_role, '') <> 'super_admin' THEN
      RAISE EXCEPTION 'Forbidden: Role escalation to super_admin is denied.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_role_escalation
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION crm_private.prevent_non_super_admin_role_escalation();

-- ============================================================================
-- 2. Immutable Audit & Committed Financial Retention Protection
-- ============================================================================
CREATE OR REPLACE FUNCTION crm_private.block_protected_table_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Protected retention policy: Direct DELETE on %.% is prohibited. Use reversal/cancellation workflows where applicable.', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

DO $$
DECLARE
  v_protected_table text;
  v_protected_tables text[] := ARRAY[
    'audit_logs',
    'onboarding_audit_logs',
    'payment_email_logs',
    'payment_email_deliveries',
    'placement_enrollment_status_histories',
    'batch_transfer_audits',
    'payments',
    'receipts',
    'installments',
    'student_fee_accounts'
  ];
BEGIN
  FOREACH v_protected_table IN ARRAY v_protected_tables LOOP
    IF to_regclass('public.' || v_protected_table) IS NOT NULL THEN
      EXECUTE format('REVOKE DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated;', v_protected_table);
      EXECUTE format('DROP TRIGGER IF EXISTS trg_protect_delete_%I ON public.%I;', v_protected_table, v_protected_table);
      EXECUTE format(
        'CREATE TRIGGER trg_protect_delete_%I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION crm_private.block_protected_table_delete();',
        v_protected_table,
        v_protected_table
      );
      EXECUTE format('DROP POLICY IF EXISTS "restrict_delete_protected_%s" ON public.%I;', v_protected_table, v_protected_table);
      EXECUTE format(
        'CREATE POLICY "restrict_delete_protected_%s" ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (false);',
        v_protected_table,
        v_protected_table
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 3. Restrictive Super Admin-Only DELETE Policies & TRUNCATE Revocation
--    (Preserves all existing SELECT, INSERT, UPDATE policies!)
-- ============================================================================
DO $$
DECLARE
  v_table text;
  v_eligible_tables text[] := ARRAY[
    'leads',
    'lead_followups',
    'admissions',
    'students',
    'onboarding_cases',
    'module_mock_interviews',
    'mock_interview_slots',
    'student_dashboard_profiles',
    'courses',
    'course_modules',
    'lessons',
    'batches',
    'batch_students',
    'class_sessions',
    'attendance_records',
    'assignments',
    'assignment_submissions',
    'quizzes',
    'quiz_questions',
    'quiz_attempts',
    'lesson_progress',
    'sap_server_systems',
    'sap_server_allocations',
    'external_sap_servers',
    'sap_server_pricing_master',
    'vendors',
    'expenses',
    'expense_categories',
    'job_openings',
    'job_applications',
    'placement_profiles',
    'placement_enrollments',
    'placement_eligibility_settings',
    'student_doubts',
    'doubt_messages',
    'certificates',
    'profiles',
    'user_course_scopes',
    'crm_teams',
    'crm_team_members',
    'system_settings',
    'bank_account_presets',
    'notifications',
    'todos'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_eligible_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format('REVOKE TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated;', v_table);
      EXECUTE format('REVOKE DELETE ON public.%I FROM PUBLIC, anon;', v_table);
      EXECUTE format('DROP POLICY IF EXISTS "restrict_delete_to_super_admin_%s" ON public.%I;', v_table, v_table);
      EXECUTE format(
        'CREATE POLICY "restrict_delete_to_super_admin_%s" ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (crm_private.get_current_user_role() = ''super_admin'');',
        v_table,
        v_table
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 4. Transactional Super Admin Deletion + Audit Log RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.execute_super_admin_delete(
  p_module_name text,
  p_table_name text,
  p_record_ids uuid[],
  p_reason text,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_effective_actor_id uuid;
  v_actor_role text;
  v_actor_email text;
  v_allowed_tables text[] := ARRAY[
    'leads',
    'lead_followups',
    'admissions',
    'students',
    'onboarding_cases',
    'module_mock_interviews',
    'mock_interview_slots',
    'student_dashboard_profiles',
    'courses',
    'course_modules',
    'lessons',
    'batches',
    'batch_students',
    'class_sessions',
    'attendance_records',
    'assignments',
    'assignment_submissions',
    'quizzes',
    'quiz_questions',
    'quiz_attempts',
    'lesson_progress',
    'sap_server_systems',
    'sap_server_allocations',
    'external_sap_servers',
    'sap_server_pricing_master',
    'vendors',
    'expenses',
    'expense_categories',
    'job_openings',
    'job_applications',
    'placement_profiles',
    'placement_enrollments',
    'student_doubts',
    'doubt_messages',
    'certificates',
    'profiles',
    'user_course_scopes',
    'crm_teams',
    'crm_team_members',
    'system_settings',
    'bank_account_presets'
  ];
  v_snapshots jsonb;
  v_deleted_count integer := 0;
  v_mode text;
  v_now timestamptz := NOW();
BEGIN
  -- Resolve and verify Super Admin from database profiles (never trust client input)
  v_effective_actor_id := COALESCE(auth.uid(), p_actor_id);
  IF v_effective_actor_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Missing authenticated actor.';
  END IF;

  SELECT p.role, p.email INTO v_actor_role, v_actor_email
  FROM public.profiles p
  WHERE p.id = v_effective_actor_id
    AND p.is_active IS TRUE;

  IF COALESCE(v_actor_role, '') <> 'super_admin' THEN
    RAISE EXCEPTION 'Forbidden: Only an active Super Admin can permanently delete records.';
  END IF;

  IF p_table_name IS NULL OR NOT (p_table_name = ANY(v_allowed_tables)) THEN
    RAISE EXCEPTION 'Forbidden: Table "%" is not eligible for permanent deletion.', COALESCE(p_table_name, '');
  END IF;

  IF p_record_ids IS NULL OR array_length(p_record_ids, 1) IS NULL OR array_length(p_record_ids, 1) = 0 THEN
    RAISE EXCEPTION 'Bad Request: At least one record ID is required.';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'Bad Request: A deletion reason (minimum 3 characters) is mandatory.';
  END IF;

  -- Capture snapshots before deletion
  EXECUTE format(
    'SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.id = ANY($1)',
    p_table_name
  )
  INTO v_snapshots
  USING p_record_ids;

  -- Permanently delete matching rows
  EXECUTE format(
    'DELETE FROM public.%I WHERE id = ANY($1)',
    p_table_name
  )
  USING p_record_ids;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  IF v_deleted_count = 0 THEN
    RAISE EXCEPTION 'Not Found: No matching records found in "%" for deletion.', p_table_name;
  END IF;

  v_mode := CASE WHEN array_length(p_record_ids, 1) > 1 OR v_deleted_count > 1 THEN 'bulk' ELSE 'individual' END;

  -- Write immutable audit log in the same transaction
  INSERT INTO public.audit_logs (
    user_id,
    user_email,
    action,
    module,
    record_id,
    payload,
    created_at
  ) VALUES (
    v_effective_actor_id,
    v_actor_email,
    CASE WHEN v_mode = 'bulk' THEN 'BULK_PERMANENT_DELETE' ELSE 'PERMANENT_DELETE' END,
    COALESCE(NULLIF(trim(p_module_name), ''), upper(p_table_name)),
    p_record_ids[1]::text,
    jsonb_build_object(
      'table_name', p_table_name,
      'record_ids', to_jsonb(p_record_ids),
      'deleted_by', v_effective_actor_id,
      'deleted_by_email', v_actor_email,
      'user_role', v_actor_role,
      'reason', trim(p_reason),
      'deletion_reason', trim(p_reason),
      'deletion_timestamp', v_now,
      'deletion_mode', v_mode,
      'affected_count', v_deleted_count,
      'old_value', v_snapshots,
      'new_value', jsonb_build_object(
        'table_name', p_table_name,
        'record_ids', to_jsonb(p_record_ids),
        'deleted_by', v_effective_actor_id,
        'deleted_by_email', v_actor_email,
        'user_role', v_actor_role,
        'deletion_reason', trim(p_reason),
        'deletion_timestamp', v_now,
        'deletion_mode', v_mode,
        'affected_count', v_deleted_count
      )
    ),
    v_now
  );

  RETURN jsonb_build_object(
    'success', true,
    'table_name', p_table_name,
    'deletion_mode', v_mode,
    'affected_count', v_deleted_count,
    'deleted_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.execute_super_admin_delete(text, text, uuid[], text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.execute_super_admin_delete(text, text, uuid[], text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
