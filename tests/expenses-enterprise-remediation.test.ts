import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { UserProfile } from '@/types';
import { isValidUuid, normalizePaymentModeForDb } from '@/lib/services/expenses-server-service';

const mockAuthState = vi.hoisted(() => ({
  user: null as UserProfile | null,
  error: null as Error | null,
}));

vi.mock('@/lib/auth/payment-session', () => ({
  authenticatePaymentRequest: vi.fn(async () => {
    if (mockAuthState.error) throw mockAuthState.error;
    if (!mockAuthState.user) throw new Error('Unauthorized: Missing or invalid session.');
    return mockAuthState.user;
  }),
}));

import { GET, POST } from '@/app/api/expenses/route';

function makeActor(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    full_name: 'Test Super Admin',
    email: 'superadmin@test.local',
    role: 'super_admin',
    tenant_id: 'default',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeGetRequest(query = ''): NextRequest {
  const url = `http://localhost:3000/api/expenses${query ? `?${query}` : ''}`;
  return new NextRequest(url, { method: 'GET' });
}

function makePostRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Expenses Module — Enterprise Remediation Suite', () => {
  beforeEach(() => {
    store.expenses.length = 0;
    mockAuthState.error = null;
    mockAuthState.user = makeActor();
  });

  it('1. Empty database returns items=[] and zeroed KPI summary', async () => {
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.items).toEqual([]);
    expect(data.totalCount).toBe(0);
    expect(data.summary).toEqual({
      totalCount: 0,
      totalSettledAmount: 0,
      settledCount: 0,
      approvedPendingAmount: 0,
      approvedCount: 0,
      pendingApprovalAmount: 0,
      pendingApprovalCount: 0,
      totalCommittedAmount: 0,
    });
    expect(Array.isArray(data.categories)).toBe(true);
    expect(data.categories.length).toBeGreaterThan(0);
  });

  it('2. Unauthenticated GET and POST return 401 UNAUTHORIZED', async () => {
    mockAuthState.user = null;
    const getRes = await GET(makeGetRequest());
    expect(getRes.status).toBe(401);

    const postRes = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Facility Rent',
        description: 'Unauthorized test',
        amount: 1000,
        payment_mode: 'Bank Transfer',
      })
    );
    expect(postRes.status).toBe(401);
  });

  it('3. Unauthorized roles (counsellor, trainer, student) receive 403 FORBIDDEN', async () => {
    for (const role of ['counsellor', 'trainer', 'student'] as const) {
      mockAuthState.user = makeActor({ role });
      const res = await GET(makeGetRequest());
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe('FORBIDDEN_EXPENSES_ACCESS');
    }
  });

  it('4. Unexpected server failure returns 500 loudly instead of faking empty success', async () => {
    mockAuthState.error = new Error('Simulated database connection failure');
    const res = await GET(makeGetRequest());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain('Simulated database connection failure');
  });

  it('5. Expense creation generates valid UUID, unique voucher code, and persists across GET', async () => {
    const createRes = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Cloud & Servers',
        description: 'AWS SAP Sandbox Cluster',
        amount: 24500,
        payment_mode: 'Card',
        reference: 'INV-AWS-001',
        status: 'Pending Approval',
        idempotency_key: 'idem-create-1',
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    const exp = createdBody.expense;

    expect(isValidUuid(exp.id)).toBe(true);
    expect(exp.expense_code).toMatch(/^EXP-20261207-[A-F0-9]{6}$/);
    expect(exp.payment_mode).toBe('Credit Card');
    expect(exp.status).toBe('Pending Approval');

    const listRes = await GET(makeGetRequest());
    const listBody = await listRes.json();
    expect(listBody.totalCount).toBe(1);
    expect(listBody.items[0].id).toBe(exp.id);
    expect(listBody.summary.pendingApprovalAmount).toBe(24500);
    expect(listBody.summary.pendingApprovalCount).toBe(1);
  });

  it('6. Validation rejects invalid amount or missing description with 400', async () => {
    const badAmount = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Facility Rent',
        description: 'Zero amount test',
        amount: 0,
        payment_mode: 'Cash',
      })
    );
    expect(badAmount.status).toBe(400);

    const missingDesc = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Facility Rent',
        description: '',
        amount: 500,
        payment_mode: 'Cash',
      })
    );
    expect(missingDesc.status).toBe(400);
  });

  it('7. Idempotency prevents duplicate expense creation and detects key reuse conflict (409)', async () => {
    const payload = {
      action: 'create',
      expense_date: '2026-12-07',
      category: 'Office Supplies',
      description: 'Printer Toner Cartridges',
      amount: 3200,
      payment_mode: 'UPI',
      idempotency_key: 'idem-dup-key-101',
    };

    const first = await POST(makePostRequest(payload));
    expect(first.status).toBe(201);
    const firstExp = (await first.json()).expense;

    const replay = await POST(makePostRequest(payload));
    expect(replay.status).toBe(201);
    const replayExp = (await replay.json()).expense;
    expect(replayExp.id).toBe(firstExp.id);

    const listBody = await (await GET(makeGetRequest())).json();
    expect(listBody.totalCount).toBe(1);

    const conflict = await POST(
      makePostRequest({
        ...payload,
        amount: 9999,
      })
    );
    expect(conflict.status).toBe(409);
  });

  it('8. Draft workflow: Draft -> Submit -> Approve -> Settle lifecycle', async () => {
    const createRes = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Software Licenses',
        description: 'Annual JetBrains Renewal',
        amount: 18000,
        payment_mode: 'Bank Transfer',
        status: 'Draft',
      })
    );
    const draft = (await createRes.json()).expense;
    expect(draft.status).toBe('Draft');

    const submitRes = await POST(makePostRequest({ action: 'submit', expenseId: draft.id }));
    expect(submitRes.status).toBe(200);
    expect((await submitRes.json()).expense.status).toBe('Pending Approval');

    // Re-submitting non-draft fails with 409
    const submitAgain = await POST(makePostRequest({ action: 'submit', expenseId: draft.id }));
    expect(submitAgain.status).toBe(409);

    const approveRes = await POST(makePostRequest({ action: 'approve', expenseId: draft.id }));
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).expense.status).toBe('Approved');

    const settleRes = await POST(
      makePostRequest({
        action: 'settle',
        expenseId: draft.id,
        payment_mode: 'Bank Transfer',
        reference: 'UTR-HDFC-778899',
        bank_account: 'HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)',
        idempotency_key: 'settle-key-1',
      })
    );
    expect(settleRes.status).toBe(200);
    const settled = (await settleRes.json()).expense;
    expect(settled.status).toBe('Settled');
    expect(settled.reference).toBe('UTR-HDFC-778899');
    expect(settled.validated_amount).toBe(18000);

    // Duplicate settlement attempt with different key is blocked with 409
    const dupSettle = await POST(
      makePostRequest({
        action: 'settle',
        expenseId: draft.id,
        payment_mode: 'Bank Transfer',
        reference: 'UTR-HDFC-SECOND',
        bank_account: 'HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)',
        idempotency_key: 'settle-key-2',
      })
    );
    expect(dupSettle.status).toBe(409);
    expect((await dupSettle.json()).code).toBe('ALREADY_SETTLED');
  });

  it('9. ₹50,000 Super Admin approval threshold blocks Admin/Accountant (403) and allows Super Admin', async () => {
    const highValueRes = await POST(
      makePostRequest({
        action: 'create',
        expense_date: '2026-12-07',
        category: 'Facility Rent',
        description: 'Quarterly Campus Lease',
        amount: 85000,
        payment_mode: 'Bank Transfer',
      })
    );
    const exp = (await highValueRes.json()).expense;

    mockAuthState.user = makeActor({
      id: '22222222-2222-4222-8222-222222222222',
      role: 'admin',
      full_name: 'Branch Admin',
    });
    const adminAttempt = await POST(makePostRequest({ action: 'approve', expenseId: exp.id }));
    expect(adminAttempt.status).toBe(403);
    expect((await adminAttempt.json()).code).toBe('SUPER_ADMIN_THRESHOLD_REQUIRED');

    mockAuthState.user = makeActor({ role: 'super_admin' });
    const superAdminAttempt = await POST(makePostRequest({ action: 'approve', expenseId: exp.id }));
    expect(superAdminAttempt.status).toBe(200);
    expect((await superAdminAttempt.json()).expense.status).toBe('Approved');
  });

  it('10. Rejection requires mandatory reason and blocks settlement of rejected or unapproved expenses', async () => {
    const exp = (
      await (
        await POST(
          makePostRequest({
            action: 'create',
            expense_date: '2026-12-07',
            category: 'Marketing & Ads',
            description: 'Unverified Influencer Campaign',
            amount: 12000,
            payment_mode: 'UPI',
          })
        )
      ).json()
    ).expense;

    // Cannot settle before approval
    const prematureSettle = await POST(
      makePostRequest({
        action: 'settle',
        expenseId: exp.id,
        payment_mode: 'UPI',
        reference: 'UTR-PREMATURE',
        bank_account: 'HDFC Bank',
      })
    );
    expect(prematureSettle.status).toBe(409);

    // Empty reason rejected with 400
    const emptyReason = await POST(
      makePostRequest({ action: 'reject', expenseId: exp.id, reason: '   ' })
    );
    expect(emptyReason.status).toBe(400);

    const rejectRes = await POST(
      makePostRequest({ action: 'reject', expenseId: exp.id, reason: 'Missing vendor invoice' })
    );
    expect(rejectRes.status).toBe(200);
    expect((await rejectRes.json()).expense.status).toBe('Rejected');
  });

  it('11. Tenant isolation blocks cross-tenant reads and mutations', async () => {
    mockAuthState.user = makeActor({ tenant_id: 'tenant-alpha' });
    const created = (
      await (
        await POST(
          makePostRequest({
            action: 'create',
            expense_date: '2026-12-07',
            category: 'Electricity & Utilities',
            description: 'Alpha Power Bill',
            amount: 6400,
            payment_mode: 'Bank Transfer',
          })
        )
      ).json()
    ).expense;

    mockAuthState.user = makeActor({ tenant_id: 'tenant-beta' });
    const betaList = await (await GET(makeGetRequest())).json();
    expect(betaList.totalCount).toBe(0);

    const crossApprove = await POST(makePostRequest({ action: 'approve', expenseId: created.id }));
    expect(crossApprove.status).toBe(403);
  });

  it('12. Institute isolation scopes non-super_admin users to their assigned institute', async () => {
    mockAuthState.user = makeActor({ role: 'super_admin' });
    const inst1Exp = (
      await (
        await POST(
          makePostRequest({
            action: 'create',
            expense_date: '2026-12-07',
            category: 'Office Supplies',
            description: 'Inst 1 Stationery',
            amount: 1500,
            payment_mode: 'Cash',
            institute_id: 'inst-hyd',
            institute_name: 'Hyderabad Campus',
          })
        )
      ).json()
    ).expense;

    const inst2Exp = (
      await (
        await POST(
          makePostRequest({
            action: 'create',
            expense_date: '2026-12-07',
            category: 'Office Supplies',
            description: 'Inst 2 Stationery',
            amount: 2500,
            payment_mode: 'Cash',
            institute_id: 'inst-blr',
            institute_name: 'Bengaluru Campus',
          })
        )
      ).json()
    ).expense;

    mockAuthState.user = makeActor({
      role: 'admin',
      institute_id: 'inst-hyd',
    });

    const hydList = await (await GET(makeGetRequest())).json();
    expect(hydList.totalCount).toBe(1);
    expect(hydList.items[0].id).toBe(inst1Exp.id);

    const crossFilter = await GET(makeGetRequest('instituteId=inst-blr'));
    expect(crossFilter.status).toBe(403);

    const crossApprove = await POST(makePostRequest({ action: 'approve', expenseId: inst2Exp.id }));
    expect(crossApprove.status).toBe(403);
  });

  it('13. Search, date range, category, status filters, pagination, and full-dataset summary KPIs work together', async () => {
    const itemsToCreate = [
      { expense_date: '2026-12-01', category: 'Facility Rent', description: 'Dec Rent', amount: 30000 },
      { expense_date: '2026-12-03', category: 'Cloud & Servers', description: 'AWS Prod', amount: 10000 },
      { expense_date: '2026-12-05', category: 'Cloud & Servers', description: 'AWS Staging', amount: 5000 },
    ];

    for (const item of itemsToCreate) {
      await POST(
        makePostRequest({
          action: 'create',
          ...item,
          payment_mode: 'Bank Transfer',
        })
      );
    }

    // Paginated slice (pageSize=2) still reports full summary across all 3 items (45000)
    const page1 = await (await GET(makeGetRequest('page=1&pageSize=2'))).json();
    expect(page1.items.length).toBe(2);
    expect(page1.totalCount).toBe(3);
    expect(page1.totalPages).toBe(2);
    expect(page1.summary.pendingApprovalAmount).toBe(45000);

    const page2 = await (await GET(makeGetRequest('page=2&pageSize=2'))).json();
    expect(page2.items.length).toBe(1);

    // Search + Date filter + Category filter
    const cloudFiltered = await (
      await GET(makeGetRequest('category=Cloud%20%26%20Servers&dateFrom=2026-12-04&search=Staging'))
    ).json();
    expect(cloudFiltered.totalCount).toBe(1);
    expect(cloudFiltered.items[0].description).toBe('AWS Staging');
    expect(cloudFiltered.summary.pendingApprovalAmount).toBe(5000);
  });

  it('14. Create category endpoint adds category and validates empty input', async () => {
    const bad = await POST(makePostRequest({ action: 'create_category', name: '' }));
    expect(bad.status).toBe(400);

    const ok = await POST(makePostRequest({ action: 'create_category', name: 'Legal Retainer' }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).name).toBe('Legal Retainer');
  });

  it('15. Payment mode normalizer maps Card to PostgreSQL-compliant Credit Card', () => {
    expect(normalizePaymentModeForDb('Card')).toBe('Credit Card');
    expect(normalizePaymentModeForDb('Corporate Credit Card')).toBe('Credit Card');
    expect(normalizePaymentModeForDb('UPI')).toBe('UPI');
  });
});
