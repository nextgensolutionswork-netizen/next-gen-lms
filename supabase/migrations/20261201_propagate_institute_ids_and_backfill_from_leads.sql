-- Migration: Add institute_id/institute_name to student_fee_accounts & payments
-- and backfill missing institute metadata strictly from verified source leads.
-- NOTE: Do NOT apply to production until approved after review.

ALTER TABLE public.student_fee_accounts
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text;

-- 1. Backfill admissions strictly from their verified source lead (never fabricate defaults)
UPDATE public.admissions AS a
SET
  institute_id = l.institute_id,
  institute_name = COALESCE(a.institute_name, l.institute_name)
FROM public.leads AS l
WHERE a.lead_id = l.id
  AND a.institute_id IS NULL
  AND l.institute_id IS NOT NULL;

-- 2. Propagate verified admission institute to students
UPDATE public.students AS s
SET
  institute_id = a.institute_id,
  institute_name = COALESCE(s.institute_name, a.institute_name)
FROM public.admissions AS a
WHERE s.admission_id = a.id
  AND s.institute_id IS NULL
  AND a.institute_id IS NOT NULL;

-- 3. Propagate verified admission institute to student_fee_accounts
UPDATE public.student_fee_accounts AS sfa
SET
  institute_id = a.institute_id,
  institute_name = COALESCE(sfa.institute_name, a.institute_name)
FROM public.admissions AS a
WHERE sfa.admission_id = a.id
  AND sfa.institute_id IS NULL
  AND a.institute_id IS NOT NULL;

-- 4. Propagate verified fee_account institute to payments
UPDATE public.payments AS p
SET
  institute_id = sfa.institute_id,
  institute_name = COALESCE(p.institute_name, sfa.institute_name)
FROM public.student_fee_accounts AS sfa
WHERE p.fee_account_id = sfa.id
  AND p.institute_id IS NULL
  AND sfa.institute_id IS NOT NULL;

-- 5. Propagate verified admission institute to onboarding_cases
UPDATE public.onboarding_cases AS oc
SET
  institute_id = a.institute_id,
  institute_name = COALESCE(oc.institute_name, a.institute_name)
FROM public.admissions AS a
WHERE oc.admission_id = a.id
  AND oc.institute_id IS NULL
  AND a.institute_id IS NOT NULL;
