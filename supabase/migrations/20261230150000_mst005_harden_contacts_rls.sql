-- ==============================================================================
-- NEXT-GEN ERP & LMS: MST-005 CONTACTS MASTER TABLE TENANT RLS HARDENING
-- Migration: 20261230150000_mst005_harden_contacts_rls.sql
-- Resolves: MST-005 (DB-RLS-008, DB-CON-001) — Unrestricted contacts access
--
-- Context:
--   On origin/main, supabase/migrations/20261219_contacts_master_table.sql
--   created public.contacts with an overly permissive policy:
--     CREATE POLICY contacts_authenticated_access ON public.contacts
--       FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   On branch bharradwaz-changes and test DB ltxlvevhjnnwfpyoegzr,
--   public.contacts does not yet exist.
--
-- Behavior:
--   - Safe, idempotent no-op when public.contacts does not exist.
--   - When public.contacts exists, enables RLS, drops
--     contacts_authenticated_access (and any other open USING (true) policy),
--     and enforces strict tenant-isolated, role-scoped policies sourced ONLY
--     from public.profiles (never raw_user_meta_data).
-- ==============================================================================

DO $$
BEGIN
  IF to_regclass('public.contacts') IS NULL THEN
    RAISE NOTICE 'MST-005: public.contacts does not exist in this database; skipping policy hardening.';
    RETURN;
  END IF;

  -- 1. Ensure RLS is enabled on public.contacts
  EXECUTE 'ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY';

  -- 2. Drop the insecure permissive policy introduced by 20261219_contacts_master_table.sql
  EXECUTE 'DROP POLICY IF EXISTS contacts_authenticated_access ON public.contacts';

  -- 3. Drop any previous MST-005 policies for idempotency
  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_select ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_student_own_select ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_insert ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_update ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_super_admin_delete ON public.contacts';

  -- 4. SELECT: Active staff within matching tenant (or super_admin)
  EXECUTE $pol$
    CREATE POLICY contacts_tenant_staff_select
      ON public.contacts
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_active IS TRUE
            AND (
              p.role = 'super_admin'
              OR (
                p.role IN (
                  'admin',
                  'accountant',
                  'counsellor',
                  'counsellor_lead',
                  'onboarding_team',
                  'trainer',
                  'placement_coordinator',
                  'support',
                  'consultant'
                )
                AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.contacts.tenant_id, ''), 'default')
              )
            )
        )
      )
  $pol$;

  -- 5. SELECT: Students may only read their own linked contact in their tenant (if students.contact_id exists)
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'students'
      AND column_name = 'contact_id'
  ) THEN
    EXECUTE $pol$
      CREATE POLICY contacts_student_own_select
        ON public.contacts
        FOR SELECT
        TO authenticated
        USING (
          EXISTS (
            SELECT 1
            FROM public.students s
            JOIN public.profiles p ON p.id = auth.uid()
            WHERE s.user_id = auth.uid()
              AND s.contact_id = public.contacts.id
              AND p.is_active IS TRUE
              AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.contacts.tenant_id, ''), 'default')
          )
        )
    $pol$;
  END IF;

  -- 6. INSERT: Active authorized staff within matching tenant only (or super_admin)
  EXECUTE $pol$
    CREATE POLICY contacts_tenant_staff_insert
      ON public.contacts
      FOR INSERT
      TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_active IS TRUE
            AND (
              p.role = 'super_admin'
              OR (
                p.role IN (
                  'admin',
                  'accountant',
                  'counsellor',
                  'counsellor_lead',
                  'onboarding_team'
                )
                AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.contacts.tenant_id, ''), 'default')
              )
            )
        )
      )
  $pol$;

  -- 7. UPDATE: Active authorized staff within matching tenant only (cannot re-tenant rows)
  EXECUTE $pol$
    CREATE POLICY contacts_tenant_staff_update
      ON public.contacts
      FOR UPDATE
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_active IS TRUE
            AND (
              p.role = 'super_admin'
              OR (
                p.role IN (
                  'admin',
                  'accountant',
                  'counsellor',
                  'counsellor_lead',
                  'onboarding_team'
                )
                AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.contacts.tenant_id, ''), 'default')
              )
            )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_active IS TRUE
            AND (
              p.role = 'super_admin'
              OR (
                p.role IN (
                  'admin',
                  'accountant',
                  'counsellor',
                  'counsellor_lead',
                  'onboarding_team'
                )
                AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.contacts.tenant_id, ''), 'default')
              )
            )
        )
      )
  $pol$;

  -- 8. DELETE: Active super_admin only (consistent with global deletion policy)
  EXECUTE $pol$
    CREATE POLICY contacts_super_admin_delete
      ON public.contacts
      FOR DELETE
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.is_active IS TRUE
            AND p.role = 'super_admin'
        )
      )
  $pol$;
END $$;

NOTIFY pgrst, 'reload schema';
