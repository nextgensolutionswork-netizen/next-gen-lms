-- MST-020 Fail-Closed Rollback
-- Removes the public exact-match verification RPC while keeping RLS enabled
-- and NOT restoring anonymous SELECT enumeration or direct anon table grants.

DROP FUNCTION IF EXISTS public.verify_public_certificate(text);

ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can verify valid certificates" ON public.certificates;
REVOKE ALL ON TABLE public.certificates FROM anon;

