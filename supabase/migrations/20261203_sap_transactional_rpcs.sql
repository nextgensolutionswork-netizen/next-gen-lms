-- ============================================================================
-- Migration: 20261203_sap_transactional_rpcs.sql (Revision 3)
-- Purpose: Fail-closed historical preflight against actual public.payments schema,
--          DB-authoritative Asia/Kolkata validity calculations, ACID transactional
--          RPCs, payment-consumption ledger with tenant/institute isolation,
--          stale-snapshot write protection in commit_fee_workflow, and hardened
--          RLS/ACLs. Preserves all 32 pending SAP allocations & 16 pending payments.
-- Status: SUBMITTED FOR REVIEW — DO NOT EXECUTE WITHOUT APPROVAL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Fail-Closed Historical Data Preflight (aborts on any unresolved conflict)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_count integer;
BEGIN
  -- 1. Missing system_id or client_number
  SELECT COUNT(*) INTO v_count
  FROM public.sap_server_allocations
  WHERE system_id IS NULL OR BTRIM(COALESCE(client_number, '')) = '';
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % sap_server_allocations row(s) missing system_id or client_number.', v_count;
  END IF;

  -- 2. Duplicate SAP usernames within (system_id, client_number) scope
  SELECT COUNT(*) INTO v_count
  FROM (
    SELECT system_id, client_number, UPPER(BTRIM(sap_user_id))
    FROM public.sap_server_allocations
    WHERE sap_user_id IS NOT NULL AND BTRIM(sap_user_id) <> '' AND UPPER(BTRIM(sap_user_id)) <> 'PENDING'
    GROUP BY 1, 2, 3
    HAVING COUNT(*) > 1
  ) dup_users;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % duplicate SAP username group(s) found within (system_id, client_number).', v_count;
  END IF;

  -- 3. Missing enrollment_id on complimentary allocations
  SELECT COUNT(*) INTO v_count
  FROM public.sap_server_allocations
  WHERE COALESCE(is_complimentary, false) = true AND enrollment_id IS NULL;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % complimentary allocation(s) missing enrollment_id.', v_count;
  END IF;

  -- 4. Duplicate complimentary consumption per (student_id, enrollment_id, server_type)
  SELECT COUNT(*) INTO v_count
  FROM (
    SELECT student_id, enrollment_id, server_type
    FROM public.sap_server_allocations
    WHERE COALESCE(complimentary_consumed, false) = true AND server_type IS NOT NULL
    GROUP BY 1, 2, 3
    HAVING COUNT(*) > 1
  ) dup_comp;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % duplicate complimentary consumption group(s) found.', v_count;
  END IF;

  -- 5. Invalid or missing payment references in applied_payment_ids (authoritative public.payments)
  SELECT COUNT(*) INTO v_count
  FROM public.sap_server_allocations a
  CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.applied_payment_ids, '[]'::jsonb)) AS pid
  WHERE pid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.id = pid::uuid);
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % invalid or dangling payment reference(s) in applied_payment_ids.', v_count;
  END IF;

  -- 6. Duplicate historical payment consumption across applied_payment_ids
  SELECT COUNT(*) INTO v_count
  FROM (
    SELECT pid::uuid AS payment_id
    FROM public.sap_server_allocations a
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.applied_payment_ids, '[]'::jsonb)) AS pid
    GROUP BY 1
    HAVING COUNT(*) > 1
  ) dup_pay;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % payment(s) referenced by multiple allocations in applied_payment_ids.', v_count;
  END IF;

  -- 7. Conflicting public.payments.sap_allocation_id links (sap_allocation_id is text on public.payments)
  SELECT COUNT(*) INTO v_count
  FROM public.payments p
  LEFT JOIN public.sap_server_allocations a
    ON p.sap_allocation_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND a.id = p.sap_allocation_id::uuid
  WHERE NULLIF(BTRIM(COALESCE(p.sap_allocation_id, '')), '') IS NOT NULL
    AND (
      a.id IS NULL
      OR p.student_id <> a.student_id
      OR NOT (COALESCE(a.applied_payment_ids, '[]'::jsonb) @> jsonb_build_array(p.id::text))
    );
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % conflicting public.payments.sap_allocation_id link(s) detected.', v_count;
  END IF;

  -- 8. Tenant and institute inconsistencies between allocations and students
  SELECT COUNT(*) INTO v_count
  FROM public.sap_server_allocations a
  JOIN public.students s ON s.id = a.student_id
  WHERE COALESCE(a.tenant_id, 'default') <> COALESCE(s.tenant_id, 'default')
     OR (a.institute_id IS NOT NULL AND s.institute_id IS NOT NULL AND a.institute_id <> s.institute_id);
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Preflight failed: % tenant/institute mismatch(es) between sap_server_allocations and students.', v_count;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- A. Indexes, Constraints, Hardened Payment Ledger & Non-Destructive Backfill
-- ----------------------------------------------------------------------------

DROP INDEX IF EXISTS public.sap_server_allocations_system_sap_user_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS sap_server_allocations_system_client_sap_user_uidx
  ON public.sap_server_allocations (system_id, client_number, UPPER(sap_user_id))
  WHERE sap_user_id IS NOT NULL
    AND sap_user_id <> ''
    AND sap_user_id <> 'PENDING';

CREATE UNIQUE INDEX IF NOT EXISTS ux_sap_allocations_complimentary_per_enrollment
  ON public.sap_server_allocations (student_id, enrollment_id, server_type)
  WHERE complimentary_consumed = true
    AND server_type IS NOT NULL
    AND enrollment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sap_payment_consumptions (
  payment_id UUID PRIMARY KEY REFERENCES public.payments(id) ON DELETE RESTRICT,
  allocation_id UUID NOT NULL REFERENCES public.sap_server_allocations(id) ON DELETE RESTRICT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT NOT NULL,
  consumed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sap_payment_consumptions
  ADD COLUMN IF NOT EXISTS institute_id TEXT;

ALTER TABLE public.sap_payment_consumptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sap_payment_consumptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sap_payment_consumptions TO authenticated;
GRANT ALL ON public.sap_payment_consumptions TO service_role;

DROP POLICY IF EXISTS "Staff view SAP payment consumptions" ON public.sap_payment_consumptions;
CREATE POLICY "Staff view SAP payment consumptions" ON public.sap_payment_consumptions
  FOR SELECT TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'support', 'accountant')
    AND (
      crm_private.get_current_user_role() = 'super_admin'
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND COALESCE(p.is_active, false) = true
          AND p.tenant_id = sap_payment_consumptions.tenant_id
          AND (
            (p.role = 'admin' AND COALESCE(p.tenant_wide_access, false) = true)
            OR (
              sap_payment_consumptions.institute_id IS NOT NULL
              AND (
                sap_payment_consumptions.institute_id = p.institute_id
                OR sap_payment_consumptions.institute_id = ANY(COALESCE(p.allowed_institutes, ARRAY[]::text[]))
              )
            )
          )
      )
    )
  );

-- Strictly insert historical consumptions verified by preflight (no silent ON CONFLICT discard).
INSERT INTO public.sap_payment_consumptions (payment_id, allocation_id, tenant_id, institute_id)
SELECT
  pid::uuid AS payment_id,
  a.id AS allocation_id,
  a.tenant_id,
  a.institute_id
FROM public.sap_server_allocations a
CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(a.applied_payment_ids, '[]'::jsonb)) AS pid
WHERE NOT EXISTS (
  SELECT 1 FROM public.sap_payment_consumptions c WHERE c.payment_id = pid::uuid
);

