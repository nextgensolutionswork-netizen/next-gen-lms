-- MST-032 (DB-BASE-001): Restrict public.system_settings RLS and revoke anonymous grants.
-- Prevents anonymous and unprivileged users from reading sensitive settings
-- (including authorized_bank_accounts, gst_number, email, and phone) via PostgREST.

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

-- Remove overly permissive public-role policies.
DROP POLICY IF EXISTS "Public can view settings" ON public.system_settings;
DROP POLICY IF EXISTS "Super Admin manage settings" ON public.system_settings;

-- Idempotently replace with explicit authenticated active-account policies.
DROP POLICY IF EXISTS "Active admins view system settings" ON public.system_settings;
CREATE POLICY "Active admins view system settings"
  ON public.system_settings
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, false) = true
        AND p.role IN ('super_admin', 'admin')
    )
  );

DROP POLICY IF EXISTS "Active admins insert system settings" ON public.system_settings;
CREATE POLICY "Active admins insert system settings"
  ON public.system_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, false) = true
        AND p.role IN ('super_admin', 'admin')
    )
  );

DROP POLICY IF EXISTS "Active admins update system settings" ON public.system_settings;
CREATE POLICY "Active admins update system settings"
  ON public.system_settings
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, false) = true
        AND p.role IN ('super_admin', 'admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, false) = true
        AND p.role IN ('super_admin', 'admin')
    )
  );

DROP POLICY IF EXISTS "Active super admins delete system settings" ON public.system_settings;
CREATE POLICY "Active super admins delete system settings"
  ON public.system_settings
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

-- Enforce least-privilege table grants: no anonymous or PUBLIC access.
REVOKE ALL ON TABLE public.system_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.system_settings TO authenticated;
GRANT ALL ON TABLE public.system_settings TO service_role;
