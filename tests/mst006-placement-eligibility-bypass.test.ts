import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

let mockActor: UserProfile | null = null;

vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: vi.fn(async (_req: NextRequest, opts?: { allowedRoles?: string[] }) => {
    if (!mockActor) {
      return {
        user: null,
        errorResponse: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 }),
      };
    }
    if (opts?.allowedRoles && !opts.allowedRoles.includes(mockActor.role)) {
      return {
        user: null,
        errorResponse: new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 }),
      };
    }
    return { user: mockActor, errorResponse: null };
  }),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return { ...actual, isLiveSupabaseEnabled: vi.fn(() => false) };
});

import { POST as enrollmentPOST } from '@/app/api/placement/enrollments/route';
import { createPlacementEnrollment } from '@/lib/services/placement-service';

const VALID_DECL = {
  terms_version: 'v2026.1',
  accepted_by: 'stu-mst006',
  accepted_by_name: 'MST006 Student',
  accepted_at: new Date().toISOString(),
  confirmed_information_correct: true,
  understands_no_guarantee: true,
  agrees_attend_scheduled_interviews: true,
  agrees_inform_external_offer: true,
  authorizes_resume_sharing: true,
  understands_sensitive_docs_policy: true,
  agrees_keep_profile_updated: true,
};

describe('MST-006 — Placement Eligibility Bypass Remediation', () => {
  const studentId = 'stu-mst006-test';
  const studentEmail = 'mst006.student@example.com';

  beforeEach(() => {
    mockActor = null;
    store.placementEnrollments = (store.placementEnrollments || []).filter((e) => e.student_id !== studentId);
    if (!store.students.some((s) => s.id === studentId)) {
      store.students.push({
        id: studentId,
        full_name: 'MST006 Test Student',
        email: studentEmail,
        phone: '9999990006',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        batch_id: 'bat-1',
        tenant_id: 'tenant-mst006',
        attendance_percentage: 50,
        outstanding_amount: 25000,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any);
    }
  });

  it('strips all privileged override/review/tenant fields when student submits POST /api/placement/enrollments', async () => {
    mockActor = {
      id: 'usr-student-mst006',
      email: studentEmail,
      full_name: 'MST006 Test Student',
      role: 'student',
      is_active: true,
      tenant_id: 'tenant-mst006',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const req = new NextRequest('http://localhost/api/placement/enrollments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        student_id: 'other-student-id',
        tenant_id: 'evil-tenant',
        enrollment_status: 'Approved',
        is_placement_eligible: true,
        eligibility_overridden: true,
        override_reason: 'Self approved bypass',
        overridden_by: 'usr-super-admin',
        reviewed_by: 'usr-super-admin',
        resume_status: 'Reviewed & Approved',
        declaration: VALID_DECL,
      }),
    });

    const res = await enrollmentPOST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.enrollment.student_id).toBe(studentId);
    expect(json.enrollment.tenant_id).toBe('tenant-mst006');
    expect(json.enrollment.enrollment_status).toBe('Application Submitted');
    expect(json.enrollment.is_placement_eligible).toBe(false);
    expect(json.enrollment.eligibility_overridden).toBe(false);
    expect(json.enrollment.override_reason).toBeUndefined();
    expect(json.enrollment.overridden_by).toBeUndefined();
    expect(json.enrollment.reviewed_by).toBeUndefined();
  });

  it('ignores override fields in createPlacementEnrollment() when callerRole is student', async () => {
    const enrollment = await createPlacementEnrollment(
      {
        student_id: studentId,
        eligibility_overridden: true,
        is_placement_eligible: true,
        override_reason: 'Direct service bypass',
        overridden_by: 'usr-admin',
        declaration: VALID_DECL,
      },
      'usr-student-mst006',
      'student'
    );
    expect(enrollment.is_placement_eligible).toBe(false);
    expect(enrollment.eligibility_overridden).toBe(false);
    expect(enrollment.override_reason).toBeUndefined();
    expect(enrollment.overridden_by).toBeUndefined();
  });

  it('requires justification reason and pins overridden_by server-side for admin overrides on POST', async () => {
    mockActor = {
      id: 'usr-admin-mst006',
      email: 'admin.mst006@example.com',
      full_name: 'Admin MST006',
      role: 'admin',
      is_active: true,
      tenant_id: 'tenant-mst006',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Missing reason -> 400
    const badRes = await enrollmentPOST(
      new NextRequest('http://localhost/api/placement/enrollments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          student_id: studentId,
          eligibility_overridden: true,
          override_reason: '   ',
          declaration: VALID_DECL,
        }),
      })
    );
    expect(badRes.status).toBe(400);

    // Valid reason -> overridden_by forced to authenticated admin ID (not spoofed body value)
    const okRes = await enrollmentPOST(
      new NextRequest('http://localhost/api/placement/enrollments', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          student_id: studentId,
          eligibility_overridden: true,
          override_reason: 'Approved exception for cohort',
          overridden_by: 'spoofed-super-admin',
          declaration: VALID_DECL,
        }),
      })
    );
    expect(okRes.status).toBe(201);
    const json = await okRes.json();
    expect(json.enrollment.overridden_by).toBe('usr-admin-mst006');
    expect(json.enrollment.eligibility_overridden).toBe(true);
  });

  describe('PGlite RLS policy enforcement (20261230152000_mst006_harden_placement_enrollments_rls.sql)', () => {
    let db: PGlite;
    const studentUser = '00000000-0000-0000-0000-000000000010';
    const studentRowId = '10000000-0000-0000-0000-000000000010';
    const otherStudentRowId = '10000000-0000-0000-0000-000000000020';

    beforeAll(async () => {
      db = new PGlite();
      await db.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END $$;

        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
        $$;

        CREATE TABLE public.profiles (
          id uuid PRIMARY KEY,
          tenant_id text NOT NULL DEFAULT 'default',
          is_active boolean NOT NULL DEFAULT true
        );
        CREATE TABLE public.students (
          id uuid PRIMARY KEY,
          user_id uuid NOT NULL
        );
        CREATE TABLE public.placement_enrollments (
          id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
          tenant_id text NOT NULL DEFAULT 'default',
          student_id uuid NOT NULL,
          enrollment_status text NOT NULL DEFAULT 'Application Submitted',
          is_placement_eligible boolean NOT NULL DEFAULT false,
          eligibility_overridden boolean DEFAULT false,
          override_reason text,
          overridden_by uuid,
          overridden_at timestamptz,
          reviewed_by uuid,
          reviewed_at timestamptz
        );

        ALTER TABLE public.placement_enrollments ENABLE ROW LEVEL SECURITY;
        GRANT USAGE ON SCHEMA public TO anon, authenticated;
        GRANT SELECT, INSERT ON public.placement_enrollments TO authenticated;
        GRANT SELECT ON public.students, public.profiles TO authenticated;
        GRANT SELECT, INSERT ON public.placement_enrollments TO anon;

        INSERT INTO public.profiles VALUES ('${studentUser}', 'tenant-1', true);
        INSERT INTO public.students VALUES ('${studentRowId}', '${studentUser}');
        INSERT INTO public.students VALUES ('${otherStudentRowId}', '00000000-0000-0000-0000-000000000099');
      `);

      const sql = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/migrations/20261230152000_mst006_harden_placement_enrollments_rls.sql'),
        'utf8'
      );
      await db.exec(sql);
    }, 30000);

    afterAll(async () => {
      if (db) await db.close();
    });

    it('allows clean student self-enrollment and blocks privileged/cross-tenant/anon inserts', async () => {
      // Anon blocked
      await db.exec('RESET ROLE; SET ROLE anon;');
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (tenant_id, student_id) VALUES ('tenant-1', '${studentRowId}');`)
      ).rejects.toThrow(/row-level security/i);

      // Authenticated student session
      await db.exec('RESET ROLE;');
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false);`, [studentUser]);
      await db.exec('SET ROLE authenticated;');

      // Clean insert allowed
      await db.query(
        `INSERT INTO public.placement_enrollments (id, tenant_id, student_id, enrollment_status, is_placement_eligible, eligibility_overridden)
         VALUES ('pe-clean-1', 'tenant-1', '${studentRowId}', 'Application Submitted', false, false);`
      );

      // Privileged field bypasses blocked by RLS
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id, is_placement_eligible) VALUES ('pe-bad-1', 'tenant-1', '${studentRowId}', true);`)
      ).rejects.toThrow(/row-level security/i);
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id, eligibility_overridden) VALUES ('pe-bad-2', 'tenant-1', '${studentRowId}', true);`)
      ).rejects.toThrow(/row-level security/i);
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id, override_reason) VALUES ('pe-bad-3', 'tenant-1', '${studentRowId}', 'fake');`)
      ).rejects.toThrow(/row-level security/i);
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id, enrollment_status) VALUES ('pe-bad-4', 'tenant-1', '${studentRowId}', 'Approved');`)
      ).rejects.toThrow(/row-level security/i);
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id) VALUES ('pe-bad-5', 'tenant-2', '${studentRowId}');`)
      ).rejects.toThrow(/row-level security/i);
      await expect(
        db.query(`INSERT INTO public.placement_enrollments (id, tenant_id, student_id) VALUES ('pe-bad-6', 'tenant-1', '${otherStudentRowId}');`)
      ).rejects.toThrow(/row-level security/i);
    });
  });
});
