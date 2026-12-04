-- ============================================================================
-- Migration: 20261204150000_phase_b_atomic_admissions.sql
-- Purpose: Phase B Stage B1 (AUD-010) — Complete Atomic Admission Transaction
--   1. Atomic student_unique_id sequence allocator (NGERP-YYYY-XXXX) with
--      advisory transaction locks to eliminate concurrent code collisions.
--   2. Safe duplicate admission & lead conversion unique partial indexes.
--   3. Enhanced public.commit_fee_workflow(...) preserving every SAP safety
--      invariant from 20261203_sap_transactional_rpcs.sql while adding:
--      - Full admissions & students column persistence (batch, trainer, bio).
--      - Atomic differential CRM leads.stage = 'Converted' synchronization
--        inside the PostgreSQL transaction (no best-effort post-commit drift).
--      - Atomic complimentary SAP ECC (3m, ₹0) & S/4HANA (1m, ₹0) allocation
--        creation for Confirmed admissions, preserved across subsequent finance
--        snapshot commits without altering existing/consumed SAP rows.
-- Preserves: 20261203_sap_transactional_rpcs.sql & all 20261204120000 hardening.
-- ============================================================================

BEGIN;

-- 1. Schema completeness (no-op on live prod where columns already exist)
ALTER TABLE public.admissions
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS trainer_id uuid,
  ADD COLUMN IF NOT EXISTS counsellor_name text,
  ADD COLUMN IF NOT EXISTS training_category text,
  ADD COLUMN IF NOT EXISTS alternate_phone text,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS state character varying,
  ADD COLUMN IF NOT EXISTS state_code character varying,
  ADD COLUMN IF NOT EXISTS gstin character varying,
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS trainer_id uuid,
  ADD COLUMN IF NOT EXISTS joining_date date DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS alternate_phone text,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS state character varying,
  ADD COLUMN IF NOT EXISTS state_code character varying,
  ADD COLUMN IF NOT EXISTS gstin character varying,
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text;

ALTER TABLE public.onboarding_cases
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text;

-- 2. Duplicate admission / lead conversion guards
CREATE UNIQUE INDEX IF NOT EXISTS ux_admissions_tenant_lead_id
  ON public.admissions (tenant_id, lead_id)
  WHERE lead_id IS NOT NULL AND status = 'Confirmed';

CREATE UNIQUE INDEX IF NOT EXISTS ux_admissions_tenant_email_course
  ON public.admissions (tenant_id, lower(email), course_id)
  WHERE status = 'Confirmed' AND email <> '' AND course_id IS NOT NULL;

-- 3. Atomic Student Unique ID Sequence Allocator
CREATE TABLE IF NOT EXISTS public.student_unique_sequences (
  tenant_id text NOT NULL,
  year integer NOT NULL,
  last_sequence integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, year)
);

