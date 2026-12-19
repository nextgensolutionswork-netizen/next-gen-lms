-- ============================================================================
-- MIGRATION (PREPARED ONLY — DO NOT APPLY TO PRODUCTION WITHOUT APPROVAL)
-- Purpose: Harden RLS policies on financial tables & audit_logs (DEF-ACC-005)
-- Date: 2026-12-19
-- Safe rollback SQL included at bottom as comments.
-- ============================================================================

-- 1. PAYMENTS: Replace FOR ALL with explicit operation policies.
--    Accountant/Admin/Super Admin can SELECT/INSERT/UPDATE within tenant.
--    DELETE is denied at RLS and GRANT level (financial retention policy).
DROP POLICY IF EXISTS "Accounts manage payments" ON public.payments;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage payments" ON public.payments;
DROP POLICY IF EXISTS "Accounts select payments" ON public.payments;
DROP POLICY IF EXISTS "Accounts insert payments" ON public.payments;
DROP POLICY IF EXISTS "Accounts update payments" ON public.payments;
REVOKE DELETE ON public.payments FROM anon, authenticated;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage payments" ON public.payments;
REVOKE DELETE ON public.payments FROM anon, authenticated;

CREATE POLICY "Accounts select payments"
  ON public.payments FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

CREATE POLICY "Accounts insert payments"
  ON public.payments FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text, 'counsellor'::text, 'counsellor_lead'::text])
  );

CREATE POLICY "Accounts update payments"
  ON public.payments FOR UPDATE
  TO authenticated
  USING (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  )
  WITH CHECK (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

-- 2. RECEIPTS: Immutable issued receipts — SELECT/INSERT only (no UPDATE/DELETE).
DROP POLICY IF EXISTS "Accounts manage receipts" ON public.receipts;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage receipts" ON public.receipts;
DROP POLICY IF EXISTS "Accounts select receipts" ON public.receipts;
DROP POLICY IF EXISTS "Accounts insert receipts" ON public.receipts;
REVOKE DELETE ON public.receipts FROM anon, authenticated;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage receipts" ON public.receipts;
REVOKE UPDATE, DELETE ON public.receipts FROM anon, authenticated;

CREATE POLICY "Accounts select receipts"
  ON public.receipts FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

CREATE POLICY "Accounts insert receipts"
  ON public.receipts FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

-- 3. STUDENT FEE ACCOUNTS: Explicit SELECT/INSERT/UPDATE (no DELETE via direct client).
DROP POLICY IF EXISTS "Accounts manage fee accounts" ON public.student_fee_accounts;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage fee accounts" ON public.student_fee_accounts;
DROP POLICY IF EXISTS "Accounts select fee accounts" ON public.student_fee_accounts;
DROP POLICY IF EXISTS "Accounts insert fee accounts" ON public.student_fee_accounts;
DROP POLICY IF EXISTS "Accounts update fee accounts" ON public.student_fee_accounts;
REVOKE DELETE ON public.student_fee_accounts FROM anon, authenticated;
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage fee accounts" ON public.student_fee_accounts;
REVOKE DELETE ON public.student_fee_accounts FROM anon, authenticated;

CREATE POLICY "Accounts select fee accounts"
  ON public.student_fee_accounts FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

CREATE POLICY "Accounts insert fee accounts"
  ON public.student_fee_accounts FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text, 'counsellor'::text, 'counsellor_lead'::text])
  );

CREATE POLICY "Accounts update fee accounts"
  ON public.student_fee_accounts FOR UPDATE
  TO authenticated
  USING (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  )
  WITH CHECK (
    crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text])
  );

-- 4. AUDIT LOGS: Prevent ordinary authenticated users from directly inserting,
--    updating, or deleting audit entries via PostgREST.
--    Server-side service-role workflows bypass RLS, and trusted DB triggers /
--    SECURITY DEFINER functions derive actor identity strictly from auth.uid().
DROP POLICY IF EXISTS "Anyone can insert audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Authenticated insert audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Authenticated insert own audit logs" ON public.audit_logs;

-- Deny direct client INSERT/UPDATE/DELETE on audit_logs (no permissive policy).
-- Only trusted server-side service role or SECURITY DEFINER function below can append.
REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;

-- Optional trusted RPC for non-service-role workflows requiring an append-only audit event.
-- Actor identity (user_id) is derived strictly from auth.uid() and cannot be spoofed.
CREATE OR REPLACE FUNCTION public.record_trusted_audit_log(
  p_action text,
  p_module text,
  p_record_id text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_email text;
  v_actor_role text;
  v_log_id uuid := gen_random_uuid();
BEGIN
  v_actor_id := auth.uid();
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Authenticated session required to record audit log.';
  END IF;

  IF upper(coalesce(p_module, '')) IN ('PAYMENTS', 'RECEIPTS', 'FEES', 'FINANCE', 'ACCOUNTS', 'ADMISSIONS', 'EXPENSES', 'PERMANENT_DELETE') THEN
    SELECT email, role INTO v_actor_email, v_actor_role
    FROM public.profiles
    WHERE id = v_actor_id AND is_active IS TRUE;

    IF v_actor_role IS NULL OR v_actor_role NOT IN ('super_admin', 'admin', 'accountant') THEN
      RAISE EXCEPTION 'Forbidden: Unauthorized role for financial audit logging.';
    END IF;
  ELSE
    SELECT email, role INTO v_actor_email, v_actor_role
    FROM public.profiles
    WHERE id = v_actor_id;
  END IF;

  INSERT INTO public.audit_logs (id, user_id, user_email, action, module, record_id, payload, created_at)
  VALUES (
    v_log_id,
    v_actor_id,
    v_actor_email,
    coalesce(nullif(trim(p_action), ''), 'UNKNOWN'),
    upper(coalesce(nullif(trim(p_module), ''), 'GENERAL')),
    p_record_id,
    coalesce(p_payload, '{}'::jsonb),
    NOW()
  );

  RETURN v_log_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_trusted_audit_log(text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_trusted_audit_log(text, text, text, jsonb) TO authenticated, service_role;

-- ============================================================================
-- ROLLBACK (if needed):
-- DROP POLICY IF EXISTS "Accounts select payments" ON public.payments;
-- DROP POLICY IF EXISTS "Accounts insert payments" ON public.payments;
-- DROP POLICY IF EXISTS "Accounts update payments" ON public.payments;
-- CREATE POLICY "Accounts manage payments" ON public.payments FOR ALL TO public
--   USING (crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text]));
-- (Repeat similarly for receipts, student_fee_accounts, and audit_logs.)
-- ============================================================================
