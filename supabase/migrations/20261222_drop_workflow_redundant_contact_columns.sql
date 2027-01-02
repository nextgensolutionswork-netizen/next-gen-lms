-- Priority 2 Contact Normalization (4 isolated workflow tables):
-- Backfill any non-empty contact/demographic values from:
--   1. public.student_doubts (student_name)
--   2. public.sap_server_allocations (student_name)
--   3. public.student_access_rejoin_cases (student_name, mobile_number)
--   4. public.placement_enrollments (student_name, email, mobile_number, whatsapp_number, highest_qualification, percentage_or_cgpa)
-- into public.contacts (filling only NULL/blank fields), then drop those 10 redundant columns.
--
-- IMPORTANT:
--   - Deploy the updated application code BEFORE running this migration in Supabase.
--   - This migration does NOT touch onboarding_cases, commit_fee_workflow, or commit_fee_payment_delta.

-- 0. Safety guard: abort if any row in these 4 tables links to a student without contact_id
DO $$
DECLARE
  unlinked_doubts BIGINT;
  unlinked_sap BIGINT;
  unlinked_rejoin BIGINT;
  unlinked_placement BIGINT;
BEGIN
  SELECT COUNT(*) INTO unlinked_doubts
  FROM public.student_doubts t
  JOIN public.students s ON s.id::text = t.student_id::text
  WHERE s.contact_id IS NULL;

  SELECT COUNT(*) INTO unlinked_sap
  FROM public.sap_server_allocations t
  JOIN public.students s ON s.id::text = t.student_id::text
  WHERE s.contact_id IS NULL;

  SELECT COUNT(*) INTO unlinked_rejoin
  FROM public.student_access_rejoin_cases t
  JOIN public.students s ON s.id::text = t.student_id::text
  WHERE s.contact_id IS NULL;

  SELECT COUNT(*) INTO unlinked_placement
  FROM public.placement_enrollments t
  JOIN public.students s ON s.id::text = t.student_id::text
  WHERE s.contact_id IS NULL;

  IF unlinked_doubts + unlinked_sap + unlinked_rejoin + unlinked_placement > 0 THEN
    RAISE EXCEPTION
      'Aborting: unlinked students (contact_id IS NULL) found (doubts=%, sap=%, rejoin=%, placement=%). Link/backfill public.contacts first.',
      unlinked_doubts, unlinked_sap, unlinked_rejoin, unlinked_placement;
  END IF;
END $$;

-- 1. Safe non-destructive backfill into public.contacts (only fills NULL/blank columns)
UPDATE public.contacts c
SET
  full_name = COALESCE(NULLIF(BTRIM(c.full_name), ''), NULLIF(BTRIM(pe.student_name), '')),
  email = COALESCE(NULLIF(BTRIM(c.email), ''), NULLIF(BTRIM(pe.email), '')),
  phone = COALESCE(NULLIF(BTRIM(c.phone), ''), NULLIF(BTRIM(pe.mobile_number), '')),
  whatsapp_number = COALESCE(NULLIF(BTRIM(c.whatsapp_number), ''), NULLIF(BTRIM(pe.whatsapp_number), '')),
  highest_qualification = COALESCE(NULLIF(BTRIM(c.highest_qualification), ''), NULLIF(BTRIM(pe.highest_qualification), '')),
  percentage_or_cgpa = COALESCE(NULLIF(BTRIM(c.percentage_or_cgpa), ''), NULLIF(BTRIM(pe.percentage_or_cgpa), '')),
  updated_at = GREATEST(c.updated_at, COALESCE(pe.updated_at, c.updated_at))
FROM public.students s
JOIN public.placement_enrollments pe ON pe.student_id::text = s.id::text
WHERE s.contact_id = c.id;

UPDATE public.contacts c
SET
  full_name = COALESCE(NULLIF(BTRIM(c.full_name), ''), NULLIF(BTRIM(rc.student_name), '')),
  phone = COALESCE(NULLIF(BTRIM(c.phone), ''), NULLIF(BTRIM(rc.mobile_number), '')),
  updated_at = GREATEST(c.updated_at, COALESCE(rc.updated_at, c.updated_at))
FROM public.students s
JOIN public.student_access_rejoin_cases rc ON rc.student_id::text = s.id::text
WHERE s.contact_id = c.id;

UPDATE public.contacts c
SET
  full_name = COALESCE(NULLIF(BTRIM(c.full_name), ''), NULLIF(BTRIM(sa.student_name), '')),
  updated_at = GREATEST(c.updated_at, COALESCE(sa.updated_at, c.updated_at))
FROM public.students s
JOIN public.sap_server_allocations sa ON sa.student_id::text = s.id::text
WHERE s.contact_id = c.id;

UPDATE public.contacts c
SET
  full_name = COALESCE(NULLIF(BTRIM(c.full_name), ''), NULLIF(BTRIM(sd.student_name), '')),
  updated_at = GREATEST(c.updated_at, COALESCE(sd.updated_at, c.updated_at))
FROM public.students s
JOIN public.student_doubts sd ON sd.student_id::text = s.id::text
WHERE s.contact_id = c.id;

-- 2. Drop the 10 redundant contact/demographic columns across the 4 workflow tables
ALTER TABLE public.student_doubts
  DROP COLUMN IF EXISTS student_name;

ALTER TABLE public.sap_server_allocations
  DROP COLUMN IF EXISTS student_name;

ALTER TABLE public.student_access_rejoin_cases
  DROP COLUMN IF EXISTS student_name,
  DROP COLUMN IF EXISTS mobile_number;

ALTER TABLE public.placement_enrollments
  DROP COLUMN IF EXISTS student_name,
  DROP COLUMN IF EXISTS email,
  DROP COLUMN IF EXISTS mobile_number,
  DROP COLUMN IF EXISTS whatsapp_number,
  DROP COLUMN IF EXISTS highest_qualification,
  DROP COLUMN IF EXISTS percentage_or_cgpa;

NOTIFY pgrst, 'reload schema';
