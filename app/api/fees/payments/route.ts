import {
  isValidPaymentReference,
  normalizePaymentFields,
  PAYMENT_REFERENCE_ERROR,
  requiresTransactionReference,
} from '@/lib/services/payment-entry-rules';
import { PaymentVerificationError } from '@/lib/services/manual-payment-verification';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction, paymentTransactionDelta } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import {
  normalizePaymentsStatusFilter,
  queryPaymentsPaginated,
  type PaymentsSortDir,
  type PaymentsSortField,
} from '@/lib/services/payments-query-service';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { store } from '@/lib/services/data-store';
import { assertSameTenant } from '@/lib/auth/tenant';
import { isPaymentPending } from '@/lib/utils/dashboard-metrics';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import { idempotencyService, IdempotencyConflictError } from '@/lib/services/idempotency-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import {
  dispatchPaymentConfirmationEmail,
  enqueuePaymentConfirmationEmail,
  listPaymentEmailDeliveries,
} from '@/lib/services/payment-email-service';
import { resolveAuthoritativeServerFeeAmount } from '@/lib/services/sap-pricing-service';
import {
  approveExternalSapServerPayment,
  rejectExternalSapServerPayment,
} from '@/lib/services/external-sap-server-service';
import {
  addCalendarMonthsYmd,
  getSapServerTypeLabel,
  normalizePaymentCategory,
  SAP_SERVER_VALIDITY_OPTIONS,
} from '@/lib/utils/payment-categories';

function scheduleAfterResponse(task: () => Promise<void>): void {
  try {
    after(task);
  } catch {
    void Promise.resolve().then(task);
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const details = z.object({
  amount_paid: z.number().finite().positive(),
  charges: z.number().finite().nonnegative().optional(),
  payment_mode: z.enum(['Cash', 'UPI', 'Card', 'Other', 'Payment Gateway', 'Credit Card', 'Debit Card', 'Net Banking', 'Bank Transfer', 'Cheque']),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'Invalid payment date'),
  next_due_date: z.string().trim().max(40).nullable().optional(),
  transaction_reference: z.string().trim().max(200).nullable().optional(),
  bank_upi_reference: z.string().trim().max(200).optional(),
  payment_proof_url: z.string().max(4096).refine((v) => !v || v.startsWith('/api/fees/proof?path=') || /^https:\/\//i.test(v), 'Attach valid payment proof').optional(),
  notes: z.string().max(2000).optional(),
  installment_id: z.string().trim().max(200).optional(),
  our_bank_profile_id: z.string().trim().max(200).optional(),
  our_bank_name: z.string().trim().max(200).optional(),
  our_bank_account_name: z.string().trim().max(200).optional(),
  our_bank_account_id: z.string().trim().max(200).optional(),
  our_upi_details: z.string().trim().max(200).optional(),
  payment_category: z.enum(['COURSE_FEE', 'SERVER_FEE', 'REJOINING_FEE']).optional(),
  fee_category: z.string().trim().max(100).optional(),
  server_type: z.enum(['SAP_ECC', 'SAP_S4HANA']).optional(),
  server_validity_months: z
    .number()
    .int()
    .refine(
      (v) => (SAP_SERVER_VALIDITY_OPTIONS as readonly number[]).includes(v),
      'Server validity must be 1, 3, 6, or 12 months.'
    )
    .optional(),
  server_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  server_expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('record'), lean: z.boolean().optional(), input: details.extend({ fee_id: z.string().min(1), student_id: z.string().optional(), enrollment_id: z.string().optional(), idempotency_key: z.string().min(1).max(200) }) }),
  z.object({ action: z.literal('update'), lean: z.boolean().optional(), idempotency_key: z.string().min(1).max(200).optional(), paymentId: z.string(), input: details }),
  z.object({
    action: z.literal('approve'),
    lean: z.boolean().optional(),
    paymentId: z.string(),
    idempotency_key: z.string().min(1).max(200).optional(),
    notes: z.string().max(2000).optional(),
    verification: z.object({
      reference: z.string().max(200).optional(),
      amount: z.string().max(100),
      payment_date: z.string().max(40),
      receiving_bank_profile_id: z.string().max(200).optional(),
      bank_account_discrepancy_reason: z.string().max(2000).optional(),
    }).optional(),
  }),
  z.object({ action: z.literal('reject'), lean: z.boolean().optional(), paymentId: z.string(), reason: z.string().trim().min(1).max(2000), idempotency_key: z.string().min(1).max(200).optional() }),
  z.object({ action: z.literal('void_receipt'), lean: z.boolean().optional(), receiptId: z.string().min(1), reason: z.string().trim().min(1).max(2000), amount: z.number().finite().positive().optional() }),
]);

