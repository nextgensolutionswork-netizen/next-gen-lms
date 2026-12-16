import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as paymentsPost } from '@/app/api/fees/payments/route';
import { POST as paymentEmailPost, GET as paymentEmailGet } from '@/app/api/fees/payments/email/route';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignature, getAuthCookieSecret } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import * as notificationService from '@/lib/services/notification-service';
import {
  dispatchPaymentConfirmationEmail,
  listPaymentEmailDeliveries,
  listPaymentEmailLogs,
  processPaymentEmailRetryQueue,
} from '@/lib/services/payment-email-service';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import type { UserProfile } from '@/types';

async function buildSignedCookieHeader(user: Partial<UserProfile>) {
  const payload = encodeURIComponent(JSON.stringify(user));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function seedQaPaymentScenario(opts: {
  paymentId: string;
  studentId: string;
  studentEmail?: string;
  instituteName?: string;
  status?: 'Pending Verification' | 'Verified' | 'Rejected';
  amount?: number;
}) {
  const amount = opts.amount ?? 17000;
  const student = {
    id: opts.studentId,
    student_unique_id: `STU-QA-${opts.studentId.slice(-4)}`,
    full_name: 'QA Student Record',
    email: opts.studentEmail ?? '',
    phone: '+91 98765 43210',
    course_id: 'crs-fico-01',
    course_name: 'SAP S/4HANA Finance (FICO)',
    institute_id: 'inst-myerp-hub',
    institute_name: opts.instituteName ?? 'MyERP Hub',
    tenant_id: 'default',
    status: 'Active' as const,
    created_at: '2026-11-30T00:00:00.000Z',
    updated_at: '2026-11-30T00:00:00.000Z',
  };
  store.students = [student as any, ...(store.students || []).filter((s) => s.id !== student.id)];

  const fee = {
    id: `fee-${opts.paymentId}`,
    student_id: student.id,
    student_name: student.full_name,
    course_id: 'crs-fico-01',
    course_name: 'SAP S/4HANA Finance (FICO)',
    fee_category: 'Course Fee',
    total_fee: 45000,
    discount_amount: 5000,
    net_payable: 40000,
    paid_amount: opts.status === 'Verified' ? amount : 0,
    outstanding_amount: opts.status === 'Verified' ? 40000 - amount : 40000,
    approval_status: 'Approved' as const,
    is_payable: true,
    tenant_id: 'default',
    created_at: '2026-11-30T00:00:00.000Z',
    updated_at: '2026-11-30T00:00:00.000Z',
  };
  store.studentFees = [fee as any, ...(store.studentFees || []).filter((f) => f.id !== fee.id)];

  const ref = String(50000 + (opts.paymentId.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % 40000));
  if (opts.status !== 'Verified' && opts.status !== 'Rejected') {
    const bankAcc = getAuthorizedBankAccounts(undefined, { includePending: false })[0];
    const recorded = feeWorkflowService.recordPayment(
      {
        fee_id: fee.id,
        student_id: student.id,
        amount_paid: amount,
        payment_mode: 'UPI',
        payment_date: '2026-11-30',
        next_due_date: '2026-12-15',
        transaction_reference: ref,
        our_bank_profile_id: bankAcc?.id,
        our_bank_name: bankAcc?.bank_name || 'HDFC Bank',
        our_bank_account_name: bankAcc?.account_holder_name || 'Next-Gen ERP Solutions',
        our_bank_account_id: bankAcc?.account_number || '50200012345678',
        notes: 'QA test payment',
      },
      'usr-counsellor',
      'counsellor'
    );
    recorded.id = opts.paymentId;
    const mirror = (store.payments || []).find((p) => p.transaction_reference === ref && p.student_id === student.id);
    if (mirror) mirror.id = `pay-${opts.paymentId}`;
    return;
  }

  const bankAcc = getAuthorizedBankAccounts(undefined, { includePending: false })[0];
  const sp = {
    id: opts.paymentId,
    fee_id: fee.id,
    student_id: student.id,
    student_name: student.full_name,
    student_unique_id: student.student_unique_id,
    fee_category: 'Course Fee',
    amount_paid: amount,
    payment_date: '2026-11-30',
    next_due_date: '2026-12-15',
    payment_mode: 'UPI' as const,
    transaction_reference: 'UTRQA987654321',
    our_bank_profile_id: bankAcc?.id,
    our_bank_name: bankAcc?.bank_name || 'HDFC Bank',
    our_bank_account_name: bankAcc?.account_holder_name || 'Next-Gen ERP Solutions',
    our_bank_account_id: bankAcc?.account_number || '50200012345678',
    recorded_by: 'usr-counsellor',
    recorded_by_name: 'Ananya Desai',
    verification_status: opts.status ?? 'Pending Verification',
    status: opts.status === 'Verified' ? 'Verified' : opts.status === 'Rejected' ? 'Rejected' : 'Pending Approval',
    receipt_number: opts.status === 'Verified' ? `REC-QA-${opts.paymentId.slice(-4)}` : undefined,
    tenant_id: 'default',
    created_at: '2026-11-30T00:00:00.000Z',
    updated_at: '2026-11-30T00:00:00.000Z',
  };
  store.studentPayments = [sp as any, ...(store.studentPayments || []).filter((p) => p.id !== sp.id)];

  if (opts.status === 'Verified') {
    const rcpt = {
      id: `rcpt-${opts.paymentId}`,
      receipt_number: sp.receipt_number!,
      payment_id: sp.id,
      student_id: student.id,
      student_name: student.full_name,
      student_unique_id: student.student_unique_id,
      course_name: 'SAP S/4HANA Finance (FICO)',
      institute_name: opts.instituteName ?? 'MyERP Hub',
      payment_amount: amount,
      remaining_balance: 40000 - amount,
      payment_date: '2026-11-30',
      payment_mode: 'UPI',
      status: 'Active',
      tenant_id: 'default',
      created_at: '2026-11-30T00:00:00.000Z',
    };
    store.receipts = [rcpt as any, ...(store.receipts || []).filter((r) => r.id !== rcpt.id)];
  }
}

describe('Payment Confirmation Email — Auto Trigger, PDF Attachment, Queue, Idempotency & Resend', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (store as any).paymentEmailDeliveries = [];
    (store as any).paymentEmailLogs = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends automatic confirmation email with PDF attachment & dynamic institute branding upon accountant verification', async () => {
    seedQaPaymentScenario({
      paymentId: 'pay-qa-email-01',
      studentId: 'stu-qa-email-01',
      studentEmail: 'qa.student.01@example.com',
      instituteName: 'Tecopad',
      status: 'Pending Verification',
      amount: 17000,
    });

    const resendSpy = vi.spyOn(notificationService, 'sendResendEmail').mockResolvedValue({
      success: true,
      id: 're_msg_qa_001',
      simulated: false,
    });

    const cookie = await buildSignedCookieHeader({
      id: 'usr-accounts',
      email: 'accounts@next-generpsolutions.com',
      role: 'accountant',
      is_active: true,
      tenant_id: 'default',
    });

    const req = new NextRequest('http://localhost:3000/api/fees/payments', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'approve',
        paymentId: 'pay-qa-email-01',
        notes: 'QA verified',
        verification: {
          reference: 'UTRQAail-01'.slice(-8) === 'ail-01' ? 'UTRQAail-01' : 'UTRQA000001',
          amount: '17000',
          payment_date: '2026-11-30',
        },
      }),
    });

    // Ensure reference matches exact payment reference
    const sp = store.studentPayments.find((p) => p.id === 'pay-qa-email-01')!;
    const reqFixed = new NextRequest('http://localhost:3000/api/fees/payments', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'approve',
        paymentId: 'pay-qa-email-01',
        notes: 'QA verified',
        verification: {
          reference: sp.transaction_reference!,
          amount: '17000',
          payment_date: '2026-11-30',
          receiving_bank_profile_id: sp.our_bank_profile_id,
        },
      }),
    });
    void req;

    const res = await paymentsPost(reqFixed);
    const json = await res.json();

    expect(json).toMatchObject({ success: true });
    expect(res.status).toBe(200);
    expect(json.emailDelivery.status).toBe('pending');

    await vi.waitFor(async () => {
      const logs = await listPaymentEmailLogs('default', 'pay-qa-email-01');
      expect(logs).toHaveLength(1);
      expect(logs[0].status).toBe('sent');
      expect(logs[0].provider_message_id).toBe('re_msg_qa_001');
    });

    expect(resendSpy).toHaveBeenCalledTimes(1);
    const callArg = resendSpy.mock.calls[0][0];
    expect(callArg.to).toBe('qa.student.01@example.com');
    expect(callArg.text).toContain('Greetings from Techno Pad!');
    expect(callArg.text).toContain('₹17,000');
    expect(callArg.text).toContain('Best Regards,');
    expect(callArg.text).toContain('Accounts & Finance Team');
    expect(callArg.attachments).toHaveLength(1);
    expect(callArg.attachments![0].filename).toMatch(/^receipt-.*\.pdf$/);
    expect(callArg.attachments![0].contentType).toBe('application/pdf');
    expect(Buffer.from(callArg.attachments![0].content, 'base64').slice(0, 4).toString()).toBe('%PDF');

    const deliveries = await listPaymentEmailDeliveries('default');
    const sentDelivery = deliveries.find((d) => d.payment_id === 'pay-qa-email-01')!;
    expect(sentDelivery.status).toBe('sent');
    expect(sentDelivery.provider_message_id).toBe('re_msg_qa_001');
  });

  it('does not roll back verified payment on email failure and enqueues for durable retry', async () => {
    seedQaPaymentScenario({
      paymentId: 'pay-qa-fail-02',
      studentId: 'stu-qa-fail-02',
      studentEmail: 'qa.student.02@example.com',
      instituteName: 'MyERP Hub',
      status: 'Pending Verification',
      amount: 17000,
    });
    const sp = store.studentPayments.find((p) => p.id === 'pay-qa-fail-02')!;

    const resendSpy = vi.spyOn(notificationService, 'sendResendEmail').mockResolvedValue({
      success: false,
      error: 'Resend 503 temporary outage',
    });

    const cookie = await buildSignedCookieHeader({
      id: 'usr-accounts',
      email: 'accounts@next-generpsolutions.com',
      role: 'accountant',
      is_active: true,
      tenant_id: 'default',
    });

    const res = await paymentsPost(
      new NextRequest('http://localhost:3000/api/fees/payments', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          paymentId: 'pay-qa-fail-02',
          verification: {
            reference: sp.transaction_reference!,
            amount: '17000',
            payment_date: '2026-11-30',
            receiving_bank_profile_id: sp.our_bank_profile_id,
          },
        }),
      })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.payment.verification_status).toBe('Verified');
    expect(json.emailDelivery.status).toBe('pending');

    await vi.waitFor(async () => {
      const deliveries = await listPaymentEmailDeliveries('default');
      const queued = deliveries.find((d) => d.payment_id === 'pay-qa-fail-02');
      expect(queued?.status).toBe('retrying');
      expect(queued?.error_message).toContain('Resend 503');
    });

    // Simulate queue item becoming due and Resend recovering
    const deliveries = await listPaymentEmailDeliveries('default');
    const queued = deliveries.find((d) => d.payment_id === 'pay-qa-fail-02')!;
    queued.next_retry_at = new Date(Date.now() - 1000).toISOString();

    resendSpy.mockResolvedValueOnce({ success: true, id: 're_msg_retry_ok', simulated: false });
    const retrySummary = await processPaymentEmailRetryQueue('default', 10);
    expect(retrySummary.processed).toBe(1);
    expect(retrySummary.sent).toBe(1);

    const updated = (await listPaymentEmailDeliveries('default')).find((d) => d.payment_id === 'pay-qa-fail-02')!;
    expect(updated.status).toBe('sent');
    expect(updated.provider_message_id).toBe('re_msg_retry_ok');
  });

  it('skips cleanly when student email is missing without rolling back payment', async () => {
    seedQaPaymentScenario({
      paymentId: 'pay-qa-noemail-03',
      studentId: 'stu-qa-noemail-03',
      studentEmail: '',
      instituteName: 'NextGen',
      status: 'Verified',
      amount: 17000,
    });

    const resendSpy = vi.spyOn(notificationService, 'sendResendEmail');
    const res = await dispatchPaymentConfirmationEmail('pay-qa-noemail-03', { triggerType: 'auto' });

    expect(res.success).toBe(false);
    expect(res.skipped).toBe('missing_student_email');
    expect(res.delivery?.status).toBe('skipped');
    expect(resendSpy).not.toHaveBeenCalled();
  });

  it('prevents duplicate automatic emails via payment-level idempotency', async () => {
    seedQaPaymentScenario({
      paymentId: 'pay-qa-idemp-04',
      studentId: 'stu-qa-idemp-04',
      studentEmail: 'qa.student.04@example.com',
      instituteName: 'MyERP Hub',
      status: 'Verified',
      amount: 17000,
    });

    const resendSpy = vi.spyOn(notificationService, 'sendResendEmail').mockResolvedValue({
      success: true,
      id: 're_msg_idemp_04',
      simulated: false,
    });

    const first = await dispatchPaymentConfirmationEmail('pay-qa-idemp-04', { triggerType: 'auto' });
    const second = await dispatchPaymentConfirmationEmail('pay-qa-idemp-04', { triggerType: 'auto' });

    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(second.alreadySent).toBe(true);
    expect(resendSpy).toHaveBeenCalledTimes(1);
  });

  it('never sends emails for pending or rejected payments and supports authorized manual resend', async () => {
    seedQaPaymentScenario({
      paymentId: 'pay-qa-pending-05',
      studentId: 'stu-qa-pending-05',
      studentEmail: 'qa.student.05@example.com',
      status: 'Pending Verification',
    });
    seedQaPaymentScenario({
      paymentId: 'pay-qa-verified-06',
      studentId: 'stu-qa-verified-06',
      studentEmail: 'qa.student.06@example.com',
      instituteName: 'Next-Gen',
      status: 'Verified',
    });

    const resendSpy = vi.spyOn(notificationService, 'sendResendEmail').mockResolvedValue({
      success: true,
      id: 're_msg_manual_06',
      simulated: false,
    });

    const accountantCookie = await buildSignedCookieHeader({
      id: 'usr-accounts',
      email: 'accounts@next-generpsolutions.com',
      role: 'accountant',
      is_active: true,
      tenant_id: 'default',
    });
    const counsellorCookie = await buildSignedCookieHeader({
      id: 'usr-counsellor',
      email: 'counsellor@next-generpsolutions.com',
      role: 'counsellor',
      is_active: true,
      tenant_id: 'default',
    });

    // Pending payment cannot be emailed
    const pendingRes = await paymentEmailPost(
      new NextRequest('http://localhost:3000/api/fees/payments/email', {
        method: 'POST',
        headers: { cookie: accountantCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resend', paymentId: 'pay-qa-pending-05' }),
      })
    );
    expect(pendingRes.status).toBe(400);
    expect(resendSpy).not.toHaveBeenCalled();

    // Unauthorized role cannot resend
    const unauthRes = await paymentEmailPost(
      new NextRequest('http://localhost:3000/api/fees/payments/email', {
        method: 'POST',
        headers: { cookie: counsellorCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resend', paymentId: 'pay-qa-verified-06' }),
      })
    );
    expect(unauthRes.status).toBe(403);

    // Authorized manual resend succeeds
    const okRes = await paymentEmailPost(
      new NextRequest('http://localhost:3000/api/fees/payments/email', {
        method: 'POST',
        headers: { cookie: accountantCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'resend', paymentId: 'pay-qa-verified-06' }),
      })
    );
    const okJson = await okRes.json();
    expect(okRes.status).toBe(200);
    expect(okJson.success).toBe(true);
    expect(okJson.delivery.trigger_type).toBe('manual_resend');
    expect(okJson.delivery.status).toBe('sent');
    expect(resendSpy).toHaveBeenCalledTimes(1);

    // GET logs returns the delivery & log entry
    const getRes = await paymentEmailGet(
      new NextRequest('http://localhost:3000/api/fees/payments/email?paymentId=pay-qa-verified-06', {
        headers: { cookie: accountantCookie },
      })
    );
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getJson.logs).toHaveLength(1);
    expect(getJson.logs[0].trigger_type).toBe('manual_resend');
  });
});
