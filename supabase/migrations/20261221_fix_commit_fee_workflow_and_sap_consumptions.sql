-- Remediation migration:
-- 1. Update public.commit_fee_workflow to stop inserting dropped demographic columns
--    into public.admissions (removed in 20261219_drop_redundant_demographic_columns.sql
--    now that public.contacts is the canonical source of truth).
-- 2. Restore public.sap_payment_consumptions, which was dropped in
--    20261219_phase3_drop_unused_zero_row_tables.sql even though
--    crm_private.renew_sap_allocation_tx inserts into it during paid SAP renewals.
-- 3. Notify PostgREST to reload its schema cache.

CREATE TABLE IF NOT EXISTS public.sap_payment_consumptions (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
  allocation_id uuid NOT NULL REFERENCES public.sap_server_allocations(id) ON DELETE CASCADE,
  tenant_id text NOT NULL,
  institute_id text NOT NULL,
  consumed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  consumed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sap_payment_consumptions_allocation_id
  ON public.sap_payment_consumptions (allocation_id);

CREATE INDEX IF NOT EXISTS idx_sap_payment_consumptions_tenant_id
  ON public.sap_payment_consumptions (tenant_id);

ALTER TABLE public.sap_payment_consumptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sap_payment_consumptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.sap_payment_consumptions TO service_role;

CREATE OR REPLACE FUNCTION public.commit_fee_workflow(
  p_tenant text,
  p_revision bigint,
  p_snapshot jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  new_revision bigint;
  adm jsonb;
  stu jsonb;
  fa jsonb;
  inst jsonb;
  pay jsonb;
  rcpt jsonb;
  oc jsonb;
  aud jsonb;
  case_record jsonb;
  enabled boolean;
  v_pay_uuid uuid;
  v_rcpt_uuid uuid;
  v_inst_uuid uuid;
  v_oc_uuid uuid;
  v_aud_uuid uuid;
  v_issued_by uuid;
BEGIN
  -- 3A. Optimistic revision check on fee_workflow_state
  IF p_revision = 0 THEN
    INSERT INTO public.fee_workflow_state(tenant_id, revision, snapshot)
      VALUES (p_tenant, 1, p_snapshot)
      ON CONFLICT DO NOTHING
      RETURNING revision INTO new_revision;
  ELSE
    UPDATE public.fee_workflow_state
      SET revision = revision + 1, snapshot = p_snapshot, updated_at = now()
      WHERE tenant_id = p_tenant AND revision = p_revision
      RETURNING revision INTO new_revision;
  END IF;
  IF new_revision IS NULL THEN
    RAISE EXCEPTION 'Conflict: workflow revision changed' USING ERRCODE = '40001';
  END IF;

  -- 3B. Upsert affected normalized admissions
  FOR adm IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'admissions', '[]'::jsonb)) LOOP
    INSERT INTO public.admissions(
      id, admission_number, student_name, phone, email, course_id, training_mode,
      admission_date, course_fee, discount, discount_reason, net_payable, payment_plan,
      counsellor_id, status, tenant_id, student_unique_id, our_bank_name,
      our_bank_account_name, our_bank_account_id, our_upi_details, lead_id
    )
    VALUES (
      (adm->>'id')::uuid,
      adm->>'admission_number',
      COALESCE(adm->>'student_name', 'Student'),
      COALESCE(adm->>'phone', ''),
      COALESCE(adm->>'email', ''),
      (adm->>'course_id')::uuid,
      COALESCE(adm->>'training_mode', 'Online'),
      COALESCE((adm->>'admission_date')::date, CURRENT_DATE),
      COALESCE((adm->>'course_fee')::numeric, 0),
      COALESCE((adm->>'discount')::numeric, 0),
      adm->>'discount_reason',
      COALESCE((adm->>'net_payable')::numeric, 0),
      COALESCE(adm->>'payment_plan', 'Full Payment'),
      NULLIF(adm->>'counsellor_id', '')::uuid,
      COALESCE(adm->>'status', 'Confirmed'),
      p_tenant,
      adm->>'student_unique_id',
      adm->>'our_bank_name',
      adm->>'our_bank_account_name',
      adm->>'our_bank_account_id',
      adm->>'our_upi_details',
      NULLIF(adm->>'lead_id', '')::uuid
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      course_fee = EXCLUDED.course_fee,
      discount = EXCLUDED.discount,
      net_payable = EXCLUDED.net_payable,
      updated_at = now()
    WHERE public.admissions.tenant_id = p_tenant;
  END LOOP;

  -- 3C. Upsert affected normalized students
  FOR stu IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'students', '[]'::jsonb)) LOOP
    INSERT INTO public.students(
      id, admission_id, student_code, admission_number, full_name, email, phone,
      course_id, total_fee, paid_amount, outstanding_amount, status, tenant_id, student_unique_id
    )
    VALUES (
      (stu->>'id')::uuid,
      NULLIF(stu->>'admission_id', '')::uuid,
      stu->>'student_code',
      stu->>'admission_number',
      COALESCE(stu->>'full_name', 'Student'),
      COALESCE(stu->>'email', ''),
      COALESCE(stu->>'phone', ''),
      NULLIF(stu->>'course_id', '')::uuid,
      COALESCE((stu->>'total_fee')::numeric, 0),
      COALESCE((stu->>'paid_amount')::numeric, 0),
      COALESCE((stu->>'outstanding_amount')::numeric, 0),
      COALESCE(stu->>'status', 'Active'),
      p_tenant,
      stu->>'student_unique_id'
    )
    ON CONFLICT (id) DO UPDATE SET
      total_fee = EXCLUDED.total_fee,
      paid_amount = EXCLUDED.paid_amount,
      outstanding_amount = EXCLUDED.outstanding_amount,
      status = EXCLUDED.status,
      updated_at = now()
    WHERE public.students.tenant_id = p_tenant;

    IF stu->>'onboarding_required' = 'true' AND stu->>'user_id' IS NOT NULL THEN
      SELECT value INTO case_record FROM jsonb_array_elements(COALESCE(p_snapshot->'onboardingCases', '[]'::jsonb))
        WHERE value->>'admission_id' = stu->>'admission_id' LIMIT 1;
      enabled := COALESCE((case_record->>'lms_account_created')::boolean, false)
        AND COALESCE(case_record->>'status', 'blocked') <> 'blocked'
        AND NOT EXISTS (
          SELECT 1 FROM unnest(ARRAY['admission_confirmation','student_details_verification','document_verification','course_confirmation','batch_allocation','fee_clearance_verification']) AS k
          WHERE COALESCE((case_record->'checklist'->k->>'completed')::boolean, false) = false
        );
      INSERT INTO public.student_lms_access(user_id, tenant_id, enabled)
        VALUES ((stu->>'user_id')::uuid, p_tenant, enabled)
        ON CONFLICT(user_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()
          WHERE public.student_lms_access.tenant_id = p_tenant;
    END IF;
  END LOOP;

  -- 3D. Upsert affected normalized student_fee_accounts
  FOR fa IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'feeAccounts', '[]'::jsonb)) LOOP
    INSERT INTO public.student_fee_accounts(
      id, student_id, admission_id, original_fee, discount, net_payable,
      collected_amount, outstanding_balance, status, tenant_id
    )
    VALUES (
      (fa->>'id')::uuid,
      (fa->>'student_id')::uuid,
      (fa->>'admission_id')::uuid,
      COALESCE((fa->>'original_fee')::numeric, 0),
      COALESCE((fa->>'discount')::numeric, 0),
      COALESCE((fa->>'net_payable')::numeric, 0),
      COALESCE((fa->>'paid_amount')::numeric, 0),
      COALESCE((fa->>'outstanding_amount')::numeric, 0),
      CASE WHEN (fa->>'status') IN ('Paid', 'Partial', 'Pending', 'Overdue') THEN fa->>'status' ELSE 'Pending' END,
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      collected_amount = EXCLUDED.collected_amount,
      outstanding_balance = EXCLUDED.outstanding_balance,
      status = EXCLUDED.status,
      updated_at = now()
    WHERE public.student_fee_accounts.tenant_id = p_tenant;
  END LOOP;

  -- 3E. Upsert affected normalized installments
  FOR inst IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'installments', '[]'::jsonb)) LOOP
    v_inst_uuid := CASE
      WHEN (inst->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (inst->>'id')::uuid
      ELSE regexp_replace(md5('inst:' || p_tenant || ':' || (inst->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.installments(
      id, fee_account_id, installment_number, due_date, due_amount, paid_amount, status, paid_at, tenant_id
    )
    VALUES (
      v_inst_uuid,
      (inst->>'fee_account_id')::uuid,
      COALESCE((inst->>'installment_number')::integer, 1),
      COALESCE((inst->>'due_date')::date, CURRENT_DATE),
      COALESCE((inst->>'due_amount')::numeric, (inst->>'amount')::numeric, 0),
      COALESCE((inst->>'paid_amount')::numeric, 0),
      CASE WHEN (inst->>'status') IN ('Paid', 'Partial', 'Upcoming', 'Overdue') THEN inst->>'status' ELSE 'Upcoming' END,
      NULLIF(inst->>'paid_at', '')::timestamptz,
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      paid_amount = EXCLUDED.paid_amount,
      status = EXCLUDED.status,
      paid_at = COALESCE(EXCLUDED.paid_at, public.installments.paid_at)
    WHERE public.installments.tenant_id = p_tenant;
  END LOOP;

  -- 3F. Upsert affected normalized payments
  FOR pay IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'studentPayments', '[]'::jsonb)) LOOP
    IF COALESCE((pay->>'amount_paid')::numeric, 0) <= 0 THEN
      RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;
    v_pay_uuid := CASE
      WHEN (pay->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (pay->>'id')::uuid
      ELSE regexp_replace(md5('pay:' || p_tenant || ':' || (pay->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.payments(
      id, external_payment_id, receipt_number, fee_account_id, student_id, amount,
      payment_mode, transaction_reference, payment_date, collected_by, remarks,
      our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id,
      our_upi_details, status, verification_status, verified_by, verified_at,
      rejection_reason, tenant_id
    )
    VALUES (
      v_pay_uuid,
      pay->>'id',
      COALESCE(NULLIF(pay->>'receipt_number', ''), 'PENDING-' || (pay->>'id')),
      (SELECT sfa.id FROM public.student_fee_accounts sfa WHERE sfa.student_id = (pay->>'student_id')::uuid AND sfa.tenant_id = p_tenant LIMIT 1),
      (pay->>'student_id')::uuid,
      (pay->>'amount_paid')::numeric,
      COALESCE(pay->>'payment_mode', 'UPI'),
      COALESCE(pay->>'transaction_reference', pay->>'bank_upi_reference'),
      COALESCE((pay->>'payment_date')::date, CURRENT_DATE),
      COALESCE(NULLIF(pay->>'recorded_by', '')::uuid, NULLIF(pay->>'verified_by', '')::uuid),
      pay->>'notes',
      pay->>'our_bank_profile_id',
      pay->>'our_bank_name',
      pay->>'our_bank_account_name',
      pay->>'our_bank_account_id',
      pay->>'our_upi_details',
      COALESCE(pay->>'status', 'Pending Approval'),
      COALESCE(pay->>'verification_status', 'Pending Verification'),
      NULLIF(pay->>'verified_by', '')::uuid,
      NULLIF(pay->>'verified_at', '')::timestamptz,
      pay->>'rejection_reason',
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      verification_status = EXCLUDED.verification_status,
      receipt_number = EXCLUDED.receipt_number,
      verified_by = COALESCE(EXCLUDED.verified_by, public.payments.verified_by),
      verified_at = COALESCE(EXCLUDED.verified_at, public.payments.verified_at),
      rejection_reason = COALESCE(EXCLUDED.rejection_reason, public.payments.rejection_reason),
      our_bank_profile_id = COALESCE(EXCLUDED.our_bank_profile_id, public.payments.our_bank_profile_id),
      our_bank_name = COALESCE(EXCLUDED.our_bank_name, public.payments.our_bank_name),
      our_bank_account_name = COALESCE(EXCLUDED.our_bank_account_name, public.payments.our_bank_account_name),
      our_bank_account_id = COALESCE(EXCLUDED.our_bank_account_id, public.payments.our_bank_account_id)
    WHERE public.payments.tenant_id = p_tenant
      AND public.payments.verification_status NOT IN ('Verified', 'Rejected');
  END LOOP;

  -- 3G. Upsert affected normalized receipts (only for verified payments; immutable once issued)
  FOR rcpt IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'receipts', '[]'::jsonb)) LOOP
    -- Preserve existing historical receipts without altering or re-validating legacy issuer rows
    IF EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.receipt_number = rcpt->>'receipt_number'
    ) THEN
      CONTINUE;
    END IF;

    v_rcpt_uuid := CASE
      WHEN (rcpt->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (rcpt->>'id')::uuid
      ELSE regexp_replace(md5('rcpt:' || p_tenant || ':' || (rcpt->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    v_pay_uuid := CASE
      WHEN (rcpt->>'payment_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (rcpt->>'payment_id')::uuid
      ELSE regexp_replace(md5('pay:' || p_tenant || ':' || regexp_replace(rcpt->>'payment_id', '^pay-', '')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    v_issued_by := CASE
      WHEN (rcpt->>'issued_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (rcpt->>'issued_by')::uuid
      WHEN (rcpt->>'authorized_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (rcpt->>'authorized_by')::uuid
      ELSE NULL
    END;

    IF v_issued_by IS NULL THEN
      RAISE EXCEPTION 'Receipt issuer identity is required and must be a valid UUID' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_issued_by
        AND p.tenant_id = p_tenant
        AND p.is_active = true
        AND p.role IN ('accountant', 'admin', 'super_admin')
    ) THEN
      RAISE EXCEPTION 'Unauthorized or inactive receipt issuer for tenant' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.receipts(
      id, receipt_number, payment_id, student_id, student_name, student_code,
      course_name, amount, amount_in_words, payment_mode, transaction_reference,
      receipt_date, issued_by, tenant_id
    )
    VALUES (
      v_rcpt_uuid,
      rcpt->>'receipt_number',
      v_pay_uuid,
      (rcpt->>'student_id')::uuid,
      COALESCE(rcpt->>'student_name', 'Student'),
      COALESCE(rcpt->>'student_code', ''),
      COALESCE(rcpt->>'course_name', 'Course'),
      COALESCE((rcpt->>'payment_amount')::numeric, (rcpt->>'amount')::numeric, 0),
      COALESCE(rcpt->>'amount_in_words', ''),
      COALESCE(rcpt->>'payment_mode', 'UPI'),
      rcpt->>'transaction_reference',
      COALESCE((rcpt->>'payment_date')::date, CURRENT_DATE),
      v_issued_by,
      p_tenant
    )
    ON CONFLICT (receipt_number) DO NOTHING;
  END LOOP;

  -- 3H. Upsert affected normalized onboarding_cases
  FOR oc IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'onboardingCases', '[]'::jsonb)) LOOP
    v_oc_uuid := CASE
      WHEN (oc->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (oc->>'id')::uuid
      WHEN (oc->>'id') ~* '^onb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN regexp_replace(oc->>'id', '^onb-', '')::uuid
      ELSE regexp_replace(md5('onb:' || p_tenant || ':' || (oc->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.onboarding_cases(
      id, case_number, admission_id, admission_number, student_id, student_name,
      student_email, student_phone, course_id, course_name, status, checklist, documents, tenant_id
    )
    VALUES (
      v_oc_uuid,
      COALESCE(oc->>'case_number', 'ONB-' || (oc->>'admission_number')),
      (oc->>'admission_id')::uuid,
      oc->>'admission_number',
      (oc->>'student_id')::uuid,
      COALESCE(oc->>'student_name', 'Student'),
      COALESCE(oc->>'student_email', ''),
      COALESCE(oc->>'student_phone', ''),
      NULLIF(oc->>'course_id', '')::uuid,
      COALESCE(oc->>'course_name', 'Course'),
      CASE
        WHEN lower(replace(COALESCE(oc->>'status', ''), ' ', '_')) IN ('pending', 'in_progress', 'blocked', 'completed')
          THEN lower(replace(oc->>'status', ' ', '_'))
        ELSE 'in_progress'
      END,
      COALESCE(oc->'checklist', '{}'::jsonb),
      COALESCE(oc->'documents', '[]'::jsonb),
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      checklist = EXCLUDED.checklist,
      updated_at = now()
    WHERE public.onboarding_cases.tenant_id = p_tenant;
  END LOOP;

  -- 3I. Persist audit_logs for financial workflow mutations
  FOR aud IN SELECT value FROM jsonb_array_elements(COALESCE(p_snapshot->'auditLogs', '[]'::jsonb)) LOOP
    v_aud_uuid := CASE
      WHEN (aud->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (aud->>'id')::uuid
      ELSE regexp_replace(md5('aud:' || p_tenant || ':' || (aud->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.audit_logs(id, user_id, user_email, module, action, record_id, payload)
    VALUES (
      v_aud_uuid,
      NULLIF(aud->>'user_id', '')::uuid,
      COALESCE(aud->>'user_name', 'system@next-generpsolutions.com'),
      COALESCE(aud->>'module', 'FINANCE'),
      COALESCE(aud->>'action', 'WORKFLOW_EVENT'),
      aud->>'record_id',
      COALESCE(aud->'new_value', '{}'::jsonb)
    )
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  RETURN new_revision;
END $function$;

REVOKE ALL ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) TO service_role;

-- 4. Optimize _jsonb_upsert_by_id (single-pass) and commit_fee_payment_delta
--    to detoast fee_workflow_state.snapshot ONCE instead of 8x per UPDATE and
--    cap snapshot.auditLogs at 100 entries (all audit logs stay in public.audit_logs).
CREATE OR REPLACE FUNCTION public._jsonb_upsert_by_id(
  p_arr jsonb,
  p_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $$
DECLARE
  v_arr jsonb := COALESCE(p_arr, '[]'::jsonb);
  v_target_id text := p_item->>'id';
  v_out jsonb;
  v_replaced boolean := false;
  v_elem jsonb;
  v_items jsonb[] := ARRAY[]::jsonb[];
BEGIN
  IF p_item IS NULL OR v_target_id IS NULL THEN
    RETURN v_arr;
  END IF;
  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_arr) LOOP
    IF NOT v_replaced AND v_elem->>'id' = v_target_id THEN
      v_items := array_append(v_items, p_item);
      v_replaced := true;
    ELSE
      v_items := array_append(v_items, v_elem);
    END IF;
  END LOOP;
  IF NOT v_replaced THEN
    v_items := array_prepend(p_item, v_items);
  END IF;
  v_out := to_jsonb(v_items);
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.commit_fee_payment_delta(
  p_tenant text,
  p_revision bigint,
  p_delta jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  new_revision bigint;
  v_cur_revision bigint;
  v_snap jsonb;
  v_sp jsonb := NULLIF(p_delta->'studentPayment', 'null'::jsonb);
  v_leg jsonb := NULLIF(p_delta->'payment', 'null'::jsonb);
  v_fee jsonb := NULLIF(p_delta->'studentFee', 'null'::jsonb);
  v_fa jsonb := NULLIF(p_delta->'feeAccount', 'null'::jsonb);
  v_stu jsonb := NULLIF(p_delta->'student', 'null'::jsonb);
  v_rcpt jsonb := NULLIF(p_delta->'receipt', 'null'::jsonb);
  v_oc jsonb := NULLIF(p_delta->'onboardingCase', 'null'::jsonb);
  v_aud jsonb := NULLIF(p_delta->'auditLog', 'null'::jsonb);
  v_aud_arr jsonb;
  v_pay_uuid uuid;
  v_rcpt_uuid uuid;
  v_oc_uuid uuid;
  v_aud_uuid uuid;
  v_issued_by uuid;
  v_enabled boolean;
BEGIN
  -- 1. Lock row and detoast snapshot ONCE (eliminates 8x TOAST decompression)
  SELECT revision, snapshot INTO v_cur_revision, v_snap
  FROM public.fee_workflow_state
  WHERE tenant_id = p_tenant
  FOR UPDATE;

  IF v_cur_revision IS NULL OR v_cur_revision <> p_revision THEN
    RAISE EXCEPTION 'Conflict: workflow revision changed' USING ERRCODE = '40001';
  END IF;

  IF v_sp IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{studentPayments}', public._jsonb_upsert_by_id(v_snap->'studentPayments', v_sp));
  END IF;
  IF v_leg IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{payments}', public._jsonb_upsert_by_id(v_snap->'payments', v_leg));
  END IF;
  IF v_fee IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{studentFees}', public._jsonb_upsert_by_id(v_snap->'studentFees', v_fee));
  END IF;
  IF v_fa IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{feeAccounts}', public._jsonb_upsert_by_id(v_snap->'feeAccounts', v_fa));
  END IF;
  IF v_stu IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{students}', public._jsonb_upsert_by_id(v_snap->'students', v_stu));
  END IF;
  IF v_rcpt IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{receipts}', public._jsonb_upsert_by_id(v_snap->'receipts', v_rcpt));
  END IF;
  IF v_oc IS NOT NULL THEN
    v_snap := jsonb_set(v_snap, '{onboardingCases}', public._jsonb_upsert_by_id(v_snap->'onboardingCases', v_oc));
  END IF;
  IF v_aud IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb) INTO v_aud_arr
    FROM (
      SELECT elem
      FROM jsonb_array_elements(jsonb_build_array(v_aud) || COALESCE(v_snap->'auditLogs', '[]'::jsonb)) AS elem
      LIMIT 100
    ) trimmed;
    v_snap := jsonb_set(v_snap, '{auditLogs}', v_aud_arr);
  END IF;

  UPDATE public.fee_workflow_state
  SET revision = p_revision + 1,
      updated_at = now(),
      snapshot = v_snap
  WHERE tenant_id = p_tenant AND revision = p_revision
  RETURNING revision INTO new_revision;

  IF new_revision IS NULL THEN
    RAISE EXCEPTION 'Conflict: workflow revision changed' USING ERRCODE = '40001';
  END IF;

  -- 2. Single-row normalized payment upsert
  IF v_sp IS NOT NULL THEN
    IF COALESCE((v_sp->>'amount_paid')::numeric, 0) <= 0 THEN
      RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;
    v_pay_uuid := CASE
      WHEN (v_sp->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_sp->>'id')::uuid
      ELSE regexp_replace(md5('pay:' || p_tenant || ':' || (v_sp->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.payments(
      id, external_payment_id, receipt_number, fee_account_id, student_id, amount,
      payment_mode, transaction_reference, payment_date, collected_by, remarks,
      our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id,
      our_upi_details, status, verification_status, verified_by, verified_at,
      rejection_reason, tenant_id
    )
    VALUES (
      v_pay_uuid,
      v_sp->>'id',
      COALESCE(NULLIF(v_sp->>'receipt_number', ''), 'PENDING-' || (v_sp->>'id')),
      (SELECT sfa.id FROM public.student_fee_accounts sfa WHERE sfa.student_id = (v_sp->>'student_id')::uuid AND sfa.tenant_id = p_tenant LIMIT 1),
      (v_sp->>'student_id')::uuid,
      (v_sp->>'amount_paid')::numeric,
      COALESCE(v_sp->>'payment_mode', 'UPI'),
      COALESCE(v_sp->>'transaction_reference', v_sp->>'bank_upi_reference'),
      COALESCE((v_sp->>'payment_date')::date, CURRENT_DATE),
      COALESCE(NULLIF(v_sp->>'recorded_by', '')::uuid, NULLIF(v_sp->>'verified_by', '')::uuid),
      v_sp->>'notes',
      v_sp->>'our_bank_profile_id',
      v_sp->>'our_bank_name',
      v_sp->>'our_bank_account_name',
      v_sp->>'our_bank_account_id',
      v_sp->>'our_upi_details',
      COALESCE(v_sp->>'status', 'Pending Approval'),
      COALESCE(v_sp->>'verification_status', 'Pending Verification'),
      NULLIF(v_sp->>'verified_by', '')::uuid,
      NULLIF(v_sp->>'verified_at', '')::timestamptz,
      v_sp->>'rejection_reason',
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      amount = EXCLUDED.amount,
      payment_mode = EXCLUDED.payment_mode,
      transaction_reference = EXCLUDED.transaction_reference,
      payment_date = EXCLUDED.payment_date,
      remarks = EXCLUDED.remarks,
      status = EXCLUDED.status,
      verification_status = EXCLUDED.verification_status,
      receipt_number = EXCLUDED.receipt_number,
      verified_by = COALESCE(EXCLUDED.verified_by, public.payments.verified_by),
      verified_at = COALESCE(EXCLUDED.verified_at, public.payments.verified_at),
      rejection_reason = COALESCE(EXCLUDED.rejection_reason, public.payments.rejection_reason),
      our_bank_profile_id = COALESCE(EXCLUDED.our_bank_profile_id, public.payments.our_bank_profile_id),
      our_bank_name = COALESCE(EXCLUDED.our_bank_name, public.payments.our_bank_name),
      our_bank_account_name = COALESCE(EXCLUDED.our_bank_account_name, public.payments.our_bank_account_name),
      our_bank_account_id = COALESCE(EXCLUDED.our_bank_account_id, public.payments.our_bank_account_id)
    WHERE public.payments.tenant_id = p_tenant
      AND public.payments.verification_status NOT IN ('Verified', 'Rejected');
  END IF;

  -- 3. Single-row normalized student update
  IF v_stu IS NOT NULL THEN
    UPDATE public.students
    SET
      total_fee = COALESCE((v_stu->>'total_fee')::numeric, total_fee),
      paid_amount = COALESCE((v_stu->>'paid_amount')::numeric, paid_amount),
      outstanding_amount = COALESCE((v_stu->>'outstanding_amount')::numeric, outstanding_amount),
      status = COALESCE(v_stu->>'status', status),
      updated_at = now()
    WHERE id = (v_stu->>'id')::uuid AND tenant_id = p_tenant;
  END IF;

  -- 4. Single-row normalized student_fee_accounts update
  IF v_fa IS NOT NULL THEN
    UPDATE public.student_fee_accounts
    SET
      collected_amount = COALESCE((v_fa->>'paid_amount')::numeric, collected_amount),
      outstanding_balance = COALESCE((v_fa->>'outstanding_amount')::numeric, outstanding_balance),
      status = CASE WHEN (v_fa->>'status') IN ('Paid', 'Partial', 'Pending', 'Overdue') THEN v_fa->>'status' ELSE status END,
      updated_at = now()
    WHERE id = (v_fa->>'id')::uuid AND tenant_id = p_tenant;
  END IF;

  -- 5. Single-row normalized receipt insert
  IF v_rcpt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.receipt_number = v_rcpt->>'receipt_number') THEN
    v_rcpt_uuid := CASE
      WHEN (v_rcpt->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_rcpt->>'id')::uuid
      ELSE regexp_replace(md5('rcpt:' || p_tenant || ':' || (v_rcpt->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    v_issued_by := CASE
      WHEN (v_rcpt->>'issued_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_rcpt->>'issued_by')::uuid
      WHEN (v_rcpt->>'authorized_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_rcpt->>'authorized_by')::uuid
      ELSE NULL
    END;
    IF v_issued_by IS NULL THEN
      RAISE EXCEPTION 'Receipt issuer identity is required and must be a valid UUID' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_issued_by AND p.tenant_id = p_tenant AND p.is_active = true
        AND p.role IN ('accountant', 'admin', 'super_admin')
    ) THEN
      RAISE EXCEPTION 'Unauthorized or inactive receipt issuer for tenant' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.receipts(
      id, receipt_number, payment_id, student_id, student_name, student_code,
      course_name, amount, amount_in_words, payment_mode, transaction_reference,
      receipt_date, issued_by, tenant_id
    )
    VALUES (
      v_rcpt_uuid,
      v_rcpt->>'receipt_number',
      v_pay_uuid,
      (v_rcpt->>'student_id')::uuid,
      COALESCE(v_rcpt->>'student_name', 'Student'),
      COALESCE(v_rcpt->>'student_code', ''),
      COALESCE(v_rcpt->>'course_name', 'Course'),
      COALESCE((v_rcpt->>'payment_amount')::numeric, (v_rcpt->>'amount')::numeric, 0),
      COALESCE(v_rcpt->>'amount_in_words', ''),
      COALESCE(v_rcpt->>'payment_mode', 'UPI'),
      v_rcpt->>'transaction_reference',
      COALESCE((v_rcpt->>'payment_date')::date, CURRENT_DATE),
      v_issued_by,
      p_tenant
    )
    ON CONFLICT (receipt_number) DO NOTHING;
  END IF;

  -- 6. Single-row onboarding_cases & student_lms_access update
  IF v_oc IS NOT NULL THEN
    v_oc_uuid := CASE
      WHEN (v_oc->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_oc->>'id')::uuid
      WHEN (v_oc->>'id') ~* '^onb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN regexp_replace(v_oc->>'id', '^onb-', '')::uuid
      ELSE regexp_replace(md5('onb:' || p_tenant || ':' || (v_oc->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.onboarding_cases(
      id, case_number, admission_id, admission_number, student_id, student_name,
      student_email, student_phone, course_id, course_name, status, checklist, documents, tenant_id
    )
    VALUES (
      v_oc_uuid,
      COALESCE(v_oc->>'case_number', 'ONB-' || (v_oc->>'admission_number')),
      (v_oc->>'admission_id')::uuid,
      v_oc->>'admission_number',
      (v_oc->>'student_id')::uuid,
      COALESCE(v_oc->>'student_name', 'Student'),
      COALESCE(v_oc->>'student_email', ''),
      COALESCE(v_oc->>'student_phone', ''),
      NULLIF(v_oc->>'course_id', '')::uuid,
      COALESCE(v_oc->>'course_name', 'Course'),
      CASE
        WHEN lower(replace(COALESCE(v_oc->>'status', ''), ' ', '_')) IN ('pending', 'in_progress', 'blocked', 'completed')
          THEN lower(replace(v_oc->>'status', ' ', '_'))
        ELSE 'in_progress'
      END,
      COALESCE(v_oc->'checklist', '{}'::jsonb),
      COALESCE(v_oc->'documents', '[]'::jsonb),
      p_tenant
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      checklist = EXCLUDED.checklist,
      updated_at = now()
    WHERE public.onboarding_cases.tenant_id = p_tenant;

    IF v_stu IS NOT NULL AND v_stu->>'onboarding_required' = 'true' AND v_stu->>'user_id' IS NOT NULL THEN
      v_enabled := COALESCE((v_oc->>'lms_account_created')::boolean, false)
        AND COALESCE(v_oc->>'status', 'blocked') <> 'blocked'
        AND NOT EXISTS (
          SELECT 1 FROM unnest(ARRAY['admission_confirmation','student_details_verification','document_verification','course_confirmation','batch_allocation','fee_clearance_verification']) AS k
          WHERE COALESCE((v_oc->'checklist'->k->>'completed')::boolean, false) = false
        );
      INSERT INTO public.student_lms_access(user_id, tenant_id, enabled)
        VALUES ((v_stu->>'user_id')::uuid, p_tenant, v_enabled)
        ON CONFLICT(user_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()
          WHERE public.student_lms_access.tenant_id = p_tenant;
    END IF;
  END IF;

  -- 7. Single-row audit_log insert
  IF v_aud IS NOT NULL THEN
    v_aud_uuid := CASE
      WHEN (v_aud->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_aud->>'id')::uuid
      ELSE regexp_replace(md5('aud:' || p_tenant || ':' || (v_aud->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    END;
    INSERT INTO public.audit_logs(id, user_id, user_email, module, action, record_id, payload)
    VALUES (
      v_aud_uuid,
      NULLIF(v_aud->>'user_id', '')::uuid,
      COALESCE(v_aud->>'user_name', 'system@next-generpsolutions.com'),
      COALESCE(v_aud->>'module', 'FINANCE'),
      COALESCE(v_aud->>'action', 'WORKFLOW_EVENT'),
      v_aud->>'record_id',
      COALESCE(v_aud->'new_value', '{}'::jsonb)
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN new_revision;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_fee_payment_delta(text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_fee_payment_delta(text, bigint, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
