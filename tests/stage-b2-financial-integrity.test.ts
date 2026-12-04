import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { reconcileLevel6 } from '@/lib/services/financial-reconciliation-engine';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import {
  doesVerificationReferenceMatch,
  isValidPaymentReference,
  normalizePaymentFields,
} from '@/lib/services/payment-entry-rules';
import { workflowKeys } from '@/lib/services/payment-workflow-state';
import { POST as discontinuePost } from '@/app/api/fees/discontinue/route';
import { POST as vendorsPost, GET as vendorsGet } from '@/app/api/vendors/route';
import { PATCH as vendorPatch, DELETE as vendorDelete } from '@/app/api/vendors/[id]/route';
import { POST as expensesPost, PATCH as expensesPatch, GET as expensesGet } from '@/app/api/expenses/route';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { enteredPaymentVerification } from './payment-verification-fixture';
import type { UserProfile } from '@/types';

async function createAuthedRequest(actor: UserProfile, url: string, method = 'GET', body?: unknown) {
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = generateAuthCookieSignatureSync(payload, process.env.AUTH_COOKIE_SECRET || 'test-secret-123');
  return new NextRequest(url, {
    method,
    headers: {
      origin: 'http://localhost',
      'content-type': 'application/json',
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('Stage B2 — Financial Integrity, Non-Course Add-ons, Settled Expenses & API Persistence (AUD-023, AUD-024)', () => {
  let restoreState: Record<string, any> = {};

  beforeEach(() => {
    restoreState = {
      ...Object.fromEntries(workflowKeys.map((k) => [k, structuredClone((store as any)[k])])),
      expenses: structuredClone(store.expenses || []),
      vendors: structuredClone(store.vendors || []),
      studentRefunds: structuredClone(store.studentRefunds || []),
      sapAllocations: structuredClone(store.sapAllocations || []),
    };
  });

  afterEach(() => {
    Object.assign(store, restoreState);
  });

  it('preserves 5-digit payment reference validation including leading zeros (00123)', () => {
    expect(isValidPaymentReference('00123')).toBe(true);
    expect(isValidPaymentReference('00000')).toBe(true);
    expect(isValidPaymentReference('0123')).toBe(false);
    expect(isValidPaymentReference('123456')).toBe(false);
    expect(doesVerificationReferenceMatch('00123', '00123')).toBe(true);
    expect(doesVerificationReferenceMatch('123', '00123')).toBe(false);

    const normalized = normalizePaymentFields({ transaction_reference: ' 00421 ' });
    expect(normalized.transaction_reference).toBe('00421');
  });

  it('excludes Server Fee & Rejoining Fee add-ons from course balance, void clearance & Level 6 variance while tracking Settled expenses', async () => {
    const admin = store.users.find((u) => u.role === 'super_admin')!;
    const accountant = store.users.find((u) => u.role === 'accountant' && u.is_active)!;
    const course = store.courses[0];

    const adm = await createAdmissionWorkflow(
      {
        student_name: 'AddOn Isolation Student',
        phone: '+91 98444 55566',
        email: `addon.test.${Date.now()}@example.com`,
        dob: '1999-04-12',
        gender: 'Female',
        address: 'Jubilee Hills',
        city: 'Hyderabad',
        education: 'B.Com',
        experience_years: 1,
        current_employment_status: 'Student',
        course_id: course.id,
        admission_date: '2026-12-04',
        course_fee: 30000,
        discount: 0,
        payment_plan: 'Full Payment',
        institute_id: 'inst-myerp-hub',
      },
      admin.id
    );

    const courseFee = adm.studentFee!;
    const pCourse = feeWorkflowService.recordPayment(
      {
        fee_id: courseFee.id,
        amount_paid: 20000,
        payment_mode: 'UPI',
        transaction_reference: '00201',
      },
      admin.id,
      admin.role
    );
    feeWorkflowService.verifyPayment(pCourse.id, accountant.id, undefined, enteredPaymentVerification(pCourse.id));

    const pServer = feeWorkflowService.recordPayment(
      {
        fee_id: courseFee.id,
        amount_paid: 1000,
        payment_mode: 'UPI',
        transaction_reference: '00202',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_S4HANA',
        server_validity_months: 1,
        server_start_date: '2026-12-04',
      },
      admin.id,
      admin.role
    );
    feeWorkflowService.verifyPayment(pServer.id, accountant.id, undefined, enteredPaymentVerification(pServer.id));

    // Pending & rejected payments must never count in verified summary
    const pPending = feeWorkflowService.recordPayment(
      {
        fee_id: courseFee.id,
        amount_paid: 5000,
        payment_mode: 'Cash',
      },
      admin.id,
      admin.role
    );

    const summary = feeWorkflowService.getStudentFinancialSummary(adm.student.id);
    expect(summary.total_approved_fees).toBe(30000);
    expect(summary.total_paid_verified).toBe(20000);
    expect(summary.total_pending_verification).toBe(5000);
    expect(summary.outstanding_balance).toBe(10000);
    expect(pPending.status).toBe('Pending Approval');

    // Level 6 reconciliation must separate add-on payments so full 30k course + 1k server never flags false L6-VERIFIED-EXCEEDS-NET-PAYABLE
    const pBalance = feeWorkflowService.recordPayment(
      {
        fee_id: courseFee.id,
        amount_paid: 10000,
        payment_mode: 'UPI',
        transaction_reference: '00203',
      },
      admin.id,
      admin.role
    );
    feeWorkflowService.verifyPayment(pBalance.id, accountant.id, undefined, enteredPaymentVerification(pBalance.id));

    const l6 = reconcileLevel6('default');
    expect(l6.passed).toBe(true);
    expect(l6.discrepancies.some((d) => d.code === 'L6-VERIFIED-EXCEEDS-NET-PAYABLE')).toBe(false);

    // Refund validation: prevents duplicate refund processing & protects add-on / SAP consumed payments
    const refund = feeWorkflowService.requestRefund({
      student_id: adm.student.id,
      fee_id: courseFee.id,
      payment_id: pCourse.id,
      refund_amount: 5000,
      refund_reason: 'Partial fee adjustment',
      requested_by: admin.id,
    });
    const processed = feeWorkflowService.processRefund(refund.id, accountant.id, '00999');
    expect(processed.status).toBe('Processed');
    expect(() => feeWorkflowService.processRefund(refund.id, accountant.id, '00998')).toThrow(/already Processed/);

    // Settled expenses included in executive dashboard aggregation alongside Paid expenses
    const agg = computeExecutiveDashboardMetrics({
      period: 'all',
      courses: store.courses,
      students: store.students,
      admissions: store.admissions,
      batches: store.batches,
      jobOpenings: store.jobOpenings || [],
      payments: store.payments,
      studentPayments: store.studentPayments,
      studentFees: store.studentFees,
      feeAccounts: store.feeAccounts,
      receipts: store.receipts,
      expenses: [
        {
          id: 'exp-settled-test',
          expense_code: 'EXP-S1',
          expense_date: '2026-12-04',
          category: 'Software',
          description: 'Cloud Hosting',
          amount: 12000,
          payment_mode: 'Bank Transfer',
          paid_by: accountant.id,
          status: 'Settled',
          created_at: '2026-12-04T00:00:00Z',
          updated_at: '2026-12-04T00:00:00Z',
        },
      ],
      leads: store.leads,
    });
    expect(agg.periodExpenses).toBe(12000);
  });

  it('enforces server API routes for Vendors, Expenses, and Discontinued Student Fee adjustments (AUD-024)', { timeout: 30000 }, async () => {
    const accountant = { ...store.users.find((u) => u.role === 'accountant' && u.is_active)!, institute_id: 'inst-myerp-hub' };
    const admin = store.users.find((u) => u.role === 'super_admin')!;
    const studentActor = store.users.find((u) => u.role === 'student' && u.is_active)!;

    // 1. Vendor CRUD via /api/vendors & /api/vendors/[id]
    const denyStuVendor = await vendorsPost(
      await createAuthedRequest(studentActor, 'http://localhost/api/vendors', 'POST', {
        vendor_name: 'Blocked Vendor',
        contact_person: 'Test',
        email: 'v@test.local',
      })
    );
    expect(denyStuVendor.status).toBe(403);

    const createVenRes = await vendorsPost(
      await createAuthedRequest(accountant, 'http://localhost/api/vendors', 'POST', {
        vendor_name: 'SAP Cloud Systems LLP',
        contact_person: 'Kiran Rao',
        phone: '+919800011122',
        email: 'billing@sapcloud.local',
        category: 'Hardware / Server',
      })
    );
    expect(createVenRes.status).toBe(201);
    const createdVendor = (await createVenRes.json()).vendor;

    const listVenRes = await vendorsGet(await createAuthedRequest(accountant, 'http://localhost/api/vendors', 'GET'));
    expect(listVenRes.status).toBe(200);
    expect((await listVenRes.json()).vendors.some((v: any) => v.id === createdVendor.id)).toBe(true);

    const patchVenRes = await vendorPatch(
      await createAuthedRequest(accountant, `http://localhost/api/vendors/${createdVendor.id}`, 'PATCH', {
        archive: true,
      }),
      { params: Promise.resolve({ id: createdVendor.id }) }
    );
    expect(patchVenRes.status).toBe(200);
    expect((await patchVenRes.json()).vendor.status).toBe('Archived');

    // 2. Expenses CRUD & multi-level workflow via /api/expenses
    const createExpRes = await expensesPost(
      await createAuthedRequest(accountant, 'http://localhost/api/expenses', 'POST', {
        action: 'create_expense',
        expense_date: '2026-12-04',
        category: 'Software',
        vendor_id: createdVendor.id,
        description: 'SAP Sandbox Lease',
        amount: 25000,
        payment_mode: 'Bank Transfer',
        status: 'Pending Approval',
      })
    );
    expect(createExpRes.status).toBe(201);
    const createdExpense = (await createExpRes.json()).expense;

    const approveExpRes = await expensesPatch(
      await createAuthedRequest(admin, 'http://localhost/api/expenses', 'PATCH', {
        id: createdExpense.id,
        action: 'approve',
      })
    );
    expect(approveExpRes.status).toBe(200);
    expect((await approveExpRes.json()).expense.status).toBe('Approved');

    const getExpRes = await expensesGet(await createAuthedRequest(accountant, 'http://localhost/api/expenses', 'GET'));
    expect(getExpRes.status).toBe(200);
    expect((await getExpRes.json()).expenses.some((e: any) => e.id === createdExpense.id)).toBe(true);

    const delVenRes = await vendorDelete(
      await createAuthedRequest(accountant, `http://localhost/api/vendors/${createdVendor.id}`, 'DELETE'),
      { params: Promise.resolve({ id: createdVendor.id }) }
    );
    expect(delVenRes.status).toBe(200);

    // 3. Discontinued Student Fee Adjustment via POST /api/fees/discontinue
    const fa = store.feeAccounts.find((x) => x.outstanding_amount > 0 && x.institute_id === 'inst-myerp-hub') || store.feeAccounts.find((x) => x.outstanding_amount > 0)!;
    const discRes = await discontinuePost(
      await createAuthedRequest(
        { ...accountant, institute_id: fa.institute_id || 'inst-myerp-hub', tenant_id: fa.tenant_id || 'default' },
        'http://localhost/api/fees/discontinue',
        'POST',
        {
          fee_account_id: fa.id,
          reason: 'Student discontinued after medical relocation',
          adjusted_amount: fa.outstanding_amount,
        }
      )
    );
    expect(discRes.status).toBe(200);
    const discBody = await discRes.json();
    expect(discBody.feeAccount.status).toBe('Discontinued / Adjusted');
    expect(discBody.feeAccount.outstanding_amount).toBe(0);
  });
});
