import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as approvalsGet } from '@/app/api/fees/approvals/route';
import { POST as paymentsPost } from '@/app/api/fees/payments/route';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import { resolveKolkataDateRange, getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import { UserProfile } from '@/types';

function makeAuthRequest(url: string, actor: UserProfile, body?: unknown): NextRequest {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: actor.id,
      email: actor.email,
      role: actor.role,
      tenant_id: actor.tenant_id || 'default',
      is_active: true,
      full_name: actor.full_name,
    })
  );
  const sig = generateAuthCookieSignatureSync(payload);
  const headers: Record<string, string> = {
    host: 'localhost:3000',
  };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const req = new NextRequest(url, {
    method: body !== undefined ? 'POST' : 'GET',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  req.cookies.set(AUTH_COOKIE_NAME, payload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

describe('Fee Approvals Column-wise Filters, Sorting & Pagination', () => {
  const accountant: UserProfile = {
    id: 'acc-filter-1',
    full_name: 'Accountant Filter Tester',
    email: 'acc.filter@test.edu',
    role: 'accountant',
    tenant_id: 'tenant-filter',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const counsellor1: UserProfile = {
    id: 'cns-filter-1',
    full_name: 'Ananya Verma',
    email: 'ananya@test.edu',
    role: 'counsellor',
    tenant_id: 'tenant-filter',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const counsellor2: UserProfile = {
    id: 'cns-filter-2',
    full_name: 'Rohan Kulkarni',
    email: 'rohan@test.edu',
    role: 'counsellor',
    tenant_id: 'tenant-filter',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const todayYmd = getKolkataTodayYmd();

  beforeEach(() => {
    process.env.AUTH_COOKIE_SECRET = 'test-secret-for-fee-approvals-filters-32bytes';
    store.users = [accountant, counsellor1, counsellor2];
    store.institutes = [
      { id: 'inst-myerp', name: 'MyERP Hub', code: 'MYERP', is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'inst-nextgen', name: 'NextGen', code: 'NEXTGEN', is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    ];
    store.settings = {
      ...(store.settings || {}),
      authorized_bank_accounts: [
      {
        id: 'bank-hdfc-1',
        bank_name: 'HDFC Bank',
        account_holder_name: 'MyERP Hub Technologies Pvt Ltd',
        account_number: '50200012345678',
        ifsc_code: 'HDFC0001234',
        upi_id: 'myerphub@hdfcbank',
        verification_status: 'verified',
        is_active: true,
        is_default: true,
        tenant_id: 'tenant-filter',
      } as any,
      {
        id: 'bank-icici-2',
        bank_name: 'ICICI Bank',
        account_holder_name: 'NextGen Academy Trust',
        account_number: '00040500987654',
        ifsc_code: 'ICIC0000004',
        upi_id: 'nextgen@icici',
        verification_status: 'verified',
        is_active: true,
        is_default: false,
        tenant_id: 'tenant-filter',
      } as any,
    ],
    } as any;
    store.students = [
      {
        id: 'stu-f1',
        full_name: 'Aarav Mehta',
        email: 'aarav@test.edu',
        phone: '+91 9876543210',
        admission_number: 'ADM-F-001',
        student_unique_id: 'LMS-1001',
        institute_id: 'inst-myerp',
        institute_name: 'MyERP Hub',
        counsellor_id: 'cns-filter-1',
        tenant_id: 'tenant-filter',
        status: 'Active',
        created_at: '2026-11-15T10:00:00Z',
      } as any,
      {
        id: 'stu-f2',
        full_name: 'Bhavna Nair',
        email: 'bhavna@test.edu',
        phone: '+91 9123456789',
        admission_number: 'ADM-F-002',
        student_unique_id: 'LMS-2002',
        institute_id: 'inst-nextgen',
        institute_name: 'NextGen',
        counsellor_id: 'cns-filter-2',
        tenant_id: 'tenant-filter',
        status: 'Active',
        created_at: '2026-11-15T10:00:00Z',
      } as any,
      {
        id: 'stu-f3',
        full_name: 'Chirag Desai',
        email: 'chirag@test.edu',
        phone: '+91 9988776655',
        admission_number: 'ADM-F-003',
        student_unique_id: 'LMS-3003',
        institute_id: 'inst-myerp',
        institute_name: 'MyERP Hub',
        counsellor_id: 'cns-filter-1',
        tenant_id: 'tenant-filter',
        status: 'Active',
        created_at: '2026-11-15T10:00:00Z',
      } as any,
    ];
    store.admissions = [
      {
        id: 'adm-f1',
        admission_number: 'ADM-F-001',
        student_id: 'stu-f1',
        student_name: 'Aarav Mehta',
        student_unique_id: 'LMS-1001',
        phone: '+91 9876543210',
        counsellor_id: 'cns-filter-1',
        counsellor_name: 'Ananya Verma',
        institute_id: 'inst-myerp',
        institute_name: 'MyERP Hub',
        tenant_id: 'tenant-filter',
      } as any,
      {
        id: 'adm-f2',
        admission_number: 'ADM-F-002',
        student_id: 'stu-f2',
        student_name: 'Bhavna Nair',
        student_unique_id: 'LMS-2002',
        phone: '+91 9123456789',
        counsellor_id: 'cns-filter-2',
        counsellor_name: 'Rohan Kulkarni',
        institute_id: 'inst-nextgen',
        institute_name: 'NextGen',
        tenant_id: 'tenant-filter',
      } as any,
      {
        id: 'adm-f3',
        admission_number: 'ADM-F-003',
        student_id: 'stu-f3',
        student_name: 'Chirag Desai',
        student_unique_id: 'LMS-3003',
        phone: '+91 9988776655',
        counsellor_id: 'cns-filter-1',
        counsellor_name: 'Ananya Verma',
        institute_id: 'inst-myerp',
        institute_name: 'MyERP Hub',
        tenant_id: 'tenant-filter',
      } as any,
    ];
    store.studentFees = [
      {
        id: 'fee-f1',
        student_id: 'stu-f1',
        student_name: 'Aarav Mehta',
        admission_number: 'ADM-F-001',
        counsellor_id: 'cns-filter-1',
        counsellor_name: 'Ananya Verma',
        total_fee: 50000,
        final_payable: 50000,
        paid_amount: 0,
        outstanding_amount: 50000,
        is_payable: true,
        status: 'Approved',
        approval_status: 'Approved',
        tenant_id: 'tenant-filter',
      } as any,
      {
        id: 'fee-f2',
        student_id: 'stu-f2',
        student_name: 'Bhavna Nair',
        admission_number: 'ADM-F-002',
        counsellor_id: 'cns-filter-2',
        counsellor_name: 'Rohan Kulkarni',
        total_fee: 60000,
        final_payable: 60000,
        paid_amount: 25000,
        outstanding_amount: 35000,
        is_payable: true,
        status: 'Approved',
        approval_status: 'Approved',
        tenant_id: 'tenant-filter',
      } as any,
    ];
    store.feeAccounts = [];
    store.installments = [];
    store.receipts = [];
    store.auditLogs = [];
    store.notifications = [];
    store.payments = [];
    store.studentPayments = [
      {
        id: 'pay-f1',
        fee_id: 'fee-f1',
        student_id: 'stu-f1',
        student_name: 'Aarav Mehta',
        admission_number: 'ADM-F-001',
        amount_paid: 15000,
        payment_date: todayYmd,
        payment_mode: 'UPI',
        transaction_reference: 'UTR-F1-10001',
        payment_proof_url: 'https://proof.test/pay-f1.png',
        our_bank_profile_id: 'bank-hdfc-1',
        our_bank_name: 'HDFC Bank',
        our_bank_account_name: 'MyERP Hub Technologies Pvt Ltd',
        our_bank_account_id: '50200012345678',
        recorded_by: 'cns-filter-1',
        recorded_by_name: 'Ananya Verma',
        verification_status: 'Pending Verification',
        status: 'Pending Approval',
        tenant_id: 'tenant-filter',
        created_at: '2026-12-07T08:00:00Z',
      } as any,
      {
        id: 'pay-f2',
        fee_id: 'fee-f2',
        student_id: 'stu-f2',
        student_name: 'Bhavna Nair',
        admission_number: 'ADM-F-002',
        amount_paid: 25000,
        payment_date: '2026-11-18',
        payment_mode: 'Bank Transfer',
        transaction_reference: 'UTR-F2-20002',
        our_bank_profile_id: 'bank-icici-2',
        our_bank_name: 'ICICI Bank',
        our_bank_account_name: 'NextGen Academy Trust',
        our_bank_account_id: '00040500987654',
        recorded_by: 'cns-filter-2',
        recorded_by_name: 'Rohan Kulkarni',
        verification_status: 'Verified',
        verified_by: 'acc-filter-1',
        verified_at: `${todayYmd}T09:00:00Z`,
        status: 'Verified',
        tenant_id: 'tenant-filter',
        created_at: '2026-11-18T08:00:00Z',
      } as any,
      {
        id: 'pay-f3',
        fee_id: 'fee-f1',
        student_id: 'stu-f3',
        student_name: 'Chirag Desai',
        admission_number: 'ADM-F-003',
        amount_paid: 10000,
        payment_date: '2026-12-02',
        payment_mode: 'Cash',
        recorded_by: 'cns-filter-1',
        recorded_by_name: 'Ananya Verma',
        verification_status: 'Rejected',
        status: 'Rejected',
        tenant_id: 'tenant-filter',
        created_at: '2026-12-02T08:00:00Z',
      } as any,
      {
        id: 'pay-other-tenant',
        fee_id: 'fee-other',
        student_id: 'stu-other',
        student_name: 'Other Tenant Student',
        admission_number: 'ADM-OTH-1',
        amount_paid: 99999,
        payment_date: todayYmd,
        payment_mode: 'UPI',
        verification_status: 'Pending Verification',
        status: 'Pending Approval',
        tenant_id: 'tenant-other',
        created_at: '2026-12-07T08:00:00Z',
      } as any,
    ];
  });

  it('filters individually by student/LMS ID, phone, exact & range amount, account holder, counsellor, institute, and status', async () => {
    // 1. Student Name & LMS ID
    const resStudent = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&student=LMS-2002', accountant)
    );
    const dataStudent = await resStudent.json();
    expect(resStudent.status).toBe(200);
    expect(dataStudent.totalCount).toBe(1);
    expect(dataStudent.items[0].id).toBe('pay-f2');
    expect(dataStudent.totalAmount).toBe(25000);

    // 2. Partial Phone Number
    const resPhone = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&phone=998877', accountant)
    );
    const dataPhone = await resPhone.json();
    expect(dataPhone.totalCount).toBe(1);
    expect(dataPhone.items[0].id).toBe('pay-f3');

    // 3. Exact Amount
    const resExact = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&amountExact=15000', accountant)
    );
    const dataExact = await resExact.json();
    expect(dataExact.totalCount).toBe(1);
    expect(dataExact.items[0].id).toBe('pay-f1');

    // 4. Amount Min/Max Range
    const resRange = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&amountMin=12000&amountMax=30000', accountant)
    );
    const dataRange = await resRange.json();
    expect(dataRange.totalCount).toBe(2);
    expect(dataRange.totalAmount).toBe(40000);

    // 5. Account Holder Name (authorized bank + cash)
    const resBank = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&accountHolder=bank-icici-2', accountant)
    );
    const dataBank = await resBank.json();
    expect(dataBank.totalCount).toBe(1);
    expect(dataBank.items[0].id).toBe('pay-f2');

    // 6. Counsellor Name
    const resCounsellor = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&counsellor=cns-filter-1', accountant)
    );
    const dataCounsellor = await resCounsellor.json();
    expect(dataCounsellor.totalCount).toBe(2);
    expect(dataCounsellor.totalAmount).toBe(25000);

    // 7. Institute
    const resInstitute = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&institute=inst-nextgen', accountant)
    );
    const dataInstitute = await resInstitute.json();
    expect(dataInstitute.totalCount).toBe(1);
    expect(dataInstitute.items[0].id).toBe('pay-f2');

    // 8. Tenant isolation (other tenant never leaks)
    const resAll = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&includeOptions=true', accountant)
    );
    const dataAll = await resAll.json();
    expect(dataAll.totalCount).toBe(3);
    expect(dataAll.items.some((i: any) => i.id === 'pay-other-tenant')).toBe(false);
    expect(dataAll.options.accountHolders.length).toBeGreaterThanOrEqual(3);
    expect(dataAll.options.counsellors.some((c: any) => c.label === 'Ananya Verma')).toBe(true);
    expect(dataAll.options.institutes.some((i: any) => i.label === 'MyERP Hub')).toBe(true);
  });

  it('filters by actual payment_date (not verified_at) for Today and Last Month in Asia/Kolkata', async () => {
    // pay-f2 was verified today (`verified_at = todayYmd`), but its actual payment_date is 2026-11-18!
    // Filtering by datePreset=today MUST return only pay-f1, NOT pay-f2.
    const resToday = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&datePreset=today', accountant)
    );
    const dataToday = await resToday.json();
    expect(dataToday.totalCount).toBe(1);
    expect(dataToday.items[0].id).toBe('pay-f1');

    // Filtering by custom range covering November 2026 returns pay-f2
    const lastMonthBounds = resolveKolkataDateRange('last_month', undefined, undefined, new Date('2026-12-07T08:00:00Z'));
    expect(lastMonthBounds).toEqual({ from: '2026-11-01', to: '2026-11-30' });

    const resLastMonth = await approvalsGet(
      makeAuthRequest('http://localhost/api/fees/approvals?status=All&datePreset=last_month', accountant)
    );
    const dataLastMonth = await resLastMonth.json();
    expect(dataLastMonth.totalCount).toBe(1);
    expect(dataLastMonth.items[0].id).toBe('pay-f2');
  });

  it('supports combined filters, sorting, pagination, and preserves approval workflow', async () => {
    // Combined filter: institute=inst-myerp AND counsellor=cns-filter-1 AND status=Pending Verification
    const resCombined = await approvalsGet(
      makeAuthRequest(
        'http://localhost/api/fees/approvals?institute=inst-myerp&counsellor=cns-filter-1&status=Pending%20Verification',
        accountant
      )
    );
    const dataCombined = await resCombined.json();
    expect(dataCombined.totalCount).toBe(1);
    expect(dataCombined.items[0].id).toBe('pay-f1');

    // Sorting by amount_paid desc & pagination limit=1
    const resSort = await approvalsGet(
      makeAuthRequest(
        'http://localhost/api/fees/approvals?status=All&sortBy=amount_paid&sortDir=desc&limit=1&offset=0',
        accountant
      )
    );
    const dataSort = await resSort.json();
    expect(dataSort.totalCount).toBe(3);
    expect(dataSort.items).toHaveLength(1);
    expect(dataSort.items[0].id).toBe('pay-f2'); // 25000 is highest

    // Approve pay-f1 using lean POST /api/fees/payments and verify it moves from Pending to Verified
    const approveRes = await paymentsPost(
      makeAuthRequest('http://localhost/api/fees/payments', accountant, {
        action: 'approve',
        lean: true,
        paymentId: 'pay-f1',
        idempotency_key: 'idemp-filter-approve-f1',
        verification: {
          reference: 'UTR-F1-10001',
          amount: '15000',
          payment_date: todayYmd,
          receiving_bank_profile_id: 'bank-hdfc-1',
        },
      })
    );
    const approveData = await approveRes.json();
    expect(approveData.error).toBeUndefined();
    expect(approveRes.status).toBe(200);
    expect(approveData.success).toBe(true);
    expect(approveData.payment.verification_status).toBe('Verified');

    // Re-query same combined filter for Verified -> pay-f1 now appears under Verified
    const resAfter = await approvalsGet(
      makeAuthRequest(
        'http://localhost/api/fees/approvals?institute=inst-myerp&counsellor=cns-filter-1&status=Verified',
        accountant
      )
    );
    const dataAfter = await resAfter.json();
    expect(dataAfter.totalCount).toBe(1);
    expect(dataAfter.items[0].id).toBe('pay-f1');
  });

  it('verifies UI wiring for 300ms debounce, AbortController, column filters, sorting, and Reset All Filters', () => {
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/(dashboard)/accounts/approvals/page.tsx'),
      'utf8'
    );
    expect(pageSrc).toContain('300');
    expect(pageSrc).toContain('new AbortController()');
    expect(pageSrc).toContain('Reset All Filters');
    expect(pageSrc).toContain('SearchableFilterDropdown');
    expect(pageSrc).toContain('Filtered Records:');
    expect(pageSrc).toContain('Total Payment Amount:');
  });
});