-- Non-destructive NULL-only metadata backfill on public.payments (never alters status/verification_status/amount).
UPDATE public.payments p
SET
  institute_id = COALESCE(p.institute_id, sfa.institute_id, stu.institute_id),
  institute_name = COALESCE(p.institute_name, sfa.institute_name, stu.institute_name)
FROM public.students stu
LEFT JOIN public.student_fee_accounts sfa ON sfa.student_id = stu.id AND sfa.tenant_id = stu.tenant_id
WHERE p.student_id = stu.id
  AND (p.institute_id IS NULL OR p.institute_name IS NULL)
  AND COALESCE(sfa.institute_id, stu.institute_id) IS NOT NULL;

UPDATE public.payments p
SET
  institute_id = COALESCE(p.institute_id, NULLIF(sp->>'institute_id', '')),
  institute_name = COALESCE(p.institute_name, NULLIF(sp->>'institute_name', '')),
  payment_category = COALESCE(p.payment_category, NULLIF(sp->>'payment_category', '')),
  fee_category = COALESCE(p.fee_category, NULLIF(sp->>'fee_category', '')),
  server_type = COALESCE(p.server_type, NULLIF(sp->>'server_type', '')),
  server_validity_months = COALESCE(p.server_validity_months, NULLIF(sp->>'server_validity_months', '')::integer),
  server_start_date = COALESCE(p.server_start_date, NULLIF(sp->>'server_start_date', '')::date),
  server_expiry_date = COALESCE(p.server_expiry_date, NULLIF(sp->>'server_expiry_date', '')::date),
  sap_allocation_id = COALESCE(p.sap_allocation_id, NULLIF(sp->>'sap_allocation_id', ''))
FROM public.fee_workflow_state fws
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(fws.snapshot->'studentPayments', '[]'::jsonb)) AS sp
WHERE fws.tenant_id = p.tenant_id
  AND (
    p.external_payment_id = sp->>'id'
    OR (
      (sp->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND p.id = (sp->>'id')::uuid
    )
    OR p.id = regexp_replace(md5('pay:' || p.tenant_id || ':' || (sp->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
  )
  AND (
    p.institute_id IS NULL
    OR p.payment_category IS NULL
    OR p.fee_category IS NULL
    OR (NULLIF(sp->>'server_type', '') IS NOT NULL AND p.server_type IS NULL)
    OR (NULLIF(sp->>'sap_allocation_id', '') IS NOT NULL AND p.sap_allocation_id IS NULL)
  );

-- ----------------------------------------------------------------------------
-- B. Prevent Direct Client Writes & Align Read RLS + Password ACLs
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Super Admins manage SAP allocations" ON public.sap_server_allocations;
DROP POLICY IF EXISTS "Staff manage SAP allocations" ON public.sap_server_allocations;
DROP POLICY IF EXISTS "Staff view SAP allocations" ON public.sap_server_allocations;

CREATE POLICY "Staff view SAP allocations" ON public.sap_server_allocations
  FOR SELECT TO authenticated
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'support', 'trainer', 'onboarding_team', 'accountant')
    AND (
      crm_private.get_current_user_role() = 'super_admin'
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND COALESCE(p.is_active, false) = true
          AND p.tenant_id = sap_server_allocations.tenant_id
          AND (
            (p.role = 'admin' AND COALESCE(p.tenant_wide_access, false) = true)
            OR (
              sap_server_allocations.institute_id IS NOT NULL
              AND (
                sap_server_allocations.institute_id = p.institute_id
                OR sap_server_allocations.institute_id = ANY(COALESCE(p.allowed_institutes, ARRAY[]::text[]))
              )
              AND (
                p.role <> 'trainer'
                OR EXISTS (
                  SELECT 1
                  FROM public.students st
                  JOIN public.batches b ON b.id = st.batch_id
                  WHERE st.id = sap_server_allocations.student_id
                    AND b.trainer_id = p.id
                )
              )
            )
          )
      )
    )
  );

REVOKE ALL ON public.sap_server_allocations FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, tenant_id, institute_id, institute_name, student_id, enrollment_id,
  student_name, admission_number, course_id, course_name, system_id, system_name,
  server_host, sid, instance_number, client_number, sap_user_id, server_type,
  is_complimentary, entitlement_amount, entitlement_months, entitlement_key,
  complimentary_consumed, activated_at, applied_payment_ids, provisioning_status,
  sap_provisioned_at, provisioning_reference, valid_from, valid_to, status,
  allocated_by, created_at, updated_at
) ON public.sap_server_allocations TO authenticated;
GRANT ALL ON public.sap_server_allocations TO service_role;

