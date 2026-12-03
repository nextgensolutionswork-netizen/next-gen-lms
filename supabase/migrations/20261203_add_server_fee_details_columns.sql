-- Add SAP Server Fee metadata columns to payments and receipts without modifying existing records.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS server_type text,
  ADD COLUMN IF NOT EXISTS server_validity_months integer,
  ADD COLUMN IF NOT EXISTS server_start_date date,
  ADD COLUMN IF NOT EXISTS server_expiry_date date,
  ADD COLUMN IF NOT EXISTS sap_allocation_id text;

ALTER TABLE public.receipts
  ADD COLUMN IF NOT EXISTS server_type text,
  ADD COLUMN IF NOT EXISTS server_validity_months integer,
  ADD COLUMN IF NOT EXISTS server_start_date date,
  ADD COLUMN IF NOT EXISTS server_expiry_date date,
  ADD COLUMN IF NOT EXISTS sap_allocation_id text;
