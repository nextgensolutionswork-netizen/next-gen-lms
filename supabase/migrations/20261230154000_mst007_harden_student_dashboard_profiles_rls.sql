-- ==============================================================================
-- NEXT-GEN ERP & LMS: MST-007 STUDENT DASHBOARD PROFILES TENANT RLS HARDENING
-- Migration: 20261230154000_mst007_harden_student_dashboard_profiles_rls.sql
-- Resolves: MST-007 (STU-005, STU-007, DB-RLS-003, DB-RLS-004)
--
-- Purpose:
--   1. Scope all student_dashboard_profiles policies TO authenticated (not public).
--   2. Enforce strict tenant isolation sourced from active public.profiles rows
--      on both SELECT and write (INSERT/UPDATE) operations.
--   3. Prevent cross-tenant mutation and tenant re-parenting.
--   4. Preserve super_admin cross-tenant access and super-admin-only DELETE.
-- Non-destructive: Preserves all existing student_dashboard_profiles rows.
-- ==============================================================================

ALTER TABLE public.student_dashboard_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view student dashboard profiles" ON public.student_dashboard_profiles;
CREATE POLICY "Staff can view student dashboard profiles"
  ON public.student_dashboard_profiles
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
            p.role IN ('admin', 'consultant', 'trainer', 'placement_coordinator', 'onboarding_team', 'support', 'counsellor', 'counsellor_lead')
            AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
          )
        )
    )
  );

DROP POLICY IF EXISTS "Staff can manage student dashboard profiles" ON public.student_dashboard_profiles;
CREATE POLICY "Staff can manage student dashboard profiles"
  ON public.student_dashboard_profiles
  FOR ALL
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
            p.role IN ('admin', 'consultant', 'trainer', 'placement_coordinator', 'counsellor', 'counsellor_lead')
            AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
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
            p.role IN ('admin', 'consultant', 'trainer', 'placement_coordinator', 'counsellor', 'counsellor_lead')
            AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
          )
        )
    )
  );

DROP POLICY IF EXISTS "Students can view own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can view own dashboard profile"
  ON public.student_dashboard_profiles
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
        AND p.role = 'student'
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
    )
  );

DROP POLICY IF EXISTS "Students can insert own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can insert own dashboard profile"
  ON public.student_dashboard_profiles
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
        AND p.role = 'student'
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
    )
  );

DROP POLICY IF EXISTS "Students can update own dashboard profile" ON public.student_dashboard_profiles;
CREATE POLICY "Students can update own dashboard profile"
  ON public.student_dashboard_profiles
  FOR UPDATE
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
        AND p.role = 'student'
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
    )
  )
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
        AND p.role = 'student'
        AND COALESCE(NULLIF(p.tenant_id, ''), 'default') = COALESCE(NULLIF(public.student_dashboard_profiles.tenant_id, ''), 'default')
    )
  );

NOTIFY pgrst, 'reload schema';
