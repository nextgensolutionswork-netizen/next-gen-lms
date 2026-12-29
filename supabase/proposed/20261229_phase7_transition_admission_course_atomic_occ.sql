-- ============================================================================
-- PROPOSED PHASE 7 MIGRATION — NOT EXECUTED ON ANY DATABASE
-- ============================================================================
-- Purpose: Add optimistic concurrency control (p_expected_updated_at) to
--          public.transition_admission_course_atomic to prevent silent
--          last-write-wins overwrites when two concurrent requests use
--          DIFFERENT idempotency keys against the same admission.
--
-- Safety:
--   - Explicitly drops the previous 15-argument overload BEFORE creating the
--     16-argument function so no unsecured/legacy overload remains callable.
--   - Preserves SECURITY INVOKER + SET search_path = '' + service_role-only
--     EXECUTE grant (blocked for PUBLIC, anon, authenticated).
--   - Checks idempotency_keys FIRST so identical retries using an already
--     completed idempotency key still return the original saved result even
--     after admissions.updated_at has advanced.
--   - Compares p_expected_updated_at (millisecond precision) AFTER locking
--     public.admissions FOR UPDATE; raises ERRCODE 'P0409' if stale.
--   - Advances v_now monotonically with GREATEST(clock_timestamp(),
--     v_adm.updated_at + interval '1 millisecond') so admissions.updated_at
--     reliably advances on every successful transition.
--   - Does NOT create new tables, bypass triggers, or modify payments/receipts.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
--     uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric, timestamptz
--   );
--   -- Then re-apply supabase/proposed/20261229_transition_admission_course_atomic.sql
-- ============================================================================

DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
  uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric
);

