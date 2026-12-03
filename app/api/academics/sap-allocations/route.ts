import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { recordAuditLog } from '@/lib/services/audit-service';
import { store } from '@/lib/services/data-store';
import {
  applyVerifiedServerFeePayment,
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  confirmSapSystemProvisioning,
  generateSecureSapPassword,
  generateUniqueSapUserId,
} from '@/lib/services/sap-entitlement-service';
import {
  normalizePaymentCategory,
  SAP_SERVER_PRICING,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { isPaymentApproved } from '@/lib/utils/dashboard-metrics';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import type { SapServerAllocation, Student, StudentFee, StudentPaymentRecord } from '@/types';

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
  sap_password: z.string().trim().min(6).max(100),
  sap_reset_confirmed: z.literal(true),
  provisioning_reference: z.string().trim().min(3).max(200),
});

const postSchema = z.discriminatedUnion('action', [confirmSchema, revealSchema, renewSchema, resetPasswordSchema]);

function sanitizeAllocationListRow(alloc: SapServerAllocation): SapServerAllocation {
  return {
    ...alloc,
    sap_password: '',
    sap_user_id: alloc.status !== 'Pending Allocation' ? alloc.sap_user_id : 'PENDING',
  };
}

function stripPaymentPrefix(id?: string | null): string {
  return String(id || '').trim().replace(/^pay-/, '');
}

