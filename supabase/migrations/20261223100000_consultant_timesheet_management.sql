-- Migration: 20261223100000_consultant_timesheet_management.sql
-- Purpose: Consultant Timesheet Management System (entries, daily submissions, active timers, audit logs)
-- Note: Additive, idempotent migration. Do NOT run against production without explicit authorization.

BEGIN;

-- 1. Daily Timesheet Submissions (created first so entries can reference submission_id)
CREATE TABLE IF NOT EXISTS public.consultant_timesheet_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  consultant_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reporting_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'APPROVED', 'RETURNED')),
  total_entries INTEGER NOT NULL DEFAULT 0 CHECK (total_entries >= 0),
  total_minutes INTEGER NOT NULL DEFAULT 0 CHECK (total_minutes >= 0),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by_name TEXT,
  return_reason TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cts_sub_consultant_date
  ON public.consultant_timesheet_submissions (consultant_user_id, reporting_date DESC);

CREATE INDEX IF NOT EXISTS idx_cts_sub_tenant_date
  ON public.consultant_timesheet_submissions (tenant_id, reporting_date DESC);

CREATE INDEX IF NOT EXISTS idx_cts_sub_status
  ON public.consultant_timesheet_submissions (status, reporting_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cts_sub_idempotency
  ON public.consultant_timesheet_submissions (tenant_id, consultant_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 2. Consultant Timesheet Entries (single authoritative source for all time tracking)
CREATE TABLE IF NOT EXISTS public.consultant_timesheet_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  consultant_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  consultant_name TEXT NOT NULL,
  activity_date DATE NOT NULL,
  activity_type TEXT NOT NULL CHECK (
    activity_type IN (
      'ONBOARDING',
      'STUDENT_TRACKING',
      'ERROR_SOLVING',
      'CONCEPTUAL_DOUBTS',
      'MOCK_INTERVIEWS',
      'RESUME_REVIEW',
      'OTHERS'
    )
  ),
  sub_activity TEXT,
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  student_name TEXT,
  course_id UUID REFERENCES public.courses(id) ON DELETE SET NULL,
  course_name TEXT,
  enrollment_id TEXT,
  ticket_id UUID REFERENCES public.student_doubts(id) ON DELETE SET NULL,
  ticket_number TEXT,
  is_ticket_linked BOOLEAN NOT NULL DEFAULT false,
  mock_interview_id UUID REFERENCES public.module_mock_interviews(id) ON DELETE SET NULL,
  onboarding_case_id UUID REFERENCES public.onboarding_cases(id) ON DELETE SET NULL,
  entry_method TEXT NOT NULL DEFAULT 'MANUAL' CHECK (entry_method IN ('MANUAL', 'TIMER')),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  start_time_ist TEXT,
  end_time_ist TEXT,
  crosses_midnight BOOLEAN NOT NULL DEFAULT false,
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  description TEXT NOT NULL DEFAULT '',
  work_status TEXT,
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SAVED', 'SUBMITTED', 'APPROVED', 'RETURNED')
  ),
  submission_id UUID REFERENCES public.consultant_timesheet_submissions(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by_name TEXT,
  returned_at TIMESTAMPTZ,
  returned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  return_reason TEXT,
  retroactive_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cte_consultant_date
  ON public.consultant_timesheet_entries (consultant_user_id, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_cte_tenant_date
  ON public.consultant_timesheet_entries (tenant_id, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_cte_activity_date
  ON public.consultant_timesheet_entries (activity_type, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_cte_student
  ON public.consultant_timesheet_entries (student_id)
  WHERE student_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cte_ticket
  ON public.consultant_timesheet_entries (ticket_id)
  WHERE ticket_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cte_status
  ON public.consultant_timesheet_entries (status, activity_date DESC);

CREATE INDEX IF NOT EXISTS idx_cte_submission
  ON public.consultant_timesheet_entries (submission_id)
  WHERE submission_id IS NOT NULL;

-- 3. Server-Authoritative Active Timers (at most 1 active timer per consultant)
CREATE TABLE IF NOT EXISTS public.consultant_timesheet_timers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  consultant_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  activity_date DATE NOT NULL,
  activity_type TEXT CHECK (
    activity_type IS NULL OR activity_type IN (
      'ONBOARDING',
      'STUDENT_TRACKING',
      'ERROR_SOLVING',
      'CONCEPTUAL_DOUBTS',
      'MOCK_INTERVIEWS',
      'RESUME_REVIEW',
      'OTHERS'
    )
  ),
  sub_activity TEXT,
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  course_id UUID REFERENCES public.courses(id) ON DELETE SET NULL,
  ticket_id UUID REFERENCES public.student_doubts(id) ON DELETE SET NULL,
  mock_interview_id UUID REFERENCES public.module_mock_interviews(id) ON DELETE SET NULL,
  onboarding_case_id UUID REFERENCES public.onboarding_cases(id) ON DELETE SET NULL,
  description TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ctt_one_active_timer_per_consultant
  ON public.consultant_timesheet_timers (consultant_user_id)
  WHERE is_active = true;

-- 4. Audit Logs for Timesheet Entries & Submissions
CREATE TABLE IF NOT EXISTS public.consultant_timesheet_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  timesheet_entry_id UUID REFERENCES public.consultant_timesheet_entries(id) ON DELETE SET NULL,
  submission_id UUID REFERENCES public.consultant_timesheet_submissions(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  old_values JSONB,
  new_values JSONB,
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT,
  actor_role TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ctal_entry
  ON public.consultant_timesheet_audit_logs (timesheet_entry_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ctal_tenant
  ON public.consultant_timesheet_audit_logs (tenant_id, created_at DESC);

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.consultant_timesheet_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultant_timesheet_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultant_timesheet_timers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultant_timesheet_audit_logs ENABLE ROW LEVEL SECURITY;

-- 6. RLS Policies: consultant_timesheet_entries
DROP POLICY IF EXISTS "Consultants view own timesheet entries" ON public.consultant_timesheet_entries;
CREATE POLICY "Consultants view own timesheet entries"
  ON public.consultant_timesheet_entries
  FOR SELECT
  TO authenticated
  USING (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
  );

DROP POLICY IF EXISTS "Consultants insert own timesheet entries" ON public.consultant_timesheet_entries;
CREATE POLICY "Consultants insert own timesheet entries"
  ON public.consultant_timesheet_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
    AND status IN ('DRAFT', 'SAVED')
  );

DROP POLICY IF EXISTS "Consultants update own editable timesheet entries" ON public.consultant_timesheet_entries;
CREATE POLICY "Consultants update own editable timesheet entries"
  ON public.consultant_timesheet_entries
  FOR UPDATE
  TO authenticated
  USING (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
    AND status IN ('DRAFT', 'SAVED', 'RETURNED')
  )
  WITH CHECK (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
    AND status IN ('DRAFT', 'SAVED', 'SUBMITTED')
  );

DROP POLICY IF EXISTS "Consultants delete own draft timesheet entries" ON public.consultant_timesheet_entries;
CREATE POLICY "Consultants delete own draft timesheet entries"
  ON public.consultant_timesheet_entries
  FOR DELETE
  TO authenticated
  USING (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
    AND status = 'DRAFT'
  );

DROP POLICY IF EXISTS "Management view and review tenant timesheet entries" ON public.consultant_timesheet_entries;
CREATE POLICY "Management view and review tenant timesheet entries"
  ON public.consultant_timesheet_entries
  FOR ALL
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

-- 7. RLS Policies: consultant_timesheet_submissions
DROP POLICY IF EXISTS "Consultants view own submissions" ON public.consultant_timesheet_submissions;
CREATE POLICY "Consultants view own submissions"
  ON public.consultant_timesheet_submissions
  FOR SELECT
  TO authenticated
  USING (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
  );

DROP POLICY IF EXISTS "Consultants create own submissions" ON public.consultant_timesheet_submissions;
CREATE POLICY "Consultants create own submissions"
  ON public.consultant_timesheet_submissions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
    AND status = 'SUBMITTED'
  );

DROP POLICY IF EXISTS "Management manage tenant submissions" ON public.consultant_timesheet_submissions;
CREATE POLICY "Management manage tenant submissions"
  ON public.consultant_timesheet_submissions
  FOR ALL
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

-- 8. RLS Policies: consultant_timesheet_timers
DROP POLICY IF EXISTS "Consultants manage own timers" ON public.consultant_timesheet_timers;
CREATE POLICY "Consultants manage own timers"
  ON public.consultant_timesheet_timers
  FOR ALL
  TO authenticated
  USING (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
  )
  WITH CHECK (
    consultant_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() = 'consultant'
  );

DROP POLICY IF EXISTS "Management view tenant timers" ON public.consultant_timesheet_timers;
CREATE POLICY "Management view tenant timers"
  ON public.consultant_timesheet_timers
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

-- 9. RLS Policies: consultant_timesheet_audit_logs
DROP POLICY IF EXISTS "Consultants view own timesheet audit logs" ON public.consultant_timesheet_audit_logs;
CREATE POLICY "Consultants view own timesheet audit logs"
  ON public.consultant_timesheet_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = 'consultant'
    AND EXISTS (
      SELECT 1 FROM public.consultant_timesheet_entries e
      WHERE e.id = timesheet_entry_id
        AND e.consultant_user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Management view all timesheet audit logs" ON public.consultant_timesheet_audit_logs;
CREATE POLICY "Management view all timesheet audit logs"
  ON public.consultant_timesheet_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

DROP POLICY IF EXISTS "Authenticated staff insert timesheet audit logs" ON public.consultant_timesheet_audit_logs;
CREATE POLICY "Authenticated staff insert timesheet audit logs"
  ON public.consultant_timesheet_audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    actor_user_id = (SELECT auth.uid())
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant')
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