ALTER TABLE public.student_unique_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.student_unique_sequences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.student_unique_sequences TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.allocate_student_unique_id(p_tenant text, p_year integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant text := COALESCE(NULLIF(BTRIM(p_tenant), ''), 'default');
  v_year integer := CASE WHEN p_year IS NULL OR p_year < 2000 THEN EXTRACT(YEAR FROM CURRENT_DATE)::integer ELSE p_year END;
  v_prefix text;
  v_seed integer := 0;
  v_seq integer;
  v_candidate text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('student_unique_sequence_' || v_tenant || '_' || v_year::text));

  v_prefix := 'NGERP-' || v_year::text || '-';

  SELECT GREATEST(
    COALESCE((
      SELECT MAX(SUBSTRING(student_unique_id FROM 'NGERP-[0-9]{4}-([0-9]+)')::integer)
      FROM public.students
      WHERE student_unique_id LIKE v_prefix || '%'
    ), 0),
    COALESCE((
      SELECT MAX(SUBSTRING(student_unique_id FROM 'NGERP-[0-9]{4}-([0-9]+)')::integer)
      FROM public.admissions
      WHERE student_unique_id LIKE v_prefix || '%'
    ), 0)
  ) INTO v_seed;

  INSERT INTO public.student_unique_sequences (tenant_id, year, last_sequence, updated_at)
  VALUES (v_tenant, v_year, v_seed, now())
  ON CONFLICT (tenant_id, year) DO UPDATE
    SET last_sequence = GREATEST(public.student_unique_sequences.last_sequence, EXCLUDED.last_sequence),
        updated_at = now();

  LOOP
    UPDATE public.student_unique_sequences
    SET last_sequence = last_sequence + 1,
        updated_at = now()
    WHERE tenant_id = v_tenant AND year = v_year
    RETURNING last_sequence INTO v_seq;

    v_candidate := v_prefix || LPAD(v_seq::text, 3, '0');

    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.students WHERE student_unique_id = v_candidate
      UNION ALL
      SELECT 1 FROM public.admissions WHERE student_unique_id = v_candidate
    );
  END LOOP;

  RETURN v_candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_student_unique_id(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.allocate_student_unique_id(text, integer) TO service_role, postgres;

-- 4. Atomic Commit Function (Financial + Admissions + Lead Conversion + Complimentary SAP)
CREATE OR REPLACE FUNCTION public.commit_fee_workflow(
  p_tenant text,
  p_revision bigint,
  p_snapshot jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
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
  v_prev_snapshot jsonb := '{}'::jsonb;
  v_has_leads_table boolean := false;
  r_malformed record;
  r_lead record;
  v_lead_tenant text;
  v_adm_uuid uuid;
  v_stu_uuid uuid;
  v_sys record;
  v_plan_idx integer;
  v_plan_server_type text;
  v_plan_months integer;
  v_plan_sid text;
  v_entitlement_key text;
  v_alloc_uuid uuid;
BEGIN
  p_tenant := COALESCE(NULLIF(BTRIM(p_tenant), ''), 'default');

  -- Pre-CAS structural duplicate guards
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT elem->>'admission_number' AS adm_num, COUNT(*)
      FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) AS elem
      WHERE NULLIF(BTRIM(elem->>'admission_number'), '') IS NOT NULL
      GROUP BY elem->>'admission_number'
      HAVING COUNT(*) > 1
    ) dup_adm
  ) THEN
    RAISE EXCEPTION 'Snapshot contains duplicate admission numbers' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT elem->>'lead_id' AS lead_id, COUNT(*)
      FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) AS elem
      WHERE NULLIF(BTRIM(elem->>'lead_id'), '') IS NOT NULL
        AND COALESCE(elem->>'status', 'Confirmed') = 'Confirmed'
      GROUP BY elem->>'lead_id'
      HAVING COUNT(*) > 1
    ) dup_lead_adm
  ) THEN
    RAISE EXCEPTION 'Snapshot contains duplicate confirmed admissions for the same lead' USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fee_workflow_state other_fws,
         jsonb_array_elements(COALESCE(other_fws.snapshot->'admissions', '[]'::jsonb)) AS other_elem,
         jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) AS incoming_elem
    WHERE other_fws.tenant_id <> p_tenant
      AND other_elem->>'admission_number' IS NOT NULL
      AND other_elem->>'admission_number' = incoming_elem->>'admission_number'
  ) THEN
    RAISE EXCEPTION 'Admission number already exists in another tenant fee workflow' USING ERRCODE = '23505';
  END IF;

  FOR r_malformed IN
    SELECT
      COALESCE(elem->>'id', elem->>'admission_number', 'unknown') AS adm_key,
      elem->>'lead_id' AS lead_id
    FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) AS elem
    WHERE elem->>'lead_id' IS NOT NULL
      AND TRIM(elem->>'lead_id') <> ''
      AND elem->>'lead_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  LOOP
    RAISE EXCEPTION 'Malformed lead_id "%" for admission "%": must be a valid RFC-4122 UUID',
      r_malformed.lead_id, r_malformed.adm_key
      USING ERRCODE = '22P02';
  END LOOP;

  -- Capture prior snapshot for differential CRM conversion checks
  IF p_revision > 0 THEN
    SELECT snapshot INTO v_prev_snapshot
    FROM public.fee_workflow_state
    WHERE tenant_id = p_tenant AND revision = p_revision;

    IF v_prev_snapshot IS NULL THEN
      RAISE EXCEPTION 'Conflict: workflow revision changed' USING ERRCODE = '40001';
    END IF;
  END IF;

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
      state, state_code, gstin, alternate_phone, photo_url,
      education, experience_years, current_employment_status, course_id, training_mode,
      training_category, batch_id, trainer_id,
      admission_date, course_fee, discount, discount_reason, net_payable, payment_plan,
      counsellor_id, counsellor_name, status, tenant_id, student_unique_id, our_bank_name,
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
      NULLIF(adm->>'state', ''),
      NULLIF(adm->>'state_code', ''),
      NULLIF(adm->>'gstin', ''),
      NULLIF(adm->>'alternate_phone', ''),
      NULLIF(adm->>'photo_url', ''),
      COALESCE(adm->>'education', ''),
      COALESCE((adm->>'experience_years')::numeric, 0),
      COALESCE(adm->>'current_employment_status', 'Student'),
      (adm->>'course_id')::uuid,
      CASE WHEN adm->>'training_mode' = 'Offline' THEN 'Classroom' ELSE COALESCE(NULLIF(adm->>'training_mode', ''), 'Online') END,
      COALESCE(NULLIF(adm->>'training_category', ''), 'Normal Training'),
      CASE WHEN NULLIF(adm->>'batch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (adm->>'batch_id')::uuid ELSE NULL END,
      CASE WHEN NULLIF(adm->>'trainer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (adm->>'trainer_id')::uuid ELSE NULL END,
      COALESCE((adm->>'admission_date')::date, CURRENT_DATE),
      COALESCE((adm->>'course_fee')::numeric, 0),
      COALESCE((adm->>'discount')::numeric, 0),
      adm->>'discount_reason',
      COALESCE((adm->>'net_payable')::numeric, 0),
      COALESCE(adm->>'payment_plan', 'Full Payment'),
      NULLIF(adm->>'counsellor_id', '')::uuid,
      NULLIF(adm->>'counsellor_name', ''),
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
      counsellor_id = COALESCE(EXCLUDED.counsellor_id, public.admissions.counsellor_id),
      counsellor_name = COALESCE(EXCLUDED.counsellor_name, public.admissions.counsellor_name),
      batch_id = COALESCE(EXCLUDED.batch_id, public.admissions.batch_id),
      trainer_id = COALESCE(EXCLUDED.trainer_id, public.admissions.trainer_id),
      training_category = COALESCE(EXCLUDED.training_category, public.admissions.training_category),
      institute_id = COALESCE(EXCLUDED.institute_id, public.admissions.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.admissions.institute_name),
      updated_at = now()
    WHERE public.admissions.tenant_id = p_tenant;
  END LOOP;

  -- 3C. Upsert affected normalized students + LMS access gates
  FOR stu IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'students', '[]'::jsonb)) LOOP
    INSERT INTO public.students(
      id, user_id, admission_id, student_code, admission_number, full_name, email, phone,
      alternate_phone, photo_url, address, state, state_code, gstin,
      course_id, batch_id, trainer_id, joining_date,
      total_fee, paid_amount, outstanding_amount, status, tenant_id, student_unique_id,
      institute_id, institute_name
    )
    VALUES (
      (stu->>'id')::uuid,
      CASE WHEN NULLIF(stu->>'user_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (stu->>'user_id')::uuid ELSE NULL END,
      NULLIF(stu->>'admission_id', '')::uuid,
      stu->>'student_code',
      stu->>'admission_number',
      COALESCE(stu->>'full_name', 'Student'),
      COALESCE(stu->>'email', ''),
      COALESCE(stu->>'phone', ''),
      NULLIF(stu->>'alternate_phone', ''),
      NULLIF(stu->>'photo_url', ''),
      NULLIF(stu->>'address', ''),
      NULLIF(stu->>'state', ''),
      NULLIF(stu->>'state_code', ''),
      NULLIF(stu->>'gstin', ''),
      NULLIF(stu->>'course_id', '')::uuid,
      CASE WHEN NULLIF(stu->>'batch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (stu->>'batch_id')::uuid ELSE NULL END,
      CASE WHEN NULLIF(stu->>'trainer_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (stu->>'trainer_id')::uuid ELSE NULL END,
      COALESCE((stu->>'joining_date')::date, CURRENT_DATE),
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
      full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.students.full_name),
      email = COALESCE(NULLIF(EXCLUDED.email, ''), public.students.email),
      phone = COALESCE(NULLIF(EXCLUDED.phone, ''), public.students.phone),
      alternate_phone = COALESCE(EXCLUDED.alternate_phone, public.students.alternate_phone),
      address = COALESCE(EXCLUDED.address, public.students.address),
      batch_id = COALESCE(EXCLUDED.batch_id, public.students.batch_id),
      trainer_id = COALESCE(EXCLUDED.trainer_id, public.students.trainer_id),
      total_fee = EXCLUDED.total_fee,
      paid_amount = EXCLUDED.paid_amount,
      outstanding_amount = EXCLUDED.outstanding_amount,
      status = EXCLUDED.status,
      institute_id = COALESCE(EXCLUDED.institute_id, public.students.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.students.institute_name),
      updated_at = now()
    WHERE public.students.tenant_id = p_tenant;

    IF stu->>'onboarding_required' = 'true' AND NULLIF(stu->>'user_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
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
      CASE
        WHEN (fa->>'status') IN ('Paid', 'Partial', 'Pending', 'Overdue') THEN fa->>'status'
        WHEN (fa->>'status') = 'Partially Paid' THEN 'Partial'
        ELSE 'Pending'
      END,
      p_tenant,
      NULLIF(fa->>'institute_id', ''),
      NULLIF(fa->>'institute_name', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      net_payable = EXCLUDED.net_payable,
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

  -- 3F. Upsert affected normalized payments (strict consumption & terminal guards)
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

  -- 3G. Upsert affected normalized receipts (immutable once issued)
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
      student_email, student_phone, course_id, course_name, status, checklist, documents, tenant_id,
      institute_id, institute_name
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
      p_tenant,
      NULLIF(oc->>'institute_id', ''),
      NULLIF(oc->>'institute_name', '')
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      checklist = EXCLUDED.checklist,
      institute_id = COALESCE(EXCLUDED.institute_id, public.onboarding_cases.institute_id),
      institute_name = COALESCE(EXCLUDED.institute_name, public.onboarding_cases.institute_name),
      updated_at = now()
    WHERE public.onboarding_cases.tenant_id = p_tenant;
  END LOOP;

  -- 3I. Persist audit_logs for transactional workflow mutations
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

  -- 3J. Atomic Complimentary SAP Entitlements (ECC 3m ₹0 + S/4HANA 1m ₹0) per Confirmed Admission
  -- Runs idempotently on admission creation and never removes or alters existing/consumed SAP rows
  -- during subsequent finance snapshot commits.
  FOR adm IN SELECT value FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) LOOP
    IF COALESCE(adm->>'status', 'Confirmed') <> 'Confirmed' THEN
      CONTINUE;
    END IF;
    IF NULLIF(adm->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      CONTINUE;
    END IF;

    v_adm_uuid := (adm->>'id')::uuid;
    SELECT s.id INTO v_stu_uuid
    FROM public.students s
    WHERE s.admission_id = v_adm_uuid AND s.tenant_id = p_tenant
    LIMIT 1;
    IF v_stu_uuid IS NULL THEN
      CONTINUE;
    END IF;

    FOR v_plan_idx IN 1..2 LOOP
      IF v_plan_idx = 1 THEN
        v_plan_server_type := 'SAP_ECC';
        v_plan_months := 3;
        v_plan_sid := 'DEV';
      ELSE
        v_plan_server_type := 'SAP_S4HANA';
        v_plan_months := 1;
        v_plan_sid := 'S4H';
      END IF;

      v_entitlement_key := v_adm_uuid::text || '::' || v_plan_server_type;

      IF EXISTS (
        SELECT 1
        FROM public.sap_server_allocations a
        WHERE a.entitlement_key = v_entitlement_key
           OR (a.enrollment_id = v_adm_uuid AND a.server_type = v_plan_server_type)
      ) THEN
        CONTINUE;
      END IF;

      SELECT sys.id, sys.system_name, sys.server_host, sys.sid, sys.instance_number, sys.default_client
      INTO v_sys
      FROM public.sap_server_systems sys
      WHERE UPPER(sys.sid) = v_plan_sid
         OR (v_plan_server_type = 'SAP_ECC' AND UPPER(sys.system_name) LIKE '%ECC%')
         OR (v_plan_server_type = 'SAP_S4HANA' AND (UPPER(sys.system_name) LIKE '%S/4HANA%' OR UPPER(sys.system_name) LIKE '%S4H%'))
      ORDER BY CASE WHEN UPPER(sys.sid) = v_plan_sid THEN 0 ELSE 1 END
      LIMIT 1;

      IF v_sys.id IS NULL THEN
        CONTINUE;
      END IF;

      v_alloc_uuid := regexp_replace(
        md5('sap-alloc:' || p_tenant || ':' || v_adm_uuid::text || ':' || v_plan_server_type),
        '(.{8})(.{4})(.{4})(.{4})(.{12})', '\1-\2-\3-\4-\5'
      )::uuid;

      INSERT INTO public.sap_server_allocations(
        id, tenant_id, institute_id, institute_name,
        student_id, enrollment_id, student_name, admission_number,
        course_id, course_name, system_id, system_name, server_host,
        sid, instance_number, client_number,
        sap_user_id, sap_password,
        server_type, is_complimentary, entitlement_amount, entitlement_months,
        entitlement_key, complimentary_consumed, provisioning_status, status,
        applied_payment_ids, allocated_by
      )
      VALUES (
        v_alloc_uuid,
        p_tenant,
        NULLIF(adm->>'institute_id', ''),
        NULLIF(adm->>'institute_name', ''),
        v_stu_uuid,
        v_adm_uuid,
        COALESCE(adm->>'student_name', 'Student'),
        adm->>'admission_number',
        CASE WHEN NULLIF(adm->>'course_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (adm->>'course_id')::uuid ELSE NULL END,
        COALESCE(NULLIF(adm->>'course_name', ''), 'SAP Professional Program'),
        v_sys.id,
        v_sys.system_name,
        v_sys.server_host,
        v_sys.sid,
        v_sys.instance_number,
        v_sys.default_client,
        'PENDING',
        '',
        v_plan_server_type,
        true,
        0,
        v_plan_months,
        v_entitlement_key,
        false,
        'pending',
        'Pending Allocation',
        '[]'::jsonb,
        CASE WHEN NULLIF(adm->>'counsellor_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (adm->>'counsellor_id')::uuid ELSE NULL END
      )
      ON CONFLICT (entitlement_key) WHERE entitlement_key IS NOT NULL DO NOTHING;
    END LOOP;
  END LOOP;

  -- 3K. Atomic Differential CRM Lead Conversion Synchronization
  SELECT to_regclass('public.leads') IS NOT NULL INTO v_has_leads_table;
  IF v_has_leads_table THEN
    FOR r_lead IN
      WITH incoming_admissions AS (
        SELECT
          COALESCE(elem->>'id', elem->>'admission_number') AS adm_key,
          (elem->>'lead_id')::uuid AS lead_id,
          elem->>'admission_number' AS admission_number
        FROM jsonb_array_elements(COALESCE(v_safe_snapshot->'admissions', '[]'::jsonb)) AS elem
        WHERE NULLIF(TRIM(elem->>'lead_id'), '') IS NOT NULL
      ),
      previous_admissions AS (
        SELECT
          COALESCE(elem->>'id', elem->>'admission_number') AS adm_key,
          elem->>'lead_id' AS lead_id,
          elem->>'admission_number' AS admission_number
        FROM jsonb_array_elements(COALESCE(v_prev_snapshot->'admissions', '[]'::jsonb)) AS elem
        WHERE COALESCE(elem->>'id', elem->>'admission_number') IS NOT NULL
      )
      SELECT
        inc.adm_key,
        inc.lead_id,
        inc.admission_number,
        prev.admission_number AS prev_admission_number,
        (prev.adm_key IS NOT NULL AND prev.admission_number IS DISTINCT FROM inc.admission_number) AS is_number_changed
      FROM incoming_admissions inc
      LEFT JOIN previous_admissions prev ON inc.adm_key = prev.adm_key
      WHERE prev.adm_key IS NULL
         OR prev.lead_id IS DISTINCT FROM inc.lead_id::text
         OR prev.admission_number IS DISTINCT FROM inc.admission_number
    LOOP
      SELECT l.tenant_id INTO v_lead_tenant
      FROM public.leads l
      WHERE l.id = r_lead.lead_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced lead % does not exist', r_lead.lead_id USING ERRCODE = '23503';
      END IF;

      IF COALESCE(v_lead_tenant, 'default') <> p_tenant THEN
        RAISE EXCEPTION 'Cross-tenant violation: Lead % belongs to tenant "%", not "%"',
          r_lead.lead_id, COALESCE(v_lead_tenant, 'default'), p_tenant
          USING ERRCODE = '42501';
      END IF;

      UPDATE public.leads
      SET
        stage = 'Converted',
        notes = CASE
          WHEN notes IS NULL OR TRIM(notes) = '' THEN
            'Converted to Admission: ' || r_lead.admission_number
          WHEN r_lead.is_number_changed THEN
            notes || E'\n' || 'Admission Number Updated: ' || COALESCE(r_lead.prev_admission_number, 'None') || ' -> ' || r_lead.admission_number
          WHEN notes NOT LIKE '%' || r_lead.admission_number || '%' THEN
            notes || E'\n' || 'Converted to Admission: ' || r_lead.admission_number
          ELSE notes
        END,
        updated_at = now()
      WHERE id = r_lead.lead_id
        AND COALESCE(tenant_id, 'default') = p_tenant;
    END LOOP;
  END IF;

  RETURN new_revision;
END;
$function$;

REVOKE ALL ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_fee_workflow(text, bigint, jsonb) TO service_role, postgres;

-- Enforce manual Course Fee discount policy at DB boundary while preserving unchanged historical rows
CREATE OR REPLACE FUNCTION public.enforce_admission_discount_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_discount numeric := COALESCE(NEW.discount, 0);
  v_course_fee numeric := COALESCE(NEW.course_fee, 0);
  v_reason text := NULLIF(BTRIM(COALESCE(NEW.discount_reason, '')), '');
  v_is_new_or_changed boolean := (
    TG_OP = 'INSERT'
    OR NEW.discount IS DISTINCT FROM OLD.discount
    OR NEW.course_fee IS DISTINCT FROM OLD.course_fee
    OR NEW.discount_reason IS DISTINCT FROM OLD.discount_reason
  );
BEGIN
  IF NOT v_is_new_or_changed THEN
    RETURN NEW;
  END IF;

  IF v_course_fee <= 0 THEN
    RAISE EXCEPTION 'Course fee must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  IF v_discount < 0 THEN
    RAISE EXCEPTION 'Discount cannot be negative.' USING ERRCODE = '22023';
  END IF;

  IF v_discount > v_course_fee THEN
    RAISE EXCEPTION 'Invalid discount: Discount cannot exceed the course fee.' USING ERRCODE = '22023';
  END IF;

  IF (v_discount * 100) > (v_course_fee * 20) THEN
    RAISE EXCEPTION 'Invalid discount: Manual Course Fee discount cannot exceed 20%% of the Course Fee.' USING ERRCODE = '22023';
  END IF;

  IF v_discount > 0 AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Discount reason is mandatory whenever a non-zero Course Fee discount is entered.' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_admission_discount_policy ON public.admissions;
CREATE TRIGGER trg_enforce_admission_discount_policy
  BEFORE INSERT OR UPDATE ON public.admissions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_admission_discount_policy();

REVOKE ALL ON FUNCTION public.enforce_admission_discount_policy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_admission_discount_policy() TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.enforce_addon_fee_no_discount_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_addon boolean := (
    COALESCE(NEW.fee_category, '') ~* '(server|rejoin)'
    OR COALESCE(NEW.reference_type, '') IN ('SAP Server', 'Rejoining')
  );
  v_discount numeric := COALESCE(NEW.discount_amount, 0);
  v_disc_pct numeric := COALESCE(NEW.discount_percentage, 0);
  v_base_fee numeric := COALESCE(NULLIF(NEW.proposed_fee, 0), NEW.standard_fee, 0);
  v_changed boolean := (
    TG_OP = 'INSERT'
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.discount_percentage IS DISTINCT FROM OLD.discount_percentage
    OR NEW.proposed_fee IS DISTINCT FROM OLD.proposed_fee
  );
BEGIN
  IF NOT v_changed THEN
    RETURN NEW;
  END IF;

  IF v_is_addon AND (v_discount > 0 OR v_disc_pct > 0) THEN
    RAISE EXCEPTION 'Course Fee discounts cannot be applied to Server Fees or Rejoining Fees.' USING ERRCODE = '22023';
  END IF;

  IF NOT v_is_addon AND v_base_fee > 0 AND (v_discount * 100) > (v_base_fee * 20) THEN
    RAISE EXCEPTION 'Invalid discount: Manual Course Fee discount cannot exceed 20%% of the Course Fee.' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.student_fees') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_enforce_addon_fee_no_discount_policy ON public.student_fees;
    CREATE TRIGGER trg_enforce_addon_fee_no_discount_policy
      BEFORE INSERT OR UPDATE ON public.student_fees
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_addon_fee_no_discount_policy();
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.enforce_addon_fee_no_discount_policy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_addon_fee_no_discount_policy() TO service_role, postgres;

NOTIFY pgrst, 'reload schema';

COMMIT;