function matchesPaymentIdentifier(
  row: { id?: string | null; external_payment_id?: string | null },
  candidateId: string
): boolean {
  const cleanCandidate = stripPaymentPrefix(candidateId);
  const rowId = String(row.id || '').trim();
  const extId = String(row.external_payment_id || '').trim();
  return (
    rowId === candidateId ||
    rowId === cleanCandidate ||
    (Boolean(extId) && (extId === candidateId || extId === cleanCandidate || `pay-${extId}` === candidateId))
  );
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const eligiblePaymentsFor = request.nextUrl.searchParams.get('eligiblePaymentsFor');

    if (eligiblePaymentsFor) {
      if (!['super_admin', 'admin', 'support'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators or Academic Support can inspect eligible SAP renewal payments.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      let targetAlloc: SapServerAllocation | undefined;
      let candidatePayments: any[] = [];
      const consumedIds = new Set<string>();

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: allocErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', eligiblePaymentsFor)
          .maybeSingle();
        if (allocErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        targetAlloc = dbAlloc as SapServerAllocation;
        if (!canActorAccessSapAllocation(actor, targetAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute access denied.' },
            { status: 403 }
          );
        }

        const allocTenant = tenantId(targetAlloc as any);
        const [payRes, feeAccRes, stuRes, consRes] = await Promise.all([
          db
            .from('payments')
            .select('*')
            .eq('student_id', targetAlloc.student_id)
            .eq('tenant_id', allocTenant),
          db
            .from('student_fee_accounts')
            .select('id, admission_id, institute_id, tenant_id')
            .eq('student_id', targetAlloc.student_id)
            .eq('tenant_id', allocTenant),
          db
            .from('students')
            .select('id, admission_id, institute_id, tenant_id')
            .eq('id', targetAlloc.student_id)
            .maybeSingle(),
          db
            .from('sap_payment_consumptions')
            .select('payment_id')
            .eq('tenant_id', allocTenant),
        ]);
        if (payRes.error) {
          return NextResponse.json({ success: false, error: 'Failed to load eligible payments.' }, { status: 500 });
        }
        for (const c of (consRes.data || []) as Array<{ payment_id?: string }>) {
          if (c.payment_id) consumedIds.add(c.payment_id);
        }
        const feeAccountsById = new Map(
          ((feeAccRes.data || []) as Array<{ id: string; admission_id?: string; institute_id?: string }>).map((fa) => [fa.id, fa])
        );
        const stuRow = stuRes.data as { admission_id?: string; institute_id?: string } | null;
        candidatePayments = ((payRes.data || []) as any[]).map((p) => {
          const fa = p.fee_account_id ? feeAccountsById.get(p.fee_account_id) : undefined;
          return {
            ...p,
            amount_paid: typeof p.amount === 'number' ? p.amount : Number(p.amount_paid ?? p.amount ?? 0),
            enrollment_id: fa?.admission_id ?? stuRow?.admission_id ?? null,
            institute_id: p.institute_id ?? fa?.institute_id ?? stuRow?.institute_id ?? null,
          };
        });
      } else {
        targetAlloc = (store.sapAllocations || []).find((a) => a.id === eligiblePaymentsFor);
        if (!targetAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        if (!canActorAccessSapAllocation(actor, targetAlloc)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute access denied.' },
            { status: 403 }
          );
        }
        for (const a of store.sapAllocations || []) {
          for (const pid of a.applied_payment_ids || []) {
            consumedIds.add(pid);
          }
        }
        candidatePayments = (store.studentPayments || []).filter(
          (p) => p.student_id === targetAlloc!.student_id && tenantId(p as any) === tenantId(targetAlloc as any)
        );
      }

      const appliedIds = new Set(targetAlloc.applied_payment_ids || []);
      const eligible = candidatePayments.filter((p) => {
        if (!isPaymentApproved(p)) return false;
        if (normalizePaymentCategory(p.payment_category || p.fee_category) !== 'SERVER_FEE') return false;
        if (p.sap_allocation_id || consumedIds.has(p.id) || appliedIds.has(p.id)) return false;
        if (p.external_payment_id && (consumedIds.has(p.external_payment_id) || appliedIds.has(p.external_payment_id))) {
          return false;
        }
        if (targetAlloc!.server_type && p.server_type !== targetAlloc!.server_type) return false;
        const expectedFixedMonths = p.server_type === 'SAP_ECC' ? 3 : p.server_type === 'SAP_S4HANA' ? 1 : 0;
        const payAmount = Number(p.amount_paid ?? p.amount ?? 0);
        if (expectedFixedMonths === 0 || Number(p.server_validity_months) !== expectedFixedMonths || payAmount !== 1000) {
          return false;
        }
        if (targetAlloc!.institute_id && p.institute_id && p.institute_id !== targetAlloc!.institute_id) return false;
        if (targetAlloc!.enrollment_id && p.enrollment_id && p.enrollment_id !== targetAlloc!.enrollment_id) return false;
        return true;
      });

      return NextResponse.json(
        { success: true, payments: eligible },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!['super_admin', 'admin', 'trainer', 'support', 'onboarding_team', 'accountant', 'student'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: SAP allocation access requires authorized staff or student role.' },
        { status: 403 }
      );
    }

    let allocations: SapServerAllocation[] = [...(store.sapAllocations || [])];
    let students: Student[] = [...(store.students || [])];
    let trainerAssignedStudentIds: Set<string> | null = null;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const safeCols =
        'id, student_id, enrollment_id, system_id, sap_user_id, server_type, status, provisioning_status, provisioning_reference, sap_provisioned_at, activated_at, start_date, valid_from, valid_to, is_complimentary, complimentary_consumed, entitlement_amount, entitlement_months, entitlement_key, applied_payment_ids, renewal_count, last_payment_id, last_renewed_at, tenant_id, institute_id, institute_name, created_at, updated_at';
      let allocQuery = db.from('sap_server_allocations').select(safeCols).order('created_at', { ascending: false });
      let stuQuery = db.from('students').select('id, user_id, batch_id, tenant_id, institute_id');
      if (actor.role !== 'super_admin') {
        allocQuery = allocQuery.eq('tenant_id', tenantId(actor));
        stuQuery = stuQuery.eq('tenant_id', tenantId(actor));
      }
      const [allocRes, stuRes] = await Promise.all([allocQuery, stuQuery]);
      if (allocRes.error) {
        return NextResponse.json({ success: false, error: 'Failed to load SAP allocations.' }, { status: 500 });
      }
      allocations = (allocRes.data || []) as unknown as SapServerAllocation[];
      if (!stuRes.error && Array.isArray(stuRes.data)) {
        students = stuRes.data as Student[];
      }
      if (actor.role === 'trainer') {
        const { data: trainerBatches } = await db
          .from('batches')
          .select('id, trainer_id, trainer_name')
          .eq('trainer_id', actor.id);
        const batchIds = new Set(((trainerBatches || []) as Array<{ id: string }>).map((b) => b.id));
        trainerAssignedStudentIds = new Set(
          students.filter((s) => Boolean((s as any).batch_id && batchIds.has((s as any).batch_id))).map((s) => s.id)
        );
      }
    } else if (actor.role === 'trainer') {
      const batchIds = new Set(
        (store.batches || [])
          .filter((b) => b.trainer_id === actor.id || (b.trainer_name && actor.full_name && b.trainer_name.toLowerCase().includes(actor.full_name.toLowerCase())))
          .map((b) => b.id)
      );
      trainerAssignedStudentIds = new Set(
        students.filter((s) => Boolean((s as any).batch_id && batchIds.has((s as any).batch_id))).map((s) => s.id)
      );
    }

    const studentsById = new Map(students.map((s) => [s.id, s]));
    const visible = allocations
      .filter((alloc) => canActorAccessSapAllocation(actor, alloc, studentsById.get(alloc.student_id), trainerAssignedStudentIds))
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
    const raw = await request.json();
    const parsed = postSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid SAP allocation request.' },
        { status: 400 }
      );
    }

    if (parsed.data.action !== 'reveal_credentials' && process.env.SAP_WRITES_DISABLED === 'true') {
      return NextResponse.json(
        { success: false, error: 'SAP activation, renewal, and password reset writes are temporarily disabled for database migration cutover.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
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
        const { error: auditErr } = await db.from('audit_logs').insert({
          user_id: actor.id,
          user_email: actor.email || `${actor.id}@lms.internal`,
          action: auditEntry.action,
          module: auditEntry.module,
          record_id: auditEntry.record_id,
          payload: {
            user_name: auditEntry.user_name,
            user_role: auditEntry.user_role,
            tenant_id: auditEntry.tenant_id,
            new_value: auditEntry.new_value,
          },
        });
        if (auditErr) {
          return NextResponse.json(
            { success: false, error: 'Audit logging failed; credential retrieval denied.' },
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
      if (!['super_admin', 'admin', 'support'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators or Academic Support can apply verified paid SAP renewals.' },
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
          const allocTenant = tenantId(targetAlloc as any);
          const [{ data: existingPaidAlloc }, { data: dbPays, error: payFetchErr }, { data: dbFeeAccs }, { data: dbStu }] =
            await Promise.all([
              db
                .from('sap_server_allocations')
                .select('id')
                .contains('applied_payment_ids', [paymentId])
                .limit(1),
              db
                .from('payments')
                .select('*')
                .eq('student_id', targetAlloc.student_id)
                .eq('tenant_id', allocTenant),
              db
                .from('student_fee_accounts')
                .select('*')
                .eq('student_id', targetAlloc.student_id)
                .eq('tenant_id', allocTenant),
              db
                .from('students')
                .select('id, admission_id, tenant_id, institute_id, institute_name')
                .eq('id', targetAlloc.student_id)
                .maybeSingle(),
            ]);
          if (payFetchErr) {
            return NextResponse.json(
              { success: false, error: 'Failed to load payment verification record.' },
              { status: 500, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          if (Array.isArray(existingPaidAlloc) && existingPaidAlloc.length > 0) {
            return NextResponse.json(
              { success: false, error: 'This verified payment has already been consumed by an SAP allocation.' },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          const matchedPay = ((dbPays || []) as any[]).find((row) => matchesPaymentIdentifier(row, paymentId));
          if (matchedPay) {
            const { data: existingConsumption } = await db
              .from('sap_payment_consumptions')
              .select('payment_id, allocation_id')
              .eq('payment_id', matchedPay.id)
              .maybeSingle();
            if (existingConsumption) {
              return NextResponse.json(
                { success: false, error: 'This verified payment has already been consumed by an SAP allocation.' },
                { status: 409, headers: { 'Cache-Control': 'no-store' } }
              );
            }
            const matchedFeeAcc = ((dbFeeAccs || []) as any[]).find((fa) => fa.id === matchedPay.fee_account_id) || (dbFeeAccs || [])[0];
            payment = {
              ...matchedPay,
              amount_paid: typeof matchedPay.amount === 'number' ? matchedPay.amount : Number(matchedPay.amount_paid ?? matchedPay.amount ?? 0),
              enrollment_id: matchedFeeAcc?.admission_id ?? (dbStu as any)?.admission_id ?? undefined,
              institute_id: matchedPay.institute_id ?? matchedFeeAcc?.institute_id ?? (dbStu as any)?.institute_id ?? null,
              institute_name: matchedPay.institute_name ?? matchedFeeAcc?.institute_name ?? (dbStu as any)?.institute_name ?? null,
            } as StudentPaymentRecord;
            if (matchedFeeAcc) {
              fee = {
                id: matchedFeeAcc.id,
                student_id: targetAlloc.student_id,
                tenant_id: allocTenant,
                enrollment_id: matchedFeeAcc.admission_id,
              } as StudentFee;
            }
          }
        } else {
          payment = (store.studentPayments || []).find((p) => matchesPaymentIdentifier(p, paymentId)) as StudentPaymentRecord | undefined;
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
        if (normalizePaymentCategory(payment.payment_category || payment.fee_category) !== 'SERVER_FEE') {
          return NextResponse.json(
            { success: false, error: 'Paid renewal requires a SERVER_FEE payment.' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (payment.sap_allocation_id) {
          return NextResponse.json(
            { success: false, error: 'This verified payment has already been linked to an SAP allocation.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        if (!isPaymentApproved(payment)) {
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
        const expectedMonths = payment.server_type === 'SAP_ECC' ? 3 : payment.server_type === 'SAP_S4HANA' ? 1 : 0;
        const validMonthsNum = Number(payment.server_validity_months);
        const paymentAmount = Number((payment as any).amount_paid ?? (payment as any).amount ?? 0);
        if (expectedMonths === 0 || validMonthsNum !== expectedMonths || paymentAmount !== 1000) {
          return NextResponse.json(
            { success: false, error: `Paid renewal requires ${plan.label} (${expectedMonths} month${expectedMonths > 1 ? 's' : ''}) at ₹1,000.` },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        if (isLiveSupabaseEnabled()) {
          const db = createAdminClient();
          const { data: rpcAlloc, error: rpcErr } = await db.rpc('renew_sap_allocation_tx', {
            p_allocation_id: targetAlloc.id,
            p_payment_id: payment.id,
            p_actor_id: actor.id,
            p_provisioning_reference: provisioning_reference || targetAlloc.provisioning_reference || null,
          });
          if (rpcErr || !rpcAlloc) {
            const code = (rpcErr as any)?.code;
            const status =
              code === '23505' || code === '23514' || code === '40001' || code === '40P01'
                ? 409
                : code === '42501'
                  ? 403
                  : code === 'P0002'
                    ? 404
                    : 500;
            return NextResponse.json(
              { success: false, error: rpcErr?.message || 'Transactional SAP renewal RPC failed.' },
              { status, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          const savedAlloc = rpcAlloc as SapServerAllocation;
          const idx = (store.sapAllocations || []).findIndex((a) => a.id === savedAlloc.id);
          if (idx >= 0) store.sapAllocations[idx] = savedAlloc;
          else store.sapAllocations.push(savedAlloc);
          return NextResponse.json(
            { success: true, allocation: sanitizeAllocationListRow(savedAlloc) },
            { headers: { 'Cache-Control': 'no-store' } }
          );
        }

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

      const { allocationId, sap_password, provisioning_reference } = parsed.data;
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

      const updatedAt = new Date().toISOString();
      const updatedAlloc: SapServerAllocation = {
        ...targetAlloc,
        sap_password,
        provisioning_reference,
        updated_at: updatedAt,
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: rpcAlloc, error: rpcErr } = await db.rpc('reset_sap_password_tx', {
          p_allocation_id: allocationId,
          p_actor_id: actor.id,
          p_sap_password: sap_password,
          p_provisioning_reference: provisioning_reference,
        });
        if (rpcErr || !rpcAlloc) {
          const code = (rpcErr as any)?.code;
          const status = code === '23514' ? 409 : code === '42501' ? 403 : code === 'P0002' ? 404 : 500;
          return NextResponse.json(
            { success: false, error: rpcErr?.message || 'Transactional SAP password reset RPC failed.' },
            { status, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const savedAlloc = rpcAlloc as SapServerAllocation;
        const idx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
        if (idx >= 0) store.sapAllocations[idx] = savedAlloc;
        return NextResponse.json(
          { success: true, allocation: sanitizeAllocationListRow(savedAlloc) },
          { headers: { 'Cache-Control': 'no-store' } }
        );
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
          new_value: {
            sap_user_id: updatedAlloc.sap_user_id,
            student_id: updatedAlloc.student_id,
            provisioning_reference,
            su01_confirmed: true,
            reset_at: updatedAt,
          },
        });
      }

      return NextResponse.json(
        { success: true, allocation: sanitizeAllocationListRow(updatedAlloc) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!['super_admin', 'admin', 'support'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorized SAP administrators or Academic Support can confirm SAP provisioning.' },
        { status: 403 }
      );
    }

    const { allocationId, provisioning_reference, activation_date, sap_user_id, sap_password } = parsed.data;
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
        const resolvedUserId =
          sap_user_id?.trim() ||
          (typedAlloc.sap_user_id && typedAlloc.sap_user_id !== 'PENDING'
            ? typedAlloc.sap_user_id
            : generateUniqueSapUserId(typedAlloc.student_name, typedAlloc.sid, store.sapAllocations));
        const resolvedPassword =
          sap_password?.trim() ||
          (typedAlloc.sap_password && !typedAlloc.sap_password.startsWith('Welcome#')
            ? typedAlloc.sap_password
            : generateSecureSapPassword());

        const { data: rpcAlloc, error: rpcErr } = await db.rpc('confirm_sap_provisioning_tx', {
          p_allocation_id: typedAlloc.id,
          p_actor_id: actor.id,
          p_sap_user_id: resolvedUserId,
          p_sap_password: resolvedPassword,
          p_provisioning_reference: provisioning_reference,
          p_activation_date: activation_date || null,
        });
        if (rpcErr || !rpcAlloc) {
          const code = (rpcErr as any)?.code;
          const status =
            code === '23505' || code === '23514' || code === '40001' || code === '40P01'
              ? 409
              : code === '42501'
                ? 403
                : code === 'P0002'
                  ? 404
                  : 500;
          return NextResponse.json(
            { success: false, error: rpcErr?.message || 'Transactional SAP provisioning RPC failed.' },
            { status, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const savedAlloc = rpcAlloc as SapServerAllocation;
        const existingIdx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
        if (existingIdx >= 0) store.sapAllocations[existingIdx] = savedAlloc;
        else store.sapAllocations.push(savedAlloc);
        return NextResponse.json(
          { success: true, allocation: sanitizeAllocationListRow(savedAlloc) },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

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

      const updated = confirmSapSystemProvisioning(allocationId, actor.id, {
        sapProvisionedConfirmed: true,
        provisioningReference: provisioning_reference,
        activationDateYmd: activation_date,
        sapUserId: sap_user_id,
        sapPassword: sap_password,
      });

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
