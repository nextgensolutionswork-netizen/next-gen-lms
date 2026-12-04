import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as getPtRoute, POST as postPtRoute } from '@/app/api/personal-training/route';
import { isPlanInactiveOver3Days } from '@/lib/services/personal-training-service';

const PHASE_A_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204120000_phase_a_security_and_rls_hardening.sql'),
  'utf8'
);
const STAGE_B6_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204160000_phase_b_personal_training_lms.sql'),
  'utf8'
);

function makeAuthCookie(user: Record<string, any>): string {
  const encoded = encodeURIComponent(JSON.stringify(user));
  const sig = generateAuthCookieSignatureSync(encoded);
  return `next_gen_auth_user=${encoded}; next_gen_auth_user_sig=${sig}`;
}

describe('Stage B6 (AUD-033) — Dedicated 1-on-1 Personal Training LMS Module', () => {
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

  it('1. PostgreSQL PGlite: personal training schema, progression constraints, and strict student/mentor RLS', async () => {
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
      CREATE TABLE public.courses (id uuid PRIMARY KEY, course_name text NOT NULL);
      CREATE TABLE public.students (id uuid PRIMARY KEY, user_id uuid, course_id uuid, tenant_id text NOT NULL DEFAULT 'default');
    `);

    await pg.exec(PHASE_A_SQL);
    await pg.exec(`
      GRANT USAGE ON SCHEMA crm_private TO authenticated, service_role;
      GRANT EXECUTE ON FUNCTION crm_private.get_current_user_role() TO authenticated, service_role;
      GRANT EXECUTE ON FUNCTION crm_private.get_current_user_tenant_id() TO authenticated, service_role;
    `);
    await pg.exec(STAGE_B6_SQL);

    const courseUuid = 'c1000000-0000-0000-0000-000000000001';
    const mentorUuid = '21000000-0000-0000-0000-000000000001';
    const studentProfileUuid = '31000000-0000-0000-0000-000000000001';
    const studentUuid = '41000000-0000-0000-0000-000000000001';
    const planUuid = '51000000-0000-0000-0000-000000000001';

    await pg.query(`INSERT INTO public.courses (id, course_name) VALUES ($1, 'SAP FICO PT')`, [courseUuid]);
    await pg.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active) VALUES ($1, 'mentor@erp.test', 'Mentor Vikram', 'trainer', true), ($2, 'ptstudent@erp.test', 'PT Student', 'student', true)`,
      [mentorUuid, studentProfileUuid]
    );
    await pg.query(`INSERT INTO public.students (id, user_id, course_id) VALUES ($1, $2, $3)`, [
      studentUuid,
      studentProfileUuid,
      courseUuid,
    ]);
    await pg.query(
      `INSERT INTO public.personal_training_plans (id, student_id, mentor_id, mentor_name, course_id, plan_title)
       VALUES ($1, $2, $3, 'Mentor Vikram', $4, '1:1 FICO Mastery')`,
      [planUuid, studentUuid, mentorUuid, courseUuid]
    );
    await pg.query(
      `INSERT INTO public.personal_training_topics (plan_id, student_id, topic_order, topic_title)
       VALUES ($1, $2, 1, 'General Ledger Customization')`,
      [planUuid, studentUuid]
    );

    // Anon blocked
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE anon');
    await expect(pg.query('SELECT * FROM public.personal_training_plans')).rejects.toThrow(/permission denied/i);
    await pg.query('ROLLBACK');

    // Authenticated student can read own plan and insert daily update, but CANNOT approve topics
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE authenticated');
    await pg.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [studentProfileUuid]);

    const visiblePlans = await pg.query(`SELECT plan_title FROM public.personal_training_plans`);
    expect(visiblePlans.rows.length).toBe(1);

    await pg.query(
      `INSERT INTO public.personal_training_daily_updates (plan_id, student_id, author_id, author_name, author_role, summary)
       VALUES ($1, $2, $3, 'PT Student', 'student', 'Practiced OB52 posting periods')`,
      [planUuid, studentUuid, studentProfileUuid]
    );

    const updRes = await pg.query(
      `UPDATE public.personal_training_topics SET mock_status = 'Pass', next_topic_unlocked = true WHERE plan_id = $1`,
      [planUuid]
    );
    expect(updRes.affectedRows ?? updRes.rows.length).toBe(0);

    await pg.query('COMMIT');
  });

  it('2. End-to-end 1:1 Personal Training API: mentor assignment, locked topic gate, mock approval unlock, full mock readiness & 3-day inactivity tracking', { timeout: 30000 }, async () => {
    const student = store.students[0]!;
    const admin = {
      id: 'usr-superadmin',
      email: 'super@erp.test',
      full_name: 'Super Admin',
      role: 'super_admin',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
      tenant_wide_access: true,
    };
    const mentor = {
      id: 'usr-trainer-fico',
      email: 'trainer@erp.test',
      full_name: 'Vikram Mentor',
      role: 'trainer',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
    };
    const stuUser = {
      id: student.user_id || student.id,
      email: student.email,
      full_name: student.full_name,
      role: 'student',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
    };

    const adminCookie = makeAuthCookie(admin);
    const mentorCookie = makeAuthCookie(mentor);
    const stuCookie = makeAuthCookie(stuUser);

    // 1. Admin assigns mentor and creates plan
    const planRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: adminCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'ASSIGN_MENTOR',
          student_id: student.id,
          mentor_id: mentor.id,
          plan_title: 'Dedicated 1:1 FICO Mentorship',
          study_goal: 'Crack Big-4 SAP FICO Consulting',
        }),
      })
    );
    expect(planRes.status).toBe(201);
    const { plan } = await planRes.json();

    // 2. Mentor adds Topic 1 and Topic 2
    const t1Res = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: mentorCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'ADD_TOPIC', plan_id: plan.id, topic_title: 'Enterprise Structure & GL' }),
      })
    );
    const { topic: topic1 } = await t1Res.json();

    const t2Res = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: mentorCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'ADD_TOPIC', plan_id: plan.id, topic_title: 'Accounts Payable & APP F110' }),
      })
    );
    const { topic: topic2 } = await t2Res.json();

    // 3. Student CANNOT progress Topic 2 while Topic 1 mock & mentor approval are pending -> 409 Locked
    const lockedRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: stuCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_TOPIC_PROGRESS', topic_id: topic2.id, progress_percentage: 50 }),
      })
    );
    expect(lockedRes.status).toBe(409);

    // 4. Student CANNOT self-approve Topic 1 mock -> 403 Forbidden
    const selfMockRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: stuCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'RECORD_TOPIC_MOCK', topic_id: topic1.id, mock_status: 'Pass', approve_next_topic: true }),
      })
    );
    expect(selfMockRes.status).toBe(403);

    // 5. Mentor evaluates Topic 1 mock Pass + approves next topic -> unlocks Topic 2!
    const approveRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: mentorCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'RECORD_TOPIC_MOCK',
          topic_id: topic1.id,
          mock_status: 'Pass',
          mock_score: 90,
          mentor_feedback: 'Clean GL walkthrough',
          approve_next_topic: true,
        }),
      })
    );
    expect(approveRes.status).toBe(200);

    // Now Topic 2 is unlocked for student update
    const unlockedRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: stuCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_TOPIC_PROGRESS', topic_id: topic2.id, progress_percentage: 60 }),
      })
    );
    expect(unlockedRes.status).toBe(200);

    // 6. Record full mock interview readiness + daily check-in
    const fullMockRes = await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: mentorCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'RECORD_FULL_MOCK',
          plan_id: plan.id,
          full_mock_score: 86,
          interview_readiness_status: 'Ready for Placement',
        }),
      })
    );
    expect(fullMockRes.status).toBe(200);

    await postPtRoute(
      new NextRequest('http://localhost:3000/api/personal-training', {
        method: 'POST',
        headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: stuCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'ADD_DAILY_UPDATE', plan_id: plan.id, summary: 'Completed FBZP F110 config' }),
      })
    );

    // 7. Verify 3-day inactivity helper accurately flags >3-day stale plans and persistence across reload
    const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    expect(isPlanInactiveOver3Days({ last_activity_at: fourDaysAgo, status: 'Active' }).inactive).toBe(true);
    expect(isPlanInactiveOver3Days({ last_activity_at: new Date().toISOString(), status: 'Active' }).inactive).toBe(false);

    (store as any).personalTrainingPlans = [];
    (store as any).personalTrainingTopics = [];
    (store as any).personalTrainingDailyUpdates = [];
    store.hydrateFromDisk();

    const getRes = await getPtRoute(new NextRequest('http://localhost:3000/api/personal-training', { headers: { cookie: stuCookie } }));
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.plans[0].interview_readiness_status).toBe('Ready for Placement');
    expect(getJson.plans[0].topics.find((t: any) => t.id === topic2.id).is_unlocked).toBe(true);
    expect(getJson.plans[0].daily_updates.some((u: any) => u.summary.includes('FBZP F110'))).toBe(true);
  });
});
