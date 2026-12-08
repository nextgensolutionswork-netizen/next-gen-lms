-- Prepared for separate approval (NOT executed automatically).
-- Provides database-level ACID transactional integrity and concurrency protection
-- across multi-instance Vercel deployments for SAP complimentary activation and paid renewal.

-- 1. Prevent duplicate SAP user IDs on active/provisioned allocations within a system.
CREATE UNIQUE INDEX IF NOT EXISTS ux_sap_allocations_active_user_per_system
  ON public.sap_server_allocations (system_id, upper(sap_user_id))
  WHERE status <> 'Pending Allocation' AND sap_user_id <> 'PENDING';

-- 2. Prevent repeated complimentary activation for the same student, enrollment, and server type.
CREATE UNIQUE INDEX IF NOT EXISTS ux_sap_allocations_complimentary_per_enrollment
  ON public.sap_server_allocations (student_id, COALESCE(enrollment_id, ''), server_type)
  WHERE complimentary_consumed = true AND server_type IS NOT NULL;

-- 3. Prevent cross-allocation payment reuse at the database level.
CREATE INDEX IF NOT EXISTS ix_sap_allocations_applied_payment_ids_gin
  ON public.sap_server_allocations USING gin (applied_payment_ids);

-- 4. Atomic complimentary activation + mandatory audit log in a single DB transaction.
CREATE OR REPLACE FUNCTION crm_private.confirm_sap_provisioning_tx(
  p_allocation_id text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text,
  p_sap_user_id text,
  p_sap_password text,
  p_provisioning_reference text,
  p_valid_from date,
  p_valid_to date
)
RETURNS public.sap_server_allocations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, crm_private
AS $$
DECLARE
  v_alloc public.sap_server_allocations;
  v_sibling_exists boolean;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_alloc
  FROM public.sap_server_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found: %', p_allocation_id USING ERRCODE = 'P0002';
  END IF;

  IF v_alloc.status <> 'Pending Allocation' OR v_alloc.provisioning_status = 'provisioned' OR COALESCE(v_alloc.complimentary_consumed, false) THEN
    RAISE EXCEPTION 'Allocation is already "%" and cannot be re-activated.', v_alloc.status USING ERRCODE = '23505';
  END IF;

  IF COALESCE(v_alloc.is_complimentary, false) AND v_alloc.server_type IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.sap_server_allocations
      WHERE student_id = v_alloc.student_id
        AND server_type = v_alloc.server_type
        AND complimentary_consumed = true
        AND id <> v_alloc.id
        AND (v_alloc.enrollment_id IS NULL OR enrollment_id = v_alloc.enrollment_id)
    ) INTO v_sibling_exists;

    IF v_sibling_exists THEN
      RAISE EXCEPTION 'Complimentary % entitlement already consumed for this enrollment.', v_alloc.server_type USING ERRCODE = '23505';
    END IF;
  END IF;

  UPDATE public.sap_server_allocations
  SET sap_user_id = p_sap_user_id,
      sap_password = p_sap_password,
      provisioning_status = 'provisioned',
      sap_provisioned_at = v_now,
      provisioning_reference = p_provisioning_reference,
      activated_at = v_now,
      valid_from = p_valid_from,
      valid_to = p_valid_to,
      status = 'Active – Complimentary',
      complimentary_consumed = true,
      allocated_by = p_actor_id::text,
      updated_at = v_now
  WHERE id = p_allocation_id
  RETURNING * INTO v_alloc;

  INSERT INTO public.audit_logs (
    user_id, user_email, module, action, record_id, payload, created_at
  ) VALUES (
    p_actor_id,
    COALESCE(NULLIF(p_actor_name, ''), p_actor_id::text || '@lms.internal'),
    'ACADEMICS',
    'SAP_PROVISIONING_CONFIRMED',
    v_alloc.id,
    jsonb_build_object(
      'tenant_id', COALESCE(v_alloc.tenant_id, 'default'),
      'institute_id', v_alloc.institute_id,
      'actor_id', p_actor_id,
      'user_name', p_actor_name,
      'user_role', p_actor_role,
      'new_value', jsonb_build_object(
        'sap_user_id', v_alloc.sap_user_id,
        'provisioning_reference', v_alloc.provisioning_reference,
        'institute_id', v_alloc.institute_id,
        'status', v_alloc.status,
        'valid_from', v_alloc.valid_from,
        'valid_to', v_alloc.valid_to,
        'complimentary_consumed', v_alloc.complimentary_consumed
      )
    ),
    v_now
  );

  RETURN v_alloc;
