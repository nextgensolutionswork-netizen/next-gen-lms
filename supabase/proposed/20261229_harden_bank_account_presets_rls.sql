-- ============================================================================
-- PROPOSED FORWARD-ONLY MIGRATION — NOT EXECUTED ON ANY REMOTE DATABASE
-- ============================================================================
-- Purpose: Harden RLS + TRUE DATABASE-LEVEL COLUMN MASKING on
--          public.bank_account_presets (MST-001 Phase 0D-1B).
--
-- Why RLS alone is insufficient:
--   RLS filters ROWS, not COLUMNS. If authenticated counsellors held direct
--   SELECT privileges on public.bank_account_presets, they could bypass API
--   masking via direct PostgREST/SQL queries.
--
-- Defense-in-depth controls:
--   1. Adds optional institute_id column + index for institute isolation.
--   2. Enables RLS and replaces overly permissive policies with least-privilege
--      institute-scoped policies.
--   3. REVOKES ALL direct table privileges (including SELECT) from PUBLIC,
--      anon, and authenticated — blocking direct REST/SQL bypass (42501).
--   4. Exposes public.get_authorized_bank_account_presets(...) RPC which
--      validates auth.uid(), active status, role, and institute scope, and
--      MASKS account_number at the database layer for counsellor/counsellor_lead.
--
-- Safety:
--   - Contains ZERO authentic bank account numbers or UPI IDs.
--   - Does NOT delete or overwrite any existing bank_account_presets rows.
--   - Tested locally against isolated PGlite ONLY.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.get_authorized_bank_account_presets(boolean, boolean);
--   DROP POLICY IF EXISTS "Authorized staff view verified institute bank presets" ON public.bank_account_presets;
--   DROP POLICY IF EXISTS "Admins insert bank presets" ON public.bank_account_presets;
--   DROP POLICY IF EXISTS "Admins update bank presets" ON public.bank_account_presets;
--   DROP POLICY IF EXISTS "Super admins delete bank presets" ON public.bank_account_presets;
-- ============================================================================

ALTER TABLE public.bank_account_presets
  ADD COLUMN IF NOT EXISTS institute_id text;

CREATE INDEX IF NOT EXISTS idx_bank_presets_institute
  ON public.bank_account_presets(institute_id, is_active, is_verified, is_archived);

ALTER TABLE public.bank_account_presets ENABLE ROW LEVEL SECURITY;

-- Remove overly permissive legacy policies
DROP POLICY IF EXISTS "Authenticated users view active verified bank presets" ON public.bank_account_presets;
DROP POLICY IF EXISTS "Admins manage bank presets" ON public.bank_account_presets;

-- Block ALL direct table access for PUBLIC, anon, and authenticated (prevents masking bypass)
REVOKE ALL ON public.bank_account_presets FROM PUBLIC, anon, authenticated;

-- Defense-in-depth RLS policies (if any future non-service role receives grants)
CREATE POLICY "Authorized staff view verified institute bank presets"
ON public.bank_account_presets
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_active, false) = true
      AND p.role IN ('super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead')
      AND (
        p.role = 'super_admin'
        OR COALESCE(p.tenant_wide_access, false) = true
        OR public.bank_account_presets.institute_id IS NULL
        OR public.bank_account_presets.institute_id = p.institute_id
        OR COALESCE(p.allowed_institutes, ARRAY[]::text[]) @> ARRAY[public.bank_account_presets.institute_id]
      )
      AND (
        p.role IN ('super_admin', 'admin')
        OR (
          public.bank_account_presets.is_active = true
          AND public.bank_account_presets.is_verified = true
          AND public.bank_account_presets.is_archived = false
        )
      )
  )
);

CREATE POLICY "Admins insert bank presets"
ON public.bank_account_presets
FOR INSERT
TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_active, false) = true
      AND p.role IN ('super_admin', 'admin')
      AND (
        p.role = 'super_admin'
        OR COALESCE(p.tenant_wide_access, false) = true
        OR public.bank_account_presets.institute_id IS NULL
        OR public.bank_account_presets.institute_id = p.institute_id
        OR COALESCE(p.allowed_institutes, ARRAY[]::text[]) @> ARRAY[public.bank_account_presets.institute_id]
      )
  )
);

