-- MST-032 (DB-BASE-001) Fail-closed rollback.
-- Drops the policies added by 20261231140000_mst032_system_settings_rls.sql
-- while intentionally keeping RLS enabled and anonymous grants revoked.
-- Never restores the insecure "Public can view settings" policy.

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Active admins view system settings" ON public.system_settings;
DROP POLICY IF EXISTS "Active admins insert system settings" ON public.system_settings;
DROP POLICY IF EXISTS "Active admins update system settings" ON public.system_settings;
DROP POLICY IF EXISTS "Active super admins delete system settings" ON public.system_settings;

REVOKE ALL ON TABLE public.system_settings FROM PUBLIC, anon;
GRANT ALL ON TABLE public.system_settings TO service_role;
