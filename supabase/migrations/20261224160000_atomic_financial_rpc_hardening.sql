-- Phase 2D: Atomic Payment Approval RPC (DEF-FIN-001, DEF-FIN-002)
-- ZERO new tables created. Reuses existing payments, receipts, student_fee_accounts, profiles, audit_logs.
-- NOT EXECUTED ON PRODUCTION — Requires explicit approval before applying.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.approve_payment_atomic(uuid, text, uuid, text, text);

CREATE OR REPLACE FUNCTION public.approve_payment_atomic(
  p_payment_id uuid,
  p_tenant_id text,
  p_actor_id uuid,
  p_receipt_number text,
  p_remarks text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor record;
  v_pay record;
  v_fa record;
  v_student record;
  v_receipt_id uuid;
  v_new_collected numeric;
  v_new_outstanding numeric;
  v_resolved_inst text;
BEGIN
  -- 1. Validate authenticated actor & approval permission in tenant
  SELECT id, role, is_active, tenant_id, full_name, email
    INTO v_actor
  FROM public.profiles
  WHERE id = p_actor_id
    AND tenant_id = p_tenant_id;

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unknown actor in tenant %', p_tenant_id
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('accountant', 'admin', 'super_admin') THEN
    RAISE EXCEPTION 'Forbidden: role % cannot approve payments', v_actor.role
      USING ERRCODE = '42501';
  END IF;

  IF p_receipt_number IS NULL OR btrim(p_receipt_number) = '' THEN
    RAISE EXCEPTION 'Receipt number is required for payment approval'
      USING ERRCODE = '22023';
  END IF;

  -- 2. Lock payment row FOR UPDATE
  SELECT *
    INTO v_pay
  FROM public.payments
  WHERE id = p_payment_id
    AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found in tenant %', p_payment_id, p_tenant_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_pay.status = 'Approved' THEN
    RAISE EXCEPTION 'Payment already approved (%).', v_pay.receipt_number
      USING ERRCODE = '23505';
  END IF;

  IF v_pay.status <> 'Pending Approval' THEN
    RAISE EXCEPTION 'Payment not eligible for approval (current status: %).', v_pay.status
      USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_pay.amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Invalid financial amount: payment amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  -- 3. Lock fee account row FOR UPDATE (prevents lost updates on concurrent approvals)
  SELECT *
    INTO v_fa
  FROM public.student_fee_accounts
  WHERE id = v_pay.fee_account_id
    AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing required fee account for payment %', p_payment_id
      USING ERRCODE = 'P0002';
  END IF;

  SELECT id, full_name, student_code, institute_id
    INTO v_student
  FROM public.students
  WHERE id = v_pay.student_id
    AND tenant_id = p_tenant_id;

  v_resolved_inst := COALESCE(v_pay.institute_id, v_fa.institute_id, v_student.institute_id);

  -- 4. Insert official receipt first (unique receipt_number / payment_id failure rolls back entire TX)
  INSERT INTO public.receipts (
    receipt_number,
    payment_id,
    student_id,
    student_name,
    student_code,
    course_name,
    amount,
    payment_mode,
    transaction_reference,
    receipt_date,
    issued_by,
    tenant_id,
    institute_id
  ) VALUES (
    btrim(p_receipt_number),
    v_pay.id,
    v_pay.student_id,
    COALESCE(v_student.full_name, 'Student'),
    COALESCE(v_student.student_code, ''),
    'Course',
    v_pay.amount,
    COALESCE(v_pay.payment_mode, 'UPI'),
    v_pay.transaction_reference,
    COALESCE(v_pay.payment_date, CURRENT_DATE),
    v_actor.id,
    p_tenant_id,
    v_resolved_inst
  )
  RETURNING id INTO v_receipt_id;

  -- 5. Update payment status & propagate institute_id
  UPDATE public.payments
  SET status = 'Approved',
      verification_status = 'Verified',
      receipt_number = btrim(p_receipt_number),
      verified_by = v_actor.id,
      verified_at = now(),
      institute_id = COALESCE(institute_id, v_resolved_inst),
      remarks = COALESCE(p_remarks, remarks),
      updated_at = now()
  WHERE id = v_pay.id
    AND tenant_id = p_tenant_id;

  -- 6. Update fee account balances with exact numeric arithmetic
  v_new_collected := COALESCE(v_fa.collected_amount, 0) + v_pay.amount;
  v_new_outstanding := GREATEST(0, COALESCE(v_fa.net_payable, 0) - v_new_collected);

  UPDATE public.student_fee_accounts
  SET collected_amount = v_new_collected,
      outstanding_balance = v_new_outstanding,
      institute_id = COALESCE(institute_id, v_resolved_inst),
      status = CASE WHEN v_new_outstanding = 0 THEN 'Paid' ELSE 'Partial' END,
      updated_at = now()
  WHERE id = v_fa.id
    AND tenant_id = p_tenant_id;

  -- 7. Write immutable audit record
  INSERT INTO public.audit_logs (
    user_id,
    user_email,
    module,
    action,
    record_id,
    payload,
    tenant_id
  ) VALUES (
    v_actor.id,
    v_actor.email,
    'Finance',
    'PAYMENT_APPROVED_ATOMIC',
    v_pay.id::text,
    jsonb_build_object(
      'payment_id', v_pay.id,
      'receipt_id', v_receipt_id,
      'receipt_number', btrim(p_receipt_number),
      'amount', v_pay.amount,
      'fee_account_id', v_fa.id,
      'new_collected_amount', v_new_collected,
      'new_outstanding_balance', v_new_outstanding,
      'institute_id', v_resolved_inst
    ),
    p_tenant_id
  );

  RETURN jsonb_build_object(
    'payment_id', v_pay.id,
    'receipt_id', v_receipt_id,
    'receipt_number', btrim(p_receipt_number),
    'collected_amount', v_new_collected,
    'outstanding_balance', v_new_outstanding,
    'institute_id', v_resolved_inst
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.approve_payment_atomic(uuid, text, uuid, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.approve_payment_atomic(uuid, text, uuid, text, text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.approve_payment_atomic(uuid, text, uuid, text, text) TO service_role;
  END IF;
END
$$;
