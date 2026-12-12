-- Additive, non-destructive migration for Payment Rejection, Correction & Resubmission Workflow
-- Target: public.payments + public.payment_workflow_events
-- Do NOT run against production without explicit approval.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejected_by_name text,
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_category text,
  ADD COLUMN IF NOT EXISTS accountant_remarks text,
  ADD COLUMN IF NOT EXISTS resubmission_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS resubmitted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resubmitted_by_name text,
  ADD COLUMN IF NOT EXISTS resubmitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS correction_remarks text,
  ADD COLUMN IF NOT EXISTS previous_values_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS corrected_fields text[],
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_payments_tenant_status_collector_date
  ON public.payments (tenant_id, status, collected_by, payment_date DESC);

CREATE TABLE IF NOT EXISTS public.payment_workflow_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('PAYMENT_RECORDED', 'PAYMENT_REJECTED', 'PAYMENT_RESUBMITTED', 'PAYMENT_APPROVED', 'PAYMENT_UPDATED')),
  previous_status text,
  new_status text NOT NULL,
  previous_values jsonb,
  corrected_values jsonb,
  rejection_category text,
  rejection_reason text,
  accountant_remarks text,
  correction_remarks text,
  actor_user_id uuid NOT NULL,
  actor_role text NOT NULL,
  actor_name text,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  payment_version integer NOT NULL DEFAULT 1,
  resubmission_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_workflow_events_payment_created
  ON public.payment_workflow_events (payment_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_payment_workflow_events_tenant_inst
  ON public.payment_workflow_events (tenant_id, institute_id, created_at DESC);

ALTER TABLE public.payment_workflow_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff view payment workflow events" ON public.payment_workflow_events;
CREATE POLICY "Staff view payment workflow events"
  ON public.payment_workflow_events
  FOR SELECT
  USING (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() = ANY (ARRAY['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'])
  );

DROP POLICY IF EXISTS "Staff insert payment workflow events" ON public.payment_workflow_events;
CREATE POLICY "Staff insert payment workflow events"
  ON public.payment_workflow_events
  FOR INSERT
  WITH CHECK (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() = ANY (ARRAY['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'])
  );

-- Immutability enforcement: nobody may UPDATE or DELETE workflow history events
DROP POLICY IF EXISTS "Deny update payment workflow events" ON public.payment_workflow_events;
CREATE POLICY "Deny update payment workflow events"
  ON public.payment_workflow_events
  FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS "Deny delete payment workflow events" ON public.payment_workflow_events;
CREATE POLICY "Deny delete payment workflow events"
  ON public.payment_workflow_events
  FOR DELETE
  USING (false);

REVOKE UPDATE, DELETE ON public.payment_workflow_events FROM authenticated, anon;

-- Atomic optimistic-concurrency payment state transition + immutable event logger
CREATE OR REPLACE FUNCTION public.transition_payment_workflow_atomic(
  p_payment_id uuid,
  p_tenant_id text,
  p_expected_version integer,
  p_event_type text,
  p_new_status text,
  p_new_verification_status text,
  p_actor_id uuid,
  p_actor_role text,
  p_actor_name text,
  p_rejection_category text DEFAULT NULL,
  p_rejection_reason text DEFAULT NULL,
  p_accountant_remarks text DEFAULT NULL,
  p_correction_remarks text DEFAULT NULL,
  p_previous_values jsonb DEFAULT NULL,
  p_corrected_values jsonb DEFAULT NULL,
  p_corrected_fields text[] DEFAULT NULL,
  p_amount numeric DEFAULT NULL,
  p_payment_date date DEFAULT NULL,
  p_payment_mode text DEFAULT NULL,
  p_transaction_reference text DEFAULT NULL,
  p_our_bank_profile_id text DEFAULT NULL,
  p_our_bank_name text DEFAULT NULL,
  p_our_bank_account_name text DEFAULT NULL,
  p_our_bank_account_id text DEFAULT NULL,
  p_our_upi_details text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.payments%ROWTYPE;
  v_prev_status text;
  v_next_version integer;
  v_next_resub_count integer;
BEGIN
  SELECT * INTO v_row
  FROM public.payments
  WHERE id = p_payment_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found in tenant %', p_payment_id, p_tenant_id USING ERRCODE = 'P0002';
  END IF;

  IF p_expected_version IS NOT NULL AND COALESCE(v_row.version, 1) <> p_expected_version THEN
    RAISE EXCEPTION 'Conflict: Payment version mismatch (expected %, actual %)', p_expected_version, COALESCE(v_row.version, 1)
      USING ERRCODE = '40001';
  END IF;

  v_prev_status := v_row.status;
  v_next_version := COALESCE(v_row.version, 1) + 1;
  v_next_resub_count := CASE
    WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN COALESCE(v_row.resubmission_count, 0) + 1
    ELSE COALESCE(v_row.resubmission_count, 0)
  END;

  UPDATE public.payments
  SET
    status = p_new_status,
    verification_status = p_new_verification_status,
    version = v_next_version,
    resubmission_count = v_next_resub_count,
    amount = COALESCE(p_amount, amount),
    payment_date = COALESCE(p_payment_date, payment_date),
    payment_mode = COALESCE(p_payment_mode, payment_mode),
    transaction_reference = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_transaction_reference ELSE transaction_reference END,
    our_bank_profile_id = COALESCE(p_our_bank_profile_id, our_bank_profile_id),
    our_bank_name = COALESCE(p_our_bank_name, our_bank_name),
    our_bank_account_name = COALESCE(p_our_bank_account_name, our_bank_account_name),
    our_bank_account_id = COALESCE(p_our_bank_account_id, our_bank_account_id),
    our_upi_details = COALESCE(p_our_upi_details, our_upi_details),
    rejection_category = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN p_rejection_category ELSE rejection_category END,
    rejection_reason = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN p_rejection_reason ELSE rejection_reason END,
    accountant_remarks = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN p_accountant_remarks ELSE accountant_remarks END,
    rejected_by = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN p_actor_id ELSE rejected_by END,
    rejected_by_name = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN p_actor_name ELSE rejected_by_name END,
    rejected_at = CASE WHEN p_event_type = 'PAYMENT_REJECTED' THEN now() ELSE rejected_at END,
    resubmitted_by = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_actor_id ELSE resubmitted_by END,
    resubmitted_by_name = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_actor_name ELSE resubmitted_by_name END,
    resubmitted_at = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN now() ELSE resubmitted_at END,
    correction_remarks = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_correction_remarks ELSE correction_remarks END,
    previous_values_snapshot = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_previous_values ELSE previous_values_snapshot END,
    corrected_fields = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN p_corrected_fields ELSE corrected_fields END,
    verified_by = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN NULL WHEN p_event_type = 'PAYMENT_APPROVED' THEN p_actor_id ELSE verified_by END,
    verified_at = CASE WHEN p_event_type = 'PAYMENT_RESUBMITTED' THEN NULL WHEN p_event_type = 'PAYMENT_APPROVED' THEN now() ELSE verified_at END,
    updated_at = now()
  WHERE id = p_payment_id AND tenant_id = p_tenant_id
  RETURNING * INTO v_row;

  INSERT INTO public.payment_workflow_events (
    payment_id, event_type, previous_status, new_status,
    previous_values, corrected_values,
    rejection_category, rejection_reason, accountant_remarks, correction_remarks,
    actor_user_id, actor_role, actor_name,
    tenant_id, institute_id, payment_version, resubmission_count
  ) VALUES (
    p_payment_id, p_event_type, v_prev_status, p_new_status,
    p_previous_values, p_corrected_values,
    p_rejection_category, p_rejection_reason, p_accountant_remarks, p_correction_remarks,
    p_actor_id, p_actor_role, p_actor_name,
    p_tenant_id, v_row.institute_id, v_next_version, v_next_resub_count
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_payment_workflow_atomic(
  uuid, text, integer, text, text, text, uuid, text, text, text, text, text, text,
  jsonb, jsonb, text[], numeric, date, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.transition_payment_workflow_atomic(
  uuid, text, integer, text, text, text, uuid, text, text, text, text, text, text,
  jsonb, jsonb, text[], numeric, date, text, text, text, text, text, text, text
) TO service_role;

-- ============================================================================
-- ROLLBACK GUIDANCE (Manual execution only if reverting this migration)
-- ============================================================================
-- DROP FUNCTION IF EXISTS public.transition_payment_workflow_atomic(uuid, text, integer, text, text, text, uuid, text, text, text, text, text, text, jsonb, jsonb, text[], numeric, date, text, text, text, text, text, text, text);
-- DROP TABLE IF EXISTS public.payment_workflow_events;
-- DROP INDEX IF EXISTS idx_payments_tenant_status_collector_date;
-- ALTER TABLE public.payments
--   DROP COLUMN IF EXISTS rejected_by,
--   DROP COLUMN IF EXISTS rejected_by_name,
--   DROP COLUMN IF EXISTS rejected_at,
--   DROP COLUMN IF EXISTS rejection_category,
--   DROP COLUMN IF EXISTS accountant_remarks,
--   DROP COLUMN IF EXISTS resubmission_count,
--   DROP COLUMN IF EXISTS resubmitted_by,
--   DROP COLUMN IF EXISTS resubmitted_by_name,
--   DROP COLUMN IF EXISTS resubmitted_at,
--   DROP COLUMN IF EXISTS correction_remarks,
--   DROP COLUMN IF EXISTS previous_values_snapshot,
--   DROP COLUMN IF EXISTS corrected_fields,
--   DROP COLUMN IF EXISTS version,
--   DROP COLUMN IF EXISTS updated_at;
