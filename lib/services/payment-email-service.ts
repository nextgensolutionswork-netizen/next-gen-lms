import type { Receipt } from '@/types';
import { store } from './data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { generateReceiptPdfBuffer } from './pdf-service';
import { sendResendEmail, type EmailAttachment } from './notification-service';
import {
  OFFICIAL_INSTITUTE_NAME,
  formatInstituteBrandHeading,
  getInstitutePoweredByLine,
  resolveInstituteAddress,
  resolveReceiptTerms,
} from '@/lib/constants/branding';
import { isPaymentApproved } from '@/lib/utils/dashboard-metrics';
import { getPaymentCategoryLabel, getSapServerTypeLabel, isNonCourseAddonPayment } from '@/lib/utils/payment-categories';

export type PaymentEmailStatus = 'pending' | 'sent' | 'failed' | 'retrying' | 'skipped';
export type PaymentEmailTriggerType = 'auto' | 'manual_resend' | 'queue_retry';

export interface PaymentEmailDelivery {
  id: string;
  tenant_id: string;
  payment_id: string;
  receipt_id?: string | null;
  receipt_number?: string | null;
  student_id?: string | null;
  student_email?: string | null;
  institute_name?: string | null;
  status: PaymentEmailStatus;
  trigger_type: PaymentEmailTriggerType;
  idempotency_key?: string | null;
  provider: string;
  provider_message_id?: string | null;
  error_message?: string | null;
  attempt_count: number;
  max_attempts: number;
  next_retry_at?: string | null;
  last_attempt_at?: string | null;
  sent_at?: string | null;
  payload_snapshot?: Record<string, any> | null;
  triggered_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentEmailLog {
  id: string;
  delivery_id?: string | null;
  tenant_id: string;
  payment_id: string;
  receipt_id?: string | null;
  receipt_number?: string | null;
  student_email?: string | null;
  trigger_type: PaymentEmailTriggerType;
  attempt_number: number;
  status: 'sent' | 'failed' | 'skipped';
  provider: string;
  provider_message_id?: string | null;
  error_message?: string | null;
  triggered_by?: string | null;
  created_at: string;
}

export interface PaymentEmailContext {
  tenantId: string;
  paymentId: string;
  receiptId?: string;
  receiptNumber: string;
  studentId: string;
  studentUniqueId: string;
  studentName: string;
  studentEmail?: string;
  instituteName: string;
  courseName: string;
  paymentDate: string;
  paymentMode: string;
  amountReceived: number;
  totalCourseFee: number;
  totalAmountPaid: number;
  outstandingBalance: number;
  nextDueDate?: string | null;
  serverType?: string | null;
  serverValidityMonths?: number | null;
  serverStartDate?: string | null;
  serverExpiryDate?: string | null;
  receipt?: Receipt;
}

const MAX_EMAIL_ATTEMPTS = 5;
const RETRY_BACKOFF_MINUTES = [1, 5, 15, 60, 180];

function getInMemoryDeliveries(): PaymentEmailDelivery[] {
  const s = store as any;
  if (!Array.isArray(s.paymentEmailDeliveries)) s.paymentEmailDeliveries = [];
  return s.paymentEmailDeliveries;
}

function getInMemoryLogs(): PaymentEmailLog[] {
  const s = store as any;
  if (!Array.isArray(s.paymentEmailLogs)) s.paymentEmailLogs = [];
  return s.paymentEmailLogs;
}

export function formatINRCurrency(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatISTDate(value?: string | null): string {
  if (!value) return 'N/A';
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function formatISTDateTime(value?: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(parsed)} IST`;
}

export function resolveStudentInstituteBrand(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return OFFICIAL_INSTITUTE_NAME;
  if (/^myerp/i.test(trimmed)) return 'MyERP Hub';
  if (/^next\s*-?\s*gen$/i.test(trimmed)) return 'Next-Gen';
  if (/^(tecopad|techno\s*pad)$/i.test(trimmed)) return 'Techno Pad';
  return trimmed;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildPaymentConfirmationEmailContent(ctx: PaymentEmailContext): {
  subject: string;
  html: string;
  text: string;
} {
  const institute = resolveStudentInstituteBrand(ctx.instituteName);
  const instituteHeading = formatInstituteBrandHeading(institute);
  const poweredByLine = getInstitutePoweredByLine(institute);
  const amountStr = formatINRCurrency(ctx.amountReceived);
  const totalFeeStr = formatINRCurrency(ctx.totalCourseFee);
  const totalPaidStr = formatINRCurrency(ctx.totalAmountPaid);
  const balanceStr = formatINRCurrency(ctx.outstandingBalance);
  const paymentDateStr = formatISTDate(ctx.paymentDate);
  const nextDueStr = ctx.nextDueDate ? formatISTDate(ctx.nextDueDate) : null;

  const subject = `Payment Confirmed — Receipt ${ctx.receiptNumber} | ${institute}`;

  const detailRows: Array<[string, string]> = [
    ['Student Name', ctx.studentName],
    ['Student ID', ctx.studentUniqueId || ctx.studentId],
    ['Course', ctx.courseName],
    ['Receipt Number', ctx.receiptNumber],
    ['Payment Date', paymentDateStr],
    ['Payment Mode', ctx.paymentMode],
    ['Amount Received', amountStr],
    ...(ctx.serverType
      ? [
          ['Server Type', getSapServerTypeLabel(ctx.serverType)] as [string, string],
          ...(ctx.serverValidityMonths
            ? [['Server Validity', `${ctx.serverValidityMonths} month${ctx.serverValidityMonths > 1 ? 's' : ''}`] as [string, string]]
            : []),
          ...(ctx.serverStartDate ? [['Server Start Date', formatISTDate(ctx.serverStartDate)] as [string, string]] : []),
          ...(ctx.serverExpiryDate ? [['Server Expiry Date', formatISTDate(ctx.serverExpiryDate)] as [string, string]] : []),
        ]
      : []),
    ['Total Course Fee', totalFeeStr],
    ['Total Amount Paid', totalPaidStr],
    ['Outstanding Balance', balanceStr],
    ...(nextDueStr ? [['Next Payment Due Date', nextDueStr] as [string, string]] : []),
  ];

  const textLines = [
    `Dear ${ctx.studentName},`,
    '',
    `Greetings from ${institute}!`,
    '',
    'We are pleased to confirm that your payment has been successfully verified and credited to your student account.',
    '',
    'Payment Details',
    ...detailRows.map(([label, val]) => `- ${label}: ${val}`),
    '',
    'Please find your official payment receipt attached to this email for your records.',
    '',
    'Thank you for your payment.',
    '',
    'Best Regards,',
    'Accounts & Finance Team',
    instituteHeading,
    ...(poweredByLine ? [poweredByLine] : []),
  ];

  const tableRowsHtml = detailRows
    .map(
      ([label, val]) => `
        <tr>
          <td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 13px;">${escapeHtml(label)}</td>
          <td style="padding: 8px 12px; border-bottom: 1px solid #e2e8f0; color: #0f172a; font-weight: 600; font-size: 13px; text-align: right;">${escapeHtml(val)}</td>
        </tr>`
    )
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 620px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #0A6ED1; padding: 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 0.4px;">${escapeHtml(instituteHeading)}</h1>
        ${poweredByLine ? `<p style="margin: 3px 0 0; font-size: 11px; color: #e0f2fe; font-weight: 600;">${escapeHtml(poweredByLine)}</p>` : ''}
        <p style="margin: 6px 0 0; font-size: 13px; opacity: 0.92;">Official Payment Confirmation &amp; Receipt</p>
      </div>
      <div style="padding: 24px; color: #1e293b; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Dear <strong>${escapeHtml(ctx.studentName)}</strong>,</p>
        <p>Greetings from <strong>${escapeHtml(institute)}</strong>!</p>
        <p style="color: #475569;">
          We are pleased to confirm that your payment has been successfully verified and credited to your student account.
        </p>
        <h3 style="margin: 20px 0 10px; font-size: 14px; color: #0f172a; text-transform: uppercase; letter-spacing: 0.4px;">Payment Details</h3>
        <table style="width: 100%; border-collapse: collapse; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">
          <tbody>
            ${tableRowsHtml}
          </tbody>
        </table>
        <p style="margin: 20px 0 8px; color: #334155;">
          Please find your official payment receipt attached to this email for your records.
        </p>
        <p style="margin: 0 0 20px; color: #334155;">Thank you for your payment.</p>
        <p style="margin: 0; color: #0f172a;">
          Best Regards,<br />
          <strong>Accounts &amp; Finance Team</strong><br />
          ${escapeHtml(institute)}
        </p>
      </div>
    </div>
  `;

  return { subject, html, text: textLines.join('\n') };
}

function normalizePaymentIdVariants(paymentId: string): string[] {
  const bare = paymentId.replace(/^(pay-|spr-)/, '');
  return Array.from(new Set([paymentId, bare, `pay-${bare}`, `spr-${bare}`]));
}

export async function resolvePaymentEmailContext(
  paymentInput: string | { id: string; fee_id?: string; student_id?: string; student_name?: string; receipt_number?: string; amount_paid?: number; payment_date?: string; payment_mode?: string; status?: string; verification_status?: string; next_due_date?: string | null; tenant_id?: string },
  tenantId = 'default'
): Promise<{ eligible: true; context: PaymentEmailContext } | { eligible: false; reason: string }> {
  const rawId = typeof paymentInput === 'string' ? paymentInput : paymentInput.id;
  const variants = normalizePaymentIdVariants(rawId);

  let payment: any =
    (store.studentPayments || []).find((p) => variants.includes(p.id)) ||
    (store.payments || []).find((p) => variants.includes(p.id)) ||
    (typeof paymentInput === 'object' ? paymentInput : undefined);

  let receipt: Receipt | undefined = (store.receipts || []).find(
    (r) =>
      variants.includes(r.payment_id) ||
      (payment?.receipt_number && r.receipt_number === payment.receipt_number)
  );

  let student: any = payment?.student_id
    ? (store.students || []).find((s) => s.id === payment.student_id || s.user_id === payment.student_id)
    : undefined;

  let admission: any =
    (store.admissions || []).find(
      (a) =>
        (student?.admission_id && a.id === student.admission_id) ||
        (payment?.admission_number && a.admission_number === payment.admission_number) ||
        (payment?.fee_id && a.id === payment.fee_id) ||
        (payment?.student_id && (a.student_id === payment.student_id || a.id === payment.student_id))
    );

  let feeAccount: any = (store.feeAccounts || []).find(
    (fa) =>
      (payment?.fee_id && fa.id === payment.fee_id) ||
      (student?.id && fa.student_id === student.id)
  );
  let studentFee: any = (store.studentFees || []).find(
    (f) =>
      (payment?.fee_id && f.id === payment.fee_id) ||
      (student?.id && f.student_id === student.id)
  );

  // Authoritative Supabase enrichment when live DB is enabled
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      if (!payment || !payment.student_id) {
        const { data: dbPay } = await db
          .from('payments')
          .select('*')
          .in('id', variants)
          .maybeSingle();
        if (dbPay) payment = { ...dbPay, ...payment };
      }

      if (!receipt) {
        const { data: dbReceipt } = await db
          .from('receipts')
          .select('*')
          .in('payment_id', variants)
          .maybeSingle();
        if (dbReceipt) receipt = dbReceipt as Receipt;
      }

      const targetStudentId = payment?.student_id || receipt?.student_id;
      if (targetStudentId) {
        const { data: dbStudent } = await db
          .from('students')
          .select('*')
          .eq('id', targetStudentId)
          .maybeSingle();
        if (dbStudent) student = { ...student, ...dbStudent };
      }

      if (student?.admission_id || payment?.admission_number) {
        const admQuery = student?.admission_id
          ? db.from('admissions').select('*').eq('id', student.admission_id).maybeSingle()
          : db.from('admissions').select('*').eq('admission_number', payment.admission_number).maybeSingle();
        const { data: dbAdm } = await admQuery;
        if (dbAdm) admission = { ...admission, ...dbAdm };
      }

      if (targetStudentId) {
        const { data: dbFeeAcc } = await db
          .from('student_fee_accounts')
          .select('*')
          .eq('student_id', targetStudentId)
          .maybeSingle();
        if (dbFeeAcc) feeAccount = { ...feeAccount, ...dbFeeAcc };
      }
    } catch (err) {
      console.warn('[PaymentEmailService] Authoritative DB enrichment warning:', err);
    }
  }

