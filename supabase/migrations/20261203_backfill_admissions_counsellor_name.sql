-- Backfill missing counsellor_name on public.admissions ONLY where counsellor_id
-- already references a valid profile and counsellor_name is NULL or blank.
-- Preserves all existing records and never overwrites valid counsellor_name values.
UPDATE public.admissions AS a
SET counsellor_name = p.full_name
FROM public.profiles AS p
WHERE a.counsellor_id = p.id
  AND (a.counsellor_name IS NULL OR BTRIM(a.counsellor_name) = '')
  AND p.full_name IS NOT NULL
  AND BTRIM(p.full_name) <> '';
