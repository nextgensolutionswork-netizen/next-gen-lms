-- ============================================================================
-- Migration: 20261204152000_phase_b_placement_persistence_and_rls.sql
-- Purpose: Phase B Stage B3 (AUD-011) — Placement DB Permissions & Persistence
--   1. Resolves "permission denied for function get_current_user_role" by
--      granting USAGE on schema crm_private and EXECUTE on active-verified
--      helper functions strictly to authenticated and service_role (never anon).
--   2. Adds complete persistent columns on placement_profiles, job_applications,
--      job_openings, and placement_enrollment_status_histories for interviews,
--      offers, placement readiness, officer notes, and tenant/institute scope.
--   3. Preserves hardened RLS policies from 20261204120000 (no jwt()->>'role').
-- ============================================================================

BEGIN;

-- 1. Fix schema/function EXECUTE grants so authenticated RLS evaluation works cleanly
GRANT USAGE ON SCHEMA crm_private TO authenticated, service_role;
REVOKE USAGE ON SCHEMA crm_private FROM anon;

REVOKE ALL ON FUNCTION crm_private.get_current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION crm_private.get_current_user_tenant_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION crm_private.has_institute_access(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION crm_private.get_current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION crm_private.get_current_user_tenant_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION crm_private.has_institute_access(text) TO authenticated, service_role;

-- 2. Complete schema columns for placement persistence
ALTER TABLE public.placement_profiles
  ADD COLUMN IF NOT EXISTS resume_status text DEFAULT 'Not Uploaded',
  ADD COLUMN IF NOT EXISTS mock_interview_status text DEFAULT 'Not Scheduled',
  ADD COLUMN IF NOT EXISTS interview_date timestamptz,
  ADD COLUMN IF NOT EXISTS technical_interview_score numeric,
  ADD COLUMN IF NOT EXISTS hr_interview_score numeric,
  ADD COLUMN IF NOT EXISTS experience_years numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS preferred_location text,
  ADD COLUMN IF NOT EXISTS expected_salary_lpa numeric,
  ADD COLUMN IF NOT EXISTS placement_status text DEFAULT 'Not Started',
  ADD COLUMN IF NOT EXISTS placed_company text,
  ADD COLUMN IF NOT EXISTS placed_package_lpa numeric,
  ADD COLUMN IF NOT EXISTS placed_date date,
  ADD COLUMN IF NOT EXISTS offer_letter_url text,
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text;

CREATE UNIQUE INDEX IF NOT EXISTS ux_placement_profiles_student_id
  ON public.placement_profiles (student_id);

ALTER TABLE public.job_openings
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text;

ALTER TABLE public.job_applications
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS withdrawal_reason text,
  ADD COLUMN IF NOT EXISTS interview_date timestamptz,
  ADD COLUMN IF NOT EXISTS interview_round text,
  ADD COLUMN IF NOT EXISTS interview_result text,
  ADD COLUMN IF NOT EXISTS interview_feedback text,
  ADD COLUMN IF NOT EXISTS offer_company text,
  ADD COLUMN IF NOT EXISTS offer_package_lpa numeric;

ALTER TABLE public.placement_enrollment_status_histories
  ADD COLUMN IF NOT EXISTS changed_by_role text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS changed_at timestamptz DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS ux_job_applications_active_job_student
  ON public.job_applications (job_id, student_id)
  WHERE status <> 'Withdrawn';

-- 4. Ensure table-level grants for authenticated (RLS enforces row isolation) and zero anon access
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'placement_profiles',
    'placement_enrollments',
    'placement_eligibility_settings',
    'placement_enrollment_status_histories',
    'job_openings',
    'job_applications'
  ]
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, public', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated, service_role', t);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
