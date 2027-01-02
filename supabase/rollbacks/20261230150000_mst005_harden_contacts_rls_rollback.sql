-- ==============================================================================
-- ROLLBACK FOR: 20261230150000_mst005_harden_contacts_rls.sql
-- FAIL-CLOSED: Drops MST-005 policies while keeping RLS enabled so that
--              contacts_authenticated_access (USING true) is NEVER restored.
-- ==============================================================================

DO $$
BEGIN
  IF to_regclass('public.contacts') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_select ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_student_own_select ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_insert ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_tenant_staff_update ON public.contacts';
  EXECUTE 'DROP POLICY IF EXISTS contacts_super_admin_delete ON public.contacts';
  EXECUTE 'ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY';
END $$;

NOTIFY pgrst, 'reload schema';
