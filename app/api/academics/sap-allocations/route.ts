import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { recordAuditLog } from '@/lib/services/audit-service';
import { maskSensitiveAuditData } from '@/lib/services/audit-normalizer';
import { store } from '@/lib/services/data-store';
import {
  applyVerifiedServerFeePayment,
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  confirmSapSystemProvisioning,
  generateSecureSapPassword,
} from '@/lib/services/sap-entitlement-service';
import {
  getSapServerTypeLabel,
  SAP_SERVER_PRICING,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { detectSapModuleFromSystemName, inferSapServerType } from '@/lib/utils/sap-server-catalog';
import { resolveAuthoritativeServerFeeAmount } from '@/lib/services/sap-pricing-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import type { Payment, SapServerAllocation, Student, StudentFee, StudentPaymentRecord } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const inFlightProvisioningIds = new Set<string>();
const inFlightRenewalPaymentIds = new Set<string>();

const confirmSchema = z.object({
  action: z.literal('confirm_provisioning'),
  allocationId: z.string().min(1),
  sap_provisioned_confirmed: z.literal(true),
  provisioning_reference: z.string().trim().min(3).max(200),
  activation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sap_user_id: z.string().trim().min(2).max(60).optional(),
  sap_password: z.string().trim().min(6).max(100).optional(),
  system_id: z.string().trim().min(1).optional(),
  client_number: z.string().trim().min(1).max(10).optional(),
});

const revealSchema = z.object({
  action: z.literal('reveal_credentials'),
  allocationId: z.string().min(1),
});

const renewSchema = z.object({
  action: z.literal('renew_allocation'),
  allocationId: z.string().min(1),
  paymentId: z.string().min(1),
  provisioning_reference: z.string().trim().min(3).max(200).optional(),
});

const resetPasswordSchema = z.object({
  action: z.literal('reset_password'),
  allocationId: z.string().min(1),
  sap_password: z.string().trim().min(6).max(100).optional(),
});

const requestPaymentSchema = z.object({
  action: z.literal('request_server_payment'),
  studentId: z.string().min(1),
  serverType: z.enum(['SAP_ECC', 'SAP_S4HANA']),
  validMonths: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]),
  systemId: z.string().optional(),
  remarks: z.string().max(500).optional(),
});

const postSchema = z.discriminatedUnion('action', [
  confirmSchema,
  revealSchema,
  renewSchema,
  resetPasswordSchema,
  requestPaymentSchema,
]);

function sanitizeAllocationListRow(alloc: SapServerAllocation): SapServerAllocation {
  return {
    ...alloc,
    sap_password: '',
    sap_user_id: alloc.status !== 'Pending Allocation' ? alloc.sap_user_id : 'PENDING',
  };
}

function restoreLocalAllocationSnapshot(allocationId: string, prevLocal: SapServerAllocation | undefined) {
  if (!prevLocal) return;
  const idx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
  if (idx >= 0) {
    store.sapAllocations[idx] = { ...prevLocal };
    store.persist();
  }
}

