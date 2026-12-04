import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as getQuizzesRoute, POST as postQuizzesRoute } from '@/app/api/quizzes/route';
import { POST as submitQuizRoute } from '@/app/api/quizzes/submit/route';
import { POST as postCertificateRoute, GET as getCertificatesRoute } from '@/app/api/certificates/route';
import { GET as verifyCertificateRoute } from '@/app/api/certificates/verify/[id]/route';
import { GET as certificatePdfRoute } from '@/app/api/certificates/[id]/pdf/route';

const PHASE_A_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204120000_phase_a_security_and_rls_hardening.sql'),
  'utf8'
);
const STAGE_B5_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204154000_phase_b_quizzes_and_certificates.sql'),
  'utf8'
);

function makeAuthCookie(user: Record<string, any>): string {
  const encoded = encodeURIComponent(JSON.stringify(user));
  const sig = generateAuthCookieSignatureSync(encoded);
  return `next_gen_auth_user=${encoded}; next_gen_auth_user_sig=${sig}`;
}

describe('Stage B5 (AUD-030) — Quizzes, Assessments & Certificates DB Persistence & Security', () => {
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

  it('1. PostgreSQL PGlite: quiz & certificate schema, partial unique certificate index, grade CHECK, and RLS isolation', async () => {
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

      CREATE TABLE public.quizzes (
        id uuid PRIMARY KEY, course_id uuid NOT NULL, title text NOT NULL, description text,
        duration_minutes integer NOT NULL DEFAULT 30, passing_percentage numeric NOT NULL DEFAULT 60,
        is_published boolean DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.quiz_questions (
        id uuid PRIMARY KEY, quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
        question_text text NOT NULL, question_type text NOT NULL, options jsonb NOT NULL,
        correct_option_index integer NOT NULL, marks integer NOT NULL DEFAULT 1, order_index integer NOT NULL DEFAULT 1
      );
      CREATE TABLE public.quiz_attempts (
        id uuid PRIMARY KEY, quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
        score numeric NOT NULL, percentage numeric NOT NULL, passed boolean NOT NULL,
        answers jsonb NOT NULL, started_at timestamptz DEFAULT now(), completed_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.certificates (
        id uuid PRIMARY KEY, certificate_number text UNIQUE NOT NULL, student_id uuid NOT NULL REFERENCES public.students(id),
        student_name text NOT NULL, course_id uuid NOT NULL, course_name text NOT NULL,
        issue_date date NOT NULL DEFAULT CURRENT_DATE, completion_date date NOT NULL,
        grade text NOT NULL DEFAULT 'Distinction' CHECK (grade IN ('Distinction', 'First Class', 'Pass')),
        pdf_url text, verification_hash text UNIQUE NOT NULL, is_valid boolean DEFAULT true,
        issued_by uuid, created_at timestamptz DEFAULT now()
      );
    `);

    await pg.exec(PHASE_A_SQL);
    await pg.exec(`
      GRANT USAGE ON SCHEMA crm_private TO authenticated, service_role;
      GRANT EXECUTE ON FUNCTION crm_private.get_current_user_role() TO authenticated, service_role;
      GRANT EXECUTE ON FUNCTION crm_private.get_current_user_tenant_id() TO authenticated, service_role;
    `);
    await pg.exec(STAGE_B5_SQL);

    const courseId = 'c1000000-0000-0000-0000-000000000001';
    const studentUuid = '51000000-0000-0000-0000-000000000001';
    const studentProfileUuid = '61000000-0000-0000-0000-000000000001';
    await pg.query(`INSERT INTO public.courses (id, course_name) VALUES ($1, 'SAP FICO')`, [courseId]);
    await pg.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active, tenant_id) VALUES ($1, 'stu@erp.test', 'Student One', 'student', true, 'default')`,
      [studentProfileUuid]
    );
    await pg.query(
      `INSERT INTO public.students (id, user_id, course_id, tenant_id) VALUES ($1, $2, $3, 'default')`,
      [studentUuid, studentProfileUuid, courseId]
    );

    // Partial unique index prevents two active valid certificates for same (student_id, course_id)
    await pg.query(
      `INSERT INTO public.certificates (id, certificate_number, certificate_id, student_id, student_name, course_id, course_name, completion_date, grade, verification_hash, is_valid)
       VALUES ('71000000-0000-0000-0000-000000000001', 'CERT-001', 'CERT-001', $1, 'Student One', $2, 'SAP FICO', CURRENT_DATE, 'A+ (Distinction)', 'hash-1', true)`,
      [studentUuid, courseId]
    );
    await expect(
      pg.query(
        `INSERT INTO public.certificates (id, certificate_number, certificate_id, student_id, student_name, course_id, course_name, completion_date, grade, verification_hash, is_valid)
         VALUES ('71000000-0000-0000-0000-000000000002', 'CERT-002', 'CERT-002', $1, 'Student One', $2, 'SAP FICO', CURRENT_DATE, 'Distinction', 'hash-2', true)`,
        [studentUuid, courseId]
      )
    ).rejects.toThrow(/unique|duplicate/i);

    // Anon blocked from certificates and quizzes
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE anon');
    await expect(pg.query('SELECT * FROM public.certificates')).rejects.toThrow(/permission denied/i);
    await pg.query('ROLLBACK');
  });

  it('2. Quiz API lifecycle: staff creates quiz + questions, student GET strips answer keys, submit grades & enforces max attempts', async () => {
    const student = store.students[0]!;
    const adminUser = {
      id: 'usr-superadmin',
      email: 'super@erp.test',
      full_name: 'Super Admin',
      role: 'super_admin',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
      tenant_wide_access: true,
    };
    const studentUser = {
      id: student.user_id || student.id,
      email: student.email,
      full_name: student.full_name,
      role: 'student',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
    };

    const adminCookie = makeAuthCookie(adminUser);
    const studentCookie = makeAuthCookie(studentUser);

    // Create published quiz
    const createQRes = await postQuizzesRoute(
      new NextRequest('http://localhost:3000/api/quizzes', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'CREATE_QUIZ',
          course_id: student.course_id,
          title: 'Stage B5 Final Quiz',
          duration_minutes: 30,
          pass_percentage: 50,
          attempts_allowed: 1,
          status: 'Published',
        }),
      })
    );
    expect(createQRes.status).toBe(201);
    const { quiz } = await createQRes.json();

    // Add question
    const createQQRes = await postQuizzesRoute(
      new NextRequest('http://localhost:3000/api/quizzes', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'CREATE_QUESTION',
          quiz_id: quiz.id,
          question_text: 'Which T-code opens General Ledger posting?',
          points: 2,
          explanation: 'FB50 is G/L Document Entry',
          options: [
            { id: 'opt-a', text: 'FB50', is_correct: true },
            { id: 'opt-b', text: 'ME21N', is_correct: false },
          ],
        }),
      })
    );
    expect(createQQRes.status).toBe(201);
    const { question } = await createQQRes.json();

    // Student GET strips is_correct & explanation
    const stuGet = await getQuizzesRoute(
      new NextRequest(`http://localhost:3000/api/quizzes?quiz_id=${quiz.id}`, {
        headers: { cookie: studentCookie },
      })
    );
    expect(stuGet.status).toBe(200);
    const stuPayload = await stuGet.json();
    const visibleQuestion = stuPayload.questions.find((q: any) => q.id === question.id);
    expect(visibleQuestion.explanation).toBeUndefined();
    expect(visibleQuestion.options[0].is_correct).toBeUndefined();

    // Wrong answer attempt uses up attempts_allowed=1 -> returns failed score
    const submit1 = await submitQuizRoute(
      new NextRequest('http://localhost:3000/api/quizzes/submit', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: studentCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          quiz_id: quiz.id,
          answers: { [question.id]: 'opt-b' },
        }),
      })
    );
    expect(submit1.status).toBe(200);
    const subJson1 = await submit1.json();
    expect(subJson1.evaluation.passed).toBe(false);

    // Second attempt denied with 409 because max attempts reached
    const submit2 = await submitQuizRoute(
      new NextRequest('http://localhost:3000/api/quizzes/submit', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: studentCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          quiz_id: quiz.id,
          answers: { [question.id]: 'opt-a' },
        }),
      })
    );
    expect(submit2.status).toBe(409);

    // Confirm attempt survived fresh disk reload
    store.quizzes = [];
    store.quizQuestions = [];
    store.quizAttempts = [];
    store.hydrateFromDisk();
    expect(store.quizAttempts.some((a) => a.quiz_id === quiz.id && a.student_id === student.id)).toBe(true);
  });

  it('3. Certificate API lifecycle: issue -> non-PII public verification -> revoke -> PDF 410 Gone', async () => {
    const student = store.students[0]!;
    student.attendance_percentage = 95;
    student.course_progress = 92;
    student.outstanding_amount = 0;

    const adminUser = {
      id: 'usr-superadmin',
      email: 'super@erp.test',
      full_name: 'Super Admin',
      role: 'super_admin',
      is_active: true,
      tenant_id: student.tenant_id || 'default',
      tenant_wide_access: true,
    };
    const adminCookie = makeAuthCookie(adminUser);

    // Remove existing cert if seeded for test student
    store.certificates = (store.certificates || []).filter((c) => c.student_id !== student.id);

    const issueRes = await postCertificateRoute(
      new NextRequest('http://localhost:3000/api/certificates', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'ISSUE',
          student_id: student.id,
          course_id: student.course_id,
        }),
      })
    );
    expect(issueRes.status).toBe(201);
    const { certificate } = await issueRes.json();
    expect(certificate.certificate_id).toBeTruthy();

    // Authenticated GET list works
    const listRes = await getCertificatesRoute(
      new NextRequest('http://localhost:3000/api/certificates', {
        headers: { cookie: adminCookie },
      })
    );
    expect(listRes.status).toBe(200);

    // Public non-PII verification returns status without exposing student_id or email
    const verifyRes = await verifyCertificateRoute(
      new NextRequest(`http://localhost:3000/api/certificates/verify/${certificate.certificate_id}`),
      { params: Promise.resolve({ id: certificate.certificate_id }) }
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = await verifyRes.json();
    expect(verifyJson.certificate.is_valid).toBe(true);
    expect(verifyJson.certificate.student_id).toBeUndefined();

    // Revoke certificate -> PDF endpoint blocks download with 410 Gone
    const revokeRes = await postCertificateRoute(
      new NextRequest('http://localhost:3000/api/certificates', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          action: 'REVOKE',
          certificate_id: certificate.certificate_id,
          reason: 'Stage B5 revocation verification',
        }),
      })
    );
    expect(revokeRes.status).toBe(200);

    const pdfRes = await certificatePdfRoute(
      new NextRequest(`http://localhost:3000/api/certificates/${certificate.certificate_id}/pdf`),
      { params: Promise.resolve({ id: certificate.certificate_id }) }
    );
    expect(pdfRes.status).toBe(410);
  });
});
