-- ==============================================================================
-- ROLLBACK FOR: 20261230154000_mst007_harden_student_dashboard_profiles_rls.sql
-- FAIL-CLOSED: Drops MST-007 policies while keeping RLS enabled so cross-tenant
--              dashboard access is NEVER re-opened.
-- ==============================================================================

ALTER TABLE public.student_dashboard_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view student dashboard profiles" ON public.student_dashboard_profiles;
DROP POLICY IF EXISTS "Staff can manage student dashboard profiles" ON public.student_dashboard_profiles;
DROP POLICY IF EXISTS "Students can view own dashboard profile" ON public.student_dashboard_profiles;
DROP POLICY IF EXISTS "Students can insert own dashboard profile" ON public.student_dashboard_profiles;
DROP POLICY IF EXISTS "Students can update own dashboard profile" ON public.student_dashboard_profiles;

NOTIFY pgrst, 'reload schema';