async function insertSapAuditLog(
  db: ReturnType<typeof createAdminClient>,
  request: NextRequest,
  params: {
    correlationId: string;
    actor: { id: string; email?: string; full_name?: string; role: string };
    action: string;
    recordId: string;
    tenantId: string;
    instituteId?: string | null;
    oldValue?: Record<string, unknown> | null;
    newValue: Record<string, unknown>;
  }
) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.actor.id || '');
  const ipAddress = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || null;

  const { error } = await db.from('audit_logs').insert({
    id: crypto.randomUUID(),
    user_id: isUuid ? params.actor.id : null,
    user_email: params.actor.email || `${params.actor.id || 'system'}@lms.internal`,
    module: 'ACADEMICS',
    action: params.action,
    record_id: params.recordId,
    payload: maskSensitiveAuditData({
      tenant_id: params.tenantId || 'default',
      institute_id: params.instituteId ?? null,
      actor_id: params.actor.id,
      user_name: params.actor.full_name || params.actor.email || 'Authorized Staff',
      user_role: params.actor.role,
      old_value: params.oldValue ?? null,
      new_value: params.newValue,
      correlation_id: params.correlationId,
    }),
    ip_address: ipAddress,
    created_at: new Date().toISOString(),
  });

  if (error) {
    console.error('[SAP Allocations][audit_insert_failed]', {
      correlationId: params.correlationId,
      action: params.action,
      recordId: params.recordId,
      code: (error as any).code ?? null,
      message: error.message ?? 'Unknown audit error',
      details: (error as any).details ?? null,
      hint: (error as any).hint ?? null,
    });
  }

  return { error };
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'trainer', 'support', 'onboarding_team', 'accountant', 'student'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: SAP allocation access requires authorized staff or student role.' },
        { status: 403 }
      );
    }

    let allocations: SapServerAllocation[] =
      isLiveSupabaseEnabled() || isProductionEnvironment() ? [] : [...(store.sapAllocations || [])];
    let students: Student[] =
      isLiveSupabaseEnabled() || isProductionEnvironment() ? [] : [...(store.students || [])];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [allocRes, stuRes] = await Promise.all([
        db.from('sap_server_allocations').select('*').order('created_at', { ascending: false }),
        db.from('students').select('id, user_id, tenant_id, institute_id'),
      ]);
      if (allocRes.error) {
        return NextResponse.json({ success: false, error: 'Failed to load SAP allocations.' }, { status: 500 });
      }
      allocations = (allocRes.data || []) as SapServerAllocation[];
      if (!stuRes.error && Array.isArray(stuRes.data)) {
        students = stuRes.data as Student[];
      }
    }

    const studentsById = new Map(students.map((s) => [s.id, s]));
    const visible = allocations
      .filter((alloc) => canActorAccessSapAllocation(actor, alloc, studentsById.get(alloc.student_id)))
      .map(sanitizeAllocationListRow);

    return NextResponse.json(
      { success: true, allocations: visible },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unauthorized';
    const status = msg.startsWith('Unauthorized') ? 401 : 403;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: CSRF origin validation failed.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const actor = await authenticatePaymentRequest(request);
    const correlationId = crypto.randomUUID();
    const raw = await request.json();
    const parsed = postSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid SAP allocation request.' },
        { status: 400 }
      );
    }

    if (parsed.data.action === 'reveal_credentials') {
      if (!['super_admin', 'admin', 'support', 'student'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Role is not permitted to retrieve SAP credentials.' },
          { status: 403 }
        );
      }

      const { allocationId } = parsed.data;
      let alloc: SapServerAllocation | undefined;
      let studentRecord: Student | undefined;

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: fetchErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', allocationId)
          .maybeSingle();
        if (fetchErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        alloc = dbAlloc as SapServerAllocation;

        if (actor.role === 'student') {
          const { data: dbStu } = await db
            .from('students')
            .select('id, user_id, tenant_id, institute_id')
            .eq('id', alloc.student_id)
            .maybeSingle();
          studentRecord = (dbStu || undefined) as Student | undefined;
        }
      } else {
        alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
        if (alloc && actor.role === 'student') {
          studentRecord = (store.students || []).find((s) => s.id === alloc!.student_id);
        }
      }

      if (!alloc) {
        return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
      }

      if (!canActorRevealSapCredentials(actor, alloc, studentRecord)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Allocation is not provisioned/active or actor lacks tenant/institute/student ownership.',
          },
          { status: 403 }
        );
      }

      const auditEntry = {
        user_id: actor.id,
        user_name: actor.full_name || actor.email || 'Authenticated User',
        user_role: actor.role,
        action: 'SAP_CREDENTIALS_ACCESSED',
        module: 'ACADEMICS',
        record_id: alloc.id,
        tenant_id: alloc.tenant_id || 'default',
        new_value: {
          access_type: 'API_REVEAL',
          student_id: alloc.student_id,
          sap_user_id: alloc.sap_user_id,
          institute_id: alloc.institute_id || null,
          status: alloc.status,
          provisioning_status: alloc.provisioning_status,
        },
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { error: auditErr } = await insertSapAuditLog(db, request, {
          correlationId,
          actor,
          action: 'SAP_CREDENTIALS_ACCESSED',
          recordId: alloc.id,
          tenantId: alloc.tenant_id || 'default',
          instituteId: alloc.institute_id || null,
          newValue: {
            access_type: 'API_REVEAL',
            student_id: alloc.student_id,
            sap_user_id: alloc.sap_user_id,
            institute_id: alloc.institute_id || null,
            status: alloc.status,
            provisioning_status: alloc.provisioning_status,
          },
        });
        if (auditErr) {
          return NextResponse.json(
            { success: false, error: 'Audit logging failed; credential retrieval denied.', correlationId },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      } else {
        await recordAuditLog(auditEntry);
      }

      return NextResponse.json(
        {
          success: true,
          sap_user_id: alloc.sap_user_id,
          sap_password: alloc.sap_password,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (parsed.data.action === 'renew_allocation') {
      if (!['super_admin', 'admin', 'support', 'accountant'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators, Academic Support, or Accounts Team can apply paid SAP server renewals.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const { allocationId, paymentId, provisioning_reference } = parsed.data;
      let targetAlloc: SapServerAllocation | undefined;

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: fetchErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', allocationId)
          .maybeSingle();
        if (fetchErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        targetAlloc = dbAlloc as SapServerAllocation;
        if (!canActorAccessSapAllocation(actor, targetAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP renewal denied.' },
            { status: 403 }
          );
        }
        const idx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
        if (idx >= 0) store.sapAllocations[idx] = targetAlloc;
        else store.sapAllocations.push(targetAlloc);
      } else {
        targetAlloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
        if (!targetAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        if (!canActorAccessSapAllocation(actor, targetAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP renewal denied.' },
            { status: 403 }
          );
        }
      }

      if (targetAlloc.status === 'Pending Allocation') {
        return NextResponse.json(
          { success: false, error: 'Pending Allocation must be activated via complimentary provisioning first.' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      if (
        targetAlloc.status === 'Revoked' ||
        targetAlloc.status === 'Suspended' ||
        targetAlloc.status === 'Cancelled'
      ) {
        return NextResponse.json(
          { success: false, error: `Cannot reactivate a ${targetAlloc.status} SAP account through payment alone.` },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      if (inFlightRenewalPaymentIds.has(paymentId)) {
        return NextResponse.json(
          { success: false, error: 'Concurrent renewal request with this payment is already in progress.' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      inFlightRenewalPaymentIds.add(paymentId);

      try {
        const localReused = (store.sapAllocations || []).some((a) => a.applied_payment_ids?.includes(paymentId));
        if (targetAlloc.applied_payment_ids?.includes(paymentId) || localReused) {
          return NextResponse.json(
            { success: false, error: 'This verified payment has already been applied to an SAP renewal.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        let payment: StudentPaymentRecord | undefined;
        let fee: StudentFee | undefined;

        if (isLiveSupabaseEnabled()) {
          const db = createAdminClient();
          const [{ data: existingPaidAlloc }, { data: dbPay }, { data: dbFee }] = await Promise.all([
            db
              .from('sap_server_allocations')
              .select('id')
              .contains('applied_payment_ids', [paymentId])
              .limit(1),
            db.from('student_payments').select('*').eq('id', paymentId).maybeSingle(),
            db.from('student_fees').select('*').eq('student_id', targetAlloc.student_id).maybeSingle(),
          ]);
          if (Array.isArray(existingPaidAlloc) && existingPaidAlloc.length > 0) {
            return NextResponse.json(
              { success: false, error: 'This verified payment has already been consumed by an SAP allocation.' },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          payment = (dbPay || undefined) as StudentPaymentRecord | undefined;
          fee = (dbFee || undefined) as StudentFee | undefined;
        } else {
          payment = (store.studentPayments || []).find((p) => p.id === paymentId) as StudentPaymentRecord | undefined;
          fee = (store.studentFees || []).find((f) => f.student_id === targetAlloc!.student_id) as StudentFee | undefined;
        }

        if (!payment || payment.student_id !== targetAlloc.student_id) {
          return NextResponse.json(
            { success: false, error: 'Verified Server Fee payment not found for this student.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (tenantId(payment as any) !== tenantId(targetAlloc as any)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Payment tenant mismatch.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (payment.institute_id && targetAlloc.institute_id && payment.institute_id !== targetAlloc.institute_id) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Payment institute mismatch.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (
          (payment as any).enrollment_id &&
          targetAlloc.enrollment_id &&
          (payment as any).enrollment_id !== targetAlloc.enrollment_id
        ) {
          return NextResponse.json(
            { success: false, error: 'Payment enrollment does not match this SAP allocation.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (payment.payment_category && payment.payment_category !== 'SERVER_FEE') {
          return NextResponse.json(
            { success: false, error: 'Paid renewal requires a SERVER_FEE payment.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (payment.sap_allocation_id && payment.sap_allocation_id !== targetAlloc.id) {
          return NextResponse.json(
            { success: false, error: 'This verified payment has already been linked to another SAP allocation.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const pStatus = String((payment as any).approval_status || payment.status || '').toLowerCase();
        if (
          payment.verification_status === 'Rejected' ||
          (!pStatus.includes('approved') && !pStatus.includes('verified') && pStatus !== 'success')
        ) {
          return NextResponse.json(
            { success: false, error: 'Paid renewal requires a verified/approved Server Fee payment.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const plan = payment.server_type ? SAP_SERVER_PRICING[payment.server_type as SapServerTypeCode] : undefined;
        if (!plan || (targetAlloc.server_type && payment.server_type !== targetAlloc.server_type)) {
          return NextResponse.json(
            { success: false, error: 'Verified payment server type does not match this SAP system.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const validMonthsNum = Number(payment.server_validity_months);
        let expectedAmount = 0;
        try {
          expectedAmount = await resolveAuthoritativeServerFeeAmount(
            tenantId(targetAlloc as any),
            payment.server_type!,
            validMonthsNum
          );
        } catch (err: any) {
          return NextResponse.json(
            { success: false, error: err?.message || 'Invalid server validity duration.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (Number(payment.amount_paid) !== expectedAmount) {
          return NextResponse.json(
            { success: false, error: `Paid renewal requires ${plan.label} (${validMonthsNum} month(s)) at ₹${expectedAmount}.` },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const prevSnapshot = {
          valid_from: targetAlloc.valid_from || null,
          valid_to: targetAlloc.valid_to || null,
          status: targetAlloc.status,
          applied_payment_ids: [...(targetAlloc.applied_payment_ids || [])],
          provisioning_status: targetAlloc.provisioning_status,
          provisioning_reference: targetAlloc.provisioning_reference || null,
          updated_at: targetAlloc.updated_at,
        };

        const renewed = applyVerifiedServerFeePayment(
          payment,
          fee || ({ student_id: targetAlloc.student_id, tenant_id: tenantId(targetAlloc as any) } as StudentFee),
          actor.id,
          {
            sapProvisionedConfirmed: true,
            provisioningReference: provisioning_reference || targetAlloc.provisioning_reference,
          }
        );
        if (!renewed) {
          return NextResponse.json({ success: false, error: 'Unable to apply SAP server renewal.' }, { status: 400 });
        }

        if (isLiveSupabaseEnabled()) {
          const db = createAdminClient();
          let updateQuery = db
            .from('sap_server_allocations')
            .update({
              valid_from: renewed.valid_from || null,
              valid_to: renewed.valid_to || null,
              status: renewed.status,
              applied_payment_ids: renewed.applied_payment_ids || [],
              provisioning_status: renewed.provisioning_status,
              provisioning_reference: renewed.provisioning_reference || null,
              updated_at: renewed.updated_at,
            })
            .eq('id', renewed.id);
          if (prevSnapshot.updated_at) {
            updateQuery = updateQuery.eq('updated_at', prevSnapshot.updated_at);
          }
          const { data: savedRenewal, error: saveErr } = await updateQuery.select('*').maybeSingle();
          if (saveErr) {
            return NextResponse.json({ success: false, error: 'Failed to persist SAP server renewal.' }, { status: 500 });
          }
          if (!savedRenewal) {
            return NextResponse.json(
              { success: false, error: 'Concurrent SAP renewal conflict detected; please refresh and retry.' },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }

          const { error: auditErr } = await insertSapAuditLog(db, request, {
            correlationId,
            actor,
            action: 'SAP_SERVER_RENEWED',
            recordId: renewed.id,
            tenantId: renewed.tenant_id || 'default',
            instituteId: renewed.institute_id || null,
            newValue: {
              payment_id: payment.id,
              server_type: renewed.server_type,
              valid_from: renewed.valid_from,
              valid_to: renewed.valid_to,
              status: renewed.status,
            },
          });
          if (auditErr) {
            const { error: rollbackErr } = await db.from('sap_server_allocations').update(prevSnapshot).eq('id', renewed.id);
            if (rollbackErr) {
              console.error('[SAP Allocations][renewal_rollback_failed]', {
                correlationId,
                allocationId: renewed.id,
                code: (rollbackErr as any).code ?? null,
                message: rollbackErr.message ?? 'Unknown rollback error',
              });
            }
            return NextResponse.json(
              { success: false, error: 'Audit logging failed; SAP server renewal rolled back.', correlationId },
              { status: 500, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }

        return NextResponse.json(
          { success: true, allocation: sanitizeAllocationListRow(renewed) },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      } finally {
        inFlightRenewalPaymentIds.delete(paymentId);
      }
    }

    if (parsed.data.action === 'reset_password') {
      if (!['super_admin', 'admin', 'support'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators or Academic Support can reset SAP passwords.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const { allocationId, sap_password } = parsed.data;
      let targetAlloc: SapServerAllocation | undefined;

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: fetchErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', allocationId)
          .maybeSingle();
        if (fetchErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        targetAlloc = dbAlloc as SapServerAllocation;
      } else {
        targetAlloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
      }

      if (!targetAlloc) {
        return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
      }
      if (!canActorAccessSapAllocation(actor, targetAlloc)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP password reset denied.' },
          { status: 403 }
        );
      }
      if (targetAlloc.status === 'Pending Allocation' || targetAlloc.provisioning_status !== 'provisioned') {
        return NextResponse.json(
          { success: false, error: 'Cannot reset password before SAP allocation is provisioned and activated.' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const generatedPassword = sap_password || generateSecureSapPassword();
      const updatedAt = new Date().toISOString();
      const updatedAlloc: SapServerAllocation = {
        ...targetAlloc,
        sap_password: generatedPassword,
        updated_at: updatedAt,
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { error: saveErr } = await db
          .from('sap_server_allocations')
          .update({ sap_password: generatedPassword, updated_at: updatedAt })
          .eq('id', allocationId);
        if (saveErr) {
          console.error('[SAP Allocations][password_reset_save_failed]', {
            correlationId,
            allocationId,
            code: (saveErr as any).code ?? null,
            message: saveErr.message ?? 'Unknown save error',
          });
          return NextResponse.json({ success: false, error: 'Failed to update SAP password.', correlationId }, { status: 500 });
        }
        const { error: auditErr } = await insertSapAuditLog(db, request, {
          correlationId,
          actor,
          action: 'SAP_PASSWORD_RESET',
          recordId: updatedAlloc.id,
          tenantId: updatedAlloc.tenant_id || 'default',
          instituteId: updatedAlloc.institute_id || null,
          newValue: { sap_user_id: updatedAlloc.sap_user_id, student_id: updatedAlloc.student_id },
        });
        if (auditErr) {
          await db
            .from('sap_server_allocations')
            .update({ sap_password: targetAlloc.sap_password, updated_at: targetAlloc.updated_at })
            .eq('id', allocationId);
          return NextResponse.json(
            { success: false, error: 'Audit logging failed; SAP password reset rolled back.', correlationId },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      } else {
        const idx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
        if (idx >= 0) store.sapAllocations[idx] = updatedAlloc;
        store.persist();
        await recordAuditLog({
          user_id: actor.id,
          user_name: actor.full_name || actor.email || 'Academic Support',
          user_role: actor.role,
          action: 'SAP_PASSWORD_RESET',
          module: 'ACADEMICS',
          record_id: updatedAlloc.id,
          tenant_id: updatedAlloc.tenant_id || 'default',
          new_value: { sap_user_id: updatedAlloc.sap_user_id, student_id: updatedAlloc.student_id },
        });
      }

      return NextResponse.json(
        { success: true, generatedPassword, allocation: sanitizeAllocationListRow(updatedAlloc) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (parsed.data.action === 'request_server_payment') {
      if (!['super_admin', 'admin', 'support', 'onboarding_team'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Role is not permitted to initiate SAP server payment requests.' },
          { status: 403 }
        );
      }

      const { studentId, serverType, validMonths, systemId, remarks } = parsed.data;
      const pricingAmount = await resolveAuthoritativeServerFeeAmount(tenantId(actor), serverType, validMonths);
      if (!pricingAmount || pricingAmount <= 0) {
        return NextResponse.json(
          { success: false, error: 'Invalid SAP server package pricing.' },
          { status: 400 }
        );
      }

      let studentRecord: Student | undefined;
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: stu } = await db.from('students').select('*').eq('id', studentId).maybeSingle();
        studentRecord = (stu || undefined) as Student | undefined;
      } else {
        studentRecord = (store.students || []).find((s) => s.id === studentId);
      }

      if (!studentRecord) {
        return NextResponse.json({ success: false, error: 'Student not found.' }, { status: 404 });
      }
      if (!canActorAccessSapAllocation(actor, { tenant_id: studentRecord.tenant_id, institute_id: studentRecord.institute_id } as SapServerAllocation, studentRecord)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP payment request denied.' },
          { status: 403 }
        );
      }

      const nowIso = new Date().toISOString();
      const paymentId = crypto.randomUUID();
      const notes = remarks?.trim() || `${getSapServerTypeLabel(serverType)} (${validMonths} Month${validMonths > 1 ? 's' : ''}) server payment request`;
      const paymentRecord: Payment = {
        id: paymentId,
        tenant_id: studentRecord.tenant_id || tenantId(actor),
        institute_id: studentRecord.institute_id || 'inst-myerp-hub',
        institute_name: studentRecord.institute_name || 'Next-Gen ERP Solutions',
        fee_account_id: '',
        receipt_number: '',
        student_id: studentRecord.id,
        student_name: studentRecord.full_name,
        course_id: studentRecord.course_id || '',
        course_name: studentRecord.course_name || '',
        amount: pricingAmount,
        payment_mode: 'Bank Transfer',
        payment_date: nowIso.slice(0, 10),
        fee_category: 'server_fee',
        server_type: serverType,
        status: 'Pending',
        notes,
        collected_by: actor.id,
        collected_by_name: actor.full_name || actor.email || 'Staff',
        created_at: nowIso,
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: feeAcc } = await db
          .from('student_fee_accounts')
          .select('id')
          .eq('student_id', studentRecord.id)
          .maybeSingle();
        if (!feeAcc?.id) {
          return NextResponse.json(
            { success: false, error: 'Student fee account not found for server payment request.' },
            { status: 400 }
          );
        }
        const { error: payErr } = await db.from('payments').insert({
          id: paymentId,
          receipt_number: `PENDING-${paymentId.slice(0, 8).toUpperCase()}`,
          fee_account_id: feeAcc.id,
          tenant_id: paymentRecord.tenant_id,
          institute_id: paymentRecord.institute_id,
          institute_name: paymentRecord.institute_name,
          student_id: paymentRecord.student_id,
          amount: paymentRecord.amount,
          payment_mode: paymentRecord.payment_mode,
          payment_date: paymentRecord.payment_date,
          payment_category: 'server_fee',
          fee_category: 'server_fee',
          server_type: serverType,
          server_validity_months: validMonths,
          status: 'Pending',
          verification_status: 'Pending Approval',
          remarks: notes,
          collected_by: actor.id,
          created_at: nowIso,
        });
        if (payErr) {
          return NextResponse.json(
            { success: false, error: `Failed to create server payment request: ${payErr.message}` },
            { status: 500 }
          );
        }
      } else {
        store.payments.unshift(paymentRecord);
        store.persist();
      }

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name || actor.email || 'Onboarding Staff',
        user_role: actor.role,
        action: 'SAP_PAYMENT_REQUESTED',
        module: 'ACADEMICS',
        record_id: paymentId,
        tenant_id: paymentRecord.tenant_id || 'default',
        new_value: {
          student_id: studentRecord.id,
          server_type: serverType,
          valid_months: validMonths,
          amount: pricingAmount,
          system_id: systemId || null,
          status: 'Pending Approval',
        },
      });

      return NextResponse.json(
        {
          success: true,
          payment: paymentRecord,
          message: `Server payment request of ₹${pricingAmount.toLocaleString('en-IN')} submitted for Accountant verification.`,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!['super_admin', 'admin', 'support', 'onboarding_team'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorized SAP administrators, Academic Support, or Onboarding Team can confirm SAP provisioning.' },
        { status: 403 }
      );
    }

    const { allocationId, provisioning_reference, activation_date, sap_user_id, sap_password, system_id, client_number } = parsed.data;
    if (sap_user_id && sap_user_id.trim().toUpperCase() === 'PENDING') {
      return NextResponse.json(
        { success: false, error: 'SAP User ID cannot be PENDING.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (inFlightProvisioningIds.has(allocationId)) {
      return NextResponse.json(
        { success: false, error: 'Concurrent activation request for this allocation is already in progress.' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    inFlightProvisioningIds.add(allocationId);

    try {
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: fetchErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', allocationId)
          .maybeSingle();
        if (fetchErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        const typedAlloc = dbAlloc as SapServerAllocation;
        if (!canActorAccessSapAllocation(actor, typedAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP provisioning confirmation denied.' },
            { status: 403 }
          );
        }
        if (typedAlloc.status !== 'Pending Allocation' || typedAlloc.provisioning_status === 'provisioned' || typedAlloc.complimentary_consumed) {
          return NextResponse.json(
            { success: false, error: `Allocation is already "${typedAlloc.status}" and cannot be re-activated.` },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (typedAlloc.is_complimentary && typedAlloc.server_type) {
          let sibQuery = db
            .from('sap_server_allocations')
            .select('id')
            .eq('student_id', typedAlloc.student_id)
            .eq('server_type', typedAlloc.server_type)
            .eq('complimentary_consumed', true)
            .neq('id', typedAlloc.id);
          if (typedAlloc.enrollment_id) {
            sibQuery = sibQuery.eq('enrollment_id', typedAlloc.enrollment_id);
          }
          const { data: sibling } = await sibQuery.limit(1);
          if (Array.isArray(sibling) && sibling.length > 0) {
            return NextResponse.json(
              { success: false, error: `Complimentary ${typedAlloc.server_type} entitlement has already been consumed for this enrollment.` },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }
        const existingIdx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
        if (existingIdx >= 0) {
          store.sapAllocations[existingIdx] = typedAlloc;
        } else {
          store.sapAllocations.push(typedAlloc);
        }
      } else {
        const localAlloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
        if (!localAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        if (!canActorAccessSapAllocation(actor, localAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP provisioning confirmation denied.' },
            { status: 403 }
          );
        }
        if (localAlloc.status !== 'Pending Allocation' || localAlloc.provisioning_status === 'provisioned' || localAlloc.complimentary_consumed) {
          return NextResponse.json(
            { success: false, error: `Allocation is already "${localAlloc.status}" and cannot be re-activated.` },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }

      const prevLocal = (store.sapAllocations || []).find((a) => a.id === allocationId);
      if (prevLocal && !prevLocal.is_complimentary) {
        const hasAppliedPayment = Array.isArray(prevLocal.applied_payment_ids) && prevLocal.applied_payment_ids.length > 0;
        if (!hasAppliedPayment) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: Paid SAP server activation requires a verified, accountant-approved Server Fee payment.',
              correlationId,
            },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }
      const prevSnapshot = prevLocal
        ? {
            system_id: prevLocal.system_id,
            system_name: prevLocal.system_name,
            server_host: prevLocal.server_host,
            sid: prevLocal.sid,
            instance_number: prevLocal.instance_number,
            client_number: prevLocal.client_number,
            server_type: prevLocal.server_type,
            sap_user_id: prevLocal.sap_user_id,
            sap_password: prevLocal.sap_password,
            provisioning_status: prevLocal.provisioning_status,
            sap_provisioned_at: prevLocal.sap_provisioned_at || null,
            provisioning_reference: prevLocal.provisioning_reference || null,
            activated_at: prevLocal.activated_at || null,
            valid_from: prevLocal.valid_from || null,
            valid_to: prevLocal.valid_to || null,
            status: prevLocal.status,
            complimentary_consumed: Boolean(prevLocal.complimentary_consumed),
            allocated_by: prevLocal.allocated_by || null,
            updated_at: prevLocal.updated_at,
          }
        : null;

      if (system_id || client_number) {
        let targetSystem = (store.sapSystems || []).find((s) => s.id === (system_id || prevLocal?.system_id));
        if (isLiveSupabaseEnabled() && system_id) {
          const db = createAdminClient();
          const { data: sysRow } = await db
            .from('sap_server_systems')
            .select('*')
            .eq('id', system_id)
            .maybeSingle();
          if (sysRow) {
            targetSystem = sysRow as any;
          }
        }
        if (system_id && !targetSystem) {
          return NextResponse.json(
            { success: false, error: 'Selected SAP Server System was not found.', correlationId },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (targetSystem && ((targetSystem as any).is_active === false || targetSystem.status === 'Offline')) {
          return NextResponse.json(
            { success: false, error: `SAP Server System "${targetSystem.system_name}" is inactive and cannot be used for new allocations.`, correlationId },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (targetSystem && prevLocal?.server_type) {
          const inferredType = inferSapServerType(targetSystem);
          if (inferredType && inferredType !== prevLocal.server_type) {
            return NextResponse.json(
              { success: false, error: `Selected SAP system (${targetSystem.system_name}) does not match allocation server type (${prevLocal.server_type}).`, correlationId },
              { status: 400, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }
        if (prevLocal && targetSystem && system_id) {
          prevLocal.system_id = targetSystem.id;
          prevLocal.system_name = targetSystem.system_name;
          prevLocal.server_host = targetSystem.server_host;
          prevLocal.sid = targetSystem.sid;
          prevLocal.instance_number = targetSystem.instance_number;
          prevLocal.client_number = client_number?.trim() || targetSystem.default_client || prevLocal.client_number;
          prevLocal.server_type = inferSapServerType(targetSystem) || prevLocal.server_type;
        } else if (prevLocal && client_number) {
          prevLocal.client_number = client_number.trim();
        }
      }

      const prevLocalCopy = prevLocal ? { ...prevLocal } : undefined;
      const updated = confirmSapSystemProvisioning(allocationId, actor.id, {
        sapProvisionedConfirmed: true,
        provisioningReference: provisioning_reference,
        activationDateYmd: activation_date,
        sapUserId: sap_user_id,
        sapPassword: sap_password,
        skipAuditLog: isLiveSupabaseEnabled(),
      });

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: savedRow, error: saveErr } = await db
          .from('sap_server_allocations')
          .update({
            system_id: updated.system_id,
            system_name: updated.system_name,
            server_host: updated.server_host,
            sid: updated.sid,
            instance_number: updated.instance_number,
            client_number: updated.client_number,
            server_type: updated.server_type,
            sap_user_id: updated.sap_user_id,
            sap_password: updated.sap_password,
            provisioning_status: updated.provisioning_status,
            sap_provisioned_at: updated.sap_provisioned_at,
            provisioning_reference: updated.provisioning_reference,
            activated_at: updated.activated_at,
            valid_from: updated.valid_from || null,
            valid_to: updated.valid_to || null,
            status: updated.status,
            complimentary_consumed: updated.complimentary_consumed,
            allocated_by: updated.allocated_by,
            updated_at: updated.updated_at,
          })
          .eq('id', updated.id)
          .eq('status', 'Pending Allocation')
          .eq('complimentary_consumed', false)
          .select('*')
          .maybeSingle();
        if (saveErr) {
          restoreLocalAllocationSnapshot(updated.id, prevLocalCopy);
          console.error('[SAP Allocations][confirm_save_failed]', {
            correlationId,
            allocationId: updated.id,
            code: (saveErr as any).code ?? null,
            message: saveErr.message ?? 'Unknown save error',
            details: (saveErr as any).details ?? null,
            hint: (saveErr as any).hint ?? null,
          });
          if ((saveErr as any).code === '23505') {
            return NextResponse.json(
              {
                success: false,
                error: 'Duplicate SAP User ID or complimentary entitlement already exists for this system/enrollment.',
                correlationId,
              },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          return NextResponse.json(
            { success: false, error: 'Failed to persist SAP provisioning confirmation.', correlationId },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (!savedRow) {
          restoreLocalAllocationSnapshot(updated.id, prevLocalCopy);
          return NextResponse.json(
            { success: false, error: 'Concurrent activation conflict: this allocation has already been activated.', correlationId },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const { error: auditErr } = await insertSapAuditLog(db, request, {
          correlationId,
          actor,
          action: 'SAP_PROVISIONING_CONFIRMED',
          recordId: updated.id,
          tenantId: updated.tenant_id || 'default',
          instituteId: updated.institute_id || null,
          newValue: {
            allocation_id: updated.id,
            student_id: updated.student_id,
            admission_id: (updated as any).admission_id || updated.enrollment_id || null,
            system_id: updated.system_id,
            system_name: updated.system_name,
            server_type: updated.server_type || null,
            sap_module: detectSapModuleFromSystemName(updated.system_name) || null,
            client_number: updated.client_number,
            sap_user_id: updated.sap_user_id,
            provisioning_reference: updated.provisioning_reference || null,
            previous_status: prevSnapshot?.status || 'Pending Allocation',
            new_status: updated.status,
            status: updated.status,
            provisioning_status: updated.provisioning_status,
            activated_by: actor.id,
            activated_by_role: actor.role,
            activated_at: updated.activated_at || updated.updated_at,
            valid_from: updated.valid_from,
            valid_to: updated.valid_to,
            tenant_id: updated.tenant_id || 'default',
            institute_id: updated.institute_id || null,
            complimentary_consumed: updated.complimentary_consumed,
          },
        });
        if (auditErr) {
          if (prevSnapshot) {
            const { error: rollbackErr } = await db
              .from('sap_server_allocations')
              .update(prevSnapshot)
              .eq('id', updated.id);
            if (rollbackErr) {
              console.error('[SAP Allocations][confirm_rollback_failed]', {
                correlationId,
                allocationId: updated.id,
                code: (rollbackErr as any).code ?? null,
                message: rollbackErr.message ?? 'Unknown rollback error',
              });
            }
          }
          restoreLocalAllocationSnapshot(updated.id, prevLocalCopy);
          return NextResponse.json(
            { success: false, error: 'Audit logging failed; SAP provisioning confirmation rolled back.', correlationId },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }

      return NextResponse.json(
        {
          success: true,
          allocation: sanitizeAllocationListRow(updated),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      inFlightProvisioningIds.delete(allocationId);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'SAP allocation operation failed.';
    const status = msg.startsWith('Unauthorized') ? 401 : msg.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
