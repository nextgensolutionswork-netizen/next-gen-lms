-- ==============================================================================
-- NEXT-GEN ERP & LMS: MST-006 PLACEMENT ENROLLMENT RLS HARDENING
-- Migration: 20261230152000_mst006_harden_placement_enrollments_rls.sql
-- Resolves: MST-006 (PLC-001, DB-RLS-002) — Placement eligibility bypass
--
-- Purpose:
--   Prevent students from bypassing API validation and directly inserting
--   privileged override, approval, review, or cross-tenant fields into
--   public.placement_enrollments via PostgREST.
--   Also scopes student SELECT/INSERT policies to TO authenticated (not public).
-- Non-destructive: Preserves all existing placement_enrollments rows.
-- ==============================================================================

ALTER TABLE public.placement_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students view own placement enrollment" ON public.placement_enrollments;
CREATE POLICY "Students view own placement enrollment"
  ON public.placement_enrollments
  FOR SELECT
  TO authenticated
  USING (
    student_id IN (
      SELECT s.id
      FROM public.students s
      WHERE s.user_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_active IS TRUE
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.placement_enrollments.tenant_id, ''), 'default')
    )
  );

DROP POLICY IF EXISTS "Students create own placement enrollment" ON public.placement_enrollments;
CREATE POLICY "Students create own placement enrollment"
  ON public.placement_enrollments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    student_id IN (
      SELECT s.id
      FROM public.students s
      WHERE s.user_id = auth.uid()
    )
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.is_active IS TRUE
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.placement_enrollments.tenant_id, ''), 'default')
    )
    AND COALESCE(is_placement_eligible, false) = false
    AND COALESCE(eligibility_overridden, false) = false
    AND override_reason IS NULL
    AND overridden_by IS NULL
    AND overridden_at IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND enrollment_status IN ('Enrolled', 'Application Submitted')
  );

NOTIFY pgrst, 'reload schema';
