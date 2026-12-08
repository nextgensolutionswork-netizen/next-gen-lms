-- Idempotent, non-destructive migration to align public.leads with CRM lead payload.
-- Adds optional candidate profile columns (dob, address, education) used by
-- POST/PATCH /api/crm/leads, crm-service.ts, and lead-to-admission conversion.
-- Preserves all existing records, constraints, tenant isolation, and RLS policies.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS dob date,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS education text;

COMMENT ON COLUMN public.leads.dob IS 'Optional candidate date of birth.';
COMMENT ON COLUMN public.leads.address IS 'Optional candidate residential address.';
COMMENT ON COLUMN public.leads.education IS 'Optional candidate educational qualification.';

-- Reload PostgREST schema cache so new columns are immediately visible to Data API
NOTIFY pgrst, 'reload schema';
