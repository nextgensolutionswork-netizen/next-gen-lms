-- Phase 3: Safe cleanup of unused 0-row tables.
-- Pre-flight guard aborts immediately if any target table contains rows.
-- Tables are dropped in child-before-parent order WITHOUT CASCADE so any
-- unexpected FK dependency from an active table will fail safely.

DO $$
DECLARE
  tbl TEXT;
  row_cnt BIGINT;
  target_tables TEXT[] := ARRAY[
    'assignment_submissions',
    'assignments',
    'quiz_attempts',
    'quiz_questions',
    'quizzes',
    'lesson_progress',
    'lessons',
    'attendance_records',
    'class_sessions',
    'batch_students',
    'batch_transfer_audits',
    'certificates',
    'bank_account_presets',
    'onboarding_activity_history',
    'onboarding_activities',
    'onboarding_audit_logs',
    'onboarding_notifications',
    'onboarding_scheduler_locks',
    'onboarding_scheduler_runs',
    'payment_workflow_events',
    'placement_enrollment_status_histories',
    'sap_payment_consumptions',
    'student_unique_sequences',
    'todos',
    '_backup_placement_enrollments_archive',
    '_backup_placement_histories_archive',
    '_backup_placement_settings_archive'
  ];
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('SELECT COUNT(*) FROM public.%I', tbl) INTO row_cnt;
      IF row_cnt > 0 THEN
        RAISE EXCEPTION 'Aborting Phase 3 cleanup: table public.% has % rows (expected 0).', tbl, row_cnt;
      END IF;
    END IF;
  END LOOP;
END $$;

DROP TABLE IF EXISTS public.assignment_submissions;
DROP TABLE IF EXISTS public.assignments;
DROP TABLE IF EXISTS public.quiz_attempts;
DROP TABLE IF EXISTS public.quiz_questions;
DROP TABLE IF EXISTS public.quizzes;
DROP TABLE IF EXISTS public.lesson_progress;
DROP TABLE IF EXISTS public.lessons;
DROP TABLE IF EXISTS public.attendance_records;
DROP TABLE IF EXISTS public.class_sessions;
DROP TABLE IF EXISTS public.batch_students;
DROP TABLE IF EXISTS public.batch_transfer_audits;
DROP TABLE IF EXISTS public.certificates;
DROP TABLE IF EXISTS public.bank_account_presets;
DROP TABLE IF EXISTS public.onboarding_activity_history;
DROP TABLE IF EXISTS public.onboarding_activities;
DROP TABLE IF EXISTS public.onboarding_audit_logs;
DROP TABLE IF EXISTS public.onboarding_notifications;
DROP TABLE IF EXISTS public.onboarding_scheduler_locks;
DROP TABLE IF EXISTS public.onboarding_scheduler_runs;
DROP TABLE IF EXISTS public.payment_workflow_events;
DROP TABLE IF EXISTS public.placement_enrollment_status_histories;
DROP TABLE IF EXISTS public.sap_payment_consumptions;
DROP TABLE IF EXISTS public.student_unique_sequences;
DROP TABLE IF EXISTS public.todos;
DROP TABLE IF EXISTS public._backup_placement_enrollments_archive;
DROP TABLE IF EXISTS public._backup_placement_histories_archive;
DROP TABLE IF EXISTS public._backup_placement_settings_archive;
