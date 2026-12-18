-- Migration: 20261218100000_student_revoke_rejoin_workflow.sql
-- Purpose: Student Revoke Access & Rejoining Management workflow (Sales -> Onboarding -> Sales)

-- 1. Extend students table with portal access status fields (additive, non-destructive)
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS portal_access_status TEXT NOT NULL DEFAULT 'Active'
    CHECK (portal_access_status IN ('Active', 'Revoked')),
  ADD COLUMN IF NOT EXISTS portal_access_revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS portal_access_revoked_by UUID,
  ADD COLUMN IF NOT EXISTS portal_access_restored_at TIMESTAMPTZ;

-- 2. Extend onboarding_cases to hide checklist from active view when removed for revoke without deleting history
ALTER TABLE public.onboarding_cases
  ADD COLUMN IF NOT EXISTS checklist_removed_for_revoke BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS checklist_removed_at TIMESTAMPTZ;

-- 3. Create student_access_rejoin_cases table
CREATE TABLE IF NOT EXISTS public.student_access_rejoin_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  institute_name TEXT,
  student_id TEXT NOT NULL,
  enrollment_id TEXT,
  admission_number TEXT,
  student_name TEXT NOT NULL,
  mobile_number TEXT,
  course_id TEXT,
  course_name TEXT,
  access_status TEXT NOT NULL DEFAULT 'Revoked' CHECK (access_status IN ('Active', 'Revoked')),
  revoked_by UUID NOT NULL,
  revoked_by_name TEXT,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  planned_rejoin_date DATE,
  revoke_note TEXT,
  checklist_removal_status TEXT NOT NULL DEFAULT 'Pending' CHECK (checklist_removal_status IN ('Pending', 'Completed')),
  checklist_removed_by UUID,
  checklist_removed_by_name TEXT,
  checklist_removed_at TIMESTAMPTZ,
  checklist_removal_mode TEXT CHECK (checklist_removal_mode IN ('removed_from_active', 'marked_cleared')),
  rejoin_case_status TEXT NOT NULL DEFAULT 'Pending Checklist Removal'
    CHECK (rejoin_case_status IN ('Pending Checklist Removal', 'Wants to Rejoin', 'Rejoined')),
  followup_status TEXT NOT NULL DEFAULT 'Pending Follow-up'
    CHECK (followup_status IN ('Pending Follow-up', 'Contacted', 'Rejoin Scheduled', 'Rejoining Confirmed')),
  next_followup_date DATE,
  rejoined_by UUID,
  rejoined_by_name TEXT,
  rejoined_at TIMESTAMPTZ,
  actual_rejoin_date DATE,
  rejoin_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prevent multiple active rejoining cases for the same student/enrollment
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_rejoin_case_student
  ON public.student_access_rejoin_cases (student_id)
  WHERE rejoin_case_status IN ('Pending Checklist Removal', 'Wants to Rejoin');

CREATE INDEX IF NOT EXISTS idx_rejoin_cases_status_tenant
  ON public.student_access_rejoin_cases (tenant_id, rejoin_case_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_rejoin_cases_student
  ON public.student_access_rejoin_cases (student_id, created_at DESC);

-- 4. Create student_rejoin_followups table
CREATE TABLE IF NOT EXISTS public.student_rejoin_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.student_access_rejoin_cases(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  sales_user_id UUID NOT NULL,
  sales_user_name TEXT,
  followup_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  followup_status TEXT NOT NULL
    CHECK (followup_status IN ('Pending Follow-up', 'Contacted', 'Rejoin Scheduled', 'Rejoining Confirmed')),
  notes TEXT,
  next_followup_date DATE,
  planned_rejoin_date DATE,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_rejoin_followup_idempotency
  ON public.student_rejoin_followups (case_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_rejoin_followups_case
  ON public.student_rejoin_followups (case_id, created_at DESC);

-- 5. Enable Row Level Security
ALTER TABLE public.student_access_rejoin_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_rejoin_followups ENABLE ROW LEVEL SECURITY;

-- Policies for student_access_rejoin_cases
DROP POLICY IF EXISTS "Authorized staff view rejoin cases" ON public.student_access_rejoin_cases;
CREATE POLICY "Authorized staff view rejoin cases"
  ON public.student_access_rejoin_cases
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'counsellor_lead', 'counsellor', 'onboarding_team')
  );

DROP POLICY IF EXISTS "Sales and super_admin insert rejoin cases" ON public.student_access_rejoin_cases;
CREATE POLICY "Sales and super_admin insert rejoin cases"
  ON public.student_access_rejoin_cases
  FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'counsellor_lead', 'counsellor')
  );

DROP POLICY IF EXISTS "Authorized staff update rejoin cases" ON public.student_access_rejoin_cases;
CREATE POLICY "Authorized staff update rejoin cases"
  ON public.student_access_rejoin_cases
  FOR UPDATE
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'counsellor_lead', 'counsellor', 'onboarding_team')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'counsellor_lead', 'counsellor', 'onboarding_team')
  );

-- Policies for student_rejoin_followups
DROP POLICY IF EXISTS "Sales and super_admin view rejoin followups" ON public.student_rejoin_followups;
CREATE POLICY "Sales and super_admin view rejoin followups"
  ON public.student_rejoin_followups
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'counsellor_lead', 'counsellor')
  );

DROP POLICY IF EXISTS "Sales and super_admin insert rejoin followups" ON public.student_rejoin_followups;
CREATE POLICY "Sales and super_admin insert rejoin followups"
  ON public.student_rejoin_followups
  FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'counsellor_lead', 'counsellor')
  );
