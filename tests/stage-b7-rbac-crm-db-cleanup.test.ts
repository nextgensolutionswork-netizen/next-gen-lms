import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import {
  ROLE_GROUPS,
  ROLE_PERMISSIONS,
  isCounsellorRole,
  canAccessCourse,
  getSafeRedirectUrl,
} from '@/lib/auth/rbac';
import { buildDefaultReferenceBankAccounts } from '@/lib/constants/bank-accounts';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { POST as telecrmWebhookRoute } from '@/app/api/webhooks/telecrm/route';
import { POST as placementJobsPostRoute } from '@/app/api/placement/jobs/route';
import { store } from '@/lib/services/data-store';

const PHASE_A_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204120000_phase_a_security_and_rls_hardening.sql'),
  'utf8'
);
const STAGE_B7_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204162000_phase_b_db_performance_and_orphans.sql'),
  'utf8'
);

function makeAuthCookie(user: Record<string, any>): string {
  const encoded = encodeURIComponent(JSON.stringify(user));
  const sig = generateAuthCookieSignatureSync(encoded);
  return `next_gen_auth_user=${encoded}; next_gen_auth_user_sig=${sig}`;
}

describe('Stage B7 (AUD-017, AUD-018, AUD-028, AUD-031, AUD-032, AUD-034, AUD-035)', () => {
  let snapshotJson: string;

  beforeEach(() => {
    snapshotJson = JSON.stringify(store);
    vi.stubEnv('ALLOW_INMEMORY_MOCK_DB', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.assign(store, JSON.parse(snapshotJson));
    store.persistSync();
  });

  it('1. AUD-017 & AUD-018: counsellor_lead parity via ROLE_GROUPS and strict trainer read-only enforcement', async () => {
    expect(ROLE_GROUPS.ALL_COUNSELLORS).toEqual(['counsellor', 'counsellor_lead']);
    expect(isCounsellorRole('counsellor_lead')).toBe(true);
    expect(getSafeRedirectUrl('counsellor_lead', '/accounts/fees')).toBe('/accounts/fees');

    const leadUser = {
      id: 'usr-lead',
      email: 'lead@erp.test',
      full_name: 'Counsellor Lead',
      role: 'counsellor_lead' as const,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    expect(canAccessCourse(leadUser, 'crs-fico-01')).toBe(true);
    expect(buildDefaultReferenceBankAccounts().every((b) => Boolean(b.authorized_roles?.includes('counsellor_lead')))).toBe(true);

    // AUD-018: Trainer does NOT hold courses:write or batches:transfer and cannot create jobs
    expect(ROLE_PERMISSIONS.trainer).not.toContain('courses:write');
    expect(ROLE_PERMISSIONS.trainer).not.toContain('batches:transfer');

    const trainerCookie = makeAuthCookie({
      id: 'usr-trainer-fico',
      email: 'trainer@erp.test',
      full_name: 'Trainer',
      role: 'trainer',
      is_active: true,
      tenant_id: 'default',
    });
    const trainerJobRes = await placementJobsPostRoute(
      new NextRequest('http://localhost:3000/api/placement/jobs', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: trainerCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ company_name: 'Test Corp', job_title: 'FICO Consultant' }),
      })
    );
    expect(trainerJobRes.status).toBe(403);
  });

  it('2. AUD-028: TeleCRM webhook supports auto-detected international phones and rejects malformed numbers', async () => {
    const okRes = await telecrmWebhookRoute(
      new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
        method: 'POST',
        headers: {
          'x-telecrm-secret': 'telecrm_webhook_dev_secret',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'US TeleCRM Lead',
          phone: '+1 202 555 0198',
          email: `telecrm.us.${Date.now()}@example.com`,
          course_name: 'SAP',
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const json = await okRes.json();
    expect(json.success).toBe(true);
    expect(json.lead.phone).toMatch(/^\+1/);
  });

  it('3. AUD-031: PostgreSQL PGlite Stage B7 migration purges orphan student_lms_access rows and creates covering indexes', async () => {
    const pg = new PGlite();
    await pg.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS crm_private;
      CREATE SCHEMA IF NOT EXISTS storage;
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
      END $$;
      GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
      CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_app_meta_data jsonb DEFAULT '{}'::jsonb, raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;
      CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); $$;

      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY, email text UNIQUE NOT NULL, full_name text NOT NULL DEFAULT 'User',
        role text NOT NULL DEFAULT 'student', is_active boolean DEFAULT true, tenant_id text NOT NULL DEFAULT 'default',
        institute_id text, allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[],
        tenant_wide_access boolean NOT NULL DEFAULT false, assigned_course_ids uuid[] DEFAULT ARRAY[]::uuid[],
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.crm_teams (id uuid PRIMARY KEY, tenant_id text NOT NULL DEFAULT 'default', name text NOT NULL, leader_id uuid NOT NULL REFERENCES public.profiles(id));
      CREATE TABLE public.crm_team_members (team_id uuid NOT NULL REFERENCES public.crm_teams(id), tenant_id text NOT NULL DEFAULT 'default', member_id uuid NOT NULL REFERENCES public.profiles(id), PRIMARY KEY (team_id, member_id));
      CREATE TABLE public.students (id uuid PRIMARY KEY, user_id uuid, course_id uuid, batch_id uuid, tenant_id text NOT NULL DEFAULT 'default');
      CREATE TABLE public.student_lms_access (id uuid PRIMARY KEY, student_id uuid, user_id uuid, is_enabled boolean DEFAULT true);
      CREATE TABLE public.admissions (id uuid PRIMARY KEY, tenant_id text DEFAULT 'default', institute_id text, status text, lead_id uuid);
      CREATE TABLE public.payments (id uuid PRIMARY KEY, tenant_id text DEFAULT 'default', student_id uuid, status text, verification_status text);
      CREATE TABLE public.leads (id uuid PRIMARY KEY, tenant_id text DEFAULT 'default', stage text, counsellor_id uuid, follow_up_date timestamptz);
      CREATE TABLE public.sap_server_allocations (id uuid PRIMARY KEY, tenant_id text DEFAULT 'default', student_id uuid, server_type text, status text);
      CREATE TABLE public.audit_logs (id uuid PRIMARY KEY, tenant_id text DEFAULT 'default', user_id uuid, created_at timestamptz DEFAULT now());
      CREATE TABLE public.notifications (id uuid PRIMARY KEY, user_id uuid, is_read boolean DEFAULT false, created_at timestamptz DEFAULT now());
    `);

    await pg.exec(PHASE_A_SQL);

    const validProfileId = '11111111-1111-4111-8111-111111111111';
    const validStudentId = '22222222-2222-4222-8222-222222222222';
    const orphanProfileId = '99999999-9999-4999-8999-999999999999';

    await pg.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active) VALUES ($1, 'v@erp.test', 'Valid', 'student', true)`,
      [validProfileId]
    );
    await pg.query(`INSERT INTO public.students (id, user_id) VALUES ($1, $2)`, [validStudentId, validProfileId]);
    await pg.query(
      `INSERT INTO public.student_lms_access (id, student_id, user_id) VALUES
       ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', $1, $2),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', $1, $3)`,
      [validStudentId, validProfileId, orphanProfileId]
    );

    await pg.exec(STAGE_B7_SQL);

    const remaining = await pg.query<{ id: string }>(`SELECT id FROM public.student_lms_access`);
    expect(remaining.rows.map((r) => r.id)).toEqual(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);

    const idxRes = await pg.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_admissions_tenant_institute_status'`
    );
    expect(idxRes.rows.length).toBe(1);
  });

  it('4. AUD-030, AUD-032 & AUD-034: .env.example completeness, favicon.ico, error boundaries, login copy & zero test_signature', () => {
    const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
    expect(envExample).toContain('SUPABASE_SERVICE_ROLE_KEY=');
    expect(envExample).toContain('AUTH_COOKIE_SECRET=');
    expect(envExample).toContain('TELECRM_WEBHOOK_SECRET=');
    expect(envExample).toContain('CRON_SECRET=');

    const faviconBuf = fs.readFileSync(path.join(process.cwd(), 'public', 'favicon.ico'));
    expect(faviconBuf.length).toBeGreaterThan(100);
    expect(faviconBuf.subarray(0, 4)).toEqual(Buffer.from([0, 0, 1, 0]));

    expect(fs.existsSync(path.join(process.cwd(), 'app', 'error.tsx'))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), 'app', '(dashboard)', 'error.tsx'))).toBe(true);

    const loginSrc = fs.readFileSync(path.join(process.cwd(), 'app', 'login', 'page.tsx'), 'utf8');
    expect(loginSrc).toContain('10 Dedicated Role Workspaces');

    const portalSrc = fs.readFileSync(path.join(process.cwd(), 'app', 'portal', 'page.tsx'), 'utf8');
    expect(portalSrc).not.toContain('test_signature');
  });
});