  if (!payment && !receipt) {
    return { eligible: false, reason: 'Payment record not found.' };
  }

  const receiptStatus = (receipt as any)?.receipt_status || (receipt?.status === 'Void' ? 'Void' : undefined);
  const approved = isPaymentApproved({
    status: payment?.status,
    verification_status: payment?.verification_status,
    receipt_status: receiptStatus,
  });

  if (!approved) {
    return { eligible: false, reason: 'Confirmation emails are only sent for verified/approved payments.' };
  }

  const studentId = student?.id || payment?.student_id || receipt?.student_id || '';
  const studentUniqueId =
    student?.student_unique_id ||
    admission?.student_unique_id ||
    payment?.student_unique_id ||
    studentId ||
    'N/A';

  const studentName =
    student?.full_name ||
    admission?.student_name ||
    receipt?.student_name ||
    payment?.student_name ||
    'Student';

  const studentEmail =
    student?.email?.trim() ||
    admission?.email?.trim() ||
    undefined;

  const rawInstitute =
    student?.institute_name ||
    admission?.institute_name ||
    (payment as any)?.institute_name ||
    receipt?.institute_name;

  const instituteName = resolveStudentInstituteBrand(rawInstitute);

  const isAddonPayment = isNonCourseAddonPayment(payment) || isNonCourseAddonPayment(receipt);
  const feeCategoryLabel = getPaymentCategoryLabel(
    payment?.payment_category || receipt?.payment_category,
    payment?.fee_category || receipt?.fee_category || studentFee?.fee_category
  );

