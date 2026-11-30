-- Durable payment confirmation email delivery state, idempotency, retry queue, and attempt logs.
BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  payment_id text NOT NULL,
  receipt_id text,
  receipt_number text,
  student_id text,
  student_email text,
  institute_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'retrying', 'skipped')),
  trigger_type text NOT NULL DEFAULT 'auto' CHECK (trigger_type IN ('auto', 'manual_resend', 'queue_retry')),
  idempotency_key text UNIQUE,
  provider text NOT NULL DEFAULT 'resend',
  provider_message_id text,
  error_message text,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  payload_snapshot jsonb,
  triggered_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, payment_id)
);

CREATE INDEX IF NOT EXISTS idx_payment_email_deliveries_queue
  ON public.payment_email_deliveries (status, next_retry_at)
  WHERE status IN ('pending', 'retrying');

CREATE INDEX IF NOT EXISTS idx_payment_email_deliveries_tenant_payment
  ON public.payment_email_deliveries (tenant_id, payment_id);

CREATE TABLE IF NOT EXISTS public.payment_email_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid REFERENCES public.payment_email_deliveries(id) ON DELETE CASCADE,
  tenant_id text NOT NULL DEFAULT 'default',
  payment_id text NOT NULL,
  receipt_id text,
  receipt_number text,
  student_email text,
  trigger_type text NOT NULL CHECK (trigger_type IN ('auto', 'manual_resend', 'queue_retry')),
  attempt_number integer NOT NULL DEFAULT 1,
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  provider text NOT NULL DEFAULT 'resend',
  provider_message_id text,
  error_message text,
  triggered_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_email_logs_payment
  ON public.payment_email_logs (tenant_id, payment_id, created_at DESC);

ALTER TABLE public.payment_email_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_email_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.payment_email_deliveries, public.payment_email_logs FROM anon, authenticated;
GRANT SELECT ON public.payment_email_deliveries, public.payment_email_logs TO authenticated;
GRANT ALL ON public.payment_email_deliveries, public.payment_email_logs TO service_role;

DROP POLICY IF EXISTS payment_email_deliveries_staff_read ON public.payment_email_deliveries;
CREATE POLICY payment_email_deliveries_staff_read ON public.payment_email_deliveries
  FOR SELECT TO authenticated
  USING (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin', 'accountant')
  );

DROP POLICY IF EXISTS payment_email_logs_staff_read ON public.payment_email_logs;
CREATE POLICY payment_email_logs_staff_read ON public.payment_email_logs
  FOR SELECT TO authenticated
  USING (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin', 'accountant')
  );

NOTIFY pgrst, 'reload schema';
COMMIT;
