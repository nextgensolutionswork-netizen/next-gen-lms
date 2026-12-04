-- Module-Wise Mock Interview Tracking & Consultant Role Support
-- Safe, idempotent migration. Does not disturb existing tables or flows.

-- 1. Safely update profiles.role CHECK constraint to include 'consultant'
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN (
    'super_admin',
    'admin',
    'accountant',
    'counsellor',
    'counsellor_lead',
    'trainer',
    'placement_coordinator',
    'support',
    'onboarding_team',
    'consultant',
    'student'
  ));

-- 2. Create module_mock_interviews table (full attempt history per student & module)
CREATE TABLE IF NOT EXISTS public.module_mock_interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  module_id UUID NOT NULL REFERENCES public.course_modules(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Scheduled', 'Cleared', 'Not Cleared', 'Absent')),
  score NUMERIC(5, 2) CHECK (score IS NULL OR (score >= 0 AND score <= 100)),
  remarks TEXT NOT NULL DEFAULT '',
  internal_notes TEXT,
  interview_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  evaluated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  evaluated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_module_mock_interview_attempt UNIQUE (student_id, module_id, attempt_number)
);

CREATE INDEX IF NOT EXISTS idx_mmi_student_module ON public.module_mock_interviews (student_id, module_id);
CREATE INDEX IF NOT EXISTS idx_mmi_batch_module ON public.module_mock_interviews (batch_id, module_id);
CREATE INDEX IF NOT EXISTS idx_mmi_course_module ON public.module_mock_interviews (course_id, module_id);
CREATE INDEX IF NOT EXISTS idx_mmi_status ON public.module_mock_interviews (status);
CREATE INDEX IF NOT EXISTS idx_mmi_tenant ON public.module_mock_interviews (tenant_id);

-- 3. Row Level Security
ALTER TABLE public.module_mock_interviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view module mock interviews" ON public.module_mock_interviews;
CREATE POLICY "Staff can view module mock interviews"
  ON public.module_mock_interviews
  FOR SELECT
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  );

DROP POLICY IF EXISTS "Staff can insert module mock interviews" ON public.module_mock_interviews;
CREATE POLICY "Staff can insert module mock interviews"
  ON public.module_mock_interviews
  FOR INSERT
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  );

DROP POLICY IF EXISTS "Staff can update module mock interviews" ON public.module_mock_interviews;
CREATE POLICY "Staff can update module mock interviews"
  ON public.module_mock_interviews
  FOR UPDATE
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator')
  );

DROP POLICY IF EXISTS "Admins can delete module mock interviews" ON public.module_mock_interviews;
CREATE POLICY "Admins can delete module mock interviews"
  ON public.module_mock_interviews
  FOR DELETE
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

DROP POLICY IF EXISTS "Students can view own module mock interviews" ON public.module_mock_interviews;
CREATE POLICY "Students can view own module mock interviews"
  ON public.module_mock_interviews
  FOR SELECT
  USING (
    crm_private.get_current_user_role() = 'student'
    AND student_id IN (
      SELECT id FROM public.students WHERE user_id = auth.uid()
    )
  );