CREATE POLICY "Admins update bank presets"
ON public.bank_account_presets
FOR UPDATE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_active, false) = true
      AND p.role IN ('super_admin', 'admin')
      AND (
        p.role = 'super_admin'
        OR COALESCE(p.tenant_wide_access, false) = true
        OR public.bank_account_presets.institute_id IS NULL
        OR public.bank_account_presets.institute_id = p.institute_id
        OR COALESCE(p.allowed_institutes, ARRAY[]::text[]) @> ARRAY[public.bank_account_presets.institute_id]
      )
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_active, false) = true
      AND p.role IN ('super_admin', 'admin')
      AND (
        p.role = 'super_admin'
        OR COALESCE(p.tenant_wide_access, false) = true
        OR public.bank_account_presets.institute_id IS NULL
        OR public.bank_account_presets.institute_id = p.institute_id
        OR COALESCE(p.allowed_institutes, ARRAY[]::text[]) @> ARRAY[public.bank_account_presets.institute_id]
      )
  )
);

CREATE POLICY "Super admins delete bank presets"
ON public.bank_account_presets
FOR DELETE
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND COALESCE(p.is_active, false) = true
      AND p.role = 'super_admin'
  )
);

-- Controlled RPC with TRUE DATABASE-LEVEL COLUMN MASKING
CREATE OR REPLACE FUNCTION public.get_authorized_bank_account_presets(
  p_include_pending boolean DEFAULT false,
  p_include_archived boolean DEFAULT false
)
RETURNS TABLE (
  id text,
  account_holder_name text,
  bank_name text,
  account_number text,
  account_number_masked boolean,
  institute_id text,
  is_active boolean,
  is_verified boolean,
  is_archived boolean,
  verification_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor record;
  v_is_admin boolean;
  v_full_access boolean;
BEGIN
  SELECT p.id, p.role, p.is_active, p.institute_id, p.allowed_institutes, p.tenant_wide_access
    INTO v_actor
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF NOT FOUND OR COALESCE(v_actor.is_active, false) = false THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unknown user.' USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead') THEN
    RAISE EXCEPTION 'Forbidden: role % cannot view bank account presets.', v_actor.role USING ERRCODE = '42501';
  END IF;

  v_is_admin := v_actor.role IN ('super_admin', 'admin');
  v_full_access := v_actor.role IN ('super_admin', 'admin', 'accountant');

  RETURN QUERY
  SELECT
    b.id,
    b.account_holder_name,
    b.bank_name,
    CASE
      WHEN v_full_access THEN b.account_number
      WHEN length(regexp_replace(b.account_number, '\s+', '', 'g')) <= 4 THEN '****'
      ELSE repeat('*', greatest(4, length(regexp_replace(b.account_number, '\s+', '', 'g')) - 4))
           || right(regexp_replace(b.account_number, '\s+', '', 'g'), 4)
    END AS account_number,
    (NOT v_full_access) AS account_number_masked,
    b.institute_id,
    b.is_active,
    b.is_verified,
    b.is_archived,
    b.verification_status
  FROM public.bank_account_presets b
  WHERE (
    v_actor.role = 'super_admin'
    OR COALESCE(v_actor.tenant_wide_access, false) = true
    OR b.institute_id IS NULL
    OR b.institute_id = v_actor.institute_id
    OR COALESCE(v_actor.allowed_institutes, ARRAY[]::text[]) @> ARRAY[b.institute_id]
  )
  AND (
    (v_is_admin AND p_include_archived)
    OR b.is_archived = false
  )
  AND (
    (v_is_admin AND p_include_pending)
    OR (b.is_active = true AND b.is_verified = true)
  )
  ORDER BY b.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_authorized_bank_account_presets(boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_authorized_bank_account_presets(boolean, boolean) TO authenticated, service_role;
