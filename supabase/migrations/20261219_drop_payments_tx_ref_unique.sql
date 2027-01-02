-- Allow shared/5-digit last-5 UTR references in payments without global unique conflicts
ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_transaction_reference_key;

CREATE INDEX IF NOT EXISTS idx_payments_transaction_reference
  ON public.payments (transaction_reference);
