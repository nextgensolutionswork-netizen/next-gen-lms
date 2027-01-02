-- MST-020 (API-002, DB-BASE-002): Harden public certificate verification and caching
-- Idempotent forward migration. Preserves existing certificate records.
-- Removes broad anonymous SELECT enumeration on public.certificates and exposes
-- only approved fields through an exact-match verification RPC.

ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;

-- 1. Remove overly broad anonymous enumeration policy
DROP POLICY IF EXISTS "Anyone can verify valid certificates" ON public.certificates;

-- 2. Restrict direct anon privileges on the base table
REVOKE ALL ON TABLE public.certificates FROM anon;

-- 3. Tighten staff management policy to authenticated active staff
DROP POLICY IF EXISTS "Staff manage certificates" ON public.certificates;
CREATE POLICY "Staff manage certificates" ON public.certificates
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, true) = true
        AND p.role IN ('super_admin', 'admin', 'trainer')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND COALESCE(p.is_active, true) = true
        AND p.role IN ('super_admin', 'admin', 'trainer')
    )
  );

-- 4. Keep student ownership policy scoped to authenticated users
DROP POLICY IF EXISTS "Students view own certificates" ON public.certificates;
CREATE POLICY "Students view own certificates" ON public.certificates
  FOR SELECT
  TO authenticated
  USING (
    student_id IN (
      SELECT s.id
      FROM public.students s
      WHERE s.user_id = auth.uid()
    )
  );

-- 5. Exact-match public verification RPC returning ONLY approved fields
-- (no student_id, course_id, issued_by, pdf_url, or verification_hash enumeration)
CREATE OR REPLACE FUNCTION public.verify_public_certificate(p_lookup text)
RETURNS TABLE (
  certificate_number text,
  student_name text,
  course_name text,
  issue_date date,
  completion_date date,
  grade text,
  is_valid boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lookup text;
BEGIN
  v_lookup := btrim(COALESCE(p_lookup, ''));
  IF v_lookup = '' OR char_length(v_lookup) > 128 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    c.certificate_number,
    c.student_name,
    c.course_name,
    c.issue_date,
    c.completion_date,
    c.grade,
    COALESCE(c.is_valid, false) AS is_valid
  FROM public.certificates c
  WHERE lower(c.certificate_number) = lower(v_lookup)
     OR lower(c.verification_hash) = lower(v_lookup)
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_public_certificate(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_public_certificate(text) TO anon, authenticated, service_role;

