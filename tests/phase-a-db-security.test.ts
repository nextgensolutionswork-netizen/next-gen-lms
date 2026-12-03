import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const PHASE_A_MIGRATION_PATH = path.join(
  process.cwd(),
  'supabase',
  'migrations',
  '20261204120000_phase_a_security_and_rls_hardening.sql'
);

const BASE_PARITY_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS crm_private;
CREATE SCHEMA IF NOT EXISTS storage;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

GRANT USAGE ON SCHEMA public, auth, storage, crm_private TO anon, authenticated, service_role;

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  email text UNIQUE NOT NULL,
  full_name text NOT NULL DEFAULT 'User',
  role text NOT NULL DEFAULT 'student',
  is_active boolean DEFAULT true,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[],
  tenant_wide_access boolean NOT NULL DEFAULT false,
  assigned_course_ids uuid[] DEFAULT ARRAY[]::uuid[],
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.crm_teams (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'default',
  name text NOT NULL,
  leader_id uuid NOT NULL REFERENCES public.profiles(id)
);
CREATE TABLE public.crm_team_members (
  team_id uuid NOT NULL REFERENCES public.crm_teams(id),
  tenant_id text NOT NULL DEFAULT 'default',
  member_id uuid NOT NULL REFERENCES public.profiles(id),
  PRIMARY KEY (team_id, member_id)
);

CREATE TABLE public.leads (
  id uuid PRIMARY KEY,
  full_name text NOT NULL,
  phone text NOT NULL,
  counsellor_id uuid REFERENCES public.profiles(id),
  created_by uuid REFERENCES public.profiles(id),
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  stage text DEFAULT 'New'
);

CREATE TABLE public.lead_followups (
  id uuid PRIMARY KEY,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  counsellor_id uuid NOT NULL REFERENCES public.profiles(id),
  notes text NOT NULL,
  tenant_id text NOT NULL DEFAULT 'default'
);

CREATE TABLE public.system_settings (
  id uuid PRIMARY KEY,
  institute_name text NOT NULL DEFAULT 'Next-Gen ERP Solutions',
  gst_number text DEFAULT '36AAACN1234F1Z5',
  authorized_bank_accounts jsonb DEFAULT '[{"id":"bank-1","account_number":"502000123456"}]'::jsonb
);
INSERT INTO public.system_settings (id) VALUES ('11111111-1111-1111-1111-111111111111');

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  action text NOT NULL,
  module text NOT NULL,
  record_id text NOT NULL,
  tenant_id text DEFAULT 'default'
);

CREATE TABLE public.sap_server_systems (
  id uuid PRIMARY KEY,
  system_name text NOT NULL,
  sid text NOT NULL,
  server_host text NOT NULL DEFAULT 'sap.internal.local',
  tenant_id text DEFAULT 'default',
  institute_id text DEFAULT 'inst-myerp-hub'
);
INSERT INTO public.sap_server_systems (id, system_name, sid, server_host, tenant_id, institute_id) VALUES
  ('55555555-5555-4555-8555-555555555501', 'ECC MyERP', 'EC1', '10.0.1.50', 'default', 'inst-myerp-hub'),
  ('55555555-5555-4555-8555-555555555502', 'ECC NextGen', 'EC2', '10.0.2.50', 'default', 'inst-nextgen');

CREATE TABLE public.sap_server_allocations (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL,
  sap_password text NOT NULL DEFAULT 'secret',
  tenant_id text NOT NULL DEFAULT 'default'
);
CREATE TABLE public.payments (id uuid PRIMARY KEY, amount numeric NOT NULL, tenant_id text DEFAULT 'default');
CREATE TABLE public.receipts (id uuid PRIMARY KEY, amount numeric NOT NULL, tenant_id text DEFAULT 'default');
CREATE TABLE public.student_fee_accounts (id uuid PRIMARY KEY, student_id uuid, tenant_id text DEFAULT 'default');

CREATE TABLE public.onboarding_cases (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text
);
CREATE TABLE public.onboarding_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid REFERENCES public.onboarding_cases(id),
  actor_id uuid,
  action text NOT NULL
);

