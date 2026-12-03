-- Phase A: P0 Enterprise Security & Database RLS Hardening Migration
-- Forward-only migration resolving AUD-001, AUD-001b, AUD-003, AUD-004, AUD-014, AUD-026, AUD-032.
-- Compatible with PostgreSQL 17.x (Supabase production/staging) and isolated PGlite integration tests.
-- Preserves all existing data and does not alter 20261203_sap_transactional_rpcs.sql.

BEGIN;

CREATE SCHEMA IF NOT EXISTS crm_private;

-- ---------------------------------------------------------------------------
-- 1. Hardened Security Helpers (active-status check + locked search_path)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active IS TRUE;
$$;

CREATE OR REPLACE FUNCTION crm_private.get_current_user_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.tenant_id
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active IS TRUE;
$$;

CREATE OR REPLACE FUNCTION crm_private.has_institute_access(target_institute_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active IS TRUE
      AND (
        p.role = 'super_admin'
        OR p.tenant_wide_access IS TRUE
        OR target_institute_id IS NULL
        OR p.institute_id = target_institute_id
        OR target_institute_id = ANY(COALESCE(p.allowed_institutes, ARRAY[]::text[]))
      )
  );
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_current_user_role'
  ) THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.get_current_user_role()
      RETURNS text
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = ''
      AS $inner$
        SELECT p.role
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.is_active IS TRUE;
      $inner$;
    $fn$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'get_current_user_tenant_id'
  ) THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.get_current_user_tenant_id()
      RETURNS text
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = ''
      AS $inner$
        SELECT p.tenant_id
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.is_active IS TRUE;
      $inner$;
    $fn$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'generate_next_student_unique_id' AND p.pronargs = 0
  ) THEN
    EXECUTE 'ALTER FUNCTION public.generate_next_student_unique_id() SET search_path = ''''';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. AUD-001: Auth Signup Metadata Privilege Escalation Remediation
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION crm_private.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw_app_role text;
  v_role text;
  v_tenant text;
  v_institute text;
  v_tenant_wide boolean;
  v_is_active boolean;
  v_full_name text;
  v_allowed_institutes text[];
BEGIN
  IF NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  -- Strictly ignore NEW.raw_user_meta_data for authorization attributes (role, tenant_id,
  -- institute_id, allowed_institutes, tenant_wide_access, is_active).
  -- Only trusted server-managed raw_app_meta_data is honored; public signups default to 'student'.
  v_raw_app_role := LOWER(TRIM(COALESCE(NEW.raw_app_meta_data->>'role', '')));
  v_role := CASE
    WHEN v_raw_app_role IN (
      'super_admin',
      'admin',
      'counsellor_lead',
      'counsellor',
      'accountant',
      'trainer',
      'student',
      'support',
      'placement_coordinator',
      'onboarding_team'
    ) THEN v_raw_app_role
    ELSE 'student'
  END;

  v_tenant := COALESCE(NULLIF(TRIM(NEW.raw_app_meta_data->>'tenant_id'), ''), 'default');
  v_institute := NULLIF(TRIM(NEW.raw_app_meta_data->>'institute_id'), '');
  v_tenant_wide := CASE
    WHEN LOWER(COALESCE(NEW.raw_app_meta_data->>'tenant_wide_access', 'false')) = 'true' THEN true
    ELSE false
  END;
  v_is_active := CASE
    WHEN LOWER(COALESCE(NEW.raw_app_meta_data->>'is_active', 'true')) = 'false' THEN false
    ELSE true
  END;
  v_allowed_institutes := CASE
    WHEN v_institute IS NOT NULL THEN ARRAY[v_institute]::text[]
    ELSE ARRAY[]::text[]
  END;

  v_full_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    SPLIT_PART(NEW.email, '@', 1)
  );

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    role,
    tenant_id,
    institute_id,
    allowed_institutes,
    tenant_wide_access,
    is_active,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    LOWER(NEW.email),
    v_full_name,
    v_role,
    v_tenant,
    v_institute,
    v_allowed_institutes,
    v_tenant_wide,
    v_is_active,
    NOW(),
    NOW()
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Protect ALL authority and scope columns on public.profiles from authenticated/anon modification
CREATE OR REPLACE FUNCTION crm_private.protect_authority()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_col text;
  v_protected text[] := ARRAY[
    'role',
    'tenant_id',
    'is_active',
    'institute_id',
    'allowed_institutes',
    'tenant_wide_access',
    'assigned_course_ids',
    'can_assign_admissions',
    'can_act_as_counsellor',
    'admissions_assignment',
    'department'
  ];
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'Authority changes require a server administrator';
    END IF;
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    FOREACH v_col IN ARRAY v_protected LOOP
      IF (v_new -> v_col) IS DISTINCT FROM (v_old -> v_col) THEN
        RAISE EXCEPTION 'Privilege or scope field "%" cannot be modified by %', v_col, current_user;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'protect_profile_authority'
  ) THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.protect_profile_authority()
      RETURNS trigger
      LANGUAGE plpgsql
      SET search_path = ''
      AS $inner$
      DECLARE
        v_old jsonb;
        v_new jsonb;
        v_col text;
        v_protected text[] := ARRAY[
          'role',
          'tenant_id',
          'is_active',
          'institute_id',
          'allowed_institutes',
          'tenant_wide_access',
          'assigned_course_ids',
          'can_assign_admissions',
          'can_act_as_counsellor',
          'admissions_assignment',
          'department'
        ];
      BEGIN
        IF current_user IN ('authenticated', 'anon') THEN
          IF TG_OP = 'INSERT' THEN
            RAISE EXCEPTION 'Authority changes require a server administrator';
          END IF;
          v_old := to_jsonb(OLD);
          v_new := to_jsonb(NEW);
          FOREACH v_col IN ARRAY v_protected LOOP
            IF (v_new -> v_col) IS DISTINCT FROM (v_old -> v_col) THEN
              RAISE EXCEPTION 'Privilege or scope field "%" cannot be modified by %', v_col, current_user;
            END IF;
          END LOOP;
        END IF;
        RETURN NEW;
      END;
      $inner$;
    $fn$;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. AUD-003: Lead Followups Permissive RLS Remediation
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'lead_followups') THEN
    DROP POLICY IF EXISTS "followups_select" ON public.lead_followups;
    DROP POLICY IF EXISTS "followups_update" ON public.lead_followups;
    DROP POLICY IF EXISTS "followups_insert" ON public.lead_followups;
    DROP POLICY IF EXISTS "followups_delete" ON public.lead_followups;
    DROP POLICY IF EXISTS "Authenticated users can view lead followups" ON public.lead_followups;
    DROP POLICY IF EXISTS "Counsellors can insert followups" ON public.lead_followups;

    CREATE POLICY "followups_select" ON public.lead_followups
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.leads l
          WHERE l.id = lead_followups.lead_id
            AND l.tenant_id = lead_followups.tenant_id
            AND crm_private.can_access(l.tenant_id, l.created_by)
            AND crm_private.has_institute_access(l.institute_id)
        )
      );

    CREATE POLICY "followups_insert" ON public.lead_followups
      FOR INSERT TO authenticated
      WITH CHECK (
        counsellor_id = auth.uid()
        AND tenant_id = crm_private.get_current_user_tenant_id()
        AND EXISTS (
          SELECT 1
          FROM public.leads l
          WHERE l.id = lead_followups.lead_id
            AND l.tenant_id = lead_followups.tenant_id
            AND crm_private.can_access(l.tenant_id, l.created_by)
            AND crm_private.has_institute_access(l.institute_id)
        )
      );

    CREATE POLICY "followups_update" ON public.lead_followups
      FOR UPDATE TO authenticated
      USING (
        tenant_id = crm_private.get_current_user_tenant_id()
        AND EXISTS (
          SELECT 1
          FROM public.leads l
          WHERE l.id = lead_followups.lead_id
            AND l.tenant_id = lead_followups.tenant_id
            AND crm_private.can_access(l.tenant_id, l.created_by)
            AND crm_private.has_institute_access(l.institute_id)
        )
        AND (counsellor_id = auth.uid() OR crm_private.can_manage(tenant_id))
      )
      WITH CHECK (
        tenant_id = crm_private.get_current_user_tenant_id()
        AND (counsellor_id = auth.uid() OR crm_private.can_manage(tenant_id))
      );

    CREATE POLICY "followups_delete" ON public.lead_followups
      FOR DELETE TO authenticated
      USING (crm_private.can_manage(tenant_id));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. AUD-004: System Settings Anonymous PII / Bank Exposure Remediation
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'system_settings') THEN
    DROP POLICY IF EXISTS "Public can view settings" ON public.system_settings;
    DROP POLICY IF EXISTS "Anyone can view settings" ON public.system_settings;
    DROP POLICY IF EXISTS "Authenticated users can view settings" ON public.system_settings;

    REVOKE ALL ON public.system_settings FROM anon, public;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.system_settings FROM authenticated;
    GRANT SELECT ON public.system_settings TO authenticated;

    CREATE POLICY "Authenticated active staff can view settings" ON public.system_settings
      FOR SELECT TO authenticated
      USING (
        crm_private.get_current_user_role() IN (
          'super_admin',
          'admin',
          'accountant',
          'counsellor_lead',
          'counsellor',
          'onboarding_team',
          'trainer',
          'support',
          'placement_coordinator'
        )
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Audit Logs & Onboarding Audit Logs Tamper-Resistance
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
    DROP POLICY IF EXISTS "Anyone can insert audit logs" ON public.audit_logs;
    DROP POLICY IF EXISTS "Authenticated users can insert audit logs" ON public.audit_logs;
    DROP POLICY IF EXISTS "Super Admin can view audit logs" ON public.audit_logs;

    REVOKE ALL ON public.audit_logs FROM anon, public;
    REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON public.audit_logs FROM authenticated;
    GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

    CREATE POLICY "Active authenticated users insert own audit logs" ON public.audit_logs
      FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() IS NOT NULL
        AND crm_private.get_current_user_role() IS NOT NULL
        AND user_id = auth.uid()
        AND (
          tenant_id IS NULL
          OR tenant_id = crm_private.get_current_user_tenant_id()
          OR crm_private.get_current_user_role() = 'super_admin'
        )
      );

    CREATE POLICY "Admin roles can view tenant audit logs" ON public.audit_logs
      FOR SELECT TO authenticated
      USING (
        crm_private.get_current_user_role() = 'super_admin'
        OR (
          crm_private.get_current_user_role() = 'admin'
          AND (tenant_id IS NULL OR tenant_id = crm_private.get_current_user_tenant_id())
        )
      );
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'onboarding_audit_logs') THEN
    DROP POLICY IF EXISTS "Staff insert onboarding audit logs" ON public.onboarding_audit_logs;
    REVOKE ALL ON public.onboarding_audit_logs FROM anon, public;
    REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON public.onboarding_audit_logs FROM authenticated;
    GRANT SELECT, INSERT ON public.onboarding_audit_logs TO authenticated;

    CREATE POLICY "Onboarding staff insert audit logs" ON public.onboarding_audit_logs
      FOR INSERT TO authenticated
      WITH CHECK (
        crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team')
        AND (actor_id IS NULL OR actor_id = auth.uid())
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. AUD-026: SAP Server Infrastructure Host Exposure Remediation
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'sap_server_systems') THEN
    DROP POLICY IF EXISTS "Staff view SAP systems" ON public.sap_server_systems;
    DROP POLICY IF EXISTS "Anyone can view SAP systems" ON public.sap_server_systems;

    REVOKE ALL ON public.sap_server_systems FROM anon, public;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.sap_server_systems FROM authenticated;
    GRANT SELECT ON public.sap_server_systems TO authenticated;

    CREATE POLICY "SAP staff view tenant systems" ON public.sap_server_systems
      FOR SELECT TO authenticated
      USING (
        crm_private.get_current_user_role() IN (
          'super_admin',
          'admin',
          'trainer',
          'support',
          'onboarding_team',
          'accountant'
        )
        AND (
          crm_private.get_current_user_role() = 'super_admin'
          OR tenant_id IS NULL
          OR tenant_id = crm_private.get_current_user_tenant_id()
        )
        AND crm_private.has_institute_access(institute_id)
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. AUD-032 & Legacy JWT Claim Policies on Placement & Storage
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'placement_eligibility_settings') THEN
    DROP POLICY IF EXISTS "Staff view placement eligibility settings" ON public.placement_eligibility_settings;
    DROP POLICY IF EXISTS "Placement staff manage settings" ON public.placement_eligibility_settings;

    REVOKE ALL ON public.placement_eligibility_settings FROM anon, public;
    GRANT SELECT ON public.placement_eligibility_settings TO authenticated;

    CREATE POLICY "Authenticated active users view placement settings" ON public.placement_eligibility_settings
      FOR SELECT TO authenticated
      USING (
        crm_private.get_current_user_role() IS NOT NULL
        AND (
          crm_private.get_current_user_role() = 'super_admin'
          OR tenant_id IS NULL
          OR tenant_id = crm_private.get_current_user_tenant_id()
        )
      );

    CREATE POLICY "Placement staff manage eligibility settings" ON public.placement_eligibility_settings
      FOR ALL TO authenticated
      USING (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator'))
      WITH CHECK (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator'));
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'placement_enrollments') THEN
    DROP POLICY IF EXISTS "Placement staff manage all enrollments" ON public.placement_enrollments;

    REVOKE ALL ON public.placement_enrollments FROM anon, public;

    CREATE POLICY "Placement staff manage tenant enrollments" ON public.placement_enrollments
      FOR ALL TO authenticated
      USING (
        crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator')
        AND (
          crm_private.get_current_user_role() = 'super_admin'
          OR tenant_id IS NULL
          OR tenant_id = crm_private.get_current_user_tenant_id()
        )
      )
      WITH CHECK (
        crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator')
        AND (
          crm_private.get_current_user_role() = 'super_admin'
          OR tenant_id IS NULL
          OR tenant_id = crm_private.get_current_user_tenant_id()
        )
      );
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'placement_enrollment_status_histories') THEN
    DROP POLICY IF EXISTS "Placement staff view status histories" ON public.placement_enrollment_status_histories;
    DROP POLICY IF EXISTS "Placement staff insert status histories" ON public.placement_enrollment_status_histories;

    REVOKE ALL ON public.placement_enrollment_status_histories FROM anon, public;

    CREATE POLICY "Placement staff manage status histories" ON public.placement_enrollment_status_histories
      FOR ALL TO authenticated
      USING (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator'))
      WITH CHECK (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator'));
  END IF;
END $$;

-- Harden storage buckets & storage.objects policies safely if storage schema exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    UPDATE storage.buckets
    SET public = false
    WHERE id IN ('receipts', 'resumes', 'payment-proofs', 'student-photos', 'assignments', 'doubt-attachments');
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS "Authenticated users can view student photos" ON storage.objects;
    DROP POLICY IF EXISTS "Authenticated staff can upload student photos" ON storage.objects;
    DROP POLICY IF EXISTS "Admins manage receipts" ON storage.objects;
    DROP POLICY IF EXISTS "Staff manage student photos" ON storage.objects;
    DROP POLICY IF EXISTS "Users manage own resumes" ON storage.objects;

    CREATE POLICY "Staff and owners view student photos" ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'student-photos'
        AND (
          crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'counsellor_lead', 'counsellor', 'accountant')
          OR owner = auth.uid()
          OR name LIKE (auth.uid()::text || '/%')
        )
      );

    CREATE POLICY "Authorized staff upload student photos" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'student-photos'
        AND crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'counsellor_lead', 'counsellor')
      );

    CREATE POLICY "Admins and finance manage receipts storage" ON storage.objects
      FOR ALL TO authenticated
      USING (
        bucket_id IN ('receipts', 'payment-proofs')
        AND (
          crm_private.get_current_user_role() IN ('super_admin', 'admin', 'accountant')
          OR owner = auth.uid()
        )
      )
      WITH CHECK (
        bucket_id IN ('receipts', 'payment-proofs')
        AND crm_private.get_current_user_role() IN ('super_admin', 'admin', 'accountant', 'counsellor_lead', 'counsellor')
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Privilege Minimalization (Prevent TRUNCATE / Destructive Direct Deletes)
-- ---------------------------------------------------------------------------

REVOKE TRUNCATE, TRIGGER ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

DO $$
DECLARE
  t text;
  v_immutable text[] := ARRAY[
    'payments',
    'receipts',
    'student_fee_accounts',
    'sap_server_allocations',
    'audit_logs',
    'onboarding_audit_logs',
    'placement_enrollment_status_histories',
    'profiles'
  ];
BEGIN
  FOREACH t IN ARRAY v_immutable LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('REVOKE DELETE ON TABLE public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
