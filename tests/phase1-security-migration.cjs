const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();

  // Setup minimal schema + roles to test migrations 20261217100000 and 20261217100100
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $$;

    CREATE SCHEMA IF NOT EXISTS crm_private;
    CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
    RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('app.test_role', true); $$;

    CREATE TABLE public.leads (
      id uuid PRIMARY KEY,
      institute_id text,
      institute_name text
    );

    CREATE TABLE public.admissions (
      id uuid PRIMARY KEY,
      lead_id uuid REFERENCES public.leads(id),
      institute_id text,
      institute_name text
    );

    CREATE TABLE public.placement_enrollments (
      id uuid PRIMARY KEY,
      student_id uuid NOT NULL,
      enrollment_status text NOT NULL DEFAULT 'Eligible'
    );
    ALTER TABLE public.placement_enrollments ENABLE ROW LEVEL SECURITY;

    CREATE POLICY "Placement staff manage all enrollments" ON public.placement_enrollments
      FOR ALL USING ((current_setting('request.jwt.claims', true)::jsonb ->> 'role') = 'super_admin');

    CREATE OR REPLACE FUNCTION public.query_fee_approval_payments(
      p_tenant text,
      p_allowed_counsellor_ids text[] DEFAULT NULL::text[],
      p_filters jsonb DEFAULT '{}'::jsonb
    )
    RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO ''
    AS $$
    BEGIN
      RETURN jsonb_build_object('ok', true, 'tenant', p_tenant);
    END;
    $$;
  `);

  // Apply Migration 1: 20261217100000_phase1_security_remediation.sql
  const mig1 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261217100000_phase1_security_remediation.sql'),
    'utf8'
  );
  await db.exec(mig1);

  // Verify DEF-SA-003 privileges
  const privRes = await db.query(`
    SELECT
      has_function_privilege('anon', 'public.query_fee_approval_payments(text, text[], jsonb)', 'EXECUTE') AS anon_exec,
      has_function_privilege('authenticated', 'public.query_fee_approval_payments(text, text[], jsonb)', 'EXECUTE') AS auth_exec,
      has_function_privilege('service_role', 'public.query_fee_approval_payments(text, text[], jsonb)', 'EXECUTE') AS svc_exec
  `);
  assert.equal(privRes.rows[0].anon_exec, false, 'anon must NOT execute query_fee_approval_payments');
  assert.equal(privRes.rows[0].auth_exec, false, 'authenticated must NOT execute query_fee_approval_payments');
  assert.equal(privRes.rows[0].svc_exec, true, 'service_role MUST execute query_fee_approval_payments');

  // Verify DEF-SA-001 placement_enrollments RLS policy
  await db.exec(`INSERT INTO public.placement_enrollments (id, student_id) VALUES ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');`);
  await db.exec(`GRANT USAGE ON SCHEMA public, crm_private TO authenticated; GRANT SELECT ON public.placement_enrollments TO authenticated;`);

  const saRows = await db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('app.test_role', 'super_admin', true);`);
    return tx.query(`SELECT count(*)::int AS cnt FROM public.placement_enrollments;`);
  });
  assert.equal(saRows.rows[0].cnt, 1, 'super_admin must see placement_enrollments');

  const counRows = await db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE authenticated; SELECT set_config('app.test_role', 'counsellor', true);`);
    return tx.query(`SELECT count(*)::int AS cnt FROM public.placement_enrollments;`);
  });
  assert.equal(counRows.rows[0].cnt, 0, 'counsellor must NOT see placement_enrollments');

  // Verify Migration 2: 20261217100100_remediate_missing_admission_institutes.sql
  await db.exec(`
    INSERT INTO public.leads (id, institute_id, institute_name) VALUES ('aaaa1111-1111-1111-1111-111111111111', 'inst-myerp', 'MyERP Hub');
    INSERT INTO public.admissions (id, lead_id, institute_id, institute_name) VALUES
      ('bbbb1111-1111-1111-1111-111111111111', 'aaaa1111-1111-1111-1111-111111111111', NULL, NULL),
      ('cccc1111-1111-1111-1111-111111111111', NULL, NULL, NULL);
  `);

  const mig2 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261217100100_remediate_missing_admission_institutes.sql'),
    'utf8'
  );
  await db.exec(mig2);

  const admRes = await db.query(`SELECT id::text, institute_name FROM public.admissions ORDER BY id;`);
  assert.equal(admRes.rows[0].institute_name, 'MyERP Hub', 'Linked admission must be backfilled from lead');
  assert.equal(admRes.rows[1].institute_name, null, 'Unlinked admission must remain NULL for manual review');

  console.log('PASS: phase1-security-migration PGlite validation passed.');
  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
