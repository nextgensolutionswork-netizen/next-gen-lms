-- Additive, backward-compatible migration for CRM Lead Date of Joining mapping.
-- Preserves all existing leads, admissions, students, batches, and historical dates.
-- Does not invent missing historical joining dates.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS joining_date date;

COMMENT ON COLUMN public.leads.joining_date IS 'Optional planned/original Date of Joining mapped during admission conversion (distinct from first_payment_date).';

NOTIFY pgrst, 'reload schema';