  const courseName =
    receipt?.course_name ||
    (isAddonPayment
      ? `${studentFee?.course_name || admission?.course_name || 'Course'} — ${feeCategoryLabel}`
      : studentFee?.course_name ||
        admission?.course_name ||
        studentFee?.fee_category ||
        'Course Fee');

  const receiptNumber =
    receipt?.receipt_number ||
    payment?.receipt_number ||
    payment?.id ||
    rawId;

  const paymentDate =
    payment?.payment_date ||
    receipt?.payment_date ||
    new Date().toISOString().slice(0, 10);

  const paymentMode =
    payment?.payment_mode ||
    receipt?.payment_mode ||
    'Online';

  const amountReceived = Number(
    payment?.amount_paid ?? payment?.amount ?? receipt?.payment_amount ?? 0
  );

  // Calculate total course fee, total verified payments, and outstanding balance
  const totalCourseFee = Number(
    feeAccount?.net_payable ??
      studentFee?.net_payable ??
      studentFee?.total_fee ??
      admission?.net_payable ??
      (receipt ? (receipt.payment_amount || 0) + (receipt.remaining_balance || 0) : amountReceived)
  );

  const verifiedPaymentsForStudent = (store.studentPayments || []).filter(
    (p) =>
      p.student_id === studentId &&
      isPaymentApproved({ status: p.status, verification_status: p.verification_status }) &&
      !isNonCourseAddonPayment(p)
  );
  const sumVerifiedFromStore = verifiedPaymentsForStudent.reduce(
    (sum, p) => sum + Number(p.amount_paid || 0),
    0
  );

