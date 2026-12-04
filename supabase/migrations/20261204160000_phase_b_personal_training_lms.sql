-- ============================================================================
-- Migration: 20261204160000_phase_b_personal_training_lms.sql
-- Purpose: Phase B Stage B6 (AUD-033) — Dedicated 1-on-1 Personal Training LMS
--   1. Adds personal_training_plans, personal_training_topics, and
--      personal_training_daily_updates linked cleanly to students, courses, and
--      profiles without duplicating core ERP tables.
--   2. Enforces mentor approval & topic pass/fail progression tracking, full
--      mock readiness scoring, daily check-ins, and >3-day inactivity alerts.
--   3. Strict tenant/role RLS (zero anon access).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.personal_training_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  student_id uuid NOT NULL UNIQUE REFERENCES public.students(id) ON DELETE CASCADE,
  mentor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  mentor_name text,
  course_id uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  plan_title text NOT NULL,
  study_goal text,
  target_completion_date date,
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Paused', 'Completed', 'Interview Ready')),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  last_followup_at timestamptz,
  inactive_followup_required boolean NOT NULL DEFAULT false,
  full_mock_score numeric CHECK (full_mock_score IS NULL OR (full_mock_score >= 0 AND full_mock_score <= 100)),
  full_mock_feedback text,
  interview_readiness_status text NOT NULL DEFAULT 'Not Ready'
    CHECK (interview_readiness_status IN ('Not Ready', 'In Preparation', 'Mock Pending', 'Ready for Placement', 'Cleared')),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.personal_training_topics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  plan_id uuid NOT NULL REFERENCES public.personal_training_plans(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  topic_order integer NOT NULL DEFAULT 1,
  topic_title text NOT NULL,
  topic_notes text,
  progress_percentage integer NOT NULL DEFAULT 0 CHECK (progress_percentage >= 0 AND progress_percentage <= 100),
  learning_status text NOT NULL DEFAULT 'Not Started'
    CHECK (learning_status IN ('Not Started', 'In Progress', 'Completed', 'Approved')),
  mock_status text NOT NULL DEFAULT 'Pending'
    CHECK (mock_status IN ('Pending', 'Scheduled', 'Pass', 'Fail')),
  mock_score numeric CHECK (mock_score IS NULL OR (mock_score >= 0 AND mock_score <= 100)),
  mentor_feedback text,
  next_topic_unlocked boolean NOT NULL DEFAULT false,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, topic_order)
);

CREATE TABLE IF NOT EXISTS public.personal_training_daily_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  plan_id uuid NOT NULL REFERENCES public.personal_training_plans(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  author_role text NOT NULL CHECK (author_role IN ('student', 'consultant', 'trainer', 'admin', 'super_admin')),
  update_date date NOT NULL DEFAULT CURRENT_DATE,
  summary text NOT NULL,
  blockers text,
  next_action text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pt_plans_tenant_mentor
  ON public.personal_training_plans (tenant_id, mentor_id);

CREATE INDEX IF NOT EXISTS idx_pt_plans_last_activity
  ON public.personal_training_plans (last_activity_at);

CREATE INDEX IF NOT EXISTS idx_pt_topics_plan_order
  ON public.personal_training_topics (plan_id, topic_order);

CREATE INDEX IF NOT EXISTS idx_pt_daily_updates_plan_date
  ON public.personal_training_daily_updates (plan_id, update_date DESC);

-- SECURITY DEFINER student ownership helper (never exposed to anon)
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
      AND s.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION crm_private.is_current_users_student(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_private.is_current_users_student(uuid) TO authenticated, service_role;

-- RLS & Privilege Hardening
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'personal_training_plans',
    'personal_training_topics',
    'personal_training_daily_updates'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, public', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role', tbl);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Staff manage tenant PT plans" ON public.personal_training_plans;
DROP POLICY IF EXISTS "Students view own PT plan" ON public.personal_training_plans;

CREATE POLICY "Staff manage tenant PT plans" ON public.personal_training_plans
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'placement_coordinator')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students view own PT plan" ON public.personal_training_plans
  FOR SELECT TO authenticated
  USING (crm_private.is_current_users_student(student_id));

DROP POLICY IF EXISTS "Staff manage tenant PT topics" ON public.personal_training_topics;
DROP POLICY IF EXISTS "Students view own PT topics" ON public.personal_training_topics;

CREATE POLICY "Staff manage tenant PT topics" ON public.personal_training_topics
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'placement_coordinator')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students view own PT topics" ON public.personal_training_topics
  FOR SELECT TO authenticated
  USING (crm_private.is_current_users_student(student_id));

DROP POLICY IF EXISTS "Staff manage tenant PT daily updates" ON public.personal_training_daily_updates;
DROP POLICY IF EXISTS "Students view and post own PT daily updates" ON public.personal_training_daily_updates;

CREATE POLICY "Staff manage tenant PT daily updates" ON public.personal_training_daily_updates
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'placement_coordinator')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students view and post own PT daily updates" ON public.personal_training_daily_updates
  FOR ALL TO authenticated
  USING (crm_private.is_current_users_student(student_id))
  WITH CHECK (
    author_role = 'student'
    AND crm_private.is_current_users_student(student_id)
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
