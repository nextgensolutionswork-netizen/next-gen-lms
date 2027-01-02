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

import {
  GET as dashboardProfileGET,
  PATCH as dashboardProfilePATCH,
} from '@/app/api/students/[id]/dashboard-profile/route';
import {
  getStudentDashboardProfile,
  upsertStudentDashboardProfile,
} from '@/lib/services/student-dashboard-service';

function makeActor(role: UserProfile['role'], tenant_id: string, id: string): UserProfile {
  return {
    id,
    email: `${id}@example.com`,
    full_name: `Test ${id}`,
    role,
    is_active: true,
    tenant_id,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

describe('MST-007 — Cross-Tenant Dashboard Profile Mutation Remediation', () => {
  const studentA = 'stu-mst007-a';
  const studentB = 'stu-mst007-b';

  beforeEach(() => {
    mockActor = null;
    store.students = [
      ...(store.students || []).filter((s) => s.id !== studentA && s.id !== studentB),
      {
        id: studentA,
        user_id: 'usr-stu-a',
        full_name: 'Tenant A Student',
        email: 'stua@mst007.test',
        phone: '9000000001',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        tenant_id: 'tenant-a',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: studentB,
        user_id: 'usr-stu-b',
        full_name: 'Tenant B Student',
        email: 'stub@mst007.test',
        phone: '9000000002',
        course_id: 'crs-1',
        course_name: 'SAP MM',
        tenant_id: 'tenant-b',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
    ];
    store.studentDashboardProfiles = (store.studentDashboardProfiles || []).filter(
      (p) => p.student_id !== studentA && p.student_id !== studentB
    );
  });

  it('denies cross-tenant staff GET and PATCH with HTTP 403 and preserves student record', async () => {
    mockActor = makeActor('admin', 'tenant-b', 'usr-admin-b');

    const getRes = await dashboardProfileGET(
      new NextRequest(`http://localhost/api/students/${studentA}/dashboard-profile`),
      { params: Promise.resolve({ id: studentA }) }
    );
    expect(getRes.status).toBe(403);

    const patchRes = await dashboardProfilePATCH(
      new NextRequest(`http://localhost/api/students/${studentA}/dashboard-profile`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mobile_number: '9999999999', aadhar_full_name: 'Hijacked' }),
      }),
      { params: Promise.resolve({ id: studentA }) }
    );
    expect(patchRes.status).toBe(403);

    const untouched = store.students.find((s) => s.id === studentA);
    expect(untouched?.full_name).toBe('Tenant A Student');
    expect(untouched?.phone).toBe('9000000001');
  });

  it('rejects cross-tenant upsertStudentDashboardProfile() directly at the service layer', async () => {
    const adminB = makeActor('admin', 'tenant-b', 'usr-admin-b');
    await expect(
      upsertStudentDashboardProfile(studentA, { mobile_number: '8888888888' }, adminB)
    ).rejects.toThrow(/Forbidden: Cross-tenant/i);
  });

  it('allows same-tenant staff read/update and preserves tenant_id on super_admin update', async () => {
    const adminA = makeActor('admin', 'tenant-a', 'usr-admin-a');
    const saved = await upsertStudentDashboardProfile(
      studentA,
      { current_city: 'Hyderabad' },
      adminA
    );
    expect(saved.tenant_id).toBe('tenant-a');
    expect(saved.current_city).toBe('Hyderabad');

    const fetchedB = await getStudentDashboardProfile(studentA, 'tenant-b');
    expect(fetchedB.current_city).toBeNull();

    const superAdmin = makeActor('super_admin', 'default', 'usr-sa');
    const saUpdated = await upsertStudentDashboardProfile(
      studentA,
      { current_city: 'Bengaluru' },
      superAdmin
    );
    expect(saUpdated.tenant_id).toBe('tenant-a');
    expect(saUpdated.current_city).toBe('Bengaluru');
  });

  describe('PGlite RLS policy verification (20261230154000_mst007_harden_student_dashboard_profiles_rls.sql)', () => {
    let db: PGlite;
    const saId = '00000000-0000-0000-0000-000000000001';
    const adminA = '00000000-0000-0000-0000-000000000002';
    const adminB = '00000000-0000-0000-0000-000000000003';
    const stuUserA = '00000000-0000-0000-0000-000000000004';
    const stuRowA = '10000000-0000-0000-0000-000000000001';
    const stuRowB = '10000000-0000-0000-0000-000000000002';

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
          role text NOT NULL,
          tenant_id text NOT NULL,
          is_active boolean NOT NULL DEFAULT true
        );
        CREATE TABLE public.students (
          id uuid PRIMARY KEY,
          user_id uuid NOT NULL,
          tenant_id text NOT NULL
        );
        CREATE TABLE public.student_dashboard_profiles (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          tenant_id text NOT NULL DEFAULT 'default',
          student_id uuid NOT NULL,
          current_city text
        );

        ALTER TABLE public.student_dashboard_profiles ENABLE ROW LEVEL SECURITY;
        GRANT USAGE ON SCHEMA public TO anon, authenticated;
        GRANT SELECT, INSERT, UPDATE ON public.student_dashboard_profiles TO authenticated;
        GRANT SELECT ON public.profiles, public.students TO authenticated;
        GRANT SELECT, INSERT, UPDATE ON public.student_dashboard_profiles TO anon;

        INSERT INTO public.profiles VALUES
          ('${saId}', 'super_admin', 'default', true),
          ('${adminA}', 'admin', 'tenant-a', true),
          ('${adminB}', 'admin', 'tenant-b', true),
          ('${stuUserA}', 'student', 'tenant-a', true);

        INSERT INTO public.students VALUES
          ('${stuRowA}', '${stuUserA}', 'tenant-a'),
          ('${stuRowB}', '00000000-0000-0000-0000-000000000099', 'tenant-b');

        INSERT INTO public.student_dashboard_profiles (tenant_id, student_id, current_city) VALUES
          ('tenant-a', '${stuRowA}', 'Hyderabad'),
          ('tenant-b', '${stuRowB}', 'Pune');
      `);

      const sql = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/migrations/20261230154000_mst007_harden_student_dashboard_profiles_rls.sql'),
        'utf8'
      );
      await db.exec(sql);
    }, 30000);

    afterAll(async () => {
      if (db) await db.close();
    });

    it('blocks anon and cross-tenant staff reads, writes, and re-tenanting', async () => {
      await db.exec('RESET ROLE; SET ROLE anon;');
      expect((await db.query('SELECT id FROM public.student_dashboard_profiles;')).rows).toHaveLength(0);

      await db.exec('RESET ROLE;');
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false);`, [adminB]);
      await db.exec('SET ROLE authenticated;');

      const seen = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM public.student_dashboard_profiles;');
      expect(seen.rows).toEqual([{ tenant_id: 'tenant-b' }]);

      const updCross = await db.query(
        `UPDATE public.student_dashboard_profiles SET current_city='Hacked' WHERE student_id='${stuRowA}' RETURNING id;`
      );
      expect(updCross.rows).toHaveLength(0);

      await expect(
        db.query(`UPDATE public.student_dashboard_profiles SET tenant_id='tenant-a' WHERE student_id='${stuRowB}';`)
      ).rejects.toThrow(/row-level security/i);
    });
  });
});