-- ----------------------------------------------------------------------------
-- C. Private Transactional Functions (crm_private) + Restricted Wrappers
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION crm_private.normalize_payment_state(
  p_status text,
  p_verification_status text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_status text := LOWER(BTRIM(COALESCE(p_status, '')));
  v_ver text := LOWER(BTRIM(COALESCE(p_verification_status, '')));
BEGIN
  IF v_status IN ('void', 'voided') OR v_ver IN ('void', 'voided') THEN
    RETURN 'voided';
  END IF;
  IF v_status = 'refunded' OR v_ver = 'refunded' THEN
    RETURN 'refunded';
  END IF;
  IF v_status IN ('rejected', 'failed', 'cancelled') OR v_ver IN ('rejected', 'failed') THEN
    RETURN 'rejected';
  END IF;
  IF v_status IN ('pending', 'pending approval') OR v_ver IN ('pending', 'pending verification') THEN
    RETURN 'pending';
  END IF;
  IF v_ver <> '' THEN
    IF v_ver = 'verified' AND v_status IN ('', 'approved', 'success', 'verified') THEN
      RETURN 'approved';
    END IF;
    RETURN 'pending';
  END IF;
  IF v_status IN ('approved', 'success') THEN
    RETURN 'approved';
  END IF;
  RETURN 'pending';
END;
$$;

CREATE OR REPLACE FUNCTION crm_private.confirm_sap_provisioning_tx(
  p_allocation_id uuid,
  p_actor_id uuid,
  p_sap_user_id text,
  p_sap_password text,
  p_provisioning_reference text,
  p_activation_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_alloc public.sap_server_allocations%ROWTYPE;
  v_sibling_exists boolean;
  v_now timestamptz := NOW();
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_valid_from date;
  v_valid_to date;
  v_months integer;
  v_clean_user_id text := UPPER(BTRIM(COALESCE(p_sap_user_id, '')));
  v_clean_ref text := BTRIM(COALESCE(p_provisioning_reference, ''));
BEGIN
  IF v_clean_user_id = '' OR v_clean_user_id = 'PENDING' THEN
    RAISE EXCEPTION 'SAP User ID cannot be empty or PENDING.' USING ERRCODE = '22023';
  END IF;
  IF BTRIM(COALESCE(p_sap_password, '')) = '' OR LENGTH(BTRIM(p_sap_password)) < 6 THEN
    RAISE EXCEPTION 'A valid SAP password (min 6 chars) is required.' USING ERRCODE = '22023';
  END IF;
  IF LENGTH(v_clean_ref) < 3 THEN
    RAISE EXCEPTION 'Provisioning reference is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM public.profiles
  WHERE id = p_actor_id;

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: Active actor profile required.' USING ERRCODE = '42501';
  END IF;
  IF v_actor.role NOT IN ('super_admin', 'admin', 'support') THEN
    RAISE EXCEPTION 'Forbidden: Role "%" cannot confirm SAP provisioning.', v_actor.role USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_alloc
  FROM public.sap_server_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Fail-closed mandatory ownership fields
  IF v_alloc.student_id IS NULL OR v_alloc.tenant_id IS NULL OR v_alloc.institute_id IS NULL
     OR v_alloc.enrollment_id IS NULL OR v_alloc.server_type IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Allocation is missing mandatory student, enrollment, tenant, institute, or server_type ownership.' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(v_alloc.is_complimentary, false) = false THEN
    RAISE EXCEPTION 'Allocation is not eligible for complimentary activation.' USING ERRCODE = '23514';
  END IF;

  IF v_actor.role <> 'super_admin' THEN
    IF v_actor.tenant_id IS NULL OR COALESCE(v_actor.tenant_id <> v_alloc.tenant_id, true) THEN
      RAISE EXCEPTION 'Forbidden: Cross-tenant SAP provisioning denied.' USING ERRCODE = '42501';
    END IF;
    IF NOT (v_actor.role = 'admin' AND COALESCE(v_actor.tenant_wide_access, false) = true) THEN
      IF NOT COALESCE(
        (v_actor.institute_id IS NOT NULL AND v_alloc.institute_id = v_actor.institute_id)
        OR v_alloc.institute_id = ANY(COALESCE(v_actor.allowed_institutes, ARRAY[]::text[])),
        false
      ) THEN
        RAISE EXCEPTION 'Forbidden: Cross-institute SAP provisioning denied.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF v_alloc.status <> 'Pending Allocation'
     OR v_alloc.provisioning_status = 'provisioned'
     OR COALESCE(v_alloc.complimentary_consumed, false) = true THEN
    RAISE EXCEPTION 'Allocation is already "%" and cannot be re-activated.', v_alloc.status USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.sap_server_allocations
    WHERE student_id = v_alloc.student_id
      AND enrollment_id = v_alloc.enrollment_id
      AND server_type = v_alloc.server_type
      AND complimentary_consumed = true
      AND id <> v_alloc.id
  ) INTO v_sibling_exists;

  IF v_sibling_exists THEN
    RAISE EXCEPTION 'Complimentary % entitlement has already been consumed for this enrollment.', v_alloc.server_type USING ERRCODE = '23505';
  END IF;

  -- Database-authoritative complimentary validity in Asia/Kolkata
  v_months := CASE
    WHEN v_alloc.server_type = 'SAP_ECC' THEN 3
    WHEN v_alloc.server_type = 'SAP_S4HANA' THEN 1
    ELSE 0
  END;
  IF v_months = 0 THEN
    RAISE EXCEPTION 'Unsupported server_type "%" for complimentary activation.', v_alloc.server_type USING ERRCODE = '23514';
  END IF;

  v_valid_from := COALESCE(p_activation_date, v_today_ist);
  v_valid_to := (v_valid_from + make_interval(months => v_months))::date;

  UPDATE public.sap_server_allocations
  SET sap_user_id = v_clean_user_id,
      sap_password = p_sap_password,
      provisioning_status = 'provisioned',
      sap_provisioned_at = v_now,
      provisioning_reference = v_clean_ref,
      activated_at = v_now,
      valid_from = v_valid_from,
      valid_to = v_valid_to,
      status = 'Active – Complimentary',
      complimentary_consumed = true,
      allocated_by = p_actor_id,
      updated_at = v_now
  WHERE id = p_allocation_id
  RETURNING * INTO v_alloc;

  INSERT INTO public.audit_logs (
    user_id, user_email, module, action, record_id, payload
  ) VALUES (
    p_actor_id,
    COALESCE(NULLIF(BTRIM(v_actor.email), ''), 'system@next-generpsolutions.com'),
    'ACADEMICS',
    'SAP_PROVISIONING_CONFIRMED',
    v_alloc.id::text,
    jsonb_build_object(
      'user_name', COALESCE(v_actor.full_name, v_actor.email, 'Authorized Staff'),
      'user_role', v_actor.role,
      'tenant_id', v_alloc.tenant_id,
      'new_value', jsonb_build_object(
        'sap_user_id', v_alloc.sap_user_id,
        'provisioning_reference', v_alloc.provisioning_reference,
        'institute_id', v_alloc.institute_id,
        'status', v_alloc.status,
        'provisioning_status', v_alloc.provisioning_status,
        'valid_from', v_alloc.valid_from,
        'valid_to', v_alloc.valid_to,
        'complimentary_consumed', v_alloc.complimentary_consumed
      )
    )
  );

  RETURN (to_jsonb(v_alloc) - 'sap_password') || jsonb_build_object('sap_password', '');
END;
$$;

DROP FUNCTION IF EXISTS public.renew_sap_allocation_tx(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS crm_private.renew_sap_allocation_tx(uuid, uuid, uuid, text);

CREATE OR REPLACE FUNCTION crm_private.renew_sap_allocation_tx(
  p_allocation_id uuid,
  p_payment_id text,
  p_actor_id uuid,
  p_provisioning_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_alloc public.sap_server_allocations%ROWTYPE;
  v_alloc_tenant text;
  v_payment public.payments%ROWTYPE;
  v_fee_account public.student_fee_accounts%ROWTYPE;
  v_student public.students%ROWTYPE;
  v_fws public.fee_workflow_state%ROWTYPE;
  v_fws_found boolean := false;
  v_now timestamptz := NOW();
  v_today_ist date := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_clean_input text := BTRIM(COALESCE(p_payment_id, ''));
  v_stripped_input text := regexp_replace(BTRIM(COALESCE(p_payment_id, '')), '^pay-', '');
  v_uuid_regex text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_pay_institute_id text;
  v_pay_enrollment_id uuid;
  v_canonical_state text;
  v_has_void_receipt boolean := false;
  v_expected_months integer;
  v_valid_from date;
  v_valid_to date;
  v_new_snapshot jsonb;
BEGIN
  IF v_clean_input = '' THEN
    RAISE EXCEPTION 'Payment identifier is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM public.profiles
  WHERE id = p_actor_id;

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: Active actor profile required.' USING ERRCODE = '42501';
  END IF;
  IF v_actor.role NOT IN ('super_admin', 'admin', 'support') THEN
    RAISE EXCEPTION 'Forbidden: Role "%" cannot apply paid SAP renewals.', v_actor.role USING ERRCODE = '42501';
  END IF;

  -- Resolve tenant without acquiring row locks first to preserve global lock order:
  -- 1) fee_workflow_state -> 2) sap_server_allocations -> 3) payments -> 4) sap_payment_consumptions
  SELECT a.tenant_id INTO v_alloc_tenant
  FROM public.sap_server_allocations a
  WHERE a.id = p_allocation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_alloc_tenant IS NOT NULL THEN
    SELECT * INTO v_fws
    FROM public.fee_workflow_state
    WHERE tenant_id = v_alloc_tenant
    FOR UPDATE;
    v_fws_found := FOUND;
  END IF;

  SELECT * INTO v_alloc
  FROM public.sap_server_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Fail-closed mandatory ownership fields
  IF v_alloc.student_id IS NULL OR v_alloc.tenant_id IS NULL OR v_alloc.institute_id IS NULL OR v_alloc.server_type IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Allocation is missing mandatory student, tenant, institute, or server_type ownership.' USING ERRCODE = '42501';
  END IF;

  IF v_actor.role <> 'super_admin' THEN
    IF v_actor.tenant_id IS NULL OR COALESCE(v_actor.tenant_id <> v_alloc.tenant_id, true) THEN
      RAISE EXCEPTION 'Forbidden: Cross-tenant SAP renewal denied.' USING ERRCODE = '42501';
    END IF;
    IF NOT (v_actor.role = 'admin' AND COALESCE(v_actor.tenant_wide_access, false) = true) THEN
      IF NOT COALESCE(
        (v_actor.institute_id IS NOT NULL AND v_alloc.institute_id = v_actor.institute_id)
        OR v_alloc.institute_id = ANY(COALESCE(v_actor.allowed_institutes, ARRAY[]::text[])),
        false
      ) THEN
        RAISE EXCEPTION 'Forbidden: Cross-institute SAP renewal denied.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF v_alloc.status IN ('Pending Allocation', 'Revoked', 'Suspended', 'Cancelled') THEN
    RAISE EXCEPTION 'Allocation status "%" cannot be renewed or reactivated through payment.', v_alloc.status USING ERRCODE = '23514';
  END IF;

  -- Resolve payment deterministically across UUID id, external_payment_id, and pay-prefixed forms
  SELECT * INTO v_payment
  FROM public.payments p
  WHERE p.tenant_id = v_alloc.tenant_id
    AND (
      (v_clean_input ~* v_uuid_regex AND p.id = v_clean_input::uuid)
      OR (v_stripped_input ~* v_uuid_regex AND p.id = v_stripped_input::uuid)
      OR p.external_payment_id = v_clean_input
      OR p.external_payment_id = v_stripped_input
      OR p.id = regexp_replace(md5('pay:' || v_alloc.tenant_id || ':' || v_stripped_input), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
    )
  FOR UPDATE;

  IF NOT FOUND OR v_payment.student_id IS NULL OR v_payment.student_id <> v_alloc.student_id THEN
    RAISE EXCEPTION 'Verified Server Fee payment not found for this student.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_fee_account
  FROM public.student_fee_accounts
  WHERE id = v_payment.fee_account_id;

  SELECT * INTO v_student
  FROM public.students
  WHERE id = v_payment.student_id;

  v_pay_institute_id := COALESCE(v_payment.institute_id, v_fee_account.institute_id, v_student.institute_id);
  v_pay_enrollment_id := COALESCE(v_fee_account.admission_id, v_student.admission_id);

  IF v_payment.tenant_id IS NULL OR v_payment.tenant_id <> v_alloc.tenant_id THEN
    RAISE EXCEPTION 'Forbidden: Payment tenant mismatch.' USING ERRCODE = '42501';
  END IF;
  IF v_pay_institute_id IS NULL OR v_pay_institute_id <> v_alloc.institute_id THEN
    RAISE EXCEPTION 'Forbidden: Payment institute mismatch.' USING ERRCODE = '42501';
  END IF;
  IF v_alloc.enrollment_id IS NOT NULL AND v_pay_enrollment_id IS NOT NULL AND v_pay_enrollment_id <> v_alloc.enrollment_id THEN
    RAISE EXCEPTION 'Payment enrollment does not match this SAP allocation.' USING ERRCODE = '23514';
  END IF;
  IF NULLIF(BTRIM(COALESCE(v_payment.sap_allocation_id, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'This payment has already been consumed by an SAP allocation.' USING ERRCODE = '23505';
  END IF;
  IF COALESCE(v_payment.payment_category, '') <> 'SERVER_FEE' THEN
    RAISE EXCEPTION 'Paid renewal requires a SERVER_FEE payment.' USING ERRCODE = '23514';
  END IF;

  IF v_fws_found THEN
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(v_fws.snapshot->'receipts', '[]'::jsonb)) AS rcpt
      WHERE (rcpt->>'status' IN ('Void', 'Voided'))
        AND (
          rcpt->>'receipt_number' = v_payment.receipt_number
          OR rcpt->>'payment_id' = v_payment.id::text
          OR rcpt->>'payment_id' = v_payment.external_payment_id
          OR rcpt->>'payment_id' = ('pay-' || COALESCE(v_payment.external_payment_id, ''))
        )
    ) INTO v_has_void_receipt;
  END IF;

  v_canonical_state := crm_private.normalize_payment_state(v_payment.status, v_payment.verification_status);
  IF v_has_void_receipt OR v_canonical_state <> 'approved' THEN
    RAISE EXCEPTION 'Paid renewal requires an approved and verified Server Fee payment.' USING ERRCODE = '23514';
  END IF;

  IF v_payment.server_type IS NULL OR v_payment.server_type <> v_alloc.server_type THEN
    RAISE EXCEPTION 'Verified payment server type does not match this SAP system.' USING ERRCODE = '23514';
  END IF;

  -- Fixed approved paid renewal packages:
  --   SAP_ECC: ₹1,000 for exactly 3 months
  --   SAP_S4HANA: ₹1,000 for exactly 1 month
  v_expected_months := CASE
    WHEN v_payment.server_type = 'SAP_ECC' THEN 3
    WHEN v_payment.server_type = 'SAP_S4HANA' THEN 1
    ELSE 0
  END;
  IF v_expected_months = 0 OR COALESCE(v_payment.server_validity_months, 0) <> v_expected_months OR COALESCE(v_payment.amount, 0) <> 1000 THEN
    RAISE EXCEPTION 'Paid renewal requires valid server plan (₹1,000 for % months).', v_expected_months USING ERRCODE = '23514';
  END IF;

  -- Database-authoritative validity in Asia/Kolkata after row lock
  IF v_alloc.status IN ('Active', 'Active – Complimentary', 'Active – Paid')
     AND v_alloc.valid_to IS NOT NULL
     AND v_alloc.valid_to >= v_today_ist THEN
    v_valid_from := COALESCE(v_alloc.valid_from, v_today_ist);
    v_valid_to := (v_alloc.valid_to + make_interval(months => v_expected_months))::date;
  ELSE
    v_valid_from := v_today_ist;
    v_valid_to := (v_today_ist + make_interval(months => v_expected_months))::date;
  END IF;

  IF v_alloc.valid_to IS NOT NULL AND v_valid_to <= v_alloc.valid_to THEN
    RAISE EXCEPTION 'Calculated renewal expiry (%) must extend existing expiry (%).', v_valid_to, v_alloc.valid_to USING ERRCODE = '23514';
  END IF;

  -- PRIMARY KEY (payment_id) prevents payment reuse across ALL allocations, retries, and concurrent requests.
  INSERT INTO public.sap_payment_consumptions (payment_id, allocation_id, tenant_id, institute_id, consumed_by, consumed_at)
  VALUES (v_payment.id, p_allocation_id, v_alloc.tenant_id, v_alloc.institute_id, p_actor_id, v_now);

  UPDATE public.sap_server_allocations
  SET valid_from = v_valid_from,
      valid_to = v_valid_to,
      status = 'Active – Paid',
      provisioning_status = 'provisioned',
      provisioning_reference = COALESCE(NULLIF(BTRIM(p_provisioning_reference), ''), provisioning_reference),
      applied_payment_ids = COALESCE(applied_payment_ids, '[]'::jsonb) || jsonb_build_array(v_payment.id::text),
      updated_at = v_now
  WHERE id = p_allocation_id
  RETURNING * INTO v_alloc;

  UPDATE public.payments
  SET sap_allocation_id = v_alloc.id::text,
      server_expiry_date = v_valid_to,
      institute_id = COALESCE(institute_id, v_pay_institute_id)
  WHERE id = v_payment.id;

  -- Atomically reflect consumption into fee_workflow_state and bump revision so stale snapshot writes fail with 40001
  IF v_fws_found THEN
    v_new_snapshot := v_fws.snapshot;
    IF jsonb_typeof(v_new_snapshot->'studentPayments') = 'array' THEN
      v_new_snapshot := jsonb_set(
        v_new_snapshot,
        '{studentPayments}',
        COALESCE(
          (
            SELECT jsonb_agg(
              CASE
                WHEN (elem->>'id' = v_payment.id::text
                      OR (v_payment.external_payment_id IS NOT NULL AND elem->>'id' = v_payment.external_payment_id)
                      OR regexp_replace(COALESCE(elem->>'id', ''), '^pay-', '') = COALESCE(v_payment.external_payment_id, v_payment.id::text))
                  THEN elem || jsonb_build_object(
                    'sap_allocation_id', v_alloc.id::text,
                    'server_expiry_date', to_char(v_valid_to, 'YYYY-MM-DD')
                  )
                ELSE elem
              END
            )
            FROM jsonb_array_elements(v_new_snapshot->'studentPayments') AS elem
          ),
          '[]'::jsonb
        )
      );
    END IF;
    IF jsonb_typeof(v_new_snapshot->'payments') = 'array' THEN
      v_new_snapshot := jsonb_set(
        v_new_snapshot,
        '{payments}',
        COALESCE(
          (
            SELECT jsonb_agg(
              CASE
                WHEN (elem->>'id' = v_payment.id::text
                      OR (v_payment.external_payment_id IS NOT NULL AND (elem->>'id' = v_payment.external_payment_id OR elem->>'id' = ('pay-' || v_payment.external_payment_id)))
                      OR elem->>'id' = ('pay-' || v_payment.id::text))
                  THEN elem || jsonb_build_object(
                    'sap_allocation_id', v_alloc.id::text,
                    'server_expiry_date', to_char(v_valid_to, 'YYYY-MM-DD')
                  )
                ELSE elem
              END
            )
            FROM jsonb_array_elements(v_new_snapshot->'payments') AS elem
          ),
          '[]'::jsonb
        )
      );
    END IF;

    UPDATE public.fee_workflow_state
    SET revision = revision + 1,
        snapshot = v_new_snapshot,
        updated_at = v_now
    WHERE tenant_id = v_alloc.tenant_id;
  END IF;

  INSERT INTO public.audit_logs (
    user_id, user_email, module, action, record_id, payload
  ) VALUES (
    p_actor_id,
    COALESCE(NULLIF(BTRIM(v_actor.email), ''), 'system@next-generpsolutions.com'),
    'ACADEMICS',
    'SAP_SERVER_RENEWED',
    v_alloc.id::text,
    jsonb_build_object(
      'user_name', COALESCE(v_actor.full_name, v_actor.email, 'Authorized Staff'),
      'user_role', v_actor.role,
      'tenant_id', v_alloc.tenant_id,
      'new_value', jsonb_build_object(
        'payment_id', v_payment.id,
        'external_payment_id', v_payment.external_payment_id,
        'server_type', v_alloc.server_type,
        'institute_id', v_alloc.institute_id,
        'valid_from', v_alloc.valid_from,
        'valid_to', v_alloc.valid_to,
        'status', v_alloc.status
      )
    )
  );

  RETURN (to_jsonb(v_alloc) - 'sap_password') || jsonb_build_object('sap_password', '');
END;
$$;

CREATE OR REPLACE FUNCTION crm_private.reset_sap_password_tx(
  p_allocation_id uuid,
  p_actor_id uuid,
  p_sap_password text,
  p_provisioning_reference text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor public.profiles%ROWTYPE;
  v_alloc public.sap_server_allocations%ROWTYPE;
  v_now timestamptz := NOW();
  v_clean_pwd text := BTRIM(COALESCE(p_sap_password, ''));
  v_clean_ref text := BTRIM(COALESCE(p_provisioning_reference, ''));
BEGIN
  IF LENGTH(v_clean_pwd) < 6 THEN
    RAISE EXCEPTION 'A valid SAP password (min 6 chars) is required.' USING ERRCODE = '22023';
  END IF;
  IF LENGTH(v_clean_ref) < 3 THEN
    RAISE EXCEPTION 'Provisioning reference is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_actor
  FROM public.profiles
  WHERE id = p_actor_id;

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: Active actor profile required.' USING ERRCODE = '42501';
  END IF;
  IF v_actor.role NOT IN ('super_admin', 'admin', 'support') THEN
    RAISE EXCEPTION 'Forbidden: Role "%" cannot reset SAP passwords.', v_actor.role USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_alloc
  FROM public.sap_server_allocations
  WHERE id = p_allocation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAP allocation not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_alloc.student_id IS NULL OR v_alloc.tenant_id IS NULL OR v_alloc.institute_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Allocation is missing mandatory ownership metadata.' USING ERRCODE = '42501';
  END IF;

  IF v_actor.role <> 'super_admin' THEN
    IF v_actor.tenant_id IS NULL OR COALESCE(v_actor.tenant_id <> v_alloc.tenant_id, true) THEN
      RAISE EXCEPTION 'Forbidden: Cross-tenant SAP password reset denied.' USING ERRCODE = '42501';
    END IF;
    IF NOT (v_actor.role = 'admin' AND COALESCE(v_actor.tenant_wide_access, false) = true) THEN
      IF NOT COALESCE(
        (v_actor.institute_id IS NOT NULL AND v_alloc.institute_id = v_actor.institute_id)
        OR v_alloc.institute_id = ANY(COALESCE(v_actor.allowed_institutes, ARRAY[]::text[])),
        false
      ) THEN
        RAISE EXCEPTION 'Forbidden: Cross-institute SAP password reset denied.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF v_alloc.status = 'Pending Allocation' OR v_alloc.provisioning_status <> 'provisioned' THEN
    RAISE EXCEPTION 'Cannot reset password before SAP allocation is provisioned and activated.' USING ERRCODE = '23514';
  END IF;

  UPDATE public.sap_server_allocations
  SET sap_password = v_clean_pwd,
      provisioning_reference = v_clean_ref,
      updated_at = v_now
  WHERE id = p_allocation_id
  RETURNING * INTO v_alloc;

  -- Never record sap_password in audit_logs payload
  INSERT INTO public.audit_logs (
    user_id, user_email, module, action, record_id, payload
  ) VALUES (
    p_actor_id,
    COALESCE(NULLIF(BTRIM(v_actor.email), ''), 'system@next-generpsolutions.com'),
    'ACADEMICS',
    'SAP_PASSWORD_RESET',
    v_alloc.id::text,
    jsonb_build_object(
      'user_name', COALESCE(v_actor.full_name, v_actor.email, 'Academic Support'),
      'user_role', v_actor.role,
      'tenant_id', v_alloc.tenant_id,
      'new_value', jsonb_build_object(
        'sap_user_id', v_alloc.sap_user_id,
        'student_id', v_alloc.student_id,
        'provisioning_reference', v_clean_ref,
        'su01_confirmed', true,
        'reset_at', v_now
      )
    )
  );

  RETURN (to_jsonb(v_alloc) - 'sap_password') || jsonb_build_object('sap_password', '');
END;
$$;

-- Hardened commit_fee_workflow: preserves optimistic CAS, persists SAP/institute metadata,
-- and prevents stale snapshot writes from reversing payment consumption or verification.
CREATE OR REPLACE FUNCTION public.commit_fee_workflow(
  p_tenant text,
  p_revision bigint,
  p_snapshot jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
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
  v_fee_account_uuid uuid;
  v_canonical_state text;
  v_norm_status text;
  v_norm_ver_status text;
  v_consumed_alloc_id uuid;
  v_consumed_expiry date;
  v_safe_snapshot jsonb := p_snapshot;
BEGIN
  -- 3A. Optimistic revision check on fee_workflow_state
  IF p_revision = 0 THEN
    INSERT INTO public.fee_workflow_state(tenant_id, revision, snapshot)
      VALUES (p_tenant, 1, v_safe_snapshot)
      ON CONFLICT DO NOTHING
      RETURNING revision INTO new_revision;
  ELSE
    UPDATE public.fee_workflow_state
      SET revision = revision + 1, snapshot = v_safe_snapshot, updated_at = now()
      WHERE tenant_id = p_tenant AND revision = p_revision
      RETURNING revision INTO new_revision;
  END IF;
  IF new_revision IS NULL THEN
    RAISE EXCEPTION 'Conflict: workflow revision changed' USING ERRCODE = '40001';
  END IF;

  -- 3A-bis. Guard against stale snapshot tampering/reversion/deletion of consumed SAP payments
  IF EXISTS (
    SELECT 1
    FROM public.sap_payment_consumptions c
    JOIN public.payments p ON p.id = c.payment_id
    WHERE c.tenant_id = p_tenant
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'studentPayments', '[]'::jsonb)) AS elem
        WHERE p.external_payment_id = (elem->>'id')
           OR ((elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.id = (elem->>'id')::uuid)
           OR p.id = regexp_replace(md5('pay:' || p_tenant || ':' || (elem->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
      )
  ) THEN
    RAISE EXCEPTION 'Conflict: Consumed SAP payment cannot be deleted from workflow snapshot.' USING ERRCODE = '40001';
  END IF;

  IF jsonb_typeof(v_safe_snapshot->'studentPayments') = 'array' THEN
    FOR pay IN SELECT value FROM jsonb_array_elements(v_safe_snapshot->'studentPayments') LOOP
      SELECT p.id INTO v_pay_uuid
      FROM public.payments p
      WHERE p.tenant_id = p_tenant
        AND (
          p.external_payment_id = (pay->>'id')
          OR ((pay->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.id = (pay->>'id')::uuid)
        )
      LIMIT 1;
      IF v_pay_uuid IS NULL THEN
        v_pay_uuid := CASE
          WHEN (pay->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (pay->>'id')::uuid
          ELSE regexp_replace(md5('pay:' || p_tenant || ':' || (pay->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
        END;
      END IF;
      SELECT c.allocation_id, p.server_expiry_date
      INTO v_consumed_alloc_id, v_consumed_expiry
      FROM public.sap_payment_consumptions c
      JOIN public.payments p ON p.id = c.payment_id
      WHERE c.payment_id = v_pay_uuid
        AND c.tenant_id = p_tenant;

      IF FOUND THEN
        v_canonical_state := crm_private.normalize_payment_state(pay->>'status', pay->>'verification_status');
        IF v_canonical_state <> 'approved' THEN
          RAISE EXCEPTION 'Conflict: Payment % has already been consumed by SAP allocation % and cannot be reverted.', pay->>'id', v_consumed_alloc_id USING ERRCODE = '40001';
        END IF;
        IF NULLIF(BTRIM(COALESCE(pay->>'sap_allocation_id', '')), '') IS NOT NULL
           AND (pay->>'sap_allocation_id') <> v_consumed_alloc_id::text THEN
          RAISE EXCEPTION 'Conflict: Payment % consumption link cannot be reassigned from SAP allocation %.', pay->>'id', v_consumed_alloc_id USING ERRCODE = '40001';
        END IF;
      END IF;
    END LOOP;

    -- Preserve consumed sap_allocation_id and server_expiry_date inside stored JSONB snapshot
    v_safe_snapshot := jsonb_set(
      v_safe_snapshot,
      '{studentPayments}',
      COALESCE(
        (
          SELECT jsonb_agg(
            CASE
              WHEN c.payment_id IS NOT NULL THEN
                elem || jsonb_build_object(
                  'sap_allocation_id', c.allocation_id::text,
                  'server_expiry_date', COALESCE(to_char(p.server_expiry_date, 'YYYY-MM-DD'), elem->>'server_expiry_date')
                )
              ELSE elem
            END
          )
          FROM jsonb_array_elements(v_safe_snapshot->'studentPayments') AS elem
          LEFT JOIN public.payments p
            ON p.tenant_id = p_tenant
           AND (
             p.external_payment_id = (elem->>'id')
             OR ((elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.id = (elem->>'id')::uuid)
             OR p.id = regexp_replace(md5('pay:' || p_tenant || ':' || (elem->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
           )
          LEFT JOIN public.sap_payment_consumptions c
            ON c.tenant_id = p_tenant
           AND c.payment_id = p.id
        ),
        '[]'::jsonb
      )
    );

    IF jsonb_typeof(v_safe_snapshot->'payments') = 'array' THEN
      v_safe_snapshot := jsonb_set(
        v_safe_snapshot,
        '{payments}',
        COALESCE(
          (
            SELECT jsonb_agg(
              CASE
                WHEN c.payment_id IS NOT NULL THEN
                  elem || jsonb_build_object(
                    'sap_allocation_id', c.allocation_id::text,
                    'server_expiry_date', COALESCE(to_char(p.server_expiry_date, 'YYYY-MM-DD'), elem->>'server_expiry_date')
                  )
                ELSE elem
              END
            )
            FROM jsonb_array_elements(v_safe_snapshot->'payments') AS elem
            LEFT JOIN public.payments p
              ON p.tenant_id = p_tenant
             AND (
               elem->>'id' = p.id::text
               OR (p.external_payment_id IS NOT NULL AND (elem->>'id' = p.external_payment_id OR elem->>'id' = ('pay-' || p.external_payment_id)))
               OR elem->>'id' = ('pay-' || p.id::text)
             )
            LEFT JOIN public.sap_payment_consumptions c ON c.payment_id = p.id
          ),
          '[]'::jsonb
        )
      );
    END IF;

    IF v_safe_snapshot IS DISTINCT FROM p_snapshot THEN
      UPDATE public.fee_workflow_state
      SET snapshot = v_safe_snapshot
      WHERE tenant_id = p_tenant;
    END IF;
  END IF;

  -- 3B. Upsert affected normalized admissions
  FOR adm IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) LOOP
    INSERT INTO public.admissions(
      id, admission_number, student_name, phone, email, dob, gender, address, city,
      education, experience_years, current_employment_status, course_id, training_mode,
      admission_date, course_fee, discount, discount_reason, net_payable, payment_plan,
      counsellor_id, status, tenant_id, student_unique_id, our_bank_name,
      our_bank_account_name, our_bank_account_id, our_upi_details, lead_id,
      institute_id, institute_name
    )
    VALUES (
      (adm->>'id')::uuid,
      adm->>'admission_number',
      COALESCE(adm->>'student_name', 'Student'),
      COALESCE(adm->>'phone', ''),
      COALESCE(adm->>'email', ''),
      COALESCE((adm->>'dob')::date, CURRENT_DATE),
      COALESCE(adm->>'gender', 'Other'),
      COALESCE(adm->>'address', ''),
      COALESCE(adm->>'city', ''),
      COALESCE(adm->>'education', ''),
      COALESCE((adm->>'experience_years')::numeric, 0),
      COALESCE(adm->>'current_employment_status', 'Student'),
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
      NULLIF(adm->>'lead_id', '')::uuid,
      NULLIF(adm->>'institute_id', ''),
      NULLIF(adm->>'institute_name', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      course_fee = EXCLUDED.course_fee,
      discount = EXCLUDED.discount,
      net_payable = EXCLUDED.net_payable,
      institute_id = COALESCE(EXCLUDED.institute_id, public.admissions.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.admissions.institute_name),
      updated_at = now()
    WHERE public.admissions.tenant_id = p_tenant;
  END LOOP;

  -- 3C. Upsert affected normalized students
  FOR stu IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'students', '[]'::jsonb)) LOOP
    INSERT INTO public.students(
      id, admission_id, student_code, admission_number, full_name, email, phone,
      course_id, total_fee, paid_amount, outstanding_amount, status, tenant_id, student_unique_id,
      institute_id, institute_name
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
      stu->>'student_unique_id',
      NULLIF(stu->>'institute_id', ''),
      NULLIF(stu->>'institute_name', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      total_fee = EXCLUDED.total_fee,
      paid_amount = EXCLUDED.paid_amount,
      outstanding_amount = EXCLUDED.outstanding_amount,
      status = EXCLUDED.status,
      institute_id = COALESCE(EXCLUDED.institute_id, public.students.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.students.institute_name),
      updated_at = now()
    WHERE public.students.tenant_id = p_tenant;

    IF stu->>'onboarding_required' = 'true' AND stu->>'user_id' IS NOT NULL THEN
      SELECT value INTO case_record FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'onboardingCases', '[]'::jsonb))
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
  FOR fa IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'feeAccounts', '[]'::jsonb)) LOOP
    INSERT INTO public.student_fee_accounts(
      id, student_id, admission_id, original_fee, discount, net_payable,
      collected_amount, outstanding_balance, status, tenant_id, institute_id, institute_name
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
      p_tenant,
      NULLIF(fa->>'institute_id', ''),
      NULLIF(fa->>'institute_name', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      collected_amount = EXCLUDED.collected_amount,
      outstanding_balance = EXCLUDED.outstanding_balance,
      status = EXCLUDED.status,
      institute_id = COALESCE(EXCLUDED.institute_id, public.student_fee_accounts.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.student_fee_accounts.institute_name),
      updated_at = now()
    WHERE public.student_fee_accounts.tenant_id = p_tenant;
  END LOOP;

  -- 3E. Upsert affected normalized installments
  FOR inst IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'installments', '[]'::jsonb)) LOOP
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

  -- 3F. Upsert affected normalized payments (explicit status normalization, metadata, & terminal/consumption guard)
  FOR pay IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'studentPayments', '[]'::jsonb)) LOOP
    IF COALESCE((pay->>'amount_paid')::numeric, 0) <= 0 THEN
      RAISE EXCEPTION 'Payment amount must be greater than zero';
    END IF;
    SELECT p.id INTO v_pay_uuid
    FROM public.payments p
    WHERE p.tenant_id = p_tenant
      AND (
        p.external_payment_id = (pay->>'id')
        OR ((pay->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.id = (pay->>'id')::uuid)
      )
    LIMIT 1;
    IF v_pay_uuid IS NULL THEN
      v_pay_uuid := CASE
        WHEN (pay->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (pay->>'id')::uuid
        ELSE regexp_replace(md5('pay:' || p_tenant || ':' || (pay->>'id')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
      END;
    END IF;
    v_fee_account_uuid := NULL;
    IF NULLIF(pay->>'fee_account_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT sfa.id INTO v_fee_account_uuid
      FROM public.student_fee_accounts sfa
      WHERE sfa.id = (pay->>'fee_account_id')::uuid AND sfa.tenant_id = p_tenant
      LIMIT 1;
    END IF;
    IF v_fee_account_uuid IS NULL AND NULLIF(pay->>'enrollment_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT sfa.id INTO v_fee_account_uuid
      FROM public.student_fee_accounts sfa
      WHERE sfa.admission_id = (pay->>'enrollment_id')::uuid AND sfa.tenant_id = p_tenant
      LIMIT 1;
    END IF;
    IF v_fee_account_uuid IS NULL THEN
      SELECT sfa.id INTO v_fee_account_uuid
      FROM public.student_fee_accounts sfa
      WHERE sfa.student_id = (pay->>'student_id')::uuid AND sfa.tenant_id = p_tenant
      LIMIT 1;
    END IF;

    v_canonical_state := crm_private.normalize_payment_state(pay->>'status', pay->>'verification_status');
    v_norm_status := CASE v_canonical_state
      WHEN 'approved' THEN 'Approved'
      WHEN 'rejected' THEN 'Rejected'
      WHEN 'voided' THEN 'Voided'
      WHEN 'refunded' THEN 'Voided'
      ELSE 'Pending Approval'
    END;
    v_norm_ver_status := CASE v_canonical_state
      WHEN 'approved' THEN 'Verified'
      WHEN 'rejected' THEN 'Rejected'
      WHEN 'voided' THEN 'Rejected'
      WHEN 'refunded' THEN 'Rejected'
      ELSE 'Pending Verification'
    END;

    INSERT INTO public.payments(
      id, external_payment_id, receipt_number, fee_account_id, student_id, amount,
      payment_mode, transaction_reference, payment_date, collected_by, remarks,
      our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id,
      our_upi_details, status, verification_status, verified_by, verified_at,
      rejection_reason, tenant_id, institute_id, institute_name,
      payment_category, fee_category, server_type, server_validity_months,
      server_start_date, server_expiry_date, sap_allocation_id
    )
    VALUES (
      v_pay_uuid,
      pay->>'id',
      COALESCE(NULLIF(pay->>'receipt_number', ''), 'PENDING-' || (pay->>'id')),
      v_fee_account_uuid,
      (pay->>'student_id')::uuid,
      (pay->>'amount_paid')::numeric,
      COALESCE(pay->>'payment_mode', 'UPI'),
      COALESCE(pay->>'transaction_reference', pay->>'bank_upi_reference'),
      COALESCE((pay->>'payment_date')::date, CURRENT_DATE),
      COALESCE(
        CASE WHEN NULLIF(pay->>'recorded_by', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (pay->>'recorded_by')::uuid ELSE NULL END,
        CASE WHEN NULLIF(pay->>'verified_by', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (pay->>'verified_by')::uuid ELSE NULL END,
        (SELECT ep.collected_by FROM public.payments ep WHERE ep.id = v_pay_uuid)
      ),
      pay->>'notes',
      pay->>'our_bank_profile_id',
      pay->>'our_bank_name',
      pay->>'our_bank_account_name',
      pay->>'our_bank_account_id',
      pay->>'our_upi_details',
      v_norm_status,
      v_norm_ver_status,
      NULLIF(pay->>'verified_by', '')::uuid,
      NULLIF(pay->>'verified_at', '')::timestamptz,
      pay->>'rejection_reason',
      p_tenant,
      COALESCE(
        NULLIF(pay->>'institute_id', ''),
        (SELECT sfa.institute_id FROM public.student_fee_accounts sfa WHERE sfa.id = v_fee_account_uuid),
        (SELECT s.institute_id FROM public.students s WHERE s.id = (pay->>'student_id')::uuid)
      ),
      COALESCE(
        NULLIF(pay->>'institute_name', ''),
        (SELECT sfa.institute_name FROM public.student_fee_accounts sfa WHERE sfa.id = v_fee_account_uuid),
        (SELECT s.institute_name FROM public.students s WHERE s.id = (pay->>'student_id')::uuid)
      ),
      NULLIF(pay->>'payment_category', ''),
      NULLIF(pay->>'fee_category', ''),
      NULLIF(pay->>'server_type', ''),
      NULLIF(pay->>'server_validity_months', '')::integer,
      NULLIF(pay->>'server_start_date', '')::date,
      NULLIF(pay->>'server_expiry_date', '')::date,
      NULLIF(pay->>'sap_allocation_id', '')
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
      our_bank_account_id = COALESCE(EXCLUDED.our_bank_account_id, public.payments.our_bank_account_id),
      institute_id = COALESCE(EXCLUDED.institute_id, public.payments.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.payments.institute_name),
      payment_category = COALESCE(EXCLUDED.payment_category, public.payments.payment_category),
      fee_category = COALESCE(EXCLUDED.fee_category, public.payments.fee_category),
      server_type = COALESCE(EXCLUDED.server_type, public.payments.server_type),
      server_validity_months = COALESCE(EXCLUDED.server_validity_months, public.payments.server_validity_months),
      server_start_date = COALESCE(EXCLUDED.server_start_date, public.payments.server_start_date),
      server_expiry_date = COALESCE(EXCLUDED.server_expiry_date, public.payments.server_expiry_date),
      sap_allocation_id = COALESCE(public.payments.sap_allocation_id, EXCLUDED.sap_allocation_id)
    WHERE public.payments.tenant_id = p_tenant
      AND public.payments.verification_status NOT IN ('Verified', 'Rejected')
      AND public.payments.sap_allocation_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.sap_payment_consumptions c
        WHERE c.payment_id = public.payments.id
      );
  END LOOP;

  -- 3G. Upsert affected normalized receipts (only for verified payments; immutable once issued)
  FOR rcpt IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'receipts', '[]'::jsonb)) LOOP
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
    SELECT p.id INTO v_pay_uuid
    FROM public.payments p
    WHERE p.tenant_id = p_tenant
      AND (
        p.external_payment_id = regexp_replace(rcpt->>'payment_id', '^pay-', '')
        OR p.external_payment_id = (rcpt->>'payment_id')
        OR ((rcpt->>'payment_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p.id = (rcpt->>'payment_id')::uuid)
      )
    LIMIT 1;
    IF v_pay_uuid IS NULL THEN
      v_pay_uuid := CASE
        WHEN (rcpt->>'payment_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (rcpt->>'payment_id')::uuid
        ELSE regexp_replace(md5('pay:' || p_tenant || ':' || regexp_replace(rcpt->>'payment_id', '^pay-', '')), '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5')::uuid
      END;
    END IF;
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
      receipt_date, issued_by, tenant_id, institute_id, institute_name,
      payment_category, fee_category, server_type, server_validity_months,
      server_start_date, server_expiry_date, sap_allocation_id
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
      p_tenant,
      NULLIF(rcpt->>'institute_id', ''),
      NULLIF(rcpt->>'institute_name', ''),
      NULLIF(rcpt->>'payment_category', ''),
      NULLIF(rcpt->>'fee_category', ''),
      NULLIF(rcpt->>'server_type', ''),
      NULLIF(rcpt->>'server_validity_months', '')::integer,
      NULLIF(rcpt->>'server_start_date', '')::date,
      NULLIF(rcpt->>'server_expiry_date', '')::date,
      NULLIF(rcpt->>'sap_allocation_id', '')
    )
    ON CONFLICT (receipt_number) DO NOTHING;
  END LOOP;

  -- 3H. Upsert affected normalized onboarding_cases
  FOR oc IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'onboardingCases', '[]'::jsonb)) LOOP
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
  FOR aud IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'auditLogs', '[]'::jsonb)) LOOP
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

-- SECURITY INVOKER public wrappers restricted strictly to service_role.
CREATE OR REPLACE FUNCTION public.confirm_sap_provisioning_tx(
  p_allocation_id uuid,
  p_actor_id uuid,
  p_sap_user_id text,
  p_sap_password text,
  p_provisioning_reference text,
  p_activation_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT crm_private.confirm_sap_provisioning_tx(
    p_allocation_id, p_actor_id, p_sap_user_id, p_sap_password, p_provisioning_reference, p_activation_date
  );
$$;

CREATE OR REPLACE FUNCTION public.renew_sap_allocation_tx(
  p_allocation_id uuid,
  p_payment_id text,
  p_actor_id uuid,
  p_provisioning_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT crm_private.renew_sap_allocation_tx(
    p_allocation_id, p_payment_id, p_actor_id, p_provisioning_reference
  );
$$;

CREATE OR REPLACE FUNCTION public.reset_sap_password_tx(
  p_allocation_id uuid,
  p_actor_id uuid,
  p_sap_password text,
  p_provisioning_reference text
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT crm_private.reset_sap_password_tx(
    p_allocation_id, p_actor_id, p_sap_password, p_provisioning_reference
  );
$$;

GRANT USAGE ON SCHEMA crm_private TO service_role;

REVOKE ALL ON FUNCTION crm_private.normalize_payment_state(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_private.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_private.renew_sap_allocation_tx(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION crm_private.reset_sap_password_tx(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.renew_sap_allocation_tx(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_sap_password_tx(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION crm_private.normalize_payment_state(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION crm_private.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date) TO service_role;
GRANT EXECUTE ON FUNCTION crm_private.renew_sap_allocation_tx(uuid, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION crm_private.reset_sap_password_tx(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_sap_allocation_tx(uuid, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_sap_password_tx(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) TO service_role;

-- Trigger guard preventing silent reversion, reassignment, or deletion of consumed SAP payments
CREATE OR REPLACE FUNCTION crm_private.protect_consumed_sap_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_consumed_alloc_id uuid;
  v_old_alloc text;
  v_new_alloc text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NULLIF(BTRIM(COALESCE(OLD.sap_allocation_id, '')), '') IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.sap_payment_consumptions c WHERE c.payment_id = OLD.id) THEN
      RAISE EXCEPTION 'Consumed SAP payment "%" cannot be deleted.', OLD.id USING ERRCODE = '23503';
    END IF;
    RETURN OLD;
  END IF;

  SELECT c.allocation_id INTO v_consumed_alloc_id
  FROM public.sap_payment_consumptions c
  WHERE c.payment_id = OLD.id
  LIMIT 1;

  v_old_alloc := NULLIF(BTRIM(COALESCE(OLD.sap_allocation_id, '')), '');
  v_new_alloc := NULLIF(BTRIM(COALESCE(NEW.sap_allocation_id, '')), '');

  IF v_old_alloc IS NOT NULL OR v_consumed_alloc_id IS NOT NULL THEN
    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.student_id IS DISTINCT FROM OLD.student_id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR crm_private.normalize_payment_state(NEW.status, NEW.verification_status) <> 'approved'
       OR (v_old_alloc IS NOT NULL AND v_new_alloc IS DISTINCT FROM v_old_alloc)
       OR (v_consumed_alloc_id IS NOT NULL AND v_new_alloc IS DISTINCT FROM v_consumed_alloc_id::text) THEN
      RAISE EXCEPTION 'Consumed SAP payment "%" cannot be reverted, reassigned, or altered.', OLD.id USING ERRCODE = '40001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_consumed_sap_payment ON public.payments;
CREATE TRIGGER trg_protect_consumed_sap_payment
  BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION crm_private.protect_consumed_sap_payment();

REVOKE ALL ON FUNCTION crm_private.protect_consumed_sap_payment() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crm_private.protect_consumed_sap_payment() TO service_role;

-- ============================================================================
-- ROLLBACK PROCEDURE (Preserves financial & audit history; NEVER drops
-- a populated sap_payment_consumptions ledger)
-- ============================================================================
-- 1. Set SAP_WRITES_DISABLED=true in Vercel env to pause SAP mutations cleanly.
-- 2. Drop RPC wrappers/functions if reverting application code to prior release:
--    DROP FUNCTION IF EXISTS public.reset_sap_password_tx(uuid, uuid, text, text);
--    DROP FUNCTION IF EXISTS public.renew_sap_allocation_tx(uuid, text, uuid, text);
--    DROP FUNCTION IF EXISTS public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date);
--    DROP FUNCTION IF EXISTS crm_private.reset_sap_password_tx(uuid, uuid, text, text);
--    DROP FUNCTION IF EXISTS crm_private.renew_sap_allocation_tx(uuid, text, uuid, text);
--    DROP FUNCTION IF EXISTS crm_private.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date);
--    DROP FUNCTION IF EXISTS crm_private.normalize_payment_state(text, text);
-- 3. DO NOT DROP public.sap_payment_consumptions if any rows exist; retain it
--    to preserve payment consumption history and audit integrity.