  const totalAmountPaid = Number(
    feeAccount?.total_paid ??
      studentFee?.paid_amount ??
      (sumVerifiedFromStore > 0 ? sumVerifiedFromStore : isAddonPayment ? 0 : amountReceived)
  );

  const outstandingBalance = Number(
    receipt?.remaining_balance ??
      feeAccount?.balance_due ??
      studentFee?.outstanding_amount ??
      Math.max(0, totalCourseFee - totalAmountPaid)
  );

  // Determine next due date if outstanding balance > 0
  let nextDueDate: string | null = payment?.next_due_date || null;
  if (!nextDueDate && outstandingBalance > 0) {
    const nextInst = (store.installments || [])
      .filter((i) => ((i as any).fee_id === payment?.fee_id || i.fee_account_id === payment?.fee_id || i.student_id === studentId) && i.status !== 'Paid')
      .sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''))[0];
    nextDueDate = nextInst?.due_date || null;
  }

  return {
    eligible: true,
    context: {
      tenantId: payment?.tenant_id || tenantId || 'default',
      paymentId: payment?.id || rawId,
      receiptId: receipt?.id,
      receiptNumber,
      studentId,
      studentUniqueId,
      studentName,
      studentEmail,
      instituteName,
      courseName,
      paymentDate,
      paymentMode,
      amountReceived,
      totalCourseFee,
      totalAmountPaid,
      outstandingBalance,
      nextDueDate,
      serverType: payment?.server_type || receipt?.server_type || null,
      serverValidityMonths: payment?.server_validity_months || receipt?.server_validity_months || null,
      serverStartDate: payment?.server_start_date || receipt?.server_start_date || null,
      serverExpiryDate: payment?.server_expiry_date || receipt?.server_expiry_date || null,
      receipt: receipt
        ? {
            ...receipt,
            institute_name: instituteName,
            institute_address: resolveInstituteAddress(receipt.institute_address || store.settings?.address),
            terms_and_conditions: resolveReceiptTerms(receipt.terms_and_conditions),
            payment_amount: receipt.payment_amount ?? amountReceived,
          }
        : undefined,
    },
  };
}

async function fetchExistingDelivery(
  paymentId: string,
  tenantId: string
): Promise<PaymentEmailDelivery | null> {
  if (isLiveSupabaseEnabled()) {
    try {
      const { data } = await createAdminClient()
        .from('payment_email_deliveries')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('payment_id', paymentId)
        .maybeSingle();
      if (data) return data as PaymentEmailDelivery;
    } catch (err) {
      console.warn('[PaymentEmailService] Failed to query delivery table:', err);
    }
  }
  return (
    getInMemoryDeliveries().find(
      (d) => d.tenant_id === tenantId && d.payment_id === paymentId
    ) || null
  );
}

