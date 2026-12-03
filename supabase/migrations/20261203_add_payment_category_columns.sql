-- Add payment_category and fee_category columns to payments and receipts without modifying existing records.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_category text,
  ADD COLUMN IF NOT EXISTS fee_category text;

ALTER TABLE public.receipts
  ADD COLUMN IF NOT EXISTS payment_category text,
  ADD COLUMN IF NOT EXISTS fee_category text;
