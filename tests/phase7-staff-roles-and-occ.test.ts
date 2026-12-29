import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  CONFLICT_STALE_ADMISSION_MESSAGE,
  clearCourseChangeIdempotencyCache,
  updateStudentAdmissionAndConvert,
} from '@/lib/services/admission-update-service';
import type { Admission, Course, Student, StudentFeeAccount, StudentPaymentRecord, UserProfile } from '@/types';

const mockActor: UserProfile = {
  id: 'usr-p7-admin',
  email: 'p7.admin@example.com',
  full_name: 'P7 Admin',
  role: 'admin',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  allowed_institutes: ['inst-1'],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: vi.fn(async () => ({ user: mockActor, errorResponse: null })),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return {
    ...actual,
    isLiveSupabaseEnabled: vi.fn(() => false),
  };
});

import { POST as usersPOST } from '@/app/api/users/route';

const consultantA: UserProfile = {
  id: 'usr-p7-cons-a',
  email: 'p7.cons.a@example.com',
  full_name: 'P7 Consultant A',
  role: 'consultant',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  allowed_institutes: ['inst-1'],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const normalCourse: Course = {
  id: 'crs-p7-normal',
  course_name: 'SAP FICO Normal Training',
  course_code: 'FICO-NT',
  description: '',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 24999,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const personalCourse: Course = {
  id: 'crs-p7-personal',
  course_name: 'SAP FICO Personal Training',
  course_code: 'FICO-PT',
  description: '',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 34999,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

function makeUsersPostRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/users', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Phase 7 DEF-1 — POST /api/users mandatory role validation', () => {
  beforeEach(() => {
    store.users = [mockActor, consultantA];
    store.courses = [normalCourse, personalCourse];
    store.auditLogs = [];
  });

  it('rejects missing role with HTTP 400 and does NOT default to trainer', async () => {
    const res = await usersPOST(
      makeUsersPostRequest({
        full_name: 'No Role User',
        email: 'norole@example.com',
        password: 'Password@123',
      })
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(store.users.some((u) => u.email === 'norole@example.com')).toBe(false);
  });

  it('rejects empty/whitespace role with HTTP 400', async () => {
    const res = await usersPOST(
      makeUsersPostRequest({
        full_name: 'Empty Role User',
        email: 'emptyrole@example.com',
        role: '   ',
        password: 'Password@123',
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects invalid role with HTTP 400', async () => {
    const res = await usersPOST(
      makeUsersPostRequest({
        full_name: 'Bad Role User',
        email: 'badrole@example.com',
        role: 'director_godmode',
        password: 'Password@123',
      })
    );
    expect(res.status).toBe(400);
  });

  it('rejects unauthorized super_admin escalation by admin with HTTP 403', async () => {
    const res = await usersPOST(
      makeUsersPostRequest({
        full_name: 'Escalated Admin',
        email: 'escalate@example.com',
        role: 'super_admin',
        password: 'Password@123',
      })
    );
    expect(res.status).toBe(403);
    expect(store.users.some((u) => u.email === 'escalate@example.com')).toBe(false);
  });

  it('accepts valid explicitly selected role (accountant) and preserves exact role', async () => {
    const res = await usersPOST(
      makeUsersPostRequest({
        full_name: 'Valid Accountant',
        email: 'valid.acct@example.com',
        role: 'accountant',
        password: 'Password@123',
      })
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.user.role).toBe('accountant');
  });
});

describe('Phase 7 DEF-3 — Optimistic concurrency control in updateStudentAdmissionAndConvert', () => {
  const initialVersion = '2026-12-29T08:00:00.123Z';

  beforeEach(() => {
    clearCourseChangeIdempotencyCache();
    store.users = [mockActor, consultantA];
    store.courses = [normalCourse, personalCourse];
    store.admissions = [
      {
        id: 'adm-p7-1',
        admission_number: 'ADM-P7-001',
        tenant_id: 'default',
        institute_id: 'inst-1',
        student_name: 'OCC Test Student',
        phone: '+919876543210',
        email: 'occ.student@example.com',
        course_id: normalCourse.id,
        course_name: normalCourse.course_name,
        training_category: 'Normal Training',
        training_mode: 'Online',
        course_fee: 24999,
        discount: 0,
        net_payable: 24999,
        status: 'Confirmed',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: initialVersion,
      } as Admission,
    ];
    store.students = [
      {
        id: 'stu-p7-1',
        admission_id: 'adm-p7-1',
        tenant_id: 'default',
        institute_id: 'inst-1',
        full_name: 'OCC Test Student',
        email: 'occ.student@example.com',
        phone: '+919876543210',
        course_id: normalCourse.id,
        total_fee: 24999,
        outstanding_amount: 0,
        status: 'Active',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: initialVersion,
      } as Student,
    ];
    store.feeAccounts = [
      {
        id: 'fa-p7-1',
        admission_id: 'adm-p7-1',
        student_id: 'stu-p7-1',
        course_id: normalCourse.id,
        tenant_id: 'default',
        original_fee: 24999,
        discount: 0,
        net_payable: 24999,
        paid_amount: 24999,
        outstanding_amount: 0,
        payment_plan: 'Full Payment',
        status: 'Paid',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: initialVersion,
      } as StudentFeeAccount,
    ];
    store.payments = [
      {
        id: 'pay-p7-1',
        student_id: 'stu-p7-1',
        admission_id: 'adm-p7-1',
        amount: 24999,
        status: 'Approved',
        verification_status: 'Verified',
        created_at: '2026-12-01T00:00:00Z',
      } as any,
    ];
    store.auditLogs = [];
    store.studentDashboardProfiles = [];
  });

  it('rejects stale version with a DIFFERENT idempotency key (HTTP 409) without overwriting or duplicating audit logs', async () => {
    const first = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-p7-1',
      actor: mockActor,
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
        expected_updated_at: initialVersion,
        idempotency_key: 'idem-user-a',
      },
    });
    expect(first.admission.course_id).toBe(personalCourse.id);
    expect(first.admission.updated_at).not.toBe(initialVersion);
    const auditCountAfterFirst = store.auditLogs.length;

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-p7-1',
        actor: mockActor,
        payload: {
          course_id: normalCourse.id,
          training_category: 'Normal Training',
          confirm_course_change: true,
          expected_updated_at: initialVersion,
          idempotency_key: 'idem-user-b',
        },
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: CONFLICT_STALE_ADMISSION_MESSAGE,
      code: 'ADMISSION_VERSION_CONFLICT',
    });

    // Latest course, fee, consultant, and audit log count are strictly preserved
    const current = store.admissions[0];
    expect(current.course_id).toBe(personalCourse.id);
    expect(current.training_category).toBe('Personal Training');
    expect(current.net_payable).toBe(34999);
    expect(current.consultant_id).toBe(consultantA.id);
    expect(store.auditLogs.length).toBe(auditCountAfterFirst);
  });

  it('returns original saved result on identical retry with SAME idempotency key even after updated_at advanced', async () => {
    const first = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-p7-1',
      actor: mockActor,
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
        expected_updated_at: initialVersion,
        idempotency_key: 'idem-retry-same',
      },
    });
    const auditCount = store.auditLogs.length;

    const retry = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-p7-1',
      actor: mockActor,
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
        expected_updated_at: initialVersion, // stale, but same completed key
        idempotency_key: 'idem-retry-same',
      },
    });
    expect(retry.feeSummary.newNetFee).toBe(first.feeSummary.newNetFee);
    expect(store.auditLogs.length).toBe(auditCount);
  });

  it('succeeds after refreshing expected_updated_at to latest version (Personal -> Normal overpayment)', async () => {
    const upgrade = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-p7-1',
      actor: mockActor,
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
        expected_updated_at: initialVersion,
        idempotency_key: 'idem-step-1',
      },
    });

    // Add payment for full personal fee, then downgrade with refreshed version
    store.payments.push({
      id: 'pay-p7-2',
      student_id: 'stu-p7-1',
      admission_id: 'adm-p7-1',
      amount: 10000,
      status: 'Approved',
      verification_status: 'Verified',
      created_at: '2026-12-02T00:00:00Z',
    } as any);

    const downgrade = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-p7-1',
      actor: mockActor,
      payload: {
        course_id: normalCourse.id,
        training_category: 'Normal Training',
        confirm_course_change: true,
        expected_updated_at: upgrade.admission.updated_at,
        idempotency_key: 'idem-step-2',
      },
    });
    expect(downgrade.admission.course_id).toBe(normalCourse.id);
    expect(downgrade.feeSummary.signedBalance).toBe(-10000);
    expect(downgrade.feeSummary.overpaymentAmount).toBe(10000);
    expect(downgrade.feeSummary.balanceStatus).toBe('overpayment');
  });
});