async function saveDeliveryAndLog(
  delivery: PaymentEmailDelivery,
  logEntry: Omit<PaymentEmailLog, 'id' | 'delivery_id' | 'created_at'>
): Promise<PaymentEmailDelivery> {
  let savedDelivery = delivery;

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data: upserted, error } = await db
        .from('payment_email_deliveries')
        .upsert(
          {
            tenant_id: delivery.tenant_id,
            payment_id: delivery.payment_id,
            receipt_id: delivery.receipt_id || null,
            receipt_number: delivery.receipt_number || null,
            student_id: delivery.student_id || null,
            student_email: delivery.student_email || null,
            institute_name: delivery.institute_name || null,
            status: delivery.status,
            trigger_type: delivery.trigger_type,
            idempotency_key: delivery.idempotency_key || null,
            provider: delivery.provider,
            provider_message_id: delivery.provider_message_id || null,
            error_message: delivery.error_message || null,
            attempt_count: delivery.attempt_count,
            max_attempts: delivery.max_attempts,
            next_retry_at: delivery.next_retry_at || null,
            last_attempt_at: delivery.last_attempt_at || null,
            sent_at: delivery.sent_at || null,
            payload_snapshot: delivery.payload_snapshot || null,
            triggered_by: delivery.triggered_by || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'tenant_id,payment_id' }
        )
        .select('*')
        .single();

      if (!error && upserted) {
        savedDelivery = upserted as PaymentEmailDelivery;
        await db.from('payment_email_logs').insert({
          delivery_id: savedDelivery.id,
          tenant_id: logEntry.tenant_id,
          payment_id: logEntry.payment_id,
          receipt_id: logEntry.receipt_id || null,
          receipt_number: logEntry.receipt_number || null,
          student_email: logEntry.student_email || null,
          trigger_type: logEntry.trigger_type,
          attempt_number: logEntry.attempt_number,
          status: logEntry.status,
          provider: logEntry.provider,
          provider_message_id: logEntry.provider_message_id || null,
          error_message: logEntry.error_message || null,
          triggered_by: logEntry.triggered_by || null,
        });
      }
    } catch (err) {
      console.warn('[PaymentEmailService] Failed to persist delivery/log to Supabase:', err);
    }
  }

  // Keep in-memory mirror synchronized
  const memDeliveries = getInMemoryDeliveries();
  const idx = memDeliveries.findIndex(
    (d) => d.tenant_id === savedDelivery.tenant_id && d.payment_id === savedDelivery.payment_id
  );
  if (idx >= 0) memDeliveries[idx] = savedDelivery;
  else memDeliveries.unshift(savedDelivery);

  const memLogs = getInMemoryLogs();
  memLogs.unshift({
    id: `pel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    delivery_id: savedDelivery.id,
    created_at: new Date().toISOString(),
    ...logEntry,
  });

  return savedDelivery;
}

export async function enqueuePaymentConfirmationEmail(
  paymentInput: string | { id: string; fee_id?: string; student_id?: string; student_name?: string; receipt_number?: string; amount_paid?: number; payment_date?: string; payment_mode?: string; status?: string; verification_status?: string; next_due_date?: string | null; tenant_id?: string },
  options: {
    triggerType?: PaymentEmailTriggerType;
    triggeredBy?: string;
    tenantId?: string;
  } = {}
): Promise<PaymentEmailDelivery | null> {
  const triggerType = options.triggerType || 'auto';
  const paymentObj = typeof paymentInput === 'string' ? null : paymentInput;
  const paymentId = typeof paymentInput === 'string' ? paymentInput : paymentInput.id;
  const tenant = options.tenantId || paymentObj?.tenant_id || 'default';
  const autoIdempotencyKey = `auto_payment_email:${tenant}:${paymentId}`;

  const existing = await fetchExistingDelivery(paymentId, tenant);
  if (
    triggerType === 'auto' &&
    existing &&
    (existing.status === 'sent' || existing.idempotency_key === autoIdempotencyKey)
  ) {
    return existing;
  }

  const nowIso = new Date().toISOString();
  const delivery: PaymentEmailDelivery = {
    id: existing?.id || `ped-${paymentId}`,
    tenant_id: tenant,
    payment_id: paymentId,
    receipt_id: existing?.receipt_id || null,
    receipt_number: paymentObj?.receipt_number || existing?.receipt_number || null,
    student_id: paymentObj?.student_id || existing?.student_id || null,
    student_email: existing?.student_email || null,
    institute_name: existing?.institute_name || null,
    status: 'pending',
    trigger_type: triggerType,
    idempotency_key: triggerType === 'auto' ? autoIdempotencyKey : existing?.idempotency_key || null,
    provider: 'resend',
    provider_message_id: existing?.provider_message_id || null,
    error_message: null,
    attempt_count: existing?.attempt_count || 0,
    max_attempts: MAX_EMAIL_ATTEMPTS,
    next_retry_at: nowIso,
    last_attempt_at: existing?.last_attempt_at || null,
    sent_at: existing?.sent_at || null,
    payload_snapshot: {
      studentName: paymentObj?.student_name || null,
      receiptNumber: paymentObj?.receipt_number || null,
      amountReceived: paymentObj?.amount_paid ?? null,
    },
    triggered_by: options.triggeredBy || null,
    created_at: existing?.created_at || nowIso,
    updated_at: nowIso,
  };

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data, error } = await db
        .from('payment_email_deliveries')
        .upsert(delivery, { onConflict: 'tenant_id,payment_id' })
        .select('*')
        .maybeSingle();
      if (!error && data) {
        return data as PaymentEmailDelivery;
      }
    } catch (err) {
      console.warn('[PaymentEmailService] enqueuePaymentConfirmationEmail warning:', err);
    }
  }

  const deliveries = getInMemoryDeliveries();
  const idx = deliveries.findIndex((d) => d.tenant_id === tenant && d.payment_id === paymentId);
  if (idx >= 0) deliveries[idx] = delivery;
  else deliveries.unshift(delivery);
  return delivery;
}

export async function dispatchPaymentConfirmationEmail(
  paymentInput: string | { id: string; fee_id?: string; student_id?: string; student_name?: string; receipt_number?: string; amount_paid?: number; payment_date?: string; payment_mode?: string; status?: string; verification_status?: string; next_due_date?: string | null; tenant_id?: string },
  options: {
    triggerType?: PaymentEmailTriggerType;
    triggeredBy?: string;
    tenantId?: string;
  } = {}
): Promise<{
  success: boolean;
  alreadySent?: boolean;
  skipped?: string;
  error?: string;
  delivery?: PaymentEmailDelivery;
}> {
  const triggerType = options.triggerType || 'auto';
  const resolved = await resolvePaymentEmailContext(paymentInput, options.tenantId);

  if (!resolved.eligible) {
    return { success: false, skipped: resolved.reason };
  }

  const ctx = resolved.context;
  const autoIdempotencyKey = `auto_payment_email:${ctx.tenantId}:${ctx.paymentId}`;
  const existing = await fetchExistingDelivery(ctx.paymentId, ctx.tenantId);

  // Payment-level idempotency for automatic triggers (only short-circuit once actually sent)
  if (
    triggerType === 'auto' &&
    existing &&
    existing.status === 'sent'
  ) {
    return {
      success: true,
      alreadySent: true,
      delivery: existing,
    };
  }

  const nowIso = new Date().toISOString();
  const nextAttemptNumber = (existing?.attempt_count || 0) + 1;

  if (!ctx.studentEmail) {
    const skippedDelivery = await saveDeliveryAndLog(
      {
        id: existing?.id || `ped-${ctx.paymentId}`,
        tenant_id: ctx.tenantId,
        payment_id: ctx.paymentId,
        receipt_id: ctx.receiptId || null,
        receipt_number: ctx.receiptNumber,
        student_id: ctx.studentId,
        student_email: null,
        institute_name: ctx.instituteName,
        status: 'skipped',
        trigger_type: triggerType,
        idempotency_key: triggerType === 'auto' ? autoIdempotencyKey : existing?.idempotency_key || null,
        provider: 'resend',
        provider_message_id: existing?.provider_message_id || null,
        error_message: 'Student email address is not registered.',
        attempt_count: nextAttemptNumber,
        max_attempts: MAX_EMAIL_ATTEMPTS,
        next_retry_at: null,
        last_attempt_at: nowIso,
        sent_at: existing?.sent_at || null,
        payload_snapshot: {
          studentName: ctx.studentName,
          receiptNumber: ctx.receiptNumber,
          amountReceived: ctx.amountReceived,
          instituteName: ctx.instituteName,
        },
        triggered_by: options.triggeredBy || null,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      },
      {
        tenant_id: ctx.tenantId,
        payment_id: ctx.paymentId,
        receipt_id: ctx.receiptId || null,
        receipt_number: ctx.receiptNumber,
        student_email: null,
        trigger_type: triggerType,
        attempt_number: nextAttemptNumber,
        status: 'skipped',
        provider: 'resend',
        provider_message_id: null,
        error_message: 'Student email address is not registered.',
        triggered_by: options.triggeredBy || null,
      }
    );

    return {
      success: false,
      skipped: 'missing_student_email',
      error: 'Student email address is not registered.',
      delivery: skippedDelivery,
    };
  }

  // Generate PDF receipt attachment
  let attachments: EmailAttachment[] | undefined;
  let pdfError: string | undefined;
  if (ctx.receipt) {
    try {
      const pdfBuffer = await generateReceiptPdfBuffer(ctx.receipt);
      attachments = [
        {
          filename: `receipt-${ctx.receiptNumber}.pdf`,
          content: pdfBuffer.toString('base64'),
          contentType: 'application/pdf',
        },
      ];
    } catch (err: any) {
      pdfError = err?.message || 'PDF generation failed';
      console.warn('[PaymentEmailService] Receipt PDF generation warning:', pdfError);
    }
  }

  const { subject, html, text } = buildPaymentConfirmationEmailContent(ctx);
  const sendResult = await sendResendEmail({
    to: ctx.studentEmail,
    subject,
    html,
    text,
    attachments,
  });

  if (sendResult.success) {
    const sentDelivery = await saveDeliveryAndLog(
      {
        id: existing?.id || `ped-${ctx.paymentId}`,
        tenant_id: ctx.tenantId,
        payment_id: ctx.paymentId,
        receipt_id: ctx.receiptId || null,
        receipt_number: ctx.receiptNumber,
        student_id: ctx.studentId,
        student_email: ctx.studentEmail,
        institute_name: ctx.instituteName,
        status: 'sent',
        trigger_type: triggerType,
        idempotency_key: triggerType === 'auto' ? autoIdempotencyKey : existing?.idempotency_key || null,
        provider: 'resend',
        provider_message_id: sendResult.id || null,
        error_message: pdfError ? `Sent without PDF attachment: ${pdfError}` : null,
        attempt_count: nextAttemptNumber,
        max_attempts: MAX_EMAIL_ATTEMPTS,
        next_retry_at: null,
        last_attempt_at: nowIso,
        sent_at: nowIso,
        payload_snapshot: {
          studentName: ctx.studentName,
          receiptNumber: ctx.receiptNumber,
          amountReceived: ctx.amountReceived,
          instituteName: ctx.instituteName,
        },
        triggered_by: options.triggeredBy || null,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      },
      {
        tenant_id: ctx.tenantId,
        payment_id: ctx.paymentId,
        receipt_id: ctx.receiptId || null,
        receipt_number: ctx.receiptNumber,
        student_email: ctx.studentEmail,
        trigger_type: triggerType,
        attempt_number: nextAttemptNumber,
        status: 'sent',
        provider: 'resend',
        provider_message_id: sendResult.id || null,
        error_message: pdfError ? `Sent without PDF attachment: ${pdfError}` : null,
        triggered_by: options.triggeredBy || null,
      }
    );

    return { success: true, delivery: sentDelivery };
  }

  // Failed delivery -> enqueue for durable retry if attempts remain
  const canRetry = nextAttemptNumber < MAX_EMAIL_ATTEMPTS;
  const backoffMinutes = RETRY_BACKOFF_MINUTES[Math.min(nextAttemptNumber - 1, RETRY_BACKOFF_MINUTES.length - 1)];
  const nextRetryAt = canRetry
    ? new Date(Date.now() + backoffMinutes * 60 * 1000).toISOString()
    : null;

  const failedDelivery = await saveDeliveryAndLog(
    {
      id: existing?.id || `ped-${ctx.paymentId}`,
      tenant_id: ctx.tenantId,
      payment_id: ctx.paymentId,
      receipt_id: ctx.receiptId || null,
      receipt_number: ctx.receiptNumber,
      student_id: ctx.studentId,
      student_email: ctx.studentEmail,
      institute_name: ctx.instituteName,
      status: canRetry ? 'retrying' : 'failed',
      trigger_type: triggerType,
      idempotency_key: triggerType === 'auto' ? autoIdempotencyKey : existing?.idempotency_key || null,
      provider: 'resend',
      provider_message_id: null,
      error_message: sendResult.error || 'Email delivery failed.',
      attempt_count: nextAttemptNumber,
      max_attempts: MAX_EMAIL_ATTEMPTS,
      next_retry_at: nextRetryAt,
      last_attempt_at: nowIso,
      sent_at: existing?.sent_at || null,
      payload_snapshot: {
        studentName: ctx.studentName,
        receiptNumber: ctx.receiptNumber,
        amountReceived: ctx.amountReceived,
        instituteName: ctx.instituteName,
      },
      triggered_by: options.triggeredBy || null,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    },
    {
      tenant_id: ctx.tenantId,
      payment_id: ctx.paymentId,
      receipt_id: ctx.receiptId || null,
      receipt_number: ctx.receiptNumber,
      student_email: ctx.studentEmail,
      trigger_type: triggerType,
      attempt_number: nextAttemptNumber,
      status: 'failed',
      provider: 'resend',
      provider_message_id: null,
      error_message: sendResult.error || 'Email delivery failed.',
      triggered_by: options.triggeredBy || null,
    }
  );

  return {
    success: false,
    error: sendResult.error || 'Email delivery failed.',
    delivery: failedDelivery,
  };
}

export async function listPaymentEmailDeliveries(tenantId = 'default'): Promise<PaymentEmailDelivery[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      const { data, error } = await createAdminClient()
        .from('payment_email_deliveries')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('updated_at', { ascending: false });
      if (!error && data) return data as unknown as PaymentEmailDelivery[];
    } catch (err) {
      console.warn('[PaymentEmailService] listPaymentEmailDeliveries warning:', err);
    }
  }
  return getInMemoryDeliveries().filter((d) => d.tenant_id === tenantId);
}

export async function listPaymentEmailDeliveriesForPaymentIds(
  tenantId = 'default',
  paymentIds: string[]
): Promise<PaymentEmailDelivery[]> {
  const uniqueIds = Array.from(new Set(paymentIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  if (isLiveSupabaseEnabled()) {
    try {
      const { data, error } = await createAdminClient()
        .from('payment_email_deliveries')
        .select('id, tenant_id, payment_id, receipt_id, receipt_number, recipient_email, status, attempts, last_attempt_at, sent_at, error_message, updated_at')
        .eq('tenant_id', tenantId)
        .in('payment_id', uniqueIds)
        .order('updated_at', { ascending: false });
      if (!error && data) return data as unknown as PaymentEmailDelivery[];
    } catch (err) {
      console.warn('[PaymentEmailService] listPaymentEmailDeliveriesForPaymentIds warning:', err);
    }
  }
  const idSet = new Set(uniqueIds);
  return getInMemoryDeliveries().filter((d) => d.tenant_id === tenantId && idSet.has(d.payment_id));
}

export async function listPaymentEmailLogs(
  tenantId = 'default',
  paymentId?: string
): Promise<PaymentEmailLog[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      let query = createAdminClient()
        .from('payment_email_logs')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (paymentId) query = query.eq('payment_id', paymentId);
      const { data, error } = await query;
      if (!error && data) return data as PaymentEmailLog[];
    } catch (err) {
      console.warn('[PaymentEmailService] listPaymentEmailLogs warning:', err);
    }
  }
  return getInMemoryLogs().filter(
    (l) => l.tenant_id === tenantId && (!paymentId || l.payment_id === paymentId)
  );
}

export async function processPaymentEmailRetryQueue(
  tenantId = 'default',
  limit = 10
): Promise<{ processed: number; sent: number; failed: number }> {
  const nowIso = new Date().toISOString();
  let dueItems: PaymentEmailDelivery[] = [];

  if (isLiveSupabaseEnabled()) {
    try {
      const { data } = await createAdminClient()
        .from('payment_email_deliveries')
        .select('*')
        .eq('tenant_id', tenantId)
        .in('status', ['pending', 'retrying'])
        .lte('next_retry_at', nowIso)
        .order('next_retry_at', { ascending: true })
        .limit(limit);
      dueItems = (data || []) as PaymentEmailDelivery[];
    } catch (err) {
      console.warn('[PaymentEmailService] processPaymentEmailRetryQueue query warning:', err);
    }
  } else {
    dueItems = getInMemoryDeliveries()
      .filter(
        (d) =>
          d.tenant_id === tenantId &&
          (d.status === 'pending' || d.status === 'retrying') &&
          d.attempt_count < d.max_attempts &&
          (!d.next_retry_at || d.next_retry_at <= nowIso)
      )
      .slice(0, limit);
  }

  let sent = 0;
  let failed = 0;
  for (const item of dueItems) {
    if (item.attempt_count >= item.max_attempts) continue;
    const res = await dispatchPaymentConfirmationEmail(item.payment_id, {
      triggerType: 'queue_retry',
      triggeredBy: 'system_retry_queue',
      tenantId,
    });
    if (res.success) sent += 1;
    else failed += 1;
  }

  return { processed: dueItems.length, sent, failed };
}
