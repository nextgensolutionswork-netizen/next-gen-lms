-- ============================================================================
-- Migration: 20261204154000_phase_b_quizzes_and_certificates.sql
-- Purpose: Phase B Stage B5 (AUD-030) — Quizzes & Certificates Persistence & RLS
--   1. Aligns quizzes, quiz_questions, quiz_attempts, and certificates columns
--      with application service & UI contracts (tenant/institute ownership,
--      marks/points, explanation, certificate_id, revocation metadata).
--   2. Prevents duplicate active certificates for the same (student_id, course_id).
--   3. Tightens RLS using verified crm_private helpers (zero anon table access).
-- ============================================================================

BEGIN;

-- 1. Extend quizzes schema cleanly
ALTER TABLE public.quizzes
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS course_name text,
  ADD COLUMN IF NOT EXISTS pass_percentage numeric NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS attempts_allowed integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS randomize_questions boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_answers_after boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Draft',
  ADD COLUMN IF NOT EXISTS questions_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 2. Extend quiz_questions schema cleanly
ALTER TABLE public.quiz_questions
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS points integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS explanation text,
  ADD COLUMN IF NOT EXISTS correct_option text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

ALTER TABLE public.quiz_questions
  ALTER COLUMN correct_option_index SET DEFAULT 0;

-- 3. Extend quiz_attempts schema cleanly
ALTER TABLE public.quiz_attempts
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS total_points numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS quiz_title text,
  ADD COLUMN IF NOT EXISTS student_name text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Completed',
  ADD COLUMN IF NOT EXISTS question_results jsonb DEFAULT '[]'::jsonb;

-- 4. Extend certificates schema cleanly & allow both canonical and descriptive grades
ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS certificate_id text,
  ADD COLUMN IF NOT EXISTS verification_url text,
  ADD COLUMN IF NOT EXISTS attendance_percentage numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS assignment_completion_rate numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exam_score_percentage numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Valid',
  ADD COLUMN IF NOT EXISTS revocation_reason text,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

UPDATE public.certificates
SET certificate_id = certificate_number
WHERE certificate_id IS NULL AND certificate_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_certificates_certificate_id
  ON public.certificates (certificate_id)
  WHERE certificate_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_certificates_active_student_course
  ON public.certificates (student_id, course_id)
  WHERE is_valid IS TRUE;

DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'certificates'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%grade%'
  LOOP
    EXECUTE format('ALTER TABLE public.certificates DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END $$;

ALTER TABLE public.certificates
  ADD CONSTRAINT certificates_grade_check
  CHECK (grade IN ('Distinction', 'First Class', 'Pass', 'A+ (Distinction)', 'A (First Class)'));

-- 5. Enable strict RLS & authenticated grants (zero direct anon table access)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['quizzes', 'quiz_questions', 'quiz_attempts', 'certificates']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = tbl) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, public', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role', tbl);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Tenant academic staff manage quizzes" ON public.quizzes;
DROP POLICY IF EXISTS "Students view published course quizzes" ON public.quizzes;

CREATE POLICY "Tenant academic staff manage quizzes" ON public.quizzes
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students view published course quizzes" ON public.quizzes
  FOR SELECT TO authenticated
  USING (
    (is_published IS TRUE OR status = 'Published')
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND course_id IN (
      SELECT s.course_id FROM public.students s WHERE s.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Tenant academic staff manage quiz questions" ON public.quiz_questions;
CREATE POLICY "Tenant academic staff manage quiz questions" ON public.quiz_questions
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

DROP POLICY IF EXISTS "Tenant staff view quiz attempts" ON public.quiz_attempts;
DROP POLICY IF EXISTS "Students manage own quiz attempts" ON public.quiz_attempts;

CREATE POLICY "Tenant staff view quiz attempts" ON public.quiz_attempts
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'counsellor_lead', 'placement_coordinator')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students manage own quiz attempts" ON public.quiz_attempts
  FOR ALL TO authenticated
  USING (
    student_id IN (SELECT s.id FROM public.students s WHERE s.user_id = (SELECT auth.uid()))
  )
  WITH CHECK (
    student_id IN (SELECT s.id FROM public.students s WHERE s.user_id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "Tenant staff manage certificates" ON public.certificates;
DROP POLICY IF EXISTS "Students view own certificates" ON public.certificates;

CREATE POLICY "Tenant staff manage certificates" ON public.certificates
  FOR ALL TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'counsellor_lead', 'placement_coordinator')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer', 'counsellor_lead')
    AND (crm_private.get_current_user_role() = 'super_admin' OR tenant_id = crm_private.get_current_user_tenant_id())
  );

CREATE POLICY "Students view own certificates" ON public.certificates
  FOR SELECT TO authenticated
  USING (
    student_id IN (SELECT s.id FROM public.students s WHERE s.user_id = (SELECT auth.uid()))
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