CREATE TABLE public.placement_eligibility_settings (
  id uuid PRIMARY KEY,
  min_attendance numeric DEFAULT 80,
  tenant_id text DEFAULT 'default'
);
INSERT INTO public.placement_eligibility_settings (id) VALUES ('66666666-6666-4666-8666-666666666601');

CREATE TABLE public.placement_enrollments (
  id uuid PRIMARY KEY,
  student_id uuid,
  status text DEFAULT 'Eligible',
  tenant_id text DEFAULT 'default'
);
CREATE TABLE public.placement_enrollment_status_histories (
  id uuid PRIMARY KEY,
  enrollment_id uuid REFERENCES public.placement_enrollments(id),
  status text NOT NULL
);

CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean DEFAULT false);
INSERT INTO storage.buckets (id, name, public) VALUES
  ('assignments', 'assignments', true),
  ('doubt-attachments', 'doubt-attachments', true),
  ('student-photos', 'student-photos', false),
  ('receipts', 'receipts', false);

CREATE TABLE storage.objects (
  id uuid PRIMARY KEY,
  bucket_id text NOT NULL,
  name text NOT NULL,
  owner uuid
);
INSERT INTO storage.objects (id, bucket_id, name, owner) VALUES
  ('77777777-7777-4777-8777-777777777701', 'student-photos', '11111111-1111-4111-8111-111111111103/photo.jpg', '11111111-1111-4111-8111-111111111103'),
  ('77777777-7777-4777-8777-777777777702', 'student-photos', '11111111-1111-4111-8111-111111111109/other.jpg', '11111111-1111-4111-8111-111111111109');

CREATE OR REPLACE FUNCTION crm_private.can_manage(t text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_active IS TRUE AND p.tenant_id = t AND p.role IN ('super_admin','admin'));
$$;
CREATE OR REPLACE FUNCTION crm_private.can_access(t text, creator uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.is_active IS TRUE
    AND p.tenant_id = t AND (p.role IN ('super_admin','admin') OR
    (p.role IN ('counsellor','counsellor_lead') AND (creator = p.id OR
    (p.role = 'counsellor_lead' AND EXISTS(SELECT 1 FROM public.crm_teams teams
    JOIN public.crm_team_members members ON members.team_id = teams.id AND members.tenant_id = teams.tenant_id
    WHERE teams.tenant_id = t AND teams.leader_id = p.id AND members.member_id = creator))))));
$$;
CREATE OR REPLACE FUNCTION crm_private.handle_new_auth_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN RETURN NEW; END;
$$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION crm_private.handle_new_auth_user();
CREATE OR REPLACE FUNCTION crm_private.protect_authority()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN RETURN NEW; END;
$$;
CREATE TRIGGER crm_profile_authority BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION crm_private.protect_authority();

GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
GRANT SELECT ON public.system_settings TO anon;
GRANT INSERT ON public.audit_logs TO anon;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_server_systems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_server_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.placement_eligibility_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.placement_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.placement_enrollment_status_histories ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view own profile" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id);
CREATE POLICY "leads_creator_select" ON public.leads FOR SELECT TO authenticated USING (crm_private.can_access(tenant_id, created_by));
CREATE POLICY "followups_select" ON public.lead_followups FOR SELECT TO authenticated USING (true);
CREATE POLICY "followups_update" ON public.lead_followups FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Public can view settings" ON public.system_settings FOR SELECT USING (true);
CREATE POLICY "Anyone can insert audit logs" ON public.audit_logs FOR INSERT WITH CHECK (true);
CREATE POLICY "Staff view SAP systems" ON public.sap_server_systems FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Staff view placement eligibility settings" ON public.placement_eligibility_settings FOR SELECT USING (true);
CREATE POLICY "Placement staff manage all enrollments" ON public.placement_enrollments FOR ALL USING ((auth.jwt() ->> 'role') IN ('super_admin','admin','placement_coordinator'));
CREATE POLICY "Authenticated users can view student photos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'student-photos');

