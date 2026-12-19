-- Drop redundant demographic columns from leads, admissions, and students
-- now that public.contacts is the canonical source of truth.
-- Safe to run after deploying the updated application services.

ALTER TABLE public.leads
  DROP COLUMN IF EXISTS dob,
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS education,
  DROP COLUMN IF EXISTS experience_years;

ALTER TABLE public.admissions
  DROP COLUMN IF EXISTS dob,
  DROP COLUMN IF EXISTS gender,
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS city,
  DROP COLUMN IF EXISTS state,
  DROP COLUMN IF EXISTS education,
  DROP COLUMN IF EXISTS experience_years,
  DROP COLUMN IF EXISTS current_employment_status;

ALTER TABLE public.students
  DROP COLUMN IF EXISTS address,
  DROP COLUMN IF EXISTS state;
