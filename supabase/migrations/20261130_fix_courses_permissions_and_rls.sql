-- Migration: 20261130_fix_courses_permissions_and_rls.sql
-- Description: Restore explicit table permissions and enforce airtight RLS on public.courses.
-- Author: Next-Gen LMS & ERP Engineering
-- Date: 2026-11-30

BEGIN;

-- 1. Ensure Row-Level Security is actively enforced on courses
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

-- 2. Explicit Table-Level Privileges
-- Restrict anonymous users exclusively to SELECT (cannot mutate, insert, update, or delete)
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.courses FROM anon;
GRANT SELECT ON public.courses TO anon;

-- Grant authenticated users data manipulation privileges, strictly gated by RLS policies
GRANT SELECT, INSERT, UPDATE, DELETE ON public.courses TO authenticated;

-- Service role has full administrative access for server-side trusted operations
GRANT ALL ON public.courses TO service_role;

-- 3. Reconcile and Harden RLS Policies
-- A. Super Admins and Admins have full management access (SELECT, INSERT, UPDATE, DELETE)
DROP POLICY IF EXISTS "Super Admins and Admins manage courses" ON public.courses;
CREATE POLICY "Super Admins and Admins manage courses" ON public.courses
  FOR ALL
  TO authenticated
  USING (crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text]))
  WITH CHECK (crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text]));

-- B. Trainers view assigned courses
DROP POLICY IF EXISTS "Trainers view assigned courses" ON public.courses;
CREATE POLICY "Trainers view assigned courses" ON public.courses
  FOR SELECT
  TO authenticated
  USING (
    (crm_private.get_current_user_role() = 'trainer'::text) AND
    (id IN (
      SELECT unnest(profiles.assigned_course_ids) AS unnest
      FROM public.profiles
      WHERE profiles.id = auth.uid()
    ))
  );

-- C. Counsellors view all courses for admissions and counselling
DROP POLICY IF EXISTS "Counsellors view courses" ON public.courses;
CREATE POLICY "Counsellors view courses" ON public.courses
  FOR SELECT
  TO authenticated
  USING (crm_private.get_current_user_role() = 'counsellor'::text);

-- D. Students view enrolled courses
DROP POLICY IF EXISTS "Students view enrolled courses" ON public.courses;
CREATE POLICY "Students view enrolled courses" ON public.courses
  FOR SELECT
  TO authenticated
  USING (
    (crm_private.get_current_user_role() = 'student'::text) AND
    (status = 'Published'::text) AND
    (id IN (
      SELECT students.course_id
      FROM public.students
      WHERE students.user_id = auth.uid()
    ))
  );

-- E. Public (including anon) can view published courses
DROP POLICY IF EXISTS "Public view published courses" ON public.courses;
CREATE POLICY "Public view published courses" ON public.courses
  FOR SELECT
  TO public
  USING (status = 'Published'::text);

COMMIT;
