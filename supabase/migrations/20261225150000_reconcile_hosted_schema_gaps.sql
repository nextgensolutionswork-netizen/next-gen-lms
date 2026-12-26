-- Phase 8: Additive, Backward-Compatible Schema Reconciliation Migration
-- Target (after approval): ltxlvevhjnnwfpyoegzr ("one application") ONLY
-- NEVER execute against protected production project tgohtdzwehhjfahtgovq
--
-- Scope:
--   Adds the 34 verified missing columns across 7 existing public tables
--   so hosted schema matches lib/db/projections.ts and existing migrations.
--   Zero tables dropped, zero columns removed, zero RLS policies weakened,
--   zero default tenant_wide_access granted to ordinary staff.

BEGIN;

-- 1. public.profiles (2 missing columns; source: 20261203144500_harden_sap_entitlements_and_rls.sql)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS tenant_wide_access boolean NOT NULL DEFAULT false;

-- 2. public.students (3 missing columns; source: 20261103_student_enrollment_enhancements.sql)
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS student_unique_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS alternate_phone text,
  ADD COLUMN IF NOT EXISTS photo_url text;

CREATE INDEX IF NOT EXISTS idx_students_student_unique_id ON public.students (student_unique_id);
CREATE INDEX IF NOT EXISTS idx_students_alternate_phone ON public.students (alternate_phone);

-- 3. public.admissions (8 missing columns; source: 001_initial_schema.sql, 20261103_student_enrollment_enhancements.sql)
ALTER TABLE public.admissions
  ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS student_unique_id text,
  ADD COLUMN IF NOT EXISTS alternate_phone text,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS our_bank_name text,
  ADD COLUMN IF NOT EXISTS our_bank_account_name text,
  ADD COLUMN IF NOT EXISTS our_bank_account_id text,
  ADD COLUMN IF NOT EXISTS our_upi_details text;

CREATE INDEX IF NOT EXISTS idx_admissions_student_unique_id ON public.admissions (student_unique_id);
CREATE INDEX IF NOT EXISTS idx_admissions_lead_id ON public.admissions (lead_id);

-- 4. public.courses (1 missing column; source: lib/db/projections.ts, types/index.ts)
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS syllabus_url text;

-- 5. public.onboarding_cases (9 missing columns; source: lib/db/projections.ts, types/index.ts)
ALTER TABLE public.onboarding_cases
  ADD COLUMN IF NOT EXISTS lms_id text,
  ADD COLUMN IF NOT EXISTS training_type text,
  ADD COLUMN IF NOT EXISTS admission_date date,
  ADD COLUMN IF NOT EXISTS counsellor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS counsellor_name text,
  ADD COLUMN IF NOT EXISTS consultant_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS consultant_name text,
  ADD COLUMN IF NOT EXISTS sap_package text,
  ADD COLUMN IF NOT EXISTS completion_percentage integer NOT NULL DEFAULT 0;

-- 6. public.sap_server_allocations (6 missing columns; source: 20261203144500_harden_sap_entitlements_and_rls.sql)
ALTER TABLE public.sap_server_allocations
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text,
  ADD COLUMN IF NOT EXISTS provisioning_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS sap_provisioned_at timestamptz,
  ADD COLUMN IF NOT EXISTS provisioning_reference text;

ALTER TABLE public.sap_server_allocations
  DROP CONSTRAINT IF EXISTS sap_server_allocations_provisioning_status_check;

ALTER TABLE public.sap_server_allocations
  ADD CONSTRAINT sap_server_allocations_provisioning_status_check
  CHECK (provisioning_status IN ('pending', 'provisioned', 'failed'));

CREATE INDEX IF NOT EXISTS idx_sap_allocations_tenant_institute
  ON public.sap_server_allocations (tenant_id, institute_id);

-- 7. public.audit_logs (5 missing columns; source: 001_initial_schema.sql, lib/db/projections.ts)
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS user_name text,
  ADD COLUMN IF NOT EXISTS user_role text,
  ADD COLUMN IF NOT EXISTS old_value jsonb,
  ADD COLUMN IF NOT EXISTS new_value jsonb,
  ADD COLUMN IF NOT EXISTS details text;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

COMMIT;
