-- Phase 1 Super Admin Data Remediation Proposal (DEF-SA-010)
-- Backfills NULL institute_name / institute_id on admissions ONLY where a linked lead
-- has an authoritative non-null institute_name.
--
-- Manual Review Required (NOT auto-assigned):
--   ADM-2026-0189 (id: ca9763c0-8e91-46fe-8097-388cb2f13d2d) has lead_id IS NULL
--   and no authoritative institute reference. Confirm with operations before updating.
--
-- ROLLBACK SQL (for the 4 backfilled rows):
--   UPDATE public.admissions
--   SET institute_id = NULL, institute_name = NULL
--   WHERE id IN (
--     '4e47c899-011f-4dd4-8d06-538bae25947d',
--     '73828a0a-bf66-4867-b08d-eb9de3f5b7da',
--     '411892a7-da18-4d5e-8918-3ef774f8392c',
--     'c72c5a82-f5d0-431c-aad8-3c6aae506d5d'
--   );

BEGIN;

UPDATE public.admissions a
SET
  institute_id = COALESCE(a.institute_id, l.institute_id),
  institute_name = COALESCE(a.institute_name, l.institute_name)
FROM public.leads l
WHERE a.lead_id = l.id
  AND a.institute_name IS NULL
  AND l.institute_name IS NOT NULL;

COMMIT;
