import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as getAdmissions, POST as postAdmission, PATCH as patchAdmission } from '@/app/api/admissions/route';
import type { Admission, Lead, UserProfile } from '@/types';

const VINEETHAA_ID = '7ead8be8-7101-4a59-bec6-7a01a1c98f09';
const MOHAN_ID = '33dc6980-d1a6-4e70-8386-932aae1cf672';
const SUPER_ADMIN_ID = '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630';

function makeActor(overrides: Partial<UserProfile>): UserProfile {
  return {
    id: overrides.id || SUPER_ADMIN_ID,
    full_name: overrides.full_name || 'Test User',
    email: overrides.email || 'test@myerphub.com',
    role: overrides.role || 'counsellor',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeRequest(method: 'GET' | 'POST' | 'PATCH', actor: UserProfile, body?: Record<string, any>): NextRequest {
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = generateAuthCookieSignatureSync(payload);
  return new NextRequest('http://localhost:3000/api/admissions', {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe('Admissions Counsellor Name & Assignment', () => {
  const vineethaa = makeActor({ id: VINEETHAA_ID, full_name: 'Vineethaa', email: 'vineethaa.myerp@gmail.com', role: 'counsellor' });
  const mohan = makeActor({ id: MOHAN_ID, full_name: 'Mohan Reddy', email: 'mohanreddyc.erp@gmail.com', role: 'counsellor' });
  const superAdmin = makeActor({ id: SUPER_ADMIN_ID, full_name: 'Dilip Palukuri', email: 'dilip.palukuri@gmail.com', role: 'super_admin' });

  beforeEach(() => {
    store.users = [vineethaa, mohan, superAdmin];
    store.courses = [
      {
        id: 'crs-fico-1',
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
    ];
    const admWithMissingName: Admission = {
      id: 'adm-missing-name',
      admission_number: 'ADM-2026-8001',
      student_name: 'Student One',
      phone: '9876543210',
      email: 'one@example.com',
      dob: '1998-01-01',
      gender: 'Female',
      address: 'Hyderabad',
      city: 'Hyderabad',
      state: 'Telangana',
      education: 'B.Tech',
      experience_years: 1,
      current_employment_status: 'Employed',
      course_id: 'crs-fico-1',
      training_category: 'Normal Training',
      training_mode: 'Online',
      admission_date: '2026-02-10',
      course_fee: 35000,
      discount: 0,
      net_payable: 35000,
      payment_plan: 'Full Payment',
      counsellor_id: VINEETHAA_ID,
      counsellor_name: undefined,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      tenant_id: 'default',
      created_at: '2026-02-10T00:00:00Z',
      updated_at: '2026-02-10T00:00:00Z',
    };
    const unassignedAdm: Admission = {
      ...admWithMissingName,
      id: 'adm-unassigned',
      admission_number: 'ADM-2026-8002',
      student_name: 'Unassigned Student',
      phone: '9876543211',
      email: 'unassigned@example.com',
      counsellor_id: undefined,
      counsellor_name: undefined,
    };
    const leadToConvert: Lead = {
      id: 'lead-conv-1',
      lead_code: 'LD-CONV-1',
      full_name: 'Converted Lead Student',
      phone: '9876543222',
      email: 'convlead@example.com',
      interested_course_id: 'crs-fico-1',
      training_preference: 'Online',
      lead_source: 'Website',
      current_status: 'Interested',
      stage: 'Interested',
      counsellor_id: MOHAN_ID,
      counsellor_name: 'Mohan Reddy',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    };
    store.admissions = [admWithMissingName, unassignedAdm];
    store.leads = [leadToConvert];
    store.students = [];
    store.feeAccounts = [];
    store.studentFees = [];
    store.payments = [];
    store.studentPayments = [];
    store.receipts = [];
    store.onboardingCases = [];
    store.sapAllocations = [];
  });

  it('enriches missing counsellor_name from profiles in GET /api/admissions', async () => {
    const res = await getAdmissions(makeRequest('GET', superAdmin));
    expect(res.status).toBe(200);
    const body = await res.json();
    const adm1 = body.admissions.find((a: Admission) => a.id === 'adm-missing-name');
    expect(adm1.counsellor_id).toBe(VINEETHAA_ID);
    expect(adm1.counsellor_name).toBe('Vineethaa');
    const adm2 = body.admissions.find((a: Admission) => a.id === 'adm-unassigned');
    expect(adm2.counsellor_name).toBeUndefined();
  });

  it('carries forward CRM lead counsellor_id and counsellor_name on conversion', async () => {
    const res = await postAdmission(
      makeRequest('POST', superAdmin, {
        student_name: 'Converted Lead Student',
        phone: '+919876543222',
        email: 'convlead@example.com',
        dob: '1998-01-01',
        gender: 'Male',
        address: 'Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        education: 'B.Com',
        experience_years: 1,
        current_employment_status: 'Employed',
        course_id: 'crs-fico-1',
        training_mode: 'Online',
        training_category: 'Normal Training',
        admission_date: '2026-03-01',
        course_fee: 35000,
        discount: 0,
        payment_plan: 'Full Payment',
        lead_id: 'lead-conv-1',
        idempotency_key: 'idem-conv-carry-1',
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.admission.counsellor_id).toBe(MOHAN_ID);
    expect(body.result.admission.counsellor_name).toBe('Mohan Reddy');
  });

  it('allows admin/super_admin to assign counsellor to unassigned admission via PATCH and blocks counsellor role', async () => {
    const forbiddenRes = await patchAdmission(
      makeRequest('PATCH', vineethaa, { admission_id: 'adm-unassigned', counsellor_id: VINEETHAA_ID })
    );
    expect(forbiddenRes.status).toBe(403);

    const okRes = await patchAdmission(
      makeRequest('PATCH', superAdmin, { admission_id: 'adm-unassigned', counsellor_id: VINEETHAA_ID })
    );
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.admission.counsellor_id).toBe(VINEETHAA_ID);
    expect(okBody.admission.counsellor_name).toBe('Vineethaa');
  });
});
