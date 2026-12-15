-- ============================================================================
-- Rollback Script: 20261215150000_super_admin_only_deletion_rollback.sql
-- Purpose: Reverts 20261215150000_super_admin_only_deletion.sql safely
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.execute_super_admin_delete(text, text, uuid[], text, uuid);

DROP TRIGGER IF EXISTS trg_prevent_role_escalation ON public.profiles;
DROP FUNCTION IF EXISTS crm_private.prevent_non_super_admin_role_escalation();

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
      EXECUTE format('DROP TRIGGER IF EXISTS trg_protect_delete_%I ON public.%I;', v_protected_table, v_protected_table);
      EXECUTE format('DROP POLICY IF EXISTS "restrict_delete_protected_%s" ON public.%I;', v_protected_table, v_protected_table);
    END IF;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS crm_private.block_protected_table_delete();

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
      EXECUTE format('DROP POLICY IF EXISTS "restrict_delete_to_super_admin_%s" ON public.%I;', v_table, v_table);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