function failure(error: unknown) {
  if (error instanceof z.ZodError) {
    const fieldErrors: Record<string, string> = {};
    const labelMap: Record<string, string> = {
      reference: 'UTR Number',
      amount: 'Amount',
      payment_date: 'Payment Date',
      receiving_bank_profile_id: 'Receiving Bank Account',
      bank_account_discrepancy_reason: 'Bank Account Discrepancy Reason',
    };
    for (const issue of error.issues) {
      const leafKey = String(issue.path[issue.path.length - 1] || 'general');
      const label = labelMap[leafKey];
      if (label && issue.code === 'invalid_type') {
        fieldErrors[leafKey] = `${label} is required.`;
      } else if (label) {
        fieldErrors[leafKey] = `${label}: ${issue.message}`;
      } else {
        fieldErrors[leafKey] = issue.message;
      }
    }
    const summary = Object.values(fieldErrors).join(' ') || 'Invalid payment request details.';
    return NextResponse.json({ success: false, error: summary, fieldErrors }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : 'Payment operation failed.';
  const status = error instanceof IdempotencyConflictError
    ? 409
    : message.startsWith('Unauthorized')
      ? 401
      : /Forbidden|Access denied|Separation of duties/.test(message)
        ? 403
        : message.startsWith('Conflict')
          ? 409
          : message.startsWith('Database failure') || message.startsWith('Payment database unavailable')
            ? 500
            : 400;
  return NextResponse.json({ success: false, error: message, ...(error instanceof PaymentVerificationError ? { fieldErrors: error.fieldErrors } : {}) }, { status });
}

function parseOptionalInt(val: string | null): number | undefined {
  if (!val || !val.trim()) return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? Math.floor(num) : undefined;
}

function parsePaymentsSortBy(val: string | null): PaymentsSortField {
  if (val === 'created_at' || val === 'status' || val === 'payment_date') return val;
  if (val === 'amount' || val === 'amount_paid') return 'amount';
  return 'payment_date';
}

function parsePaymentsSortDir(val: string | null): PaymentsSortDir {
  return val === 'asc' ? 'asc' : 'desc';
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['student', 'counsellor', 'accountant', 'admin', 'super_admin', 'onboarding_team'].includes(actor.role)) {
      throw new Error('Forbidden: Payment access required.');
    }

    const sp = request.nextUrl.searchParams;
    const rawPageSize = parseOptionalInt(sp.get('pageSize') ?? sp.get('limit'));
    const rawPage = parseOptionalInt(sp.get('page'));
    const rawOffset = parseOptionalInt(sp.get('offset'));
    const derivedPage =
      rawPage ??
      (rawOffset !== undefined && rawPageSize && rawPageSize > 0
        ? Math.floor(Math.max(0, rawOffset) / rawPageSize) + 1
        : 1);

    const paymentId = sp.get('paymentId') || sp.get('payment_id') || sp.get('id') || undefined;
    const includeDetails =
      sp.get('includeDetails') === 'true' ||
      sp.get('includeDetails') === '1' ||
      Boolean(paymentId);

    const result = await queryPaymentsPaginated(actor, {
      page: derivedPage,
      pageSize: rawPageSize,
      search: sp.get('search') ?? sp.get('q') ?? undefined,
      studentId: sp.get('student_id') ?? sp.get('studentId') ?? undefined,
      feeId: sp.get('fee_id') ?? sp.get('feeId') ?? sp.get('fee_account_id') ?? undefined,
      paymentId,
      status: sp.get('status') ? normalizePaymentsStatusFilter(sp.get('status')) : 'All',
      paymentMode: sp.get('payment_mode') ?? sp.get('paymentMode') ?? undefined,
      paymentCategory: sp.get('payment_category') ?? sp.get('paymentCategory') ?? undefined,
      instituteId: sp.get('institute_id') ?? sp.get('instituteId') ?? undefined,
      dateFrom: sp.get('dateFrom') ?? undefined,
      dateTo: sp.get('dateTo') ?? undefined,
      sortBy: parsePaymentsSortBy(sp.get('sortBy')),
      sortDir: parsePaymentsSortDir(sp.get('sortDir')),
      includeDetails,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['counsellor', 'accountant', 'admin', 'super_admin'].includes(actor.role)) throw new Error('Forbidden: Payment staff access required.');
    const raw = await request.json();
    if (raw?.input) raw.input = normalizePaymentFields(raw.input);
    const body = command.parse(raw);
    const targetTenant = actor.tenant_id || 'default';

    if (
      'input' in body &&
      normalizePaymentCategory(body.input.payment_category || body.input.fee_category) === 'SERVER_FEE'
    ) {
      if (body.input.server_type !== 'SAP_ECC' && body.input.server_type !== 'SAP_S4HANA') {
        throw new Error('Server Type (SAP ECC or SAP S/4HANA) is required for Server Fee payments.');
      }
      if (!body.input.server_validity_months) {
        throw new Error('Server validity duration is required for Server Fee payments.');
      }
      if (!body.input.server_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(body.input.server_start_date)) {
        throw new Error('Valid Server Start Date (YYYY-MM-DD) is required for Server Fee payments.');
      }
      const expectedServerAmount = await resolveAuthoritativeServerFeeAmount(
        targetTenant,
        body.input.server_type,
        body.input.server_validity_months
      );
      if (Math.abs(body.input.amount_paid - expectedServerAmount) > 0.01) {
        throw new Error(
          `Invalid Server Fee amount: ${getSapServerTypeLabel(body.input.server_type)} for ${body.input.server_validity_months} month${body.input.server_validity_months > 1 ? 's' : ''} must be ₹${expectedServerAmount.toLocaleString('en-IN')}.`
        );
      }
      body.input.server_expiry_date = addCalendarMonthsYmd(
        body.input.server_start_date,
        body.input.server_validity_months
      );
    }

    let acquiredIdemp: { key: string; actorId: string; tenant: string; scope: string } | null = null;
    if (body.action === 'record') {
      const idemp = await idempotencyService.acquireAsync(body.input.idempotency_key, actor.id, targetTenant, body.input, 'payment_record');
      if (idemp.isExisting && idemp.result) {
        return NextResponse.json(idemp.result);
      }
      acquiredIdemp = { key: body.input.idempotency_key, actorId: actor.id, tenant: targetTenant, scope: 'payment_record' };
    } else if ((body.action === 'approve' || body.action === 'reject' || body.action === 'update') && body.idempotency_key) {
      const scope = body.action === 'approve' ? 'payment_approve' : body.action === 'update' ? 'payment_update' : 'payment_reject';
      const idemp = await idempotencyService.acquireAsync(body.idempotency_key, actor.id, targetTenant, body, scope);
      if (idemp.isExisting && idemp.result) {
        return NextResponse.json(idemp.result);
      }
      acquiredIdemp = { key: body.idempotency_key, actorId: actor.id, tenant: targetTenant, scope };
    }

    if ((body.action === 'approve' || body.action === 'reject') && body.paymentId.startsWith('ext-pay-')) {
      if (!['accountant', 'admin', 'super_admin'].includes(actor.role)) {
        return NextResponse.json(
          { error: 'Forbidden: Only Accounts or Administrators can approve or reject payments.' },
          { status: 403 }
        );
      }
      const payment =
        body.action === 'approve'
          ? await approveExternalSapServerPayment(body.paymentId, actor, body.notes)
          : await rejectExternalSapServerPayment(body.paymentId, actor, body.reason);
      const responsePayload = {
        payment,
        ...(body.lean ? { lean: true } : {}),
      };
      if (acquiredIdemp) {
        await idempotencyService.completeAsync(
          acquiredIdemp.key,
          acquiredIdemp.actorId,
          acquiredIdemp.tenant,
          responsePayload,
          acquiredIdemp.scope
        );
      }
      emitSyncEvent('payments', body.action === 'approve' ? 'approved' : 'rejected', {
        entity_id: payment.id,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
      return NextResponse.json(responsePayload);
    }

    let result;
    const runWorkflowOperation = () => {
      if (body.action === 'void_receipt') {
        if (!['accountant', 'admin', 'super_admin'].includes(actor.role)) {
          throw new Error('Forbidden: Only Accounts or Administrators can void receipts.');
        }
        const receipt = (store.receipts || []).find((r) => r.id === body.receiptId || r.receipt_number === body.receiptId);
        if (!receipt) throw new Error('Receipt not found.');
        assertSameTenant(actor, receipt);
        const voidRes = feeWorkflowService.voidReceipt(receipt.id, actor.id, body.reason, body.amount);
        return { result: voidRes, snapshot: visibleWorkflowSnapshot(actor) };
      }
      if (body.action === 'record') {
        const studentFee = store.studentFees.find((f) => f.id === body.input.fee_id);
        if (!studentFee) throw new Error('Fee account not found.');
        assertSameTenant(actor, studentFee);
        if (body.input.our_bank_profile_id) {
          const validAccounts = getAuthorizedBankAccounts(actor.role, { includePending: false });
          const matchedAcc = validAccounts.find((a) => a.id === body.input.our_bank_profile_id);
          if (!matchedAcc) {
            throw new Error('The selected receiving bank account is invalid or unavailable. Please select a valid account.');
          }
          if ((matchedAcc as any).tenant_id && (matchedAcc as any).tenant_id !== targetTenant && targetTenant !== 'default') {
            throw new Error('Forbidden: Cross-tenant receiving bank account is not permitted.');
          }
        }
      } else {
        const existing = store.studentPayments.find(
          (p) => p.id === body.paymentId || p.id === body.paymentId.replace(/^pay-/, '') || `pay-${p.id}` === body.paymentId
        );
        if (!existing) throw new Error('Payment not found.');
        assertSameTenant(actor, existing);
        const legacyPayment = (store.payments || []).find(
          (p) => p.id === body.paymentId || p.id === `pay-${existing.id}` || p.id === existing.id
        );
        const linkedReceipt = (store.receipts || []).find(
          (r) =>
            r.payment_id === existing.id ||
            r.payment_id === `pay-${existing.id}` ||
            (existing.receipt_number && r.receipt_number === existing.receipt_number)
        );

        if (body.action === 'approve' || body.action === 'reject') {
          if (!['accountant', 'admin', 'super_admin'].includes(actor.role)) {
            throw new Error('Forbidden: Only Accounts or Administrators can approve or reject payments.');
          }
          if (existing.recorded_by === actor.id || (existing as any).collected_by === actor.id || legacyPayment?.collected_by === actor.id) {
            throw new Error(
              body.action === 'approve'
                ? 'Separation of duties violation: Payment recorder cannot verify their own payment entry.'
                : 'Separation of duties violation: Submitter cannot reject their own payment.'
            );
          }
          const receiptStatus = (linkedReceipt as any)?.receipt_status || (linkedReceipt?.status === 'Void' ? 'Void' : undefined);
          const pendingCheck = isPaymentPending({
            status: existing.status,
            verification_status: existing.verification_status,
            receipt_status: receiptStatus,
          }) && (!legacyPayment || isPaymentPending({ status: legacyPayment.status, receipt_status: receiptStatus }));

          if (!pendingCheck) {
            throw new Error(
              body.action === 'approve'
                ? 'Only a payment pending approval can be approved; it may already be verified or rejected.'
                : 'Cannot reject an already verified payment. Please process a refund or adjustment note.'
            );
          }
        }
      }
      if ('input' in body && requiresTransactionReference(body.input.payment_mode) && !isValidPaymentReference(body.input.transaction_reference)) {
        throw new Error(PAYMENT_REFERENCE_ERROR);
      }
      const payment = body.action === 'record' ? feeWorkflowService.recordPayment(body.input, actor.id, actor.role)
        : body.action === 'update' ? feeWorkflowService.updatePayment(body.paymentId, body.input, actor.id, actor.role)
        : body.action === 'approve' ? feeWorkflowService.verifyPayment(body.paymentId, actor.id, body.notes, body.verification)
        : feeWorkflowService.rejectPayment(body.paymentId, actor.id, body.reason);
      if (body.lean) {
        const affectedFee = (store.studentFees || []).find((f) => f.id === payment.fee_id) || null;
        const affectedReceipt =
          (store.receipts || []).find(
            (r) =>
              r.payment_id === payment.id ||
              r.payment_id === `pay-${payment.id}` ||
              (payment.receipt_number && r.receipt_number === payment.receipt_number)
          ) || null;
        const affectedStudent = (store.students || []).find((s) => s.id === payment.student_id) || null;
        return {
          payment,
          affected: {
            studentFee: affectedFee,
            receipt: affectedReceipt,
            student: affectedStudent,
          },
        };
      }
      return { payment, snapshot: visibleWorkflowSnapshot(actor) };
    };

    try {
      result =
        body.action === 'update' || body.action === 'approve'
          ? await paymentTransactionDelta(actor, body.paymentId, runWorkflowOperation)
          : await paymentTransaction(actor, runWorkflowOperation);
    } catch (txErr) {
      if (acquiredIdemp) {
        await idempotencyService.failAsync(acquiredIdemp.key, acquiredIdemp.actorId, acquiredIdemp.tenant, acquiredIdemp.scope);
      }
      throw txErr;
    }

    const responsePayload = { success: true, ...result };
    if (body.action === 'record') {
      await idempotencyService.completeAsync(body.input.idempotency_key, actor.id, targetTenant, responsePayload, 'payment_record');
      emitSyncEvent('payments', 'recorded', {
        entity_id: result.payment?.id,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
    } else if (body.action === 'update') {
      if (body.idempotency_key) {
        await idempotencyService.completeAsync(body.idempotency_key, actor.id, targetTenant, responsePayload, 'payment_update');
      }
      emitSyncEvent('payments', 'updated', {
        entity_id: result.payment?.id || body.paymentId,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
    } else if (body.action === 'approve') {
      if (body.idempotency_key) {
        await idempotencyService.completeAsync(body.idempotency_key, actor.id, targetTenant, responsePayload, 'payment_approve');
      }
      emitSyncEvent('payments', 'approved', {
        entity_id: body.paymentId,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
      emitSyncEvent('receipts', 'issued', {
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
      if (result.payment?.payment_category === 'SERVER_FEE' && result.payment?.sap_allocation_id && isLiveSupabaseEnabled()) {
        try {
          const alloc = (store.sapAllocations || []).find((a) => a.id === result.payment.sap_allocation_id);
          if (alloc) {
            const adminDb = createAdminClient();
            await adminDb.from('sap_server_allocations').upsert({
              id: alloc.id,
              student_id: alloc.student_id,
              student_name: alloc.student_name,
              admission_number: alloc.admission_number,
              course_id: alloc.course_id || null,
              course_name: alloc.course_name,
              system_id: alloc.system_id,
              system_name: alloc.system_name,
              server_host: alloc.server_host,
              sid: alloc.sid,
              instance_number: alloc.instance_number,
              client_number: alloc.client_number,
              sap_user_id: alloc.sap_user_id,
              sap_password: alloc.sap_password,
              tenant_id: alloc.tenant_id || 'default',
              institute_id: alloc.institute_id || null,
              institute_name: alloc.institute_name || null,
              enrollment_id: alloc.enrollment_id || null,
              server_type: alloc.server_type || null,
              is_complimentary: alloc.is_complimentary ?? false,
              entitlement_amount: alloc.entitlement_amount ?? 0,
              entitlement_months: alloc.entitlement_months ?? null,
              entitlement_key: alloc.entitlement_key || null,
              complimentary_consumed: alloc.complimentary_consumed ?? false,
              activated_at: alloc.activated_at || null,
              applied_payment_ids: alloc.applied_payment_ids || [],
              provisioning_status: alloc.provisioning_status || 'pending',
              sap_provisioned_at: alloc.sap_provisioned_at || null,
              provisioning_reference: alloc.provisioning_reference || null,
              valid_from: alloc.valid_from || null,
              valid_to: alloc.valid_to || null,
              status: alloc.status,
              allocated_by: alloc.allocated_by,
              created_at: alloc.created_at,
              updated_at: alloc.updated_at,
            });
          }
        } catch (sapErr) {
          console.warn('[Payments API] Failed to persist SAP allocation to Supabase:', sapErr);
        }
      }
      // Enqueue durable email & PDF job synchronously, then render PDF + send email after response
      const paymentForEmail = result.payment || body.paymentId;
      try {
        const queuedDelivery = await enqueuePaymentConfirmationEmail(paymentForEmail, {
          triggerType: 'auto',
          triggeredBy: actor.id,
          tenantId: targetTenant,
        });
        if (queuedDelivery) {
          (responsePayload as any).emailDelivery = queuedDelivery;
        }
        if (!queuedDelivery || queuedDelivery.status !== 'sent') {
          scheduleAfterResponse(async () => {
            try {
              await dispatchPaymentConfirmationEmail(paymentForEmail, {
                triggerType: 'auto',
                triggeredBy: actor.id,
                tenantId: targetTenant,
              });
            } catch (bgErr) {
              console.warn('[FeesPaymentsAPI] Background payment confirmation email dispatch failed:', bgErr);
            }
          });
        }
      } catch (queueErr: any) {
        console.warn('[FeesPaymentsAPI] Failed to enqueue payment confirmation email:', queueErr);
        (responsePayload as any).emailDelivery = {
          payment_id: result.payment?.id,
          status: 'pending',
          error_message: queueErr?.message || 'Queued for retry',
        };
      }
    } else if (body.action === 'reject') {
      if (body.idempotency_key) {
        await idempotencyService.completeAsync(body.idempotency_key, actor.id, targetTenant, responsePayload, 'payment_reject');
      }
      emitSyncEvent('payments', 'rejected', {
        entity_id: body.paymentId,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
    } else if (body.action === 'void_receipt') {
      emitSyncEvent('receipts', 'voided', {
        entity_id: body.receiptId,
        tenant_id: targetTenant,
        actor_id: actor.id,
      });
    }

    return NextResponse.json(responsePayload);
  } catch (error) { return failure(error); }
}