END;
$$;

-- 5. Atomic paid renewal + payment consumption + mandatory audit log in a single DB transaction.
CREATE OR REPLACE FUNCTION crm_private.renew_sap_allocation_tx(
  p_allocation_id text,
  p_payment_id text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_role text,
  p_provisioning_reference text,
  p_valid_from date,
  p_valid_to date
)
RETURNS public.sap_server_allocations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, crm_private
AS $$
DECLARE
  v_alloc public.sap_server_allocations;
  v_payment public.student_payments;
  v_payment_used boolean;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_alloc
  FROM public.sap_server_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found: %', p_allocation_id USING ERRCODE = 'P0002';
  END IF;

  IF v_alloc.status IN ('Pending Allocation', 'Revoked', 'Suspended', 'Cancelled') THEN
    RAISE EXCEPTION 'Allocation status "%" is not eligible for paid renewal.', v_alloc.status USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_payment
  FROM public.student_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND OR v_payment.student_id <> v_alloc.student_id THEN
    RAISE EXCEPTION 'Verified Server Fee payment not found for this student.' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_payment.payment_category, '') <> 'SERVER_FEE' THEN
    RAISE EXCEPTION 'Paid renewal requires a SERVER_FEE payment.' USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.sap_server_allocations
    WHERE applied_payment_ids @> ARRAY[p_payment_id]::text[]
  ) INTO v_payment_used;

  IF v_payment_used OR (v_payment.sap_allocation_id IS NOT NULL AND v_payment.sap_allocation_id <> v_alloc.id) THEN
    RAISE EXCEPTION 'Payment % has already been consumed by an SAP allocation.', p_payment_id USING ERRCODE = '23505';
  END IF;

  UPDATE public.sap_server_allocations
  SET valid_from = p_valid_from,
      valid_to = p_valid_to,
      status = 'Active – Paid',
      provisioning_status = 'provisioned',
      provisioning_reference = COALESCE(p_provisioning_reference, provisioning_reference),
      applied_payment_ids = array_append(COALESCE(applied_payment_ids, ARRAY[]::text[]), p_payment_id),
      updated_at = v_now
  WHERE id = p_allocation_id
  RETURNING * INTO v_alloc;

  UPDATE public.student_payments
  SET sap_allocation_id = v_alloc.id,
      server_expiry_date = p_valid_to
  WHERE id = p_payment_id;

  INSERT INTO public.audit_logs (
    user_id, user_email, module, action, record_id, payload, created_at
  ) VALUES (
    p_actor_id,
    COALESCE(NULLIF(p_actor_name, ''), p_actor_id::text || '@lms.internal'),
    'ACADEMICS',
    'SAP_SERVER_RENEWED',
    v_alloc.id,
    jsonb_build_object(
      'tenant_id', COALESCE(v_alloc.tenant_id, 'default'),
      'institute_id', v_alloc.institute_id,
      'actor_id', p_actor_id,
      'user_name', p_actor_name,
      'user_role', p_actor_role,
      'new_value', jsonb_build_object(
        'payment_id', p_payment_id,
        'server_type', v_alloc.server_type,
        'valid_from', v_alloc.valid_from,
        'valid_to', v_alloc.valid_to,
        'status', v_alloc.status
      )
    ),
    v_now
  );

  RETURN v_alloc;
END;
$$;
