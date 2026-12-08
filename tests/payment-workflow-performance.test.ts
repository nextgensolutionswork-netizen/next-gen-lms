import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as paymentsPost } from '@/app/api/fees/payments/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { resolveConfirmedAdmissions, filterConfirmedAdmissionsForPeriod } from '@/lib/services/admission-calculation-service';
import { unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import * as emailService from '@/lib/services/payment-email-service';
import type { UserProfile } from '@/types';

function makeSignedRequest(body: unknown, actor: UserProfile) {
  const req = new NextRequest(new URL('http://localhost:3000/api/fees/payments'), {
    method: 'POST',
    headers: {
      host: 'localhost:3000',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = JSON.stringify({
    id: actor.id,
    email: actor.email,
    role: actor.role,
    tenant_id: actor.tenant_id || 'default',
    is_active: true,
    full_name: actor.full_name,
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

const COUNSELLOR: UserProfile = {
  id: 'usr-counsellor-perf',
  email: 'counsellor@inst.edu',
  full_name: 'Amulya Counsellor',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const ACCOUNTANT: UserProfile = {
  id: 'usr-accountant-perf',
  email: 'accountant@inst.edu',
  full_name: 'Padmaja Accountant',
  role: 'accountant',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const OTHER_TENANT_ACCOUNTANT: UserProfile = {
  id: 'usr-accountant-other',
  email: 'other@tenant2.edu',
  full_name: 'Other Tenant Accountant',
  role: 'accountant',
  tenant_id: 'tenant-2',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function seedWorkflowFixture() {
  store.hydrateFromDisk();
  store.users = [COUNSELLOR, ACCOUNTANT, OTHER_TENANT_ACCOUNTANT];
  store.courses = [
    {
      id: 'crs-fico',
      course_name: 'SAP S/4HANA FICO',
      course_code: 'FICO-01',
      description: 'FICO',
      duration_weeks: 12,
      category: 'SAP Functional',
      price: 45000,
      status: 'Published',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    } as any,
  ];
  store.admissions = [
    {
      id: 'adm-perf-1',
      tenant_id: 'default',
      admission_number: 'ADM-PERF-001',
      student_id: 'stu-perf-1',
      student_name: 'Perf Student',
      email: 'perf.student@test.edu',
      phone: '+91 90000 00001',
      course_id: 'crs-fico',
      course_name: 'SAP S/4HANA FICO',
      training_mode: 'Online',
      admission_date: '2026-12-01',
      course_fee: 45000,
      discount: 0,
      net_payable: 45000,
      payment_plan: 'Full Payment',
      counsellor_id: COUNSELLOR.id,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as any,
  ];
  store.students = [
    {
      id: 'stu-perf-1',
      tenant_id: 'default',
      admission_id: 'adm-perf-1',
      admission_number: 'ADM-PERF-001',
      student_code: 'STU-PERF-001',
      full_name: 'Perf Student',
      email: 'perf.student@test.edu',
      phone: '+91 90000 00001',
      course_id: 'crs-fico',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      total_fee: 45000,
      paid_amount: 0,
      outstanding_amount: 45000,
      status: 'Active',
      enrollment_date: '2026-12-01',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as any,
  ];
  store.studentFees = [
    {
      id: 'fee-perf-1',
      tenant_id: 'default',
      student_id: 'stu-perf-1',
      student_name: 'Perf Student',
      admission_number: 'ADM-PERF-001',
      course_id: 'crs-fico',
      course_name: 'SAP S/4HANA FICO',
      fee_category: 'Course Admission Fee',
      proposed_fee: 45000,
      discount_amount: 0,
      additional_charges: 0,
      tax_gst_amount: 0,
      final_payable: 45000,
      paid_amount: 0,
      outstanding_amount: 45000,
      approval_status: 'Approved',
      is_payable: true,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as any,
  ];
  store.feeAccounts = [
    {
      id: 'fa-fee-perf-1',
      tenant_id: 'default',
      student_id: 'stu-perf-1',
      admission_id: 'adm-perf-1',
      course_id: 'crs-fico',
      original_fee: 45000,
      discount: 0,
      net_payable: 45000,
      paid_amount: 0,
      outstanding_amount: 45000,
      status: 'Unpaid',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as any,
  ];
  store.studentPayments = [
    {
      id: 'sp-perf-1',
      tenant_id: 'default',
      fee_id: 'fee-perf-1',
      student_id: 'stu-perf-1',
      student_name: 'Perf Student',
      admission_number: 'ADM-PERF-001',
      fee_category: 'Course Admission Fee',
      payment_category: 'COURSE_FEE',
      amount_paid: 20000,
      payment_date: '2026-11-28',
      payment_mode: 'UPI',
      transaction_reference: 'UTR1234567890',
      our_bank_profile_id: 'bank-charitha-upi',
      our_bank_name: 'HDFC Bank',
      our_bank_account_name: 'Charitha',
      our_bank_account_id: '501000123456',
      payment_proof_url: '/api/fees/proof?path=proofs/existing-slip.png',
      recorded_by: COUNSELLOR.id,
      recorded_by_name: COUNSELLOR.full_name,
      recorded_by_role: 'counsellor',
      verification_status: 'Pending Verification',
      status: 'Pending Approval',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    } as any,
  ];
  store.payments = [];
  store.receipts = [];
  store.studentFinancialLedgers = [];
  (store as any).paymentEmailDeliveries = [];
  (store as any).paymentEmailLogs = [];
}

describe('Payment Workflow Performance & Financial Safety', () => {
  beforeEach(() => {
    seedWorkflowFixture();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Save & Resubmit (update) returns lean response, preserves payment ID & proof, and enforces idempotency', async () => {
    const idempKey = 'upd-key-perf-1';
    const body = {
      action: 'update',
      lean: true,
      idempotency_key: idempKey,
      paymentId: 'sp-perf-1',
      input: {
        amount_paid: 25000,
        payment_mode: 'UPI',
        payment_date: '2026-11-27',
        transaction_reference: '98765',
        our_bank_name: 'HDFC Bank',
        our_bank_account_name: 'Charitha',
        our_bank_account_id: '501000123456',
        next_due_date: '2026-12-20',
        payment_proof_url: '/api/fees/proof?path=proofs/existing-slip.png',
        notes: '[Update Reason]: Corrected amount and date per slip',
      },
    };

    const res1 = await paymentsPost(makeSignedRequest(body, COUNSELLOR));
    const json1 = await res1.json();
    expect(res1.status, JSON.stringify(json1)).toBe(200);

    expect(json1.success).toBe(true);
    expect(json1.snapshot).toBeUndefined();
    expect(json1.payment.id).toBe('sp-perf-1');
    expect(json1.payment.amount_paid).toBe(25000);
    expect(json1.payment.payment_date).toBe('2026-11-27');
    expect(json1.payment.payment_proof_url).toBe('/api/fees/proof?path=proofs/existing-slip.png');
    expect(json1.payment.status).toBe('Pending Approval');

    // Duplicate submission with same idempotency_key returns cached result cleanly
    const res2 = await paymentsPost(makeSignedRequest(body, COUNSELLOR));
    expect(res2.status).toBe(200);
    const json2 = await res2.json();
    expect(json2.payment.id).toBe('sp-perf-1');
  });

  it('Confirm & Approve returns immediately without waiting for slow/failing email & PDF dispatch', async () => {
    // Simulate a slow failing background email/PDF dispatch (3s delay + rejection)
    vi.spyOn(emailService, 'dispatchPaymentConfirmationEmail').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 3000));
      throw new Error('Resend SMTP timeout');
    });

    const start = performance.now();
    const res = await paymentsPost(
      makeSignedRequest(
        {
          action: 'approve',
          lean: true,
          idempotency_key: 'apr-key-perf-1',
          paymentId: 'sp-perf-1',
          notes: 'Verified against HDFC statement',
          verification: {
            reference: 'UTR1234567890',
            amount: '20000',
            payment_date: '2026-11-28',
          },
        },
        ACCOUNTANT
      )
    );
    const elapsedMs = performance.now() - start;

    expect(res.status).toBe(200);
    // Must return well before the 3000ms background email delay
    expect(elapsedMs).toBeLessThan(1500);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.snapshot).toBeUndefined();
    expect(json.payment.verification_status).toBe('Verified');
    expect(json.affected.receipt).toBeTruthy();
    expect(json.affected.studentFee.outstanding_amount).toBe(25000);
    expect(json.emailDelivery.status).toBe('pending');
  });

  it('prevents duplicate receipts on concurrent approvals and rejects cross-tenant approvals', async () => {
    // Cross-tenant isolation check
    const crossTenantRes = await paymentsPost(
      makeSignedRequest(
        {
          action: 'approve',
          lean: true,
          paymentId: 'sp-perf-1',
          verification: {
            reference: 'UTR1234567890',
            amount: '20000',
            payment_date: '2026-11-28',
          },
        },
        OTHER_TENANT_ACCOUNTANT
      )
    );
    expect(crossTenantRes.status).toBe(403);

    // Concurrent approvals from same tenant
    const [r1, r2] = await Promise.all([
      paymentsPost(
        makeSignedRequest(
          {
            action: 'approve',
            lean: true,
            idempotency_key: 'conc-1',
            paymentId: 'sp-perf-1',
            verification: { reference: 'UTR1234567890', amount: '20000', payment_date: '2026-11-28' },
          },
          ACCOUNTANT
        )
      ),
      paymentsPost(
        makeSignedRequest(
          {
            action: 'approve',
            lean: true,
            idempotency_key: 'conc-2',
            paymentId: 'sp-perf-1',
            verification: { reference: 'UTR1234567890', amount: '20000', payment_date: '2026-11-28' },
          },
          ACCOUNTANT
        )
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 400]);
    expect(store.receipts).toHaveLength(1);
  });

  it('preserves November admission month when November payment is approved in December', async () => {
    vi.spyOn(emailService, 'dispatchPaymentConfirmationEmail').mockResolvedValue({ success: true });

    const res = await paymentsPost(
      makeSignedRequest(
        {
          action: 'approve',
          lean: true,
          idempotency_key: 'nov-in-dec-1',
          paymentId: 'sp-perf-1',
          verification: {
            reference: 'UTR1234567890',
            amount: '20000',
            payment_date: '2026-11-28',
          },
        },
        ACCOUNTANT
      )
    );
    expect(res.status).toBe(200);

    const unified = unifyDualLedgerPayments(store.payments, store.studentPayments, {
      students: store.students,
      feeAccounts: store.feeAccounts,
      receipts: store.receipts,
    });
    const resolved = resolveConfirmedAdmissions(store.admissions, unified, {
      students: store.students,
      feeAccounts: store.feeAccounts,
      timeZone: 'Asia/Kolkata',
    });

    const decNow = new Date('2026-12-07T05:30:00.000Z');
    expect(filterConfirmedAdmissionsForPeriod(resolved, 'month', null, decNow, 'Asia/Kolkata')).toHaveLength(0);
    expect(filterConfirmedAdmissionsForPeriod(resolved, 'last_month', null, decNow, 'Asia/Kolkata')).toHaveLength(1);
  });

  it('frontend approvals page enforces double-submit guards and incremental row updates without loadData()', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'app/(dashboard)/accounts/approvals/page.tsx'),
      'utf8'
    );

    expect(source).toContain('updateBusyRef');
    expect(source).toContain('verifyBusyRef');
    expect(source).toContain('Saving &amp; Resubmitting...');
    expect(source).toContain('Approving &amp; Issuing Receipt...');

    // Verify handleVerifyPayment and handleUpdatePaymentSubmit update row state without calling loadData()
    const verifyBlock = source.slice(
      source.indexOf('const handleVerifyPayment ='),
      source.indexOf('const handleResendPaymentEmail =')
    );
    expect(verifyBlock).not.toContain('loadData()');
    expect(verifyBlock).toContain('setPayments((prev) =>');

    const updateBlock = source.slice(
      source.indexOf('const handleUpdatePaymentSubmit ='),
      source.indexOf('const handleOpenRecordPaymentModal =')
    );
    expect(updateBlock).not.toContain('loadData()');
    expect(updateBlock).toContain('setPayments((prev) =>');
  });

  it('benchmarks 10 iterations each of Save & Resubmit and Confirm & Approve under 1.5s/2s targets', async () => {
    vi.spyOn(emailService, 'dispatchPaymentConfirmationEmail').mockResolvedValue({ success: true });

    const updateTimes: number[] = [];
    const approveTimes: number[] = [];

    for (let i = 0; i < 10; i++) {
      seedWorkflowFixture();

      const t0 = performance.now();
      const updRes = await paymentsPost(
        makeSignedRequest(
          {
            action: 'update',
            lean: true,
            idempotency_key: `bench-upd-${i}`,
            paymentId: 'sp-perf-1',
            input: {
              amount_paid: 25000,
              payment_mode: 'UPI',
              payment_date: '2026-11-27',
              transaction_reference: String(10000 + i),
              our_bank_name: 'HDFC Bank',
              our_bank_account_name: 'Charitha',
              our_bank_account_id: '501000123456',
              next_due_date: '2026-12-20',
              payment_proof_url: '/api/fees/proof?path=proofs/existing-slip.png',
              notes: `[Update Reason]: Benchmark iteration ${i}`,
            },
          },
          COUNSELLOR
        )
      );
      updateTimes.push(performance.now() - t0);
      expect(updRes.status).toBe(200);

      const t1 = performance.now();
      const aprRes = await paymentsPost(
        makeSignedRequest(
          {
            action: 'approve',
            lean: true,
            idempotency_key: `bench-apr-${i}`,
            paymentId: 'sp-perf-1',
            notes: `Benchmark verify ${i}`,
            verification: {
              reference: String(10000 + i),
              amount: '25000',
              payment_date: '2026-11-27',
            },
          },
          ACCOUNTANT
        )
      );
      approveTimes.push(performance.now() - t1);
      expect(aprRes.status).toBe(200);
    }

    const sortedUpd = [...updateTimes].sort((a, b) => a - b);
    const sortedApr = [...approveTimes].sort((a, b) => a - b);
    const medianUpd = sortedUpd[Math.floor(sortedUpd.length * 0.5)];
    const p95Upd = sortedUpd[Math.min(sortedUpd.length - 1, Math.floor(sortedUpd.length * 0.95))];
    const medianApr = sortedApr[Math.floor(sortedApr.length * 0.5)];
    const p95Apr = sortedApr[Math.min(sortedApr.length - 1, Math.floor(sortedApr.length * 0.95))];

    console.log('[PERF BENCHMARK 10x]', {
      saveAndResubmit: { medianMs: Math.round(medianUpd), p95Ms: Math.round(p95Upd), maxMs: Math.round(Math.max(...updateTimes)) },
      confirmAndApprove: { medianMs: Math.round(medianApr), p95Ms: Math.round(p95Apr), maxMs: Math.round(Math.max(...approveTimes)) },
    });

    expect(p95Upd).toBeLessThan(1500);
    expect(p95Apr).toBeLessThan(2000);
  });
});
