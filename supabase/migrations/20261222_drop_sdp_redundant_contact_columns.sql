-- Priority 1 Contact Normalization:
-- Backfill any non-empty demographic/contact values from public.student_dashboard_profiles
-- into public.contacts (filling only NULL/blank fields), then drop the 18 redundant columns
-- from public.student_dashboard_profiles.
--
-- IMPORTANT: Deploy the updated application code BEFORE running this migration in Supabase.

-- 0. Safety guard: abort if any student with a dashboard profile lacks a linked contacts row
DO $$
DECLARE
  unlinked_cnt BIGINT;
BEGIN
  SELECT COUNT(*) INTO unlinked_cnt
  FROM public.student_dashboard_profiles dp
  JOIN public.students s ON s.id = dp.student_id
  WHERE s.contact_id IS NULL;

  IF unlinked_cnt > 0 THEN
    RAISE EXCEPTION 'Aborting: % student_dashboard_profiles row(s) belong to students without contact_id. Link/backfill public.contacts first.', unlinked_cnt;
  END IF;
END $$;

-- 1. Safe backfill into public.contacts for linked students
UPDATE public.contacts c
SET
  dob = COALESCE(c.dob, dp.dob),
  gender = COALESCE(NULLIF(BTRIM(c.gender), ''), NULLIF(BTRIM(dp.gender), '')),
  email = COALESCE(NULLIF(BTRIM(c.email), ''), NULLIF(BTRIM(dp.email), '')),
  phone = COALESCE(NULLIF(BTRIM(c.phone), ''), NULLIF(BTRIM(dp.mobile_number), '')),
  alternate_phone = COALESCE(NULLIF(BTRIM(c.alternate_phone), ''), NULLIF(BTRIM(dp.alternate_mobile_number), '')),
  whatsapp_number = COALESCE(NULLIF(BTRIM(c.whatsapp_number), ''), NULLIF(BTRIM(dp.whatsapp_number), '')),
  current_address = COALESCE(NULLIF(BTRIM(c.current_address), ''), NULLIF(BTRIM(dp.current_address), '')),
  current_city = COALESCE(NULLIF(BTRIM(c.current_city), ''), NULLIF(BTRIM(dp.current_city), '')),
  state = COALESCE(NULLIF(BTRIM(c.state), ''), NULLIF(BTRIM(dp.state), '')),
  native_place = COALESCE(NULLIF(BTRIM(c.native_place), ''), NULLIF(BTRIM(dp.native_place), '')),
  highest_qualification = COALESCE(NULLIF(BTRIM(c.highest_qualification), ''), NULLIF(BTRIM(dp.highest_qualification), '')),
  year_of_passing = COALESCE(NULLIF(BTRIM(c.year_of_passing), ''), NULLIF(BTRIM(dp.year_of_passing), '')),
  percentage_or_cgpa = COALESCE(NULLIF(BTRIM(c.percentage_or_cgpa), ''), NULLIF(BTRIM(dp.percentage_or_cgpa), '')),
  current_employment_status = COALESCE(NULLIF(BTRIM(c.current_employment_status), ''), NULLIF(BTRIM(dp.current_employment_status), '')),
  total_work_experience = COALESCE(NULLIF(BTRIM(c.total_work_experience), ''), NULLIF(BTRIM(dp.total_work_experience), '')),
  current_or_last_company = COALESCE(NULLIF(BTRIM(c.current_or_last_company), ''), NULLIF(BTRIM(dp.current_or_last_company), '')),
  domain_experience = COALESCE(NULLIF(BTRIM(c.domain_experience), ''), NULLIF(BTRIM(dp.domain_experience), '')),
  career_gap_duration = COALESCE(NULLIF(BTRIM(c.career_gap_duration), ''), NULLIF(BTRIM(dp.career_gap_duration), '')),
  updated_at = GREATEST(c.updated_at, COALESCE(dp.updated_at, c.updated_at))
FROM public.students s
JOIN public.student_dashboard_profiles dp ON dp.student_id = s.id
WHERE s.contact_id = c.id;

-- 2. Drop the 18 redundant contact/demographic columns from student_dashboard_profiles
ALTER TABLE public.student_dashboard_profiles
  DROP COLUMN IF EXISTS dob,
  DROP COLUMN IF EXISTS gender,
  DROP COLUMN IF EXISTS email,
  DROP COLUMN IF EXISTS mobile_number,
  DROP COLUMN IF EXISTS alternate_mobile_number,
  DROP COLUMN IF EXISTS whatsapp_number,
  DROP COLUMN IF EXISTS current_address,
  DROP COLUMN IF EXISTS current_city,
  DROP COLUMN IF EXISTS state,
  DROP COLUMN IF EXISTS native_place,
  DROP COLUMN IF EXISTS highest_qualification,
  DROP COLUMN IF EXISTS year_of_passing,
  DROP COLUMN IF EXISTS percentage_or_cgpa,
  DROP COLUMN IF EXISTS current_employment_status,
  DROP COLUMN IF EXISTS total_work_experience,
  DROP COLUMN IF EXISTS current_or_last_company,
  DROP COLUMN IF EXISTS domain_experience,
  DROP COLUMN IF EXISTS career_gap_duration;

NOTIFY pgrst, 'reload schema';