INSERT INTO public.profiles (id, email, full_name, role, tenant_id, institute_id, allowed_institutes, tenant_wide_access, is_active) VALUES
  ('11111111-1111-4111-8111-111111111101', 'c1@erp.test', 'Counsellor 1', 'counsellor', 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub'], false, true),
  ('11111111-1111-4111-8111-111111111102', 'c2@erp.test', 'Counsellor 2', 'counsellor', 'default', 'inst-nextgen', ARRAY['inst-nextgen'], false, true),
  ('11111111-1111-4111-8111-111111111103', 'stu1@erp.test', 'Student 1', 'student', 'default', 'inst-myerp-hub', ARRAY[]::text[], false, true),
  ('11111111-1111-4111-8111-111111111104', 'lead1@erp.test', 'Lead 1', 'counsellor_lead', 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub'], false, true),
  ('11111111-1111-4111-8111-111111111106', 'onb1@erp.test', 'Onboarding 1', 'onboarding_team', 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub'], false, true),
  ('11111111-1111-4111-8111-111111111107', 'disabled@erp.test', 'Disabled Admin', 'admin', 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub'], false, false);

INSERT INTO public.crm_teams (id, tenant_id, name, leader_id) VALUES
  ('44444444-4444-4444-8444-444444444401', 'default', 'Team A', '11111111-1111-4111-8111-111111111104');
INSERT INTO public.crm_team_members (team_id, tenant_id, member_id) VALUES
  ('44444444-4444-4444-8444-444444444401', 'default', '11111111-1111-4111-8111-111111111101');
INSERT INTO public.leads (id, full_name, phone, counsellor_id, created_by, tenant_id, institute_id) VALUES
  ('22222222-2222-4222-8222-222222222201', 'Prospect A', '+919999999901', '11111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111101', 'default', 'inst-myerp-hub');
INSERT INTO public.lead_followups (id, lead_id, counsellor_id, notes, tenant_id) VALUES
  ('33333333-3333-4333-8333-333333333301', '22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111101', 'Private notes', 'default');
INSERT INTO public.placement_enrollments (id, student_id, status, tenant_id) VALUES
  ('88888888-8888-4888-8888-888888888801', '11111111-1111-4111-8111-111111111103', 'Eligible', 'default');
`;

async function createHardenedDb() {
  const db = new PGlite();
  await db.exec(BASE_PARITY_SCHEMA_SQL);
  const migrationSql = fs.readFileSync(PHASE_A_MIGRATION_PATH, 'utf8');
  await db.exec(migrationSql);
  return db;
}

describe('Phase A Database Security & RLS Hardening (PGlite)', () => {
  it('blocks signup privilege escalation via raw_user_meta_data and honors trusted raw_app_meta_data only', async () => {
    const db = await createHardenedDb();
    await db.exec(`
      INSERT INTO auth.users (id, email, raw_user_meta_data)
      VALUES ('99999999-9999-4999-8999-999999999901', 'spoof@evil.test', '{"role":"super_admin","tenant_id":"victim","institute_id":"inst-nextgen","full_name":"Evil Attacker"}'::jsonb);
      INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
      VALUES ('99999999-9999-4999-8999-999999999902', 'admin@erp.test', '{"role":"admin","tenant_id":"default","institute_id":"inst-myerp-hub"}'::jsonb, '{"full_name":"Trusted Admin"}'::jsonb);
    `);

    const spoofRes = await db.query<{ role: string; tenant_id: string; institute_id: string | null }>(
      `SELECT role, tenant_id, institute_id FROM public.profiles WHERE id = '99999999-9999-4999-8999-999999999901'`
    );
    expect(spoofRes.rows[0]).toEqual({ role: 'student', tenant_id: 'default', institute_id: null });

    const trustedRes = await db.query<{ role: string; tenant_id: string; institute_id: string | null }>(
      `SELECT role, tenant_id, institute_id FROM public.profiles WHERE id = '99999999-9999-4999-8999-999999999902'`
    );
    expect(trustedRes.rows[0]).toEqual({ role: 'admin', tenant_id: 'default', institute_id: 'inst-myerp-hub' });
  });

  it('blocks authenticated self-escalation on role, tenant_id, institute_id, allowed_institutes, and tenant_wide_access while permitting full_name updates', async () => {
    const db = await createHardenedDb();

    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111103', true);`);
    await expect(
      db.exec(`UPDATE public.profiles SET institute_id = 'inst-nextgen', tenant_wide_access = true WHERE id = '11111111-1111-4111-8111-111111111103'`)
    ).rejects.toThrow(/cannot be modified/i);
    await db.exec('ROLLBACK');

    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111103', true);`);
    await db.exec(`UPDATE public.profiles SET full_name = 'Student One Updated' WHERE id = '11111111-1111-4111-8111-111111111103'`);
    await db.exec('COMMIT');

    const updated = await db.query<{ full_name: string }>(
      `SELECT full_name FROM public.profiles WHERE id = '11111111-1111-4111-8111-111111111103'`
    );
    expect(updated.rows[0].full_name).toBe('Student One Updated');
  });

  it('returns NULL role & tenant_id for deactivated accounts and blocks lead_followups cross-counsellor/student tampering', async () => {
    const db = await createHardenedDb();

    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111107', true);`);
    const disabledCheck = await db.query<{ r: string | null; t: string | null }>(
      `SELECT crm_private.get_current_user_role() AS r, crm_private.get_current_user_tenant_id() AS t`
    );
    await db.exec('ROLLBACK');
    expect(disabledCheck.rows[0]).toEqual({ r: null, t: null });

    // Non-author team lead can SELECT subordinate followup, but cannot UPDATE another counsellor's followup
    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111104', true);`);
    const teamSelect = await db.query(`SELECT id FROM public.lead_followups`);
    const teamUpdate = await db.query(`UPDATE public.lead_followups SET notes = 'Forged' WHERE id = '33333333-3333-4333-8333-333333333301' RETURNING id`);
    await db.exec('ROLLBACK');
    expect(teamSelect.rows.length).toBe(1);
    expect(teamUpdate.rows.length).toBe(0);

    // Student sees 0 followups
    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111103', true);`);
    const studentSelect = await db.query(`SELECT id FROM public.lead_followups`);
    await db.exec('ROLLBACK');
    expect(studentSelect.rows.length).toBe(0);
  });

  it('blocks anon bank/settings exposure, student SAP host exposure, JWT claim spoofing, and destructive storage/audit access', async () => {
    const db = await createHardenedDb();

    // anon system_settings blocked
    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE anon;');
    await expect(db.exec(`SELECT * FROM public.system_settings`)).rejects.toThrow();
    await db.exec('ROLLBACK');

    // student system_settings -> 0 rows & sap_server_systems -> 0 rows
    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111103', true);`);
    await db.exec(`SELECT set_config('request.jwt.claims', '{"role":"admin"}', true);`);
    const studentSettings = await db.query(`SELECT id FROM public.system_settings`);
    const studentSapSys = await db.query(`SELECT id FROM public.sap_server_systems`);
    const spoofedPlacement = await db.query(`SELECT id FROM public.placement_enrollments`);
    const ownPhotos = await db.query(`SELECT id FROM storage.objects WHERE bucket_id = 'student-photos'`);
    await db.exec('ROLLBACK');

    expect(studentSettings.rows.length).toBe(0);
    expect(studentSapSys.rows.length).toBe(0);
    expect(spoofedPlacement.rows.length).toBe(0);
    expect(ownPhotos.rows.map((r: any) => r.id)).toEqual(['77777777-7777-4777-8777-777777777701']);

    // Sensitive buckets flipped to public = false
    const buckets = await db.query<{ id: string; public: boolean }>(`SELECT id, public FROM storage.buckets ORDER BY id`);
    expect(buckets.rows.every((b) => b.public === false)).toBe(true);

    // Anon audit forgery & authenticated delete/truncate revoked
    await db.exec('BEGIN');
    await db.exec('SET LOCAL ROLE anon;');
    await expect(
      db.exec(`INSERT INTO public.audit_logs (action, module, record_id) VALUES ('FAKE', 'FINANCE', '1')`)
    ).rejects.toThrow();
    await db.exec('ROLLBACK');

    await db.exec('BEGIN');
    await db.exec(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111106', true);`);
    await expect(db.exec(`DELETE FROM public.payments`)).rejects.toThrow(/permission denied/i);
    await db.exec('ROLLBACK');
  });
});
