import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { store } from '@/lib/services/data-store';
import {
  getPlacementEligibilitySettings,
  updatePlacementEligibilitySettings,
  createPlacementEnrollment,
  getPlacementEnrollmentByStudentId,
  updatePlacementEnrollmentStatus,
  addInternalNoteToEnrollment,
  verifyEnrollmentDocument,
  overridePlacementEligibility,
  createJobOpening,
  getJobOpenings,
  applyForJob,
  updateJobApplicationStatus,
  getJobApplications,
  updatePlacementProfile,
  getPlacementProfiles,
} from '@/lib/services/placement-service';
import { GET as getSettingsRoute, PATCH as patchSettingsRoute } from '@/app/api/placement/settings/route';
import { GET as getProfilesRoute, PATCH as patchProfilesRoute } from '@/app/api/placement/profiles/route';
import { NextRequest } from 'next/server';

const PHASE_A_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204120000_phase_a_security_and_rls_hardening.sql'),
  'utf8'
);
const STAGE_B3_SQL = fs.readFileSync(
  path.join(process.cwd(), 'supabase', 'migrations', '20261204152000_phase_b_placement_persistence_and_rls.sql'),
  'utf8'
);

describe('Stage B3 (AUD-011) — Placement Permissions, Persistence & API Security', () => {
  let snapshotJson: string;

  beforeEach(() => {
    snapshotJson = JSON.stringify(store);
    vi.stubEnv('ALLOW_INMEMORY_MOCK_DB', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    const restored = JSON.parse(snapshotJson);
    Object.assign(store, restored);
    store.persistSync();
  });

  it('1. PostgreSQL PGlite: crm_private grants & placement persistence schema work for authenticated placement staff and block anon', async () => {
    const pg = new PGlite();
    await pg.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS crm_private;
      CREATE SCHEMA IF NOT EXISTS storage;

      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
      END $$;

      GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;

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
      CREATE TABLE public.placement_eligibility_settings (
        id text PRIMARY KEY,
        tenant_id text NOT NULL DEFAULT 'default',
        min_course_progress_percentage integer DEFAULT 80,
        min_attendance_percentage integer DEFAULT 80,
        require_assessments_completed boolean DEFAULT true,
        require_mock_interview_completed boolean DEFAULT true,
        min_mock_interview_score integer DEFAULT 75,
        require_resume_approved boolean DEFAULT true,
        require_mandatory_documents_verified boolean DEFAULT true,
        require_fees_cleared boolean DEFAULT true,
        allow_admin_override boolean DEFAULT true,
        updated_at timestamptz DEFAULT now(),
        updated_by text
      );
      CREATE TABLE public.placement_enrollments (
        id text PRIMARY KEY,
        tenant_id text NOT NULL DEFAULT 'default',
        student_id text NOT NULL,
        enrollment_status text NOT NULL DEFAULT 'Enrollment Submitted',
        created_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.placement_enrollment_status_histories (
        id text PRIMARY KEY,
        enrollment_id text NOT NULL
      );
      CREATE TABLE public.placement_profiles (
        id text PRIMARY KEY,
        student_id text NOT NULL
      );
      CREATE TABLE public.job_openings (
        id text PRIMARY KEY,
        company_name text NOT NULL,
        job_title text NOT NULL
      );
      CREATE TABLE public.job_applications (
        id text PRIMARY KEY,
        job_id text NOT NULL,
        student_id text NOT NULL,
        status text NOT NULL DEFAULT 'Applied'
      );
    `);

    await pg.exec(PHASE_A_SQL);
    await pg.exec(STAGE_B3_SQL);

    const coordId = '11111111-1111-4111-8111-111111111111';
    await pg.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active, tenant_id, institute_id, allowed_institutes)
       VALUES ($1, 'coord@erp.test', 'Placement Head', 'placement_coordinator', true, 'default', 'inst-1', ARRAY['inst-1'])`,
      [coordId]
    );
    await pg.query(
      `INSERT INTO public.placement_eligibility_settings (id, tenant_id, min_attendance_percentage)
       VALUES ('pes-default', 'default', 80)`
    );

    // Simulate authenticated placement_coordinator executing RLS-protected settings query & update
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE authenticated');
    await pg.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [coordId]);

    const roleRes = await pg.query<{ role: string }>(`SELECT crm_private.get_current_user_role() AS role`);
    expect(roleRes.rows[0]?.role).toBe('placement_coordinator');

    const updateRes = await pg.query<{ min_attendance_percentage: number }>(
      `UPDATE public.placement_eligibility_settings SET min_attendance_percentage = 85 WHERE id = 'pes-default' RETURNING min_attendance_percentage`
    );
    expect(updateRes.rows[0]?.min_attendance_percentage).toBe(85);
    await pg.query('COMMIT');

    // Verify anon cannot call crm_private helpers or access settings
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE anon');
    await expect(pg.query('SELECT crm_private.get_current_user_role()')).rejects.toThrow(/permission denied/i);
    await pg.query('ROLLBACK');
    await pg.query('BEGIN');
    await pg.query('SET LOCAL ROLE anon');
    await expect(pg.query('SELECT * FROM public.placement_eligibility_settings')).rejects.toThrow(/permission denied/i);
    await pg.query('ROLLBACK');

    // Verify active application uniqueness allows reapply only after withdrawal
    await pg.query(`INSERT INTO public.job_applications (id, job_id, student_id, status) VALUES ('app-1', 'job-1', 'stu-1', 'Applied')`);
    await expect(
      pg.query(`INSERT INTO public.job_applications (id, job_id, student_id, status) VALUES ('app-2', 'job-1', 'stu-1', 'Shortlisted')`)
    ).rejects.toThrow(/unique|duplicate/i);
    await pg.query(`UPDATE public.job_applications SET status = 'Withdrawn' WHERE id = 'app-1'`);
    await pg.query(`INSERT INTO public.job_applications (id, job_id, student_id, status) VALUES ('app-3', 'job-1', 'stu-1', 'Applied')`);

    // Verify interview & offer columns exist
    const cols = await pg.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'job_applications'`
    );
    const colNames = cols.rows.map((r) => r.column_name);
    expect(colNames).toEqual(
      expect.arrayContaining(['interview_date', 'interview_round', 'interview_result', 'offer_company', 'offer_package_lpa'])
    );
  });

  it('2. Persistence round-trip: eligibility settings, enrollments, jobs, applications, and mock profiles survive fresh disk hydration', async () => {
    const adminUser = store.users.find((u) => u.role === 'admin' || u.role === 'super_admin')!;
    const student = store.students[0]!;

    // Ensure prerequisite satisfaction for clean enrollment creation
    student.attendance_percentage = 92;
    student.course_progress = 90;
    student.outstanding_amount = 0;

    // 1. Update eligibility settings
    await updatePlacementEligibilitySettings({ min_mock_interview_score: 82 }, adminUser.id);

    // 2. Ensure clean enrollment state for student
    store.placementEnrollments = (store.placementEnrollments || []).filter((e) => e.student_id !== student.id);
    const enr = await createPlacementEnrollment(
      {
        student_id: student.id,
        student_name: student.full_name,
        mobile_number: '+919876543210',
        whatsapp_number: '+919876543210',
        sap_module: student.sap_module || 'SAP FICO',
        highest_qualification: 'B.Tech',
        degree: 'B.Tech',
        specialization: 'CS',
        college_university: 'IIT',
        graduation_year: 2024,
        percentage_or_cgpa: '8.5',
        preferred_job_roles: ['SAP FICO Consultant'],
        preferred_locations: ['Bengaluru'],
        documents: [
          {
            id: 'doc-b3-1',
            document_type: 'Degree Certificate',
            file_name: 'degree.pdf',
            file_url: 'https://example.com/degree.pdf',
            uploaded_at: new Date().toISOString(),
            is_verified: false,
          },
        ],
        declaration: {
          terms_version: 'v2026.1',
          accepted_by: student.id,
          accepted_by_name: student.full_name,
          accepted_at: new Date().toISOString(),
          confirmed_information_correct: true,
          understands_no_guarantee: true,
          agrees_attend_scheduled_interviews: true,
          agrees_inform_external_offer: true,
          authorizes_resume_sharing: true,
          understands_sensitive_docs_policy: true,
          agrees_keep_profile_updated: true,
        },
      },
      student.user_id || adminUser.id
    );

    await updatePlacementEnrollmentStatus(enr.id, 'Enrollment Approved', adminUser.id, 'Verified prerequisites');
    await addInternalNoteToEnrollment(enr.id, 'Strong FICO fundamentals', adminUser.id);
    await verifyEnrollmentDocument(enr.id, 'doc-b3-1', true, 'Verified ID', adminUser.id);
    await overridePlacementEligibility(enr.id, adminUser.id, 'Cleared by placement head for Stage B3 verification');

    // 3. Job opening + Application + Profile Mock Interview persistence
    const job = await createJobOpening({
      company_name: 'Deloitte India',
      job_title: 'SAP FICO Analyst',
      module: 'SAP FICO',
      location: 'Bengaluru',
      salary_range: '8-12 LPA',
      experience_required: '0-2 yrs',
      application_deadline: '2026-12-31',
      description: 'Consulting drive',
      status: 'Open',
    });

    const app = await applyForJob(job.id, student.id, adminUser.id);
    await updateJobApplicationStatus(app.id, 'Interview Scheduled', adminUser.id, {
      interview_round: 'Technical L1',
      interview_result: 'Pending',
      offer_package_lpa: 10.5,
    });

    await updatePlacementProfile(
      student.id,
      {
        mock_interview_status: 'Completed',
        technical_interview_score: 88,
        hr_interview_score: 90,
        resume_status: 'Reviewed & Approved',
        placement_status: 'Interview Scheduled',
      },
      adminUser.id
    );

    // Simulate clean reload by clearing volatile fields and re-hydrating from persistent disk storage
    store.placementEligibilitySettings = undefined as any;
    store.placementEnrollments = [];
    store.jobOpenings = [];
    store.jobApplications = [];
    store.placementProfiles = [];
    store.hydrateFromDisk();

    const reloadedSettings = await getPlacementEligibilitySettings();
    expect(reloadedSettings.min_mock_interview_score).toBe(82);

    const reloadedEnr = await getPlacementEnrollmentByStudentId(student.id);
    expect(reloadedEnr?.enrollment_status).toBe('Placement Eligible');
    expect(
      reloadedEnr?.internal_notes?.some((n: any) =>
        (typeof n === 'string' ? n : n?.note || '').includes('Strong FICO fundamentals')
      )
    ).toBe(true);
    expect(reloadedEnr?.documents.find((d) => d.id === 'doc-b3-1')?.is_verified).toBe(true);

    const reloadedJobs = await getJobOpenings();
    expect(reloadedJobs.some((j) => j.id === job.id && j.company_name === 'Deloitte India')).toBe(true);

    const reloadedApps = await getJobApplications();
    const reloadedApp = reloadedApps.find((a) => a.id === app.id);
    expect(reloadedApp?.status).toBe('Interview Scheduled');
    expect(reloadedApp?.interview_round).toBe('Technical L1');

    const reloadedProfiles = await getPlacementProfiles();
    const reloadedProf = reloadedProfiles.find((p) => p.student_id === student.id);
    expect(reloadedProf?.technical_interview_score).toBe(88);
    expect(reloadedProf?.resume_status).toBe('Reviewed & Approved');
  });

  it('3. Placement API routes reject unauthenticated access and cross-origin CSRF writes', async () => {
    const unauthSettings = await getSettingsRoute(new NextRequest('http://localhost:3000/api/placement/settings'));
    expect(unauthSettings.status).toBe(401);

    const unauthProfiles = await getProfilesRoute(new NextRequest('http://localhost:3000/api/placement/profiles'));
    expect(unauthProfiles.status).toBe(401);

    const csrfSettingsPatch = await patchSettingsRoute(
      new NextRequest('http://localhost:3000/api/placement/settings', {
        method: 'PATCH',
        headers: {
          host: 'localhost:3000',
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ min_attendance_percentage: 10 }),
      })
    );
    expect(csrfSettingsPatch.status).toBe(403);

    const csrfProfilePatch = await patchProfilesRoute(
      new NextRequest('http://localhost:3000/api/placement/profiles', {
        method: 'PATCH',
        headers: {
          host: 'localhost:3000',
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ student_id: 'stu-1', placement_status: 'Placed' }),
      })
    );
    expect(csrfProfilePatch.status).toBe(403);
  });
});
