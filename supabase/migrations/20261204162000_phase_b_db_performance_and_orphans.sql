-- ============================================================================
-- Migration: 20261204162000_phase_b_db_performance_and_orphans.sql
-- Purpose: Phase B Stage B7 (AUD-031) — DB Hygiene, Indexing & RLS Initplan
--   1. Safely purges orphaned student_lms_access rows referencing deleted
--      or non-existent profiles/students.
--   2. Adds missing covering B-tree indexes across core FK & dashboard filters.
--   3. Optimizes crm_private helper functions & (select auth.uid()) initplans.
-- ============================================================================

BEGIN;

-- 1. Purge orphaned student_lms_access rows cleanly (defensive existence guard)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'student_lms_access'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'student_lms_access' AND column_name = 'user_id'
    ) THEN
      EXECUTE '
        DELETE FROM public.student_lms_access a
        WHERE a.user_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = a.user_id)
      ';
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'student_lms_access' AND column_name = 'student_id'
    ) THEN
      EXECUTE '
        DELETE FROM public.student_lms_access a
        WHERE a.student_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.students s WHERE s.id = a.student_id)
      ';
    END IF;
  END IF;
END $$;

-- 2. Missing covering B-tree indexes for tenant/institute/FK queries (column-guarded)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admissions' AND column_name = 'institute_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_admissions_tenant_institute_status ON public.admissions (tenant_id, institute_id, status)';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'admissions' AND column_name = 'lead_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_admissions_lead_id ON public.admissions (lead_id)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'batch_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_students_tenant_course_batch ON public.students (tenant_id, course_id, batch_id)';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'user_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_students_user_id ON public.students (user_id)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'verification_status') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_tenant_status ON public.payments (tenant_id, status, verification_status)';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'student_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_payments_student_id ON public.payments (student_id)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'counsellor_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_leads_tenant_stage_counsellor ON public.leads (tenant_id, stage, counsellor_id)';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'follow_up_date') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_leads_follow_up_date ON public.leads (follow_up_date)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sap_server_allocations' AND column_name = 'server_type') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_sap_alloc_tenant_student_type ON public.sap_server_allocations (tenant_id, student_id, server_type, status)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'created_at') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc ON public.audit_logs (created_at DESC)';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'user_id') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, is_read, created_at DESC)';
  END IF;
END $$;

-- 3. Initplan-safe (SELECT auth.uid()) helper optimization
CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active IS TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION crm_private.get_current_user_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(p.tenant_id, 'default')
  FROM public.profiles p
  WHERE p.id = (SELECT auth.uid())
    AND p.is_active IS TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION crm_private.is_current_users_student(target_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.students s
    WHERE s.id = target_student_id
      AND s.user_id = (SELECT auth.uid())
  );
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
