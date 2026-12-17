-- Phase 1 Super Admin Security Remediation Migration
-- Fixes:
--   DEF-SA-003: Revoke anon/authenticated EXECUTE on public.query_fee_approval_payments
--   DEF-SA-001: Fix placement_enrollments RLS policy to use crm_private.get_current_user_role()
--               instead of auth.jwt() ->> 'role' (which is always 'authenticated').
--
-- ROLLBACK SQL (if needed):
--   GRANT EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) TO authenticated;
--   DROP POLICY IF EXISTS "Placement staff manage all enrollments" ON public.placement_enrollments;
--   CREATE POLICY "Placement staff manage all enrollments" ON public.placement_enrollments
--     FOR ALL USING ((auth.jwt() ->> 'role'::text) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'placement_coordinator'::text]));

BEGIN;

-- 1. DEF-SA-003: Restrict query_fee_approval_payments to service_role only
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'query_fee_approval_payments'
  ) THEN
    REVOKE ALL ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) TO service_role;
  END IF;
END $$;

-- 2. DEF-SA-001: Fix placement_enrollments staff RLS policy to check crm_private.get_current_user_role()
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename = 'placement_enrollments'
  ) THEN
    DROP POLICY IF EXISTS "Placement staff manage all enrollments" ON public.placement_enrollments;
    CREATE POLICY "Placement staff manage all enrollments"
      ON public.placement_enrollments
      FOR ALL
      TO authenticated
      USING (
        crm_private.get_current_user_role() = ANY (
          ARRAY['super_admin'::text, 'admin'::text, 'placement_coordinator'::text]
        )
      )
      WITH CHECK (
        crm_private.get_current_user_role() = ANY (
          ARRAY['super_admin'::text, 'admin'::text, 'placement_coordinator'::text]
        )
      );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
