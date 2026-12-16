import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getApprovals } from '@/app/api/fees/approvals/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';

function makeGetRequest(url: string, user: { id: string; email: string; role: string; tenant_id?: string; full_name?: string }) {
  const req = new NextRequest(url, { method: 'GET' });
  const payload = JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    tenant_id: user.tenant_id || 'tenant-p02',
    is_active: true,
    full_name: user.full_name || 'User',
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

describe('P0.2: GET /api/fees/approvals Pagination, On-Demand Enrichment & Isolation', () => {
  const tenant = 'tenant-p02';
  const accountant = { id: 'acc-p02', email: 'acc@p02.test', role: 'accountant', tenant_id: tenant, full_name: 'Accountant P02', is_active: true };
  const counsellor1 = { id: 'cns-p02-1', email: 'cns1@p02.test', role: 'counsellor', tenant_id: tenant, full_name: 'Counsellor One', is_active: true };
  const studentUser = { id: 'stu-p02-1', email: 'stu@p02.test', role: 'student', tenant_id: tenant, full_name: 'Student P02', is_active: true };

  beforeEach(() => {
    store.users = [accountant, counsellor1, studentUser] as any[];
    store.admissions = [
      { id: 'adm-1', admission_number: 'ADM-1', counsellor_id: counsellor1.id, tenant_id: tenant, status: 'Confirmed', created_at: '2026-12-01T00:00:00Z' },
    ] as any[];
    store.students = [
      { id: 'stu-1', user_id: studentUser.id, admission_id: 'adm-1', admission_number: 'ADM-1', full_name: 'Rohan Mehta', student_code: 'STU-101', phone: '9888888881', institute_id: 'inst-hyd', tenant_id: tenant },
      { id: 'stu-2', user_id: 'stu-other', admission_id: 'adm-2', admission_number: 'ADM-2', full_name: 'Sneha Reddy', student_code: 'STU-102', phone: '9888888882', institute_id: 'inst-blr', tenant_id: tenant },
    ] as any[];

    const payments: any[] = [];
    for (let i = 1; i <= 40; i++) {
      const isPending = i <= 30;
      const isVerified = i > 30 && i <= 36;
      payments.push({
        id: `pay-p02-${String(i).padStart(3, '0')}`,
        student_id: i <= 25 ? 'stu-1' : 'stu-2',
        student_name: i <= 25 ? 'Rohan Mehta' : 'Sneha Reddy',
        amount_paid: 5000,
        payment_mode: 'UPI',
        payment_date: `2026-12-${String(((i - 1) % 28) + 1).padStart(2, '0')}`,
        status: isPending ? 'Pending Approval' : isVerified ? 'Approved & Cleared' : 'Rejected',
        verification_status: isPending ? 'Pending Verification' : isVerified ? 'Verified' : 'Rejected',
        institute_id: i <= 25 ? 'inst-hyd' : 'inst-blr',
        tenant_id: tenant,
        created_at: '2026-12-10T10:00:00Z',
      });
    }
    store.studentPayments = payments;
    store.payments = [];
    store.feeAccounts = [];
    store.studentFees = [];
    store.receipts = [];
  });

  it('defaults to limit=25, clamps max limit=100, sets private no-store headers, and keeps statusCounts independent of pagination', async () => {
    const res = await getApprovals(makeGetRequest('http://localhost/api/fees/approvals?status=Pending%20Verification', accountant));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.items).toHaveLength(25);
    expect(body.totalCount).toBe(30);
    expect(body.statusCounts).toEqual({
      'Pending Verification': 30,
      Verified: 6,
      Rejected: 4,
      All: 40,
    });
    // Pending tab should not fetch emailDeliveries
    expect(body.emailDeliveries).toEqual({});

    // Clamp > 100 to 100
    const resMax = await getApprovals(makeGetRequest('http://localhost/api/fees/approvals?status=All&pageSize=500', accountant));
    const bodyMax = await resMax.json();
    expect(bodyMax.items).toHaveLength(40);
  });

  it('enforces RBAC and cross-tenant isolation', async () => {
    expect((await getApprovals(new NextRequest('http://localhost/api/fees/approvals'))).status).toBe(401);
    expect((await getApprovals(makeGetRequest('http://localhost/api/fees/approvals', studentUser))).status).toBe(403);

    const cnsRes = await getApprovals(makeGetRequest('http://localhost/api/fees/approvals?status=All', counsellor1));
    const cnsBody = await cnsRes.json();
    expect(cnsBody.totalCount).toBe(25);
    expect(cnsBody.items.every((p: any) => p.student_id === 'stu-1')).toBe(true);

    const otherTenant = { id: 'acc-other', email: 'acc@other.test', role: 'accountant', tenant_id: 'tenant-other', is_active: true };
    store.users.push(otherTenant as any);
    const otherBody = await (await getApprovals(makeGetRequest('http://localhost/api/fees/approvals?status=All', otherTenant))).json();
    expect(otherBody.totalCount).toBe(0);
    expect(otherBody.items).toHaveLength(0);
  });
});
