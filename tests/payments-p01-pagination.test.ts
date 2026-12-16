import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getPayments } from '@/app/api/fees/payments/route';
import { GET as getProposals } from '@/app/api/fees/proposals/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';

function makeGetRequest(url: string, user: { id: string; email: string; role: string; tenant_id?: string; full_name?: string }) {
  const req = new NextRequest(url, { method: 'GET' });
  const payload = JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    tenant_id: user.tenant_id || 'tenant-p01',
    is_active: true,
    full_name: user.full_name || 'User',
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

describe('P0.1: GET /api/fees/payments SQL-level Pagination, Aggregates & Isolation', () => {
  const tenant = 'tenant-p01';
  const accountant = { id: 'acc-p01', email: 'acc@p01.test', role: 'accountant', tenant_id: tenant, full_name: 'Accountant P01', is_active: true };
  const counsellor1 = { id: 'cns-p01-1', email: 'cns1@p01.test', role: 'counsellor', tenant_id: tenant, full_name: 'Counsellor One', is_active: true };
  const counsellor2 = { id: 'cns-p01-2', email: 'cns2@p01.test', role: 'counsellor', tenant_id: tenant, full_name: 'Counsellor Two', is_active: true };
  const studentUser1 = { id: 'stu-user-1', email: 'stu1@p01.test', role: 'student', tenant_id: tenant, full_name: 'Student One', is_active: true };
  const trainer = { id: 'trn-p01', email: 'trn@p01.test', role: 'trainer', tenant_id: tenant, full_name: 'Trainer P01', is_active: true };

  beforeEach(() => {
    store.users = [accountant, counsellor1, counsellor2, studentUser1, trainer] as any[];
    store.admissions = [
      { id: 'adm-1', admission_number: 'ADM-001', counsellor_id: counsellor1.id, tenant_id: tenant, status: 'Confirmed', created_at: '2026-12-01T00:00:00Z' },
      { id: 'adm-2', admission_number: 'ADM-002', counsellor_id: counsellor2.id, tenant_id: tenant, status: 'Confirmed', created_at: '2026-12-01T00:00:00Z' },
    ] as any[];
    store.students = [
      { id: 'stu-1', user_id: studentUser1.id, admission_id: 'adm-1', admission_number: 'ADM-001', full_name: 'Aarav Sharma', student_code: 'STU-001', phone: '9000000001', institute_id: 'inst-hyd', tenant_id: tenant },
      { id: 'stu-2', user_id: 'stu-user-2', admission_id: 'adm-2', admission_number: 'ADM-002', full_name: 'Priya Nair', student_code: 'STU-002', phone: '9000000002', institute_id: 'inst-blr', tenant_id: tenant },
    ] as any[];

    // Seed 60 payments across stu-1 (35) and stu-2 (25)
    const payments: any[] = [];
    for (let i = 1; i <= 60; i++) {
      const isStu1 = i <= 35;
      const status = i % 3 === 0 ? 'Rejected' : i % 2 === 0 ? 'Approved & Cleared' : 'Pending Approval';
      const verification_status = i % 3 === 0 ? 'Rejected' : i % 2 === 0 ? 'Verified' : 'Pending Verification';
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      payments.push({
        id: `pay-p01-${String(i).padStart(3, '0')}`,
        fee_id: isStu1 ? 'fee-1' : 'fee-2',
        student_id: isStu1 ? 'stu-1' : 'stu-2',
        student_name: isStu1 ? 'Aarav Sharma' : 'Priya Nair',
        student_code: isStu1 ? 'STU-001' : 'STU-002',
        admission_number: isStu1 ? 'ADM-001' : 'ADM-002',
        amount_paid: i * 1000,
        payment_mode: i % 2 === 0 ? 'UPI' : 'Bank Transfer',
        payment_date: `2026-12-${day}`,
        transaction_reference: `UTR-P01-${String(i).padStart(4, '0')}`,
        receipt_number: verification_status === 'Verified' ? `REC-2026-${String(i).padStart(4, '0')}` : undefined,
        status,
        verification_status,
        notes: `Sensitive internal note ${i}`,
        payment_proof_url: `https://example.test/proof-${i}.png`,
        institute_id: isStu1 ? 'inst-hyd' : 'inst-blr',
        tenant_id: tenant,
        created_at: `2026-12-${day}T10:00:00Z`,
      });
    }
    store.studentPayments = payments;
    store.feeAccounts = [{ id: 'fa-1', student_id: 'stu-1', tenant_id: tenant, total_fee: 50000, paid_amount: 10000, outstanding_amount: 40000 }] as any[];
    store.studentFees = [{ id: 'fee-1', student_id: 'stu-1', tenant_id: tenant, status: 'Approved' }] as any[];
    store.feeCategories = [{ id: 'cat-1', name: 'Course Fee', tenant_id: tenant }] as any[];
  });

  it('defaults to pageSize=25, clamps max pageSize=100, and omits detail fields on list requests', async () => {
    const res = await getPayments(makeGetRequest('http://localhost/api/fees/payments', accountant));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.snapshot).toBeUndefined();
    expect(body.emailDeliveries).toBeUndefined();
    expect(body.payments).toHaveLength(25);
    expect(body.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalItems: 60,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    // Detail fields must be omitted on list requests
    expect(body.payments[0].notes).toBeUndefined();
    expect(body.payments[0].payment_proof_url).toBeUndefined();

    // Verify totals reflect ALL 60 payments, not just page 1
    const expectedTotal = (60 * 61) / 2 * 1000; // 1,830,000
    expect(body.totals.filteredCount).toBe(60);
    expect(body.totals.filteredAmount).toBe(expectedTotal);

    // Clamp pageSize > 100 to 100
    const resMax = await getPayments(makeGetRequest('http://localhost/api/fees/payments?pageSize=500', accountant));
    const bodyMax = await resMax.json();
    expect(bodyMax.pagination.pageSize).toBe(100);
    expect(bodyMax.payments).toHaveLength(60);
  });

  it('supports pageSize 50, server-side search, filtering, sorting, and on-demand details', async () => {
    const res50 = await getPayments(makeGetRequest('http://localhost/api/fees/payments?page=1&pageSize=50&status=Verified&sortBy=amount&sortDir=asc', accountant));
    const body50 = await res50.json();
    expect(body50.pagination.pageSize).toBe(50);
    expect(body50.payments.length).toBe(20); // 60 items: i%3!==0 && i%2===0 -> 20 verified
    expect(body50.payments[0].amount).toBeLessThanOrEqual(body50.payments[1].amount);

    // Search by student name + institute filter
    const resSearch = await getPayments(makeGetRequest('http://localhost/api/fees/payments?search=Priya&institute_id=inst-blr', accountant));
    const bodySearch = await resSearch.json();
    expect(bodySearch.pagination.totalItems).toBe(25);
    expect(bodySearch.payments.every((p: any) => p.student_id === 'stu-2')).toBe(true);

    // On-demand detail request
    const resDetail = await getPayments(makeGetRequest('http://localhost/api/fees/payments?paymentId=pay-p01-002', accountant));
    const bodyDetail = await resDetail.json();
    expect(bodyDetail.payments).toHaveLength(1);
    expect(bodyDetail.payments[0].notes).toBe('Sensitive internal note 2');
    expect(bodyDetail.emailDeliveries).toBeDefined();
  });

  it('enforces RBAC & student/counsellor isolation', async () => {
    // Unauthenticated
    const unauth = await getPayments(new NextRequest('http://localhost/api/fees/payments'));
    expect(unauth.status).toBe(401);

    // Unauthorized role
    const forbidden = await getPayments(makeGetRequest('http://localhost/api/fees/payments', trainer));
    expect(forbidden.status).toBe(403);

    // Student sees only own payments
    const stuRes = await getPayments(makeGetRequest('http://localhost/api/fees/payments', studentUser1));
    const stuBody = await stuRes.json();
    expect(stuBody.pagination.totalItems).toBe(35);
    expect(stuBody.payments.every((p: any) => p.student_id === 'stu-1')).toBe(true);

    // Student querying another student_id gets 0 records
    const stuOther = await getPayments(makeGetRequest('http://localhost/api/fees/payments?student_id=stu-2', studentUser1));
    const stuOtherBody = await stuOther.json();
    expect(stuOtherBody.pagination.totalItems).toBe(0);
    expect(stuOtherBody.payments).toHaveLength(0);

    // Counsellor 1 sees only stu-1
    const cnsRes = await getPayments(makeGetRequest('http://localhost/api/fees/payments', counsellor1));
    const cnsBody = await cnsRes.json();
    expect(cnsBody.pagination.totalItems).toBe(35);
    expect(cnsBody.payments.every((p: any) => p.student_id === 'stu-1')).toBe(true);
  });

  it('GET /api/fees/proposals returns lightweight feeAccounts, studentFees, feeCategories without payments snapshot', async () => {
    const res = await getProposals(makeGetRequest('http://localhost/api/fees/proposals', accountant));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.snapshot.feeAccounts).toHaveLength(1);
    expect(body.snapshot.studentFees).toHaveLength(1);
    expect(body.snapshot.feeCategories).toHaveLength(1);
    expect(body.snapshot.studentPayments).toBeUndefined();
    expect(body.snapshot.auditLogs).toBeUndefined();
  });

  it('A4: reconciles totals, category/date/institute filters, and deterministic pagination across 0, 1, 25, 26, 50, 100, and 125 records', async () => {
    // 0 records
    store.studentPayments = [];
    const res0 = await getPayments(makeGetRequest('http://localhost/api/fees/payments', accountant));
    const body0 = await res0.json();
    expect(body0.payments).toHaveLength(0);
    expect(body0.pagination.totalItems).toBe(0);
    expect(body0.totals.filteredAmount).toBe(0);

    // 1 record
    store.studentPayments = [
      { id: 'pay-one', student_id: 'stu-1', amount_paid: 7500, payment_mode: 'UPI', payment_date: '2026-12-10', status: 'Approved & Cleared', verification_status: 'Verified', payment_category: 'SERVER_FEE', institute_id: 'inst-hyd', tenant_id: tenant, created_at: '2026-12-10T10:00:00Z' } as any,
    ];
    const res1 = await getPayments(makeGetRequest('http://localhost/api/fees/payments', accountant));
    const body1 = await res1.json();
    expect(body1.payments).toHaveLength(1);
    expect(body1.totals.approvedAmount).toBe(7500);

    // 125 records (> 100) — verify deterministic pagination with zero duplicates or missing records
    const many: any[] = [];
    let expectedSum = 0;
    let expectedServerSum = 0;
    for (let i = 1; i <= 125; i++) {
      const amt = 1000 + i;
      expectedSum += amt;
      const isServer = i % 5 === 0;
      if (isServer) expectedServerSum += amt;
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      many.push({
        id: `pay-125-${String(i).padStart(3, '0')}`,
        student_id: i <= 30 ? 'stu-1' : 'stu-2',
        amount_paid: amt,
        payment_mode: 'UPI',
        payment_date: `2026-12-${day}`,
        status: i % 3 === 0 ? 'Rejected' : i % 2 === 0 ? 'Approved & Cleared' : 'Pending Approval',
        verification_status: i % 3 === 0 ? 'Rejected' : i % 2 === 0 ? 'Verified' : 'Pending Verification',
        payment_category: isServer ? 'SERVER_FEE' : 'COURSE_FEE',
        institute_id: i <= 30 ? 'inst-hyd' : 'inst-blr',
        tenant_id: tenant,
        created_at: `2026-12-${day}T10:00:00Z`,
      });
    }
    store.studentPayments = many;

    // Collect all pages at pageSize=25 (pages 1..5 -> 125 items, zero duplicates)
    const seenIds = new Set<string>();
    for (let p = 1; p <= 5; p++) {
      const resP = await getPayments(makeGetRequest(`http://localhost/api/fees/payments?page=${p}&pageSize=25`, accountant));
      const bodyP = await resP.json();
      expect(bodyP.payments).toHaveLength(25);
      expect(bodyP.totals.filteredCount).toBe(125);
      expect(bodyP.totals.filteredAmount).toBe(expectedSum);
      for (const row of bodyP.payments) {
        expect(seenIds.has(row.id)).toBe(false);
        seenIds.add(row.id);
      }
    }
    expect(seenIds.size).toBe(125);

    // 26th record boundary (stu-1 has 30 records)
    const res26 = await getPayments(makeGetRequest('http://localhost/api/fees/payments?student_id=stu-1&page=2&pageSize=25', accountant));
    const body26 = await res26.json();
    expect(body26.pagination.totalItems).toBe(30);
    expect(body26.payments).toHaveLength(5);

    // pageSize=100
    const res100 = await getPayments(makeGetRequest('http://localhost/api/fees/payments?page=1&pageSize=100', accountant));
    expect((await res100.json()).payments).toHaveLength(100);

    // Category & date range filters
    const resCat = await getPayments(makeGetRequest('http://localhost/api/fees/payments?payment_category=SERVER_FEE', accountant));
    const bodyCat = await resCat.json();
    expect(bodyCat.totals.filteredCount).toBe(25);
    expect(bodyCat.totals.filteredAmount).toBe(expectedServerSum);

    const resDate = await getPayments(makeGetRequest('http://localhost/api/fees/payments?dateFrom=2026-12-01&dateTo=2026-12-05', accountant));
    const bodyDate = await resDate.json();
    expect(bodyDate.payments.every((p: any) => p.payment_date >= '2026-12-01' && p.payment_date <= '2026-12-05')).toBe(true);
  });

  it('A5: verifies all 8 roles, cross-tenant isolation, unauthorized paymentId, invalid pagination, and tampered sessions', async () => {
    const superAdmin = { id: 'sa-1', email: 'sa@p01.test', role: 'super_admin', tenant_id: tenant, is_active: true };
    const admin = { id: 'adm-u-1', email: 'adm@p01.test', role: 'admin', tenant_id: tenant, is_active: true };
    const onboarding = { id: 'onb-u-1', email: 'onb@p01.test', role: 'onboarding_team', tenant_id: tenant, is_active: true };
    const placement = { id: 'plc-u-1', email: 'plc@p01.test', role: 'placement_coordinator', tenant_id: tenant, is_active: true };
    const otherTenantAcc = { id: 'acc-b', email: 'acc@b.test', role: 'accountant', tenant_id: 'tenant-b', is_active: true };

    store.users = [...store.users, superAdmin, admin, onboarding, placement, otherTenantAcc] as any[];
    store.onboardingCases = [{ id: 'oc-1', student_id: 'stu-1', assigned_staff_id: onboarding.id, tenant_id: tenant }] as any[];

    // Authorized roles
    expect((await getPayments(makeGetRequest('http://localhost/api/fees/payments', superAdmin))).status).toBe(200);
    expect((await getPayments(makeGetRequest('http://localhost/api/fees/payments', admin))).status).toBe(200);
    expect((await getPayments(makeGetRequest('http://localhost/api/fees/payments', onboarding))).status).toBe(200);

    // Placement Team rejected
    expect((await getPayments(makeGetRequest('http://localhost/api/fees/payments', placement))).status).toBe(403);

    // Cross-tenant isolation
    const crossTenantBody = await (await getPayments(makeGetRequest('http://localhost/api/fees/payments', otherTenantAcc))).json();
    expect(crossTenantBody.pagination.totalItems).toBe(0);

    // Unauthorized paymentId for student
    const unauthPay = await (await getPayments(makeGetRequest('http://localhost/api/fees/payments?paymentId=pay-p01-060', studentUser1))).json();
    expect(unauthPay.payments).toHaveLength(0);

    // Invalid pagination params safely clamped
    const invalidPag = await (await getPayments(makeGetRequest('http://localhost/api/fees/payments?page=-5&pageSize=-10', accountant))).json();
    expect(invalidPag.pagination.page).toBe(1);
    expect(invalidPag.pagination.pageSize).toBe(25);

    // Tampered cookie signature -> 401
    const tamperedReq = new NextRequest('http://localhost/api/fees/payments', { method: 'GET' });
    tamperedReq.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(JSON.stringify(accountant)));
    tamperedReq.cookies.set(AUTH_SIG_COOKIE_NAME, 'invalid-signature');
    expect((await getPayments(tamperedReq)).status).toBe(401);
  });
});
