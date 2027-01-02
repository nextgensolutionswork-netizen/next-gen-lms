-- ==============================================================================
-- ROLLBACK FOR: 20261230152000_mst006_harden_placement_enrollments_rls.sql
-- FAIL-CLOSED: Replaces student INSERT with locked policy while keeping RLS
--              enabled so privileged self-override is NEVER re-opened.
-- ==============================================================================

ALTER TABLE public.placement_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students create own placement enrollment" ON public.placement_enrollments;
CREATE POLICY "Students create own placement enrollment"
  ON public.placement_enrollments
  FOR INSERT
  TO authenticated
  WITH CHECK (false);

NOTIFY pgrst, 'reload schema';
