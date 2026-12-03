import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import {
  canAccessStudent,
  resolveStudentScope,
  synchronizeStudentFromAdmission,
} from '@/lib/auth/admission-access';
import { updateLeadDetails } from '@/lib/services/crm-service';
import { GET as getStudentsRoute } from '@/app/api/students/route';
import { GET as getStudentByIdRoute } from '@/app/api/students/[id]/route';
import { GET as getAdmissionsRoute } from '@/app/api/admissions/route';
import { GET as getReceiptsRoute } from '@/app/api/fees/receipts/route';
import type { Admission, Lead, Student, UserProfile } from '@/types';

const VINEETHAA_ID = '7ead8be8-7101-4a59-bec6-7a01a1c98f09';
const MOHAN_ID = '33dc6980-d1a6-4e70-8386-932aae1cf672';
const AMULYA_ID = '6cf40f58-92e9-49ff-8b4c-f68901b58e60';
const SUPER_ADMIN_ID = '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630';
const LEAD_TEAM_USER_ID = 'f25da21c-73ae-4bab-a432-bdc2e39806bf';

function makeActor(overrides: Partial<UserProfile>): UserProfile {
  return {
    id: overrides.id || SUPER_ADMIN_ID,
    full_name: overrides.full_name || 'Test User',
    email: overrides.email || 'test@myerphub.com',
    role: overrides.role || 'counsellor',
    tenant_id: overrides.tenant_id || 'default',
    institute_id: overrides.institute_id ?? 'inst-myerp-hub',
    allowed_institutes: overrides.allowed_institutes ?? ['inst-myerp-hub'],
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeSignedRequest(url: string, actor: UserProfile): NextRequest {
  const payload = encodeURIComponent(JSON.stringify(actor));
  const signature = generateAuthCookieSignatureSync(payload);
  return new NextRequest(url, {
    method: 'GET',
    headers: {
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${signature}`,
    },
  });
}

describe('Login-Based Record Reconciliation', () => {
  const vineethaa = makeActor({ id: VINEETHAA_ID, full_name: 'Vineethaa', email: 'vineethaa.myerp@gmail.com', role: 'counsellor' });
  const mohan = makeActor({ id: MOHAN_ID, full_name: 'Mohan Reddy', email: 'mohanreddyc.erp@gmail.com', role: 'counsellor' });
  const amulya = makeActor({ id: AMULYA_ID, full_name: 'Amulya', email: 'amulya.sapficobhub@gmail.com', role: 'counsellor' });
  const superAdmin = makeActor({ id: SUPER_ADMIN_ID, full_name: 'Dilip Palukuri', email: 'dilip.palukuri@gmail.com', role: 'super_admin' });
  const counsellorLead = makeActor({ id: LEAD_TEAM_USER_ID, full_name: 'Radhika Lead', email: 'nextgen.radhika@gmail.com', role: 'counsellor_lead' });

  beforeEach(() => {
    store.users = [vineethaa, mohan, amulya, superAdmin, counsellorLead];
    store.courses = [
      {
        id: 'c1000000-0000-4000-a000-000000000101',
        course_code: 'SAP-FICO',
        course_name: 'SAP FICO S/4HANA',
        description: 'SAP FICO',
        category: 'SAP Functional',
        duration_weeks: 16,
        price: 35000,
        status: 'Published',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c1000000-0000-4000-a000-000000000103',
        course_code: 'SAP-MM',
        course_name: 'SAP MM S/4HANA',
        description: 'SAP MM',
        category: 'SAP Functional',
        duration_weeks: 14,
        price: 30000,
        status: 'Published',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];

    const vineethaaLeads: Lead[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `lead-v-${idx + 1}`,
      lead_code: `LD-V-${idx + 1}`,
      full_name: `Vineethaa Student ${idx + 1}`,
      phone: `900000000${idx}`,
      email: `vstudent${idx + 1}@example.com`,
      interested_course_id: 'c1000000-0000-4000-a000-000000000103',
      training_preference: 'Online',
      lead_source: 'Website',
      current_status: 'Converted',
      stage: 'Converted',
      counsellor_id: VINEETHAA_ID,
      counsellor_name: 'Vineethaa',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    }));

    const mohanLeads: Lead[] = Array.from({ length: 2 }, (_, idx) => ({
      id: `lead-m-${idx + 1}`,
      lead_code: `LD-M-${idx + 1}`,
      full_name: `Mohan Student ${idx + 1}`,
      phone: `910000000${idx}`,
      email: `mstudent${idx + 1}@example.com`,
      interested_course_id: 'c1000000-0000-4000-a000-000000000101',
      training_preference: 'Online',
      lead_source: 'Referral',
      current_status: 'Converted',
      stage: 'Converted',
      counsellor_id: MOHAN_ID,
      counsellor_name: 'Mohan Reddy',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    }));

    store.leads = [...vineethaaLeads, ...mohanLeads];

    const vineethaaAdmissions: Admission[] = vineethaaLeads.map((l, idx) => ({
      id: `adm-v-${idx + 1}`,
      admission_number: `ADM-2026-00${idx + 4}`,
      lead_id: l.id,
      student_name: l.full_name,
      phone: l.phone,
      email: l.email,
      dob: '1998-01-01',
      gender: 'Female',
      address: 'Hyderabad',
      city: 'Hyderabad',
      state: 'Telangana',
      education: 'B.Tech',
      experience_years: 1,
      current_employment_status: 'Employed',
      course_id: 'c1000000-0000-4000-a000-000000000103',
      training_category: 'Normal Training',
      training_mode: 'Online',
      admission_date: '2026-02-10',
      course_fee: 30000,
      discount: 0,
      net_payable: 30000,
      payment_plan: 'Full Payment',
      counsellor_id: VINEETHAA_ID,
      counsellor_name: 'Vineethaa',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      tenant_id: 'default',
      created_at: '2026-02-10T00:00:00Z',
      updated_at: '2026-02-10T00:00:00Z',
    }));

    const mohanAdmissions: Admission[] = mohanLeads.map((l, idx) => ({
      id: `adm-m-${idx + 1}`,
      admission_number: `ADM-2026-000${idx + 2}`,
      lead_id: l.id,
      student_name: l.full_name,
      phone: l.phone,
      email: l.email,
      dob: '1997-01-01',
      gender: 'Male',
      address: 'Hyderabad',
      city: 'Hyderabad',
      state: 'Telangana',
      education: 'B.Com',
      experience_years: 2,
      current_employment_status: 'Employed',
      course_id: 'c1000000-0000-4000-a000-000000000101',
      training_category: 'Normal Training',
      training_mode: 'Online',
      admission_date: '2026-02-05',
      course_fee: 35000,
      discount: 5000,
      net_payable: 30000,
      payment_plan: 'Full Payment',
      counsellor_id: MOHAN_ID,
      counsellor_name: 'Mohan Reddy',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      tenant_id: 'default',
      created_at: '2026-02-05T00:00:00Z',
      updated_at: '2026-02-05T00:00:00Z',
    }));

    store.admissions = [...vineethaaAdmissions, ...mohanAdmissions];

    // Intentionally omit counsellor_id/training_category/training_mode on students to match live Supabase schema
    const students: Student[] = store.admissions.map((a, idx) => ({
      id: `stu-rec-${idx + 1}`,
      user_id: `usr-rec-${idx + 1}`,
      admission_id: a.id,
      student_code: `STU-REC-00${idx + 1}`,
      admission_number: a.admission_number,
      full_name: a.student_name,
      email: a.email,
      phone: a.phone,
      course_id: a.course_id,
      joining_date: a.admission_date,
      status: 'Active',
      total_fee: a.net_payable,
      paid_amount: 0,
      outstanding_amount: a.net_payable,
      attendance_percentage: 0,
      course_progress: 0,
      placement_status: 'Not Started',
      institute_id: a.institute_id,
      institute_name: a.institute_name,
      tenant_id: 'default',
      created_at: a.created_at,
      updated_at: a.updated_at,
    }));

    store.students = students;
    store.feeAccounts = [];
    store.payments = [];
    store.receipts = [];
    store.studentFees = [];
    store.studentPayments = [];
    store.studentFinancialLedgers = [];
    store.onboardingCases = [];
  });

  it('scopes GET /api/students and GET /api/admissions strictly to the authenticated counsellor', async () => {
    const vStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', vineethaa));
    expect(vStudentsRes.status).toBe(200);
    const vStudentsBody = await vStudentsRes.json();
    expect(vStudentsBody.count).toBe(6);
    expect(vStudentsBody.students.every((s: Student) => s.counsellor_id === VINEETHAA_ID)).toBe(true);
    expect(vStudentsBody.students.every((s: Student) => s.course_name === 'SAP MM S/4HANA')).toBe(true);
    expect(vStudentsBody.students.every((s: Student) => s.training_category === 'Normal Training')).toBe(true);
    expect(vStudentsBody.students.every((s: Student) => s.training_mode === 'Online')).toBe(true);

    const vAdmRes = await getAdmissionsRoute(makeSignedRequest('http://localhost:3000/api/admissions', vineethaa));
    expect(vAdmRes.status).toBe(200);
    const vAdmBody = await vAdmRes.json();
    expect(vAdmBody.admissions).toHaveLength(6);
    const vAdmIds = new Set(vAdmBody.admissions.map((a: Admission) => a.id));
    expect(vStudentsBody.students.every((s: Student) => vAdmIds.has(s.admission_id))).toBe(true);

    const mStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', mohan));
    const mStudentsBody = await mStudentsRes.json();
    expect(mStudentsBody.count).toBe(2);
    expect(mStudentsBody.students.every((s: Student) => s.counsellor_id === MOHAN_ID)).toBe(true);

    const aStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', amulya));
    const aStudentsBody = await aStudentsRes.json();
    expect(aStudentsBody.count).toBe(0);

    const saStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', superAdmin));
    const saStudentsBody = await saStudentsRes.json();
    expect(saStudentsBody.count).toBe(8);
  });

  it('blocks direct /api/students/[id] access for another counsellor and allows authorized access', async () => {
    const mohanStudent = store.students.find((s) => s.admission_id === 'adm-m-1')!;
    const vineethaaStudent = store.students.find((s) => s.admission_id === 'adm-v-1')!;

    const forbiddenRes = await getStudentByIdRoute(
      makeSignedRequest(`http://localhost:3000/api/students/${mohanStudent.id}`, vineethaa),
      { params: Promise.resolve({ id: mohanStudent.id }) }
    );
    expect(forbiddenRes.status).toBe(403);

    const allowedRes = await getStudentByIdRoute(
      makeSignedRequest(`http://localhost:3000/api/students/${vineethaaStudent.id}`, vineethaa),
      { params: Promise.resolve({ id: vineethaaStudent.id }) }
    );
    expect(allowedRes.status).toBe(200);
    const allowedBody = await allowedRes.json();
    expect(allowedBody.student.counsellor_id).toBe(VINEETHAA_ID);
    expect(allowedBody.student.course_name).toBe('SAP MM S/4HANA');
  });

  it('enforces counsellor_lead and student scope via common access-control helper', async () => {
    const leadScope = await resolveStudentScope(counsellorLead, [VINEETHAA_ID]);
    const vAdm = store.admissions.find((a) => a.id === 'adm-v-1')!;
    const vStu = store.students.find((s) => s.admission_id === 'adm-v-1')!;
    const mAdm = store.admissions.find((a) => a.id === 'adm-m-1')!;
    const mStu = store.students.find((s) => s.admission_id === 'adm-m-1')!;

    expect(canAccessStudent(leadScope, vStu, vAdm)).toBe(true);
    expect(canAccessStudent(leadScope, mStu, mAdm)).toBe(false);

    const synced = synchronizeStudentFromAdmission(vStu, vAdm, store.courses[1]);
    expect(synced.counsellor_id).toBe(VINEETHAA_ID);
    expect(synced.course_name).toBe('SAP MM S/4HANA');
    expect(synced.training_category).toBe('Normal Training');

    const receiptsRes = await getReceiptsRoute(makeSignedRequest('http://localhost:3000/api/fees/receipts', counsellorLead));
    expect(receiptsRes.status).toBe(200);
  });

  it('propagates counsellor reassignment across Lead -> Admission -> Student automatically', async () => {
    await updateLeadDetails('lead-v-1', { counsellor_id: AMULYA_ID }, SUPER_ADMIN_ID, superAdmin);
    expect(store.admissions.find((a) => a.id === 'adm-v-1')?.counsellor_id).toBe(AMULYA_ID);
    expect(store.students.find((s) => s.admission_id === 'adm-v-1')?.counsellor_id).toBe(AMULYA_ID);

    const vStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', vineethaa));
    const vStudentsBody = await vStudentsRes.json();
    expect(vStudentsBody.count).toBe(5);

    const aStudentsRes = await getStudentsRoute(makeSignedRequest('http://localhost:3000/api/students', amulya));
    const aStudentsBody = await aStudentsRes.json();
    expect(aStudentsBody.count).toBe(1);
    expect(aStudentsBody.students[0].admission_id).toBe('adm-v-1');
    expect(aStudentsBody.students[0].counsellor_id).toBe(AMULYA_ID);
  });
});
