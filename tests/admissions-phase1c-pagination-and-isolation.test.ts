import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/admissions/route';
import { store } from '@/lib/services/data-store';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { Admission, Payment, UserProfile } from '@/types';

async function signedCookie(user: Partial<UserProfile>) {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id || 'usr-admin',
      email: user.email || 'admin@next-generpsolutions.com',
      full_name: user.full_name || 'Admin',
      role: user.role || 'admin',
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function makeAdmissions(count: number, tenantId = 'default'): Admission[] {
  const statuses: Admission['status'][] = ['Confirmed', 'Active', 'Completed', 'On Hold'];
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, '0');
    const sec = String(idx % 60).padStart(2, '0');
    return {
      id: `p1c-adm-${tenantId}-${String(idx + 1).padStart(3, '0')}`,
      admission_number: `ADM-P1C-${String(idx + 1).padStart(3, '0')}`,
      student_id: `p1c-stu-${tenantId}-${String(idx + 1).padStart(3, '0')}`,
      student_unique_id: `NGERP-2026-${String(idx + 200).padStart(5, '0')}`,
      student_name: idx % 10 === 0 ? `Rohan Target ${idx + 1}` : `Applicant ${idx + 1}`,
      phone: `+91 98222 ${String(10000 + idx).slice(0, 5)}`,
      email: `p1c.${tenantId}.${idx + 1}@example.test`,
      dob: '1998-05-10',
      gender: 'Male',
      address: 'Hyderabad',
      city: 'Hyderabad',
      education: 'B.Tech',
      experience_years: 2,
      current_employment_status: 'Employed',
      course_id: idx % 2 === 0 ? 'crs-fico-01' : 'crs-mm-01',
      course_name: idx % 2 === 0 ? 'SAP FICO' : 'SAP MM',
      training_mode: idx % 3 === 0 ? 'Hybrid' : 'Online',
      training_category: 'Normal Training',
      institute_id: idx % 2 === 0 ? 'inst-myerp-hub' : 'inst-sap-academy',
      institute_name: idx % 2 === 0 ? 'MyERP Hub' : 'SAP Academy',
      counsellor_id: idx % 2 === 0 ? 'usr-counsellor' : 'usr-admin',
      course_fee: 45000,
      discount: 5000,
      net_payable: 40000,
      payment_plan: '2 Installments',
      admission_date: `2026-11-${day}`,
      status: statuses[idx % statuses.length],
      tenant_id: tenantId,
      created_at: `2026-11-${day}T10:00:${sec}Z`,
      updated_at: `2026-11-${day}T10:00:${sec}Z`,
    } as Admission;
  });
}

describe('Phase 1C: Admissions API Lean List, Pagination, First-Payment-Date & Isolation', () => {
  const originalAdmissions = [...store.admissions];
  const originalPayments = [...store.payments];
  const originalStudentPayments = [...(store.studentPayments || [])];
  const originalOnboarding = [...(store.onboardingCases || [])];

  beforeEach(() => {
    store.admissions = [...makeAdmissions(65, 'default'), ...makeAdmissions(5, 'other-tenant')];
    store.onboardingCases = [
      {
        id: 'onb-p1c-1',
        tenant_id: 'default',
        admission_id: 'p1c-adm-default-001',
        student_id: 'p1c-stu-default-001',
        status: 'in_progress',
      } as any,
    ];
    store.payments = [
      // Admission 1 created in Nov 2026, first verified payment in Dec 2026, plus an earlier rejected payment
      {
        id: 'p1c-pay-rejected',
        student_id: 'p1c-stu-default-001',
        amount: 5000,
        payment_date: '2026-10-15',
        status: 'Failed',
        tenant_id: 'default',
        created_at: '2026-10-15T10:00:00Z',
      } as Payment,
      {
        id: 'p1c-pay-verified',
        student_id: 'p1c-stu-default-001',
        amount: 20000,
        payment_date: '2026-12-02',
        status: 'Success',
        tenant_id: 'default',
        created_at: '2026-12-02T10:00:00Z',
      } as Payment,
    ];
    store.studentPayments = [];
  });

  afterEach(() => {
    store.admissions = originalAdmissions;
    store.payments = originalPayments;
    store.studentPayments = originalStudentPayments;
    store.onboardingCases = originalOnboarding;
  });

  it('returns lean payload without snapshot, defaults to 25, caps at 50, and paginates deterministically', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });

    const res = await GET(new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie } }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.snapshot).toBeUndefined();
    expect(json.admissions).toHaveLength(25);
    expect(json.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalItems: 65,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const capped = await (
      await GET(new NextRequest('http://localhost:3000/api/admissions?page=1&page_size=200', { headers: { cookie } }))
    ).json();
    expect(capped.admissions).toHaveLength(50);
    expect(capped.pagination.pageSize).toBe(50);

    const collected: string[] = [];
    for (const p of [1, 2, 3]) {
      const pageJson = await (
        await GET(new NextRequest(`http://localhost:3000/api/admissions?page=${p}&page_size=25`, { headers: { cookie } }))
      ).json();
      collected.push(...pageJson.admissions.map((a: Admission) => a.id));
    }
    expect(collected).toHaveLength(65);
    expect(new Set(collected).size).toBe(65);
  });

  it('preserves first-verified-payment-date (ignoring failed/pending) and multi-filter accuracy', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });
    const res = await GET(
      new NextRequest(
        'http://localhost:3000/api/admissions?search=ADM-P1C-001&institute_id=inst-myerp-hub',
        { headers: { cookie } }
      )
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.admissions).toHaveLength(1);
    expect(json.admissions[0].effective_admission_date).toBe('2026-12-02');
  });

  it('enforces RBAC, tenant/counsellor isolation, export access, and strips financial fields for onboarding_team', async () => {
    const unauth = await GET(new NextRequest('http://localhost:3000/api/admissions'));
    expect(unauth.status).toBe(401);

    const studentCookie = await signedCookie({
      id: 'usr-student-01',
      email: 'amit.gupta@student.next-gen.com',
      role: 'student',
      tenant_id: 'default',
    });
    const studentRes = await GET(
      new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie: studentCookie } })
    );
    expect(studentRes.status).toBe(403);

    const onboardingCookie = await signedCookie({
      id: 'usr-onboarding-01',
      email: 'onboarding@next-generpsolutions.com',
      role: 'onboarding_team',
      tenant_id: 'default',
    });
    const onbRes = await GET(
      new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie: onboardingCookie } })
    );
    expect(onbRes.status).toBe(200);
    const onbJson = await onbRes.json();
    expect(onbJson.admissions.length).toBeGreaterThan(0);
    expect(onbJson.admissions[0].course_fee).toBeUndefined();
    expect(onbJson.admissions[0].net_payable).toBeUndefined();

    const counsellorCookie = await signedCookie({
      id: 'usr-counsellor',
      email: 'counsellor@next-generpsolutions.com',
      role: 'counsellor',
      tenant_id: 'default',
    });
    const expRes = await GET(
      new NextRequest('http://localhost:3000/api/admissions?export=true', { headers: { cookie: counsellorCookie } })
    );
    expect(expRes.status).toBe(200);
    const expJson = await expRes.json();
    expect(expJson.admissions.length).toBeGreaterThan(0);
    expect(
      expJson.admissions.every((a: Admission) => a.tenant_id === 'default' && a.counsellor_id === 'usr-counsellor')
    ).toBe(true);
  });
});
