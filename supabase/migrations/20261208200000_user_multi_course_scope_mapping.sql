-- Additive, backward-compatible migration for Multiple Course Scope Assignment.
-- Preserves all existing user IDs, roles, profiles, and single-course assignments.
-- Does NOT automatically grant all courses to existing users.

-- 1. Ensure assigned_course_ids array column exists on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS assigned_course_ids text[] NOT NULL DEFAULT ARRAY[]::text[];

-- 2. Normalized user-to-course mapping table (prevents duplicates via UNIQUE constraint)
CREATE TABLE IF NOT EXISTS public.user_course_scopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id text NOT NULL,
  tenant_id text NOT NULL DEFAULT 'default',
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_course_scopes_user_course_uidx UNIQUE (user_id, course_id)
);

CREATE INDEX IF NOT EXISTS idx_user_course_scopes_user_id
  ON public.user_course_scopes (user_id);

CREATE INDEX IF NOT EXISTS idx_user_course_scopes_course_id
  ON public.user_course_scopes (course_id);

CREATE INDEX IF NOT EXISTS idx_user_course_scopes_tenant_id
  ON public.user_course_scopes (tenant_id);

-- 3. Enable RLS and enforce tenant-safe policies
ALTER TABLE public.user_course_scopes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own course scopes" ON public.user_course_scopes;
CREATE POLICY "Users view own course scopes" ON public.user_course_scopes
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Admins manage user course scopes" ON public.user_course_scopes;
CREATE POLICY "Admins manage user course scopes" ON public.user_course_scopes
  FOR ALL
  TO authenticated
  USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'))
  WITH CHECK (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

-- 4. Idempotent backfill from existing profiles.assigned_course_ids (no data loss)
INSERT INTO public.user_course_scopes (user_id, course_id, tenant_id)
SELECT
  p.id,
  cid,
  COALESCE(p.tenant_id, 'default')
FROM public.profiles AS p
CROSS JOIN LATERAL unnest(COALESCE(p.assigned_course_ids::text[], ARRAY[]::text[])) AS cid
WHERE cid IS NOT NULL AND btrim(cid) <> ''
ON CONFLICT (user_id, course_id) DO NOTHING;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