CREATE OR REPLACE FUNCTION public.transition_admission_course_atomic(
  p_actor_id uuid,
  p_admission_id uuid,
  p_new_course_id uuid,
  p_new_training_category text,
  p_new_training_mode text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_manual_discount numeric DEFAULT NULL,
  p_discount_reason text DEFAULT NULL,
  p_consultant_id uuid DEFAULT NULL,
  p_conversion_note text DEFAULT NULL,
  p_effective_date date DEFAULT CURRENT_DATE,
  p_payload_hash text DEFAULT NULL,
  p_new_batch_id uuid DEFAULT NULL,
  p_actor_override_reason text DEFAULT NULL,
  p_sales_max_discount_percent numeric DEFAULT 10,
  p_expected_updated_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_actor record;
  v_idem record;
  v_adm record;
  v_stu record;
  v_fa record;
  v_course record;
  v_cons record;
  v_prev_cons_id uuid;
  v_prev_cons_name text;
  v_next_cons_id uuid;
  v_next_cons_name text;
  v_prev_category text;
  v_next_category text;
  v_prev_fee numeric;
  v_prev_discount numeric;
  v_prev_net numeric;
  v_std_fee numeric;
  v_applicable_discount numeric := 0;
  v_new_discount numeric;
  v_discount_pct numeric;
  v_new_net numeric;
  v_sp_count integer := 0;
  v_verified_paid numeric := 0;
  v_signed_balance numeric;
  v_revised_outstanding numeric;
  v_overpayment numeric := 0;
  v_balance_status text;
  v_is_sales boolean;
  v_is_admin boolean;
  v_is_change boolean;
  v_now timestamptz := clock_timestamp();
  v_result jsonb;
  v_idem_key text := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
  v_hash text := COALESCE(NULLIF(btrim(COALESCE(p_payload_hash, '')), ''), 'unhashable');
BEGIN
  -- 1. Authorize actor directly from public.profiles (never trust caller tenant/role)
  SELECT id, role, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access, full_name, email
    INTO v_actor
  FROM public.profiles
  WHERE id = p_actor_id;

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unknown actor.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('super_admin', 'admin', 'counsellor_lead', 'counsellor') THEN
    RAISE EXCEPTION 'Forbidden: role % cannot perform course transitions.', v_actor.role
      USING ERRCODE = '42501';
  END IF;

  v_is_admin := v_actor.role IN ('super_admin', 'admin');
  v_is_sales := v_actor.role IN ('counsellor_lead', 'counsellor');

  -- 2. Transactional idempotency reservation inside the SAME transaction
  IF v_idem_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (
      key, tenant_id, actor_id, operation, payload_hash, status, created_at
    ) VALUES (
      v_idem_key, v_actor.tenant_id, v_actor.id::text, 'course_transition', v_hash, 'processing', v_now
    )
    ON CONFLICT (tenant_id, actor_id, key) DO NOTHING;

    SELECT key, payload_hash, status, result
      INTO v_idem
    FROM public.idempotency_keys
    WHERE tenant_id = v_actor.tenant_id
      AND actor_id = v_actor.id::text
      AND key = v_idem_key
    FOR UPDATE;

    IF v_idem.status = 'completed' THEN
      IF v_idem.payload_hash <> v_hash AND v_idem.payload_hash <> 'unhashable' AND v_hash <> 'unhashable' THEN
        RAISE EXCEPTION 'Idempotency key reuse conflict: different payload for key %.', v_idem_key
          USING ERRCODE = 'P0409';
      END IF;
      RETURN v_idem.result;
    END IF;
  END IF;

  -- 3. Lock admission row FOR UPDATE (tenant + institute scoped)
  SELECT *
    INTO v_adm
  FROM public.admissions
  WHERE id = p_admission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admission % not found.', p_admission_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_actor.role <> 'super_admin' AND v_adm.tenant_id <> v_actor.tenant_id THEN
    RAISE EXCEPTION 'Forbidden: cross-tenant admission access denied.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role <> 'super_admin'
     AND COALESCE(v_actor.tenant_wide_access, false) = false
     AND v_adm.institute_id IS NOT NULL
     AND v_adm.institute_id <> v_actor.institute_id
     AND NOT (COALESCE(v_actor.allowed_institutes, ARRAY[]::text[]) @> ARRAY[v_adm.institute_id]) THEN
    RAISE EXCEPTION 'Forbidden: cross-institute admission access denied.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role = 'counsellor' AND v_adm.counsellor_id IS DISTINCT FROM v_actor.id THEN
    RAISE EXCEPTION 'Forbidden: counsellor can only transition assigned admissions.'
      USING ERRCODE = '42501';
  END IF;

  -- 3B. Optimistic concurrency check (DEF-3): reject stale version with P0409
  --     Checked AFTER idempotency hit so identical completed retries still return prior result.
  IF p_expected_updated_at IS NOT NULL THEN
    IF v_adm.updated_at IS NULL
       OR date_trunc('milliseconds', v_adm.updated_at) IS DISTINCT FROM date_trunc('milliseconds', p_expected_updated_at) THEN
      RAISE EXCEPTION 'This admission was updated by another user. Refresh the admission and review the latest details before saving again.'
        USING ERRCODE = 'P0409';
    END IF;
  END IF;

  -- Guarantee monotonic updated_at advancement even for rapid back-to-back transitions
  v_now := GREATEST(clock_timestamp(), COALESCE(v_adm.updated_at + interval '1 millisecond', clock_timestamp()));

  -- 4. Lock student row (if enrolled) and fee account row in fixed lock order
  SELECT *
    INTO v_stu
  FROM public.students
  WHERE admission_id = v_adm.id
  FOR UPDATE;

  SELECT *
    INTO v_fa
  FROM public.student_fee_accounts
  WHERE admission_id = v_adm.id
  ORDER BY created_at DESC NULLS LAST, id DESC
  LIMIT 1
  FOR UPDATE;

  -- 5. Resolve authoritative new course fee from public.courses
  SELECT id, course_name, price, status
    INTO v_course
  FROM public.courses
  WHERE id = p_new_course_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Course % not found.', p_new_course_id
      USING ERRCODE = 'P0002';
  END IF;

  v_prev_category := COALESCE(NULLIF(btrim(v_adm.training_category), ''), 'Normal Training');
  v_next_category := CASE
    WHEN p_new_training_category = 'Personal Training' THEN 'Personal Training'
    ELSE 'Normal Training'
  END;
  v_is_change := (v_next_category <> v_prev_category) OR (v_adm.course_id IS DISTINCT FROM v_course.id);

  v_prev_fee := COALESCE(v_adm.course_fee, 0);
  v_prev_discount := COALESCE(v_adm.discount, 0);
  v_prev_net := COALESCE(v_adm.net_payable, GREATEST(0, v_prev_fee - v_prev_discount));
  v_std_fee := COALESCE(v_course.price, 0);

  IF v_std_fee <= 0 THEN
    RAISE EXCEPTION 'Authoritative standard fee for course % is not configured (> 0 required).', v_course.id
      USING ERRCODE = '22023';
  END IF;

  -- Never blindly transfer previous course discount on a course/training change
  v_new_discount := CASE
    WHEN p_manual_discount IS NOT NULL THEN p_manual_discount
    WHEN v_is_change THEN v_applicable_discount
    ELSE v_prev_discount
  END;

  IF v_new_discount < 0 OR v_new_discount > v_std_fee THEN
    RAISE EXCEPTION 'Discount (%) must be between 0 and standard fee (%).', v_new_discount, v_std_fee
      USING ERRCODE = '22023';
  END IF;

  v_discount_pct := ROUND((v_new_discount / v_std_fee) * 100.0, 2);

  IF v_is_sales AND (v_new_discount <> CASE WHEN v_is_change THEN v_applicable_discount ELSE v_prev_discount END) THEN
    IF v_new_discount > 0 AND btrim(COALESCE(p_discount_reason, '')) = '' THEN
      RAISE EXCEPTION 'A discount reason is required for manual discount overrides.'
        USING ERRCODE = '22023';
    END IF;
    IF v_discount_pct > COALESCE(p_sales_max_discount_percent, 10) THEN
      RAISE EXCEPTION 'Discount of % percent exceeds Sales authorization limit (% percent). Admin approval required.', v_discount_pct, COALESCE(p_sales_max_discount_percent, 10)
        USING ERRCODE = '42501';
    END IF;
  END IF;

  v_new_net := ROUND(v_std_fee - v_new_discount, 2);

  -- 6. Compute verified paid amount WITHOUT double-counting across payment sources
  IF v_stu.id IS NOT NULL THEN
    IF to_regclass('public.student_payments') IS NOT NULL THEN
      EXECUTE $q$
        SELECT COUNT(*),
               COALESCE(SUM(CASE
                 WHEN lower(COALESCE(status, '')) NOT IN ('rejected', 'reversed', 'refunded', 'cancelled', 'failed', 'pending', 'pending verification')
                  AND lower(COALESCE(verification_status, '')) NOT IN ('rejected', 'reversed', 'refunded', 'cancelled', 'failed', 'pending', 'pending verification')
                  AND (lower(COALESCE(verification_status, '')) = 'verified' OR lower(COALESCE(status, '')) IN ('approved', 'success'))
                 THEN COALESCE(paid_amount, 0)
                 ELSE 0
               END), 0)
        FROM public.student_payments
        WHERE student_id = $1
      $q$
      INTO v_sp_count, v_verified_paid
      USING v_stu.id;
    END IF;

    IF v_sp_count = 0 THEN
      SELECT COALESCE(SUM(CASE
               WHEN lower(COALESCE(status, '')) NOT IN ('rejected', 'reversed', 'refunded', 'cancelled', 'failed', 'pending', 'pending verification')
                AND lower(COALESCE(verification_status, '')) NOT IN ('rejected', 'reversed', 'refunded', 'cancelled', 'failed', 'pending', 'pending verification')
                AND (lower(COALESCE(verification_status, '')) = 'verified' OR lower(COALESCE(status, '')) IN ('approved', 'success'))
               THEN COALESCE(amount, 0)
               ELSE 0
             END), 0)
        INTO v_verified_paid
      FROM public.payments
      WHERE student_id = v_stu.id;
    END IF;
  END IF;

  v_signed_balance := ROUND(v_new_net - v_verified_paid, 2);
  v_overpayment := CASE WHEN v_signed_balance < 0 THEN ABS(v_signed_balance) ELSE 0 END;
  v_revised_outstanding := GREATEST(0, v_signed_balance);
  v_balance_status := CASE
    WHEN v_signed_balance < 0 THEN 'overpayment'
    WHEN v_signed_balance > 0 THEN 'due'
    ELSE 'settled'
  END;

  IF v_overpayment > 0 AND NOT v_is_admin THEN
    RAISE EXCEPTION 'Overpayment credit (%) requires Admin or Super Admin authorization.', v_overpayment
      USING ERRCODE = '42501';
  END IF;

  -- 7. Validate consultant (mandatory for Personal Training; active, same tenant, institute-eligible)
  IF v_stu.id IS NOT NULL THEN
    SELECT consultant_id, consultant_name
      INTO v_prev_cons_id, v_prev_cons_name
    FROM public.student_dashboard_profiles
    WHERE student_id = v_stu.id;
  END IF;

  v_next_cons_id := COALESCE(p_consultant_id, v_prev_cons_id);
  v_next_cons_name := v_prev_cons_name;

  IF v_next_category = 'Personal Training' AND v_next_cons_id IS NULL THEN
    RAISE EXCEPTION 'Assign Consultant is required for Personal Training.'
      USING ERRCODE = '22023';
  END IF;

  IF v_next_cons_id IS NOT NULL THEN
    SELECT id, full_name, role, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access
      INTO v_cons
    FROM public.profiles
    WHERE id = v_next_cons_id;

    IF NOT FOUND OR COALESCE(v_cons.is_active, false) = false THEN
      RAISE EXCEPTION 'Selected consultant is inactive or does not exist.'
        USING ERRCODE = '22023';
    END IF;

    IF v_cons.tenant_id <> v_adm.tenant_id THEN
      RAISE EXCEPTION 'Forbidden: selected consultant belongs to another tenant.'
        USING ERRCODE = '42501';
    END IF;

    IF COALESCE(v_cons.tenant_wide_access, false) = false
       AND v_adm.institute_id IS NOT NULL
       AND v_cons.institute_id IS DISTINCT FROM v_adm.institute_id
       AND NOT (COALESCE(v_cons.allowed_institutes, ARRAY[]::text[]) @> ARRAY[v_adm.institute_id]) THEN
      RAISE EXCEPTION 'Forbidden: selected consultant is not authorized for institute %.', v_adm.institute_id
        USING ERRCODE = '42501';
    END IF;

    v_next_cons_name := v_cons.full_name;
  END IF;

  -- 8. Apply all updates atomically (payments/receipts/invoices NEVER modified)
  UPDATE public.admissions
  SET course_id = v_course.id,
      training_category = v_next_category,
      training_mode = COALESCE(p_new_training_mode, training_mode),
      batch_id = COALESCE(p_new_batch_id, batch_id),
      course_fee = v_std_fee,
      discount = v_new_discount,
      discount_reason = COALESCE(NULLIF(btrim(COALESCE(p_discount_reason, '')), ''), discount_reason),
      net_payable = v_new_net,
      updated_at = v_now
  WHERE id = v_adm.id;

  IF v_stu.id IS NOT NULL THEN
    UPDATE public.students
    SET course_id = v_course.id,
        batch_id = COALESCE(p_new_batch_id, batch_id),
        total_fee = v_new_net,
        outstanding_amount = v_revised_outstanding,
        updated_at = v_now
    WHERE id = v_stu.id;

    INSERT INTO public.student_dashboard_profiles (
      student_id, tenant_id, consultant_id, consultant_name, updated_at
    ) VALUES (
      v_stu.id, v_adm.tenant_id, v_next_cons_id, v_next_cons_name, v_now
    )
    ON CONFLICT (student_id) DO UPDATE SET
      consultant_id = EXCLUDED.consultant_id,
      consultant_name = EXCLUDED.consultant_name,
      updated_at = EXCLUDED.updated_at;
  END IF;

  IF v_fa.id IS NOT NULL THEN
    UPDATE public.student_fee_accounts
    SET original_fee = v_std_fee,
        discount = v_new_discount,
        net_payable = v_new_net,
        outstanding_balance = v_revised_outstanding,
        updated_at = v_now
    WHERE id = v_fa.id;
  END IF;

  IF v_adm.lead_id IS NOT NULL THEN
    UPDATE public.leads
    SET training_preference = COALESCE(p_new_training_mode, training_preference),
        updated_at = v_now
    WHERE id = v_adm.lead_id;
  END IF;

  v_result := jsonb_build_object(
    'admission_id', v_adm.id,
    'student_id', v_stu.id,
    'converted', (v_next_category <> v_prev_category),
    'course_changed', (v_adm.course_id IS DISTINCT FROM v_course.id),
    'previous_training_type', v_prev_category,
    'new_training_type', v_next_category,
    'previous_course_fee', v_prev_fee,
    'previous_discount', v_prev_discount,
    'previous_net_fee', v_prev_net,
    'new_standard_fee', v_std_fee,
    'new_applicable_discount', v_applicable_discount,
    'new_discount', v_new_discount,
    'new_net_fee', v_new_net,
    'verified_paid_amount', v_verified_paid,
    'signed_balance', v_signed_balance,
    'revised_outstanding', v_revised_outstanding,
    'overpayment_amount', v_overpayment,
    'balance_status', v_balance_status,
    'consultant_id', v_next_cons_id,
    'consultant_name', v_next_cons_name,
    'effective_date', p_effective_date,
    'updated_at', v_now
  );

  -- 9. Append immutable audit log INSIDE the same transaction
  INSERT INTO public.audit_logs (
    id, user_id, user_email, action, module, record_id, payload, created_at
  ) VALUES (
    gen_random_uuid(),
    v_actor.id,
    v_actor.email,
    'ADMISSION_UPDATED_OR_CONVERTED',
    'ADMISSIONS',
    v_adm.id::text,
    jsonb_build_object(
      'user_name', v_actor.full_name,
      'user_role', v_actor.role,
      'tenant_id', v_adm.tenant_id,
      'old_value', jsonb_build_object(
        'course_id', v_adm.course_id,
        'training_category', v_prev_category,
        'course_fee', v_prev_fee,
        'discount', v_prev_discount,
        'net_payable', v_prev_net,
        'consultant_id', v_prev_cons_id,
        'consultant_name', v_prev_cons_name,
        'updated_at', v_adm.updated_at
      ),
      'new_value', v_result || jsonb_build_object('conversion_note', p_conversion_note)
    ),
    v_now
  );

  -- 10. Complete idempotency record INSIDE the same transaction (cannot diverge)
  IF v_idem_key IS NOT NULL THEN
    UPDATE public.idempotency_keys
    SET status = 'completed',
        result = v_result,
        completed_at = v_now
    WHERE tenant_id = v_actor.tenant_id
      AND actor_id = v_actor.id::text
      AND key = v_idem_key;
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.transition_admission_course_atomic(
  uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric, timestamptz
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.transition_admission_course_atomic(
  uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric, timestamptz
) TO service_role;
