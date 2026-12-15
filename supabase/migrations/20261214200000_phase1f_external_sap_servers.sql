-- Phase 1F: Dedicated Relational Table for External SAP Servers
-- Status: Pending isolated staging validation. Do NOT apply directly to production without staging verification.
-- Eliminates full audit_logs scans for external SAP server list/search/renewal queries while preserving audit_logs history.

CREATE TABLE IF NOT EXISTS public.external_sap_servers (
  id uuid PRIMARY KEY,
  payment_id text NOT NULL,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  student_name text NOT NULL,
  country_code text NOT NULL DEFAULT '+91',
  phone text NOT NULL,
  canonical_phone text NOT NULL,
  email text NOT NULL,
  server_type text NOT NULL CHECK (server_type IN ('SAP_ECC', 'SAP_S4HANA')),
  system_id text NOT NULL,
  system_name text NOT NULL,
  server_host text,
  instance_number text,
  sid text,
  client_number text NOT NULL,
  sap_user_id text NOT NULL,
  activation_date date NOT NULL,
  validity_months integer NOT NULL CHECK (validity_months IN (1, 3, 6, 12)),
  valid_to date NOT NULL,
  provisioning_reference text NOT NULL DEFAULT '',
  course_fee numeric(12, 2) NOT NULL CHECK (course_fee > 0),
  discount numeric(12, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  discount_reason text,
  charges numeric(12, 2) NOT NULL DEFAULT 0 CHECK (charges >= 0),
  net_payable numeric(12, 2) NOT NULL CHECK (net_payable >= 0),
  amount_paid numeric(12, 2) NOT NULL CHECK (amount_paid > 0),
  payment_mode text NOT NULL,
  transaction_reference text,
  payment_date date NOT NULL,
  payment_proof_url text,
  payment_notes text,
  our_bank_profile_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  verification_status text NOT NULL DEFAULT 'Pending Verification'
    CHECK (verification_status IN ('Pending Verification', 'Verified', 'Rejected')),
  status text NOT NULL DEFAULT 'Pending Finance Approval'
    CHECK (status IN ('Pending Finance Approval', 'Active', 'Rejected')),
  is_renewal boolean NOT NULL DEFAULT false,
  renewed_from_id uuid REFERENCES public.external_sap_servers(id) ON DELETE SET NULL,
  receipt_number text,
  verified_by text,
  verified_by_name text,
  verified_at timestamptz,
  verification_notes text,
  rejection_reason text,
  recorded_by text NOT NULL,
  recorded_by_name text NOT NULL,
  recorded_by_role text NOT NULL,
  source_audit_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS external_sap_servers_payment_id_uidx
  ON public.external_sap_servers USING btree (payment_id);

CREATE INDEX IF NOT EXISTS idx_ext_sap_tenant_created_id
  ON public.external_sap_servers USING btree (tenant_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_ext_sap_tenant_canonical_phone
  ON public.external_sap_servers USING btree (tenant_id, canonical_phone);

CREATE INDEX IF NOT EXISTS idx_ext_sap_tenant_status_valid_to
  ON public.external_sap_servers USING btree (tenant_id, status, valid_to);

CREATE INDEX IF NOT EXISTS idx_ext_sap_tenant_server_type
  ON public.external_sap_servers USING btree (tenant_id, server_type, created_at DESC);

ALTER TABLE public.external_sap_servers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_sap_servers_tenant_isolation ON public.external_sap_servers;
CREATE POLICY external_sap_servers_tenant_isolation
  ON public.external_sap_servers
  FOR ALL
  TO authenticated
  USING (
    tenant_id = coalesce(
      (SELECT p.tenant_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())),
      'default'
    )
  )
  WITH CHECK (
    tenant_id = coalesce(
      (SELECT p.tenant_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())),
      'default'
    )
  );

REVOKE ALL ON public.external_sap_servers FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.external_sap_servers FROM authenticated;
GRANT SELECT ON public.external_sap_servers TO authenticated;
GRANT ALL ON public.external_sap_servers TO service_role;

-- Atomic transaction boundary: upserts external_sap_servers and records mandatory audit_logs entry in one DB transaction.
CREATE OR REPLACE FUNCTION public.upsert_external_sap_server_with_audit(
  p_row jsonb,
  p_audit_id uuid,
  p_actor_id uuid,
  p_actor_email text,
  p_action text,
  p_payload jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_id uuid := (p_row->>'id')::uuid;
BEGIN
  INSERT INTO public.external_sap_servers (
    id, payment_id, tenant_id, institute_id, student_name, country_code, phone, canonical_phone, email,
    server_type, system_id, system_name, server_host, instance_number, sid, client_number, sap_user_id,
    activation_date, validity_months, valid_to, provisioning_reference, course_fee, discount, discount_reason,
    charges, net_payable, amount_paid, payment_mode, transaction_reference, payment_date, payment_proof_url,
    payment_notes, our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id,
    our_upi_details, verification_status, status, is_renewal, renewed_from_id, receipt_number,
    verified_by, verified_by_name, verified_at, verification_notes, rejection_reason,
    recorded_by, recorded_by_name, recorded_by_role, source_audit_id, created_at, updated_at
  ) VALUES (
    v_id,
    p_row->>'payment_id',
    coalesce(nullif(p_row->>'tenant_id', ''), 'default'),
    nullif(p_row->>'institute_id', ''),
    p_row->>'student_name',
    coalesce(nullif(p_row->>'country_code', ''), '+91'),
    p_row->>'phone',
    p_row->>'canonical_phone',
    p_row->>'email',
    p_row->>'server_type',
    p_row->>'system_id',
    p_row->>'system_name',
    nullif(p_row->>'server_host', ''),
    nullif(p_row->>'instance_number', ''),
    nullif(p_row->>'sid', ''),
    p_row->>'client_number',
    p_row->>'sap_user_id',
    (p_row->>'activation_date')::date,
    (p_row->>'validity_months')::integer,
    (p_row->>'valid_to')::date,
    coalesce(p_row->>'provisioning_reference', ''),
    (p_row->>'course_fee')::numeric,
    coalesce((p_row->>'discount')::numeric, 0),
    nullif(p_row->>'discount_reason', ''),
    coalesce((p_row->>'charges')::numeric, 0),
    (p_row->>'net_payable')::numeric,
    (p_row->>'amount_paid')::numeric,
    p_row->>'payment_mode',
    nullif(p_row->>'transaction_reference', ''),
    (p_row->>'payment_date')::date,
    nullif(p_row->>'payment_proof_url', ''),
    nullif(p_row->>'payment_notes', ''),
    nullif(p_row->>'our_bank_profile_id', ''),
    nullif(p_row->>'our_bank_name', ''),
    nullif(p_row->>'our_bank_account_name', ''),
    nullif(p_row->>'our_bank_account_id', ''),
    nullif(p_row->>'our_upi_details', ''),
    p_row->>'verification_status',
    p_row->>'status',
    coalesce((p_row->>'is_renewal')::boolean, false),
    nullif(p_row->>'renewed_from_id', '')::uuid,
    nullif(p_row->>'receipt_number', ''),
    nullif(p_row->>'verified_by', ''),
    nullif(p_row->>'verified_by_name', ''),
    nullif(p_row->>'verified_at', '')::timestamptz,
    nullif(p_row->>'verification_notes', ''),
    nullif(p_row->>'rejection_reason', ''),
    p_row->>'recorded_by',
    p_row->>'recorded_by_name',
    p_row->>'recorded_by_role',
    p_audit_id,
    coalesce(nullif(p_row->>'created_at', '')::timestamptz, now()),
    coalesce(nullif(p_row->>'updated_at', '')::timestamptz, now())
  )
  ON CONFLICT (id) DO UPDATE SET
    verification_status = EXCLUDED.verification_status,
    status = EXCLUDED.status,
    valid_to = EXCLUDED.valid_to,
    receipt_number = EXCLUDED.receipt_number,
    verified_by = EXCLUDED.verified_by,
    verified_by_name = EXCLUDED.verified_by_name,
    verified_at = EXCLUDED.verified_at,
    verification_notes = EXCLUDED.verification_notes,
    rejection_reason = EXCLUDED.rejection_reason,
    source_audit_id = EXCLUDED.source_audit_id,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.audit_logs (
    id, user_id, user_email, module, action, record_id, payload, created_at
  ) VALUES (
    p_audit_id,
    p_actor_id,
    p_actor_email,
    'EXTERNAL_SAP_SERVER',
    p_action,
    v_id::text,
    p_payload - 'sap_password',
    coalesce(nullif(p_row->>'updated_at', '')::timestamptz, now())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_external_sap_server_with_audit(jsonb, uuid, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_external_sap_server_with_audit(jsonb, uuid, uuid, text, text, jsonb) TO service_role;
