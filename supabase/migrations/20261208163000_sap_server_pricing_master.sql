-- Idempotent migration: Centralized SAP Server Pricing Master & Multi-Validity Renewal Support (1, 3, 6, 12 Months)
-- Preserves all historical payments, receipts, complimentary entitlements, and existing server expiry dates.

-- 1. Centralized SAP Server Pricing Master table
CREATE TABLE IF NOT EXISTS public.sap_server_pricing_master (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  server_type text NOT NULL CHECK (server_type IN ('SAP_ECC', 'SAP_S4HANA')),
  validity_months integer NOT NULL CHECK (validity_months IN (1, 3, 6, 12)),
  amount numeric(12, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce exactly one active pricing record per (tenant_id, server_type, validity_months) scope
CREATE UNIQUE INDEX IF NOT EXISTS ux_sap_server_pricing_master_active_scope
  ON public.sap_server_pricing_master (tenant_id, server_type, validity_months)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS ix_sap_server_pricing_master_lookup
  ON public.sap_server_pricing_master (tenant_id, server_type, validity_months, is_active);

-- Trigger to keep updated_at current
CREATE OR REPLACE FUNCTION crm_private.touch_sap_server_pricing_master_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sap_server_pricing_master_updated_at ON public.sap_server_pricing_master;
CREATE TRIGGER trg_sap_server_pricing_master_updated_at
  BEFORE UPDATE ON public.sap_server_pricing_master
  FOR EACH ROW
  EXECUTE FUNCTION crm_private.touch_sap_server_pricing_master_updated_at();

-- Enable RLS (read-only for authenticated users within their tenant or default; writes via service_role/migrations)
ALTER TABLE public.sap_server_pricing_master ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sap_pricing_master_select_authenticated" ON public.sap_server_pricing_master;
CREATE POLICY "sap_pricing_master_select_authenticated"
  ON public.sap_server_pricing_master
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = 'default'
    OR tenant_id = COALESCE(NULLIF(current_setting('request.jwt.claims', true)::jsonb->>'tenant_id', ''), 'default')
  );

GRANT SELECT ON public.sap_server_pricing_master TO authenticated;
GRANT ALL ON public.sap_server_pricing_master TO service_role;

-- 2. Seed exactly 8 active pricing combinations per applicable tenant scope (idempotent, non-destructive)
WITH scopes AS (
  SELECT 'default'::text AS tenant_id
  UNION
  SELECT DISTINCT NULLIF(BTRIM(tenant_id), '') AS tenant_id
  FROM public.profiles
  WHERE NULLIF(BTRIM(tenant_id), '') IS NOT NULL
  UNION
  SELECT DISTINCT NULLIF(BTRIM(tenant_id), '') AS tenant_id
  FROM public.fee_workflow_state
  WHERE NULLIF(BTRIM(tenant_id), '') IS NOT NULL
),
canonical_pricing(server_type, validity_months, amount, currency) AS (
  VALUES
    ('SAP_ECC'::text, 1, 500.00::numeric(12,2), 'INR'::text),
    ('SAP_ECC'::text, 3, 1000.00::numeric(12,2), 'INR'::text),
    ('SAP_ECC'::text, 6, 1800.00::numeric(12,2), 'INR'::text),
    ('SAP_ECC'::text, 12, 3500.00::numeric(12,2), 'INR'::text),
    ('SAP_S4HANA'::text, 1, 1000.00::numeric(12,2), 'INR'::text),
    ('SAP_S4HANA'::text, 3, 2500.00::numeric(12,2), 'INR'::text),
    ('SAP_S4HANA'::text, 6, 4500.00::numeric(12,2), 'INR'::text),
    ('SAP_S4HANA'::text, 12, 8000.00::numeric(12,2), 'INR'::text)
)
INSERT INTO public.sap_server_pricing_master (
  tenant_id, server_type, validity_months, amount, currency, is_active
)
SELECT s.tenant_id, cp.server_type, cp.validity_months, cp.amount, cp.currency, true
FROM scopes s
CROSS JOIN canonical_pricing cp
ON CONFLICT (tenant_id, server_type, validity_months)
WHERE is_active = true
DO UPDATE SET
  amount = EXCLUDED.amount,
  currency = EXCLUDED.currency,
  updated_at = now()
WHERE public.sap_server_pricing_master.amount IS DISTINCT FROM EXCLUDED.amount
   OR public.sap_server_pricing_master.currency IS DISTINCT FROM EXCLUDED.currency;

-- 3. Centralized pricing lookup helper for backend RPCs and API validation
CREATE OR REPLACE FUNCTION crm_private.resolve_sap_server_pricing(
  p_tenant_id text,
  p_server_type text,
  p_validity_months integer
)
RETURNS public.sap_server_pricing_master
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant text := COALESCE(NULLIF(BTRIM(p_tenant_id), ''), 'default');
  v_row public.sap_server_pricing_master%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.sap_server_pricing_master m
  WHERE m.is_active = true
    AND m.server_type = p_server_type
    AND m.validity_months = p_validity_months
    AND m.tenant_id IN (v_tenant, 'default')
  ORDER BY CASE WHEN m.tenant_id = v_tenant THEN 0 ELSE 1 END
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active SAP server pricing configured for % (% months).',
      COALESCE(p_server_type, 'UNKNOWN'), COALESCE(p_validity_months, 0)
      USING ERRCODE = '23514';
  END IF;

  RETURN v_row;
END;
$$;

-- 4. Update renew_sap_allocation_tx to validate against sap_server_pricing_master (supporting 1, 3, 6, 12 months)
CREATE OR REPLACE FUNCTION crm_private.renew_sap_allocation_tx(
  p_allocation_id uuid,
  p_payment_id text,
  p_actor_id uuid,
  p_provisioning_reference text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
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
  v_validity_months integer;
  v_pricing public.sap_server_pricing_master%ROWTYPE;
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

  -- Global lock order: 1) fee_workflow_state -> 2) sap_server_allocations -> 3) payments -> 4) sap_payment_consumptions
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

  v_validity_months := COALESCE(v_payment.server_validity_months, 0);
  IF v_validity_months NOT IN (1, 3, 6, 12) THEN
    RAISE EXCEPTION 'Invalid server validity duration (%). Supported values are 1, 3, 6, or 12 months.', v_validity_months USING ERRCODE = '23514';
  END IF;

  -- Authoritative pricing validation from sap_server_pricing_master
  v_pricing := crm_private.resolve_sap_server_pricing(v_alloc.tenant_id, v_payment.server_type, v_validity_months);
  IF COALESCE(v_payment.amount, 0) <> v_pricing.amount THEN
    RAISE EXCEPTION 'Paid renewal requires valid server plan (₹% for % months).', v_pricing.amount, v_validity_months USING ERRCODE = '23514';
  END IF;

  -- Database-authoritative validity in Asia/Kolkata using calendar months (handles month-end dates)
  IF v_alloc.status IN ('Active', 'Active – Complimentary', 'Active – Paid')
     AND v_alloc.valid_to IS NOT NULL
     AND v_alloc.valid_to >= v_today_ist THEN
    v_valid_from := COALESCE(v_alloc.valid_from, v_today_ist);
    v_valid_to := (v_alloc.valid_to + make_interval(months => v_validity_months))::date;
  ELSE
    v_valid_from := v_today_ist;
    v_valid_to := (v_today_ist + make_interval(months => v_validity_months))::date;
  END IF;

  IF v_alloc.valid_to IS NOT NULL AND v_valid_to <= v_alloc.valid_to THEN
    RAISE EXCEPTION 'Calculated renewal expiry (%) must extend existing expiry (%).', v_valid_to, v_alloc.valid_to USING ERRCODE = '23514';
  END IF;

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
        'validity_months', v_validity_months,
        'amount', v_pricing.amount,
        'institute_id', v_alloc.institute_id,
        'valid_from', v_alloc.valid_from,
        'valid_to', v_alloc.valid_to,
        'status', v_alloc.status
      )
    )
  );

  RETURN (to_jsonb(v_alloc) - 'sap_password') || jsonb_build_object('sap_password', '');
END;
$function$;