describe('Phase 7 DEF-3 — Proposed OCC SQL Migration (PGlite)', () => {
  const IDS = {
    admin: '00000000-0000-4000-8000-000000000001',
    consA: '00000000-0000-4000-8000-000000000003',
    adm: '10000000-0000-4000-8000-000000000001',
    stu: '20000000-0000-4000-8000-000000000001',
    fa: '30000000-0000-4000-8000-000000000001',
    lead: '40000000-0000-4000-8000-000000000001',
    crsNormal: '50000000-0000-4000-8000-000000000001',
    crsPersonal: '50000000-0000-4000-8000-000000000002',
  };

  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, email text, role text, is_active boolean DEFAULT true, tenant_id text DEFAULT 'default', institute_id text, allowed_institutes text[] DEFAULT '{}', tenant_wide_access boolean DEFAULT false);
      CREATE TABLE public.courses (id uuid PRIMARY KEY, course_name text, price numeric, status text);
      CREATE TABLE public.leads (id uuid PRIMARY KEY, training_preference text, updated_at timestamptz);
      CREATE TABLE public.admissions (id uuid PRIMARY KEY, tenant_id text, institute_id text, lead_id uuid, course_id uuid, batch_id uuid, counsellor_id uuid, training_category text, training_mode text, course_fee numeric, discount numeric, discount_reason text, net_payable numeric, updated_at timestamptz);
      CREATE TABLE public.students (id uuid PRIMARY KEY, admission_id uuid, course_id uuid, batch_id uuid, total_fee numeric, outstanding_amount numeric, updated_at timestamptz);
      CREATE TABLE public.student_dashboard_profiles (student_id uuid PRIMARY KEY, tenant_id text, consultant_id uuid, consultant_name text, updated_at timestamptz);
      CREATE TABLE public.student_fee_accounts (id uuid PRIMARY KEY, admission_id uuid, original_fee numeric, discount numeric, net_payable numeric, outstanding_balance numeric, created_at timestamptz DEFAULT now(), updated_at timestamptz);
      CREATE TABLE public.payments (id uuid PRIMARY KEY, student_id uuid, amount numeric, status text, verification_status text);
      CREATE TABLE public.idempotency_keys (key text, tenant_id text, actor_id text, operation text, payload_hash text, status text, result jsonb, created_at timestamptz, completed_at timestamptz, PRIMARY KEY (tenant_id, actor_id, key));
      CREATE TABLE public.audit_logs (id uuid PRIMARY KEY, user_id uuid, user_email text, action text, module text, record_id text, payload jsonb, created_at timestamptz);
    `);

    // Apply legacy 15-arg migration first, then Phase 7 migration to prove DROP FUNCTION removes old overload.
    const oldSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/proposed/20261229_transition_admission_course_atomic.sql'),
      'utf8'
    );
    const occSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/proposed/20261229_phase7_transition_admission_course_atomic_occ.sql'),
      'utf8'
    );
    await db.exec(oldSql);
    await db.exec(occSql);

    await db.exec(`
      INSERT INTO public.profiles VALUES
        ('${IDS.admin}', 'Admin', 'a@t.com', 'admin', true, 'default', 'inst-1', ARRAY['inst-1'], false),
        ('${IDS.consA}', 'Cons A', 'c@t.com', 'consultant', true, 'default', 'inst-1', ARRAY['inst-1'], false);
      INSERT INTO public.courses VALUES
        ('${IDS.crsNormal}', 'Normal', 24999, 'Published'),
        ('${IDS.crsPersonal}', 'Personal', 34999, 'Published');
      INSERT INTO public.leads VALUES ('${IDS.lead}', 'Hybrid', '2026-12-29T08:00:00.000Z');
      INSERT INTO public.admissions VALUES ('${IDS.adm}', 'default', 'inst-1', '${IDS.lead}', '${IDS.crsNormal}', NULL, NULL, 'Normal Training', 'Hybrid', 24999, 0, NULL, 24999, '2026-12-29T08:00:00.123456Z');
      INSERT INTO public.students VALUES ('${IDS.stu}', '${IDS.adm}', '${IDS.crsNormal}', NULL, 24999, 0, '2026-12-29T08:00:00.123456Z');
      INSERT INTO public.student_fee_accounts VALUES ('${IDS.fa}', '${IDS.adm}', 24999, 0, 24999, 0, '2026-12-29T08:00:00Z', '2026-12-29T08:00:00.123456Z');
      INSERT INTO public.payments VALUES ('90000000-0000-4000-8000-000000000001', '${IDS.stu}', 24999, 'Approved', 'Verified');
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it('drops the old 15-arg overload leaving strictly one 16-arg SECURITY INVOKER function', async () => {
    const res = await db.query<{ pronargs: number; prosecdef: boolean }>(
      `SELECT pronargs, prosecdef FROM pg_proc WHERE proname = 'transition_admission_course_atomic'`
    );
    expect(res.rows.length).toBe(1);
    expect(res.rows[0].pronargs).toBe(16);
    expect(res.rows[0].prosecdef).toBe(false);
  });

  it('rejects stale p_expected_updated_at with P0409 and allows identical completed retry', async () => {
    const first = await db.query<{ r: any }>(
      `SELECT public.transition_admission_course_atomic(
        $1::uuid, $2::uuid, $3::uuid, 'Personal Training', 'Hybrid', 'p7-key-1',
        NULL, NULL, $4::uuid, 'upgrade', '2026-12-29'::date, 'hash-1', NULL, NULL, 10,
        '2026-12-29T08:00:00.123Z'::timestamptz
      ) AS r`,
      [IDS.admin, IDS.adm, IDS.crsPersonal, IDS.consA]
    );
    expect(first.rows[0].r.new_net_fee).toBe(34999);
    expect(first.rows[0].r.updated_at).toBeTruthy();

    // Same completed idempotency key with stale version returns prior result
    const retry = await db.query<{ r: any }>(
      `SELECT public.transition_admission_course_atomic(
        $1::uuid, $2::uuid, $3::uuid, 'Personal Training', 'Hybrid', 'p7-key-1',
        NULL, NULL, $4::uuid, 'upgrade', '2026-12-29'::date, 'hash-1', NULL, NULL, 10,
        '2026-12-29T08:00:00.123Z'::timestamptz
      ) AS r`,
      [IDS.admin, IDS.adm, IDS.crsPersonal, IDS.consA]
    );
    expect(retry.rows[0].r.new_net_fee).toBe(34999);

    // Different idempotency key with stale version raises P0409
    await expect(
      db.query(
        `SELECT public.transition_admission_course_atomic(
          $1::uuid, $2::uuid, $3::uuid, 'Normal Training', 'Hybrid', 'p7-key-2',
          NULL, NULL, NULL, 'stale downgrade', '2026-12-29'::date, 'hash-2', NULL, NULL, 10,
          '2026-12-29T08:00:00.123Z'::timestamptz
        )`,
        [IDS.admin, IDS.adm, IDS.crsNormal]
      )
    ).rejects.toThrow(/This admission was updated by another user/i);
  });
});
