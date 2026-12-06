-- Student Dashboard Profile & 10-Parameter Mock Interview Rubric
-- Safe, idempotent migration. Preserves all existing tables and flows.

-- 1. Student Dashboard Profiles (1:1 with students)
CREATE TABLE IF NOT EXISTS public.student_dashboard_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  student_id UUID NOT NULL UNIQUE REFERENCES public.students(id) ON DELETE CASCADE,

  -- Overview & Consultant-managed fields
  course_duration TEXT,
  consultant_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  consultant_name TEXT,
  support_time_slot TEXT CHECK (support_time_slot IS NULL OR support_time_slot IN ('6:00 AM', '9:00 AM', '2:00 PM')),
  shift_plan TEXT,
  current_topic TEXT,

  -- Personal Information (Student-editable)
  aadhar_full_name TEXT,
  dob DATE,
  gender TEXT CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other')),
  mobile_number TEXT,
  alternate_mobile_number TEXT,
  whatsapp_same_as_mobile BOOLEAN NOT NULL DEFAULT true,
  whatsapp_number TEXT,
  email TEXT,
  current_city TEXT,
  state TEXT,
  native_place TEXT,
  current_address TEXT,

  -- Education Qualification (Student-editable)
  highest_qualification TEXT,
  year_of_passing TEXT,
  percentage_or_cgpa TEXT,

  -- Professional Experience (Student-editable)
  current_employment_status TEXT,
  total_work_experience TEXT,
  current_or_last_company TEXT,
  domain_experience TEXT,
  career_gap_duration TEXT,

  -- Course Plan vs Actual (Consultant-managed)
  planned_start_date DATE,
  planned_end_date DATE,
  actual_start_date DATE,
  actual_end_date DATE,
  topic_schedule JSONB NOT NULL DEFAULT '[]'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sdp_student ON public.student_dashboard_profiles (student_id);
CREATE INDEX IF NOT EXISTS idx_sdp_tenant ON public.student_dashboard_profiles (tenant_id);

ALTER TABLE public.student_dashboard_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view student dashboard profiles" ON public.student_dashboard_profiles;
CREATE POLICY "Staff can view student dashboard profiles"
  ON public.student_dashboard_profiles
  FOR SELECT
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator', 'onboarding_team', 'support')
  );

DROP POLICY IF EXISTS "Staff can manage student dashboard profiles" ON public.student_dashboard_profiles;
CREATE POLICY "Staff can manage student dashboard profiles"
  ON public.student_dashboard_profiles
  FOR ALL
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  );

DROP POLICY IF EXISTS "Students can view own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can view own dashboard profile"
  ON public.student_dashboard_profiles
  FOR SELECT
  USING (
    crm_private.get_current_user_role() = 'student'
    AND student_id IN (SELECT id FROM public.students WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Students can update own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can update own dashboard profile"
  ON public.student_dashboard_profiles
  FOR UPDATE
  USING (
    crm_private.get_current_user_role() = 'student'
    AND student_id IN (SELECT id FROM public.students WHERE user_id = auth.uid())
  )
  WITH CHECK (
    crm_private.get_current_user_role() = 'student'
    AND student_id IN (SELECT id FROM public.students WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Students can insert own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can insert own dashboard profile"
  ON public.student_dashboard_profiles
  FOR INSERT
  WITH CHECK (
    crm_private.get_current_user_role() = 'student'
    AND student_id IN (SELECT id FROM public.students WHERE user_id = auth.uid())
  );

-- 2. Extend module_mock_interviews with 10-parameter rubric & topics
ALTER TABLE IF EXISTS public.module_mock_interviews
  ADD COLUMN IF NOT EXISTS topics TEXT,
  ADD COLUMN IF NOT EXISTS rubric_scores JSONB,
  ADD COLUMN IF NOT EXISTS total_score NUMERIC(5, 2);

