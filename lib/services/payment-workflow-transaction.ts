import crypto from 'crypto';
import { store } from './data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { UserProfile } from '@/types';
import {
  ADMISSION_WORKFLOW_COLUMNS,
  ONBOARDING_CASE_DETAIL_COLUMNS,
  PROFILE_AUTH_COLUMNS,
  STUDENT_DETAIL_COLUMNS,
} from '@/lib/db/projections';
import { workflowKeys, workflowSnapshot, mergeWorkflowSnapshot, WorkflowSnapshot } from './payment-workflow-state';
import {
  clearReceiptSequenceFloor,
  parseReceiptSequenceNumber,
  setReceiptSequenceFloor,
} from './fee-workflow-service';
import { createContactRecord, resolveContactId } from './contact-service';

let transactionQueue: Promise<unknown> = Promise.resolve();

const READ_HYDRATION_TTL_MS = 600_000;
const FEE_REVISION_CACHE_TTL_MS = 60_000;
const LARGE_SNAPSHOT_ROW_THRESHOLD = 150;
const hydrationCacheByTenant = new Map<string, { revision: number; hydratedAt: number }>();
const inflightHydrationByTenant = new Map<string, Promise<void>>();
const feeRevisionCacheByTenant = new Map<string, { revision: number; expiresAt: number }>();
const timedOutTenants = new Set<string>();

function getCachedFeeRevision(tenant: string): number | undefined {
  const cached = feeRevisionCacheByTenant.get(tenant);
  if (!cached) return undefined;
  if (Date.now() > cached.expiresAt) {
    feeRevisionCacheByTenant.delete(tenant);
    return undefined;
  }
  return cached.revision;
}

function setCachedFeeRevision(tenant: string, revision: number): void {
  feeRevisionCacheByTenant.delete(tenant);
  if (feeRevisionCacheByTenant.size >= 500) {
    const oldestTenant = feeRevisionCacheByTenant.keys().next().value;
    if (oldestTenant !== undefined) feeRevisionCacheByTenant.delete(oldestTenant);
  }
  feeRevisionCacheByTenant.set(tenant, {
    revision,
    expiresAt: Date.now() + FEE_REVISION_CACHE_TTL_MS,
  });
}

function invalidateFeeRevisionCache(tenant: string): void {
  feeRevisionCacheByTenant.delete(tenant);
}

export function clearPaymentTransactionHydrationCache(tenant?: string): void {
  if (tenant) {
    hydrationCacheByTenant.delete(tenant);
    inflightHydrationByTenant.delete(tenant);
    invalidateFeeRevisionCache(tenant);
  } else {
    hydrationCacheByTenant.clear();
    inflightHydrationByTenant.clear();
    feeRevisionCacheByTenant.clear();
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toDeterministicUuid(prefix: string, tenant: string, rawId: string): string {
  if (UUID_REGEX.test(rawId)) return rawId;
  if (prefix === 'onb' && /^onb-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)) {
    return rawId.slice(4);
  }
  const hash = crypto.createHash('md5').update(`${prefix}:${tenant}:${rawId}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

function getChangedRows<T extends { id?: string }>(beforeArr: T[] | undefined, afterArr: T[] | undefined): T[] {
  const prevById = new Map<string, string>();
  for (const item of beforeArr || []) {
    if (item?.id) prevById.set(item.id, JSON.stringify(item));
  }
  const changed: T[] = [];
  for (const item of afterArr || []) {
    if (!item?.id) continue;
    const prevSerialized = prevById.get(item.id);
    if (prevSerialized === undefined || prevSerialized !== JSON.stringify(item)) {
      changed.push(item);
    }
  }
  return changed;
}

/**
 * Fast delta-only commit used when commit_fee_workflow hits 57014 statement timeout
 * on large tenants. Updates fee_workflow_state with optimistic revision locking first,
 * then upserts only the rows added or modified during the transaction.
 */
async function commitDeltaToSupabase(
  db: ReturnType<typeof createAdminClient>,
  tenant: string,
  revision: number,
  snapshot: WorkflowSnapshot,
  before: Record<string, any[]>
): Promise<number> {
  // 1. Optimistic revision check & state snapshot update
  const revResult =
    revision === 0
      ? await db
          .from('fee_workflow_state')
          .insert({ tenant_id: tenant, revision: 1, snapshot })
          .select('revision')
          .maybeSingle()
      : await db
          .from('fee_workflow_state')
          .update({ revision: revision + 1, snapshot, updated_at: new Date().toISOString() })
          .eq('tenant_id', tenant)
          .eq('revision', revision)
          .select('revision')
          .maybeSingle();

  if (revResult.error) {
    throw mapRpcCommitError(revResult.error, tenant, revision, 'commitDeltaToSupabase:fee_workflow_state');
  }
  if (!revResult.data) {
    throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
  }
  invalidateFeeRevisionCache(tenant);

  const changedAdmissions = getChangedRows(before.admissions, snapshot.admissions);
  const changedStudents = getChangedRows(before.students, snapshot.students);
  const changedFeeAccounts = getChangedRows(before.feeAccounts, snapshot.feeAccounts);
  const changedInstallments = getChangedRows(before.installments, snapshot.installments);
  const changedPayments = getChangedRows(before.studentPayments, snapshot.studentPayments);
  const changedReceipts = getChangedRows(before.receipts, snapshot.receipts);
  const changedOnboarding = getChangedRows(before.onboardingCases, snapshot.onboardingCases);
  const changedAuditLogs = getChangedRows(before.auditLogs, snapshot.auditLogs);

  const todayDate = new Date().toISOString().slice(0, 10);
  const contactIdByAdmissionId = new Map<string, string>();
  const contactIdByStudentId = new Map<string, string>();

  if (changedAdmissions.length > 0) {
    for (const adm of changedAdmissions as any[]) {
      let cId: string | null = adm.contact_id || null;
      if (!cId) {
        cId = await resolveContactId(db, {
          admissionId: adm.id || null,
          leadId: adm.lead_id || null,
          studentId: adm.student_id || null,
        });
      }
      if (!cId) {
        cId = await createContactRecord(db, tenant, {
          full_name: adm.student_name || 'Student',
          email: adm.email || null,
          phone: adm.phone || null,
          alternate_phone: adm.alternate_phone || null,
          dob: adm.dob || null,
          gender: adm.gender || null,
          current_address: adm.address || null,
          current_city: adm.city || null,
          state: adm.state || null,
          highest_qualification: adm.education || null,
          current_employment_status: adm.current_employment_status || null,
          total_work_experience:
            adm.experience_years !== undefined && adm.experience_years !== null
              ? String(adm.experience_years)
              : null,
          photo_url: adm.photo_url || null,
        });
      }
      if (cId) {
        adm.contact_id = cId;
        if (adm.id) contactIdByAdmissionId.set(String(adm.id), cId);
        if (adm.student_id) contactIdByStudentId.set(String(adm.student_id), cId);
      }
    }

    const rows = changedAdmissions.map((adm: any) => ({
      id: adm.id,
      ...(adm.contact_id ? { contact_id: adm.contact_id } : {}),
      admission_number: adm.admission_number,
      student_name: adm.student_name || 'Student',
      phone: adm.phone || '',
      email: adm.email || '',
      course_id: adm.course_id,
      training_mode: adm.training_mode || 'Online',
      admission_date: adm.admission_date || todayDate,
      course_fee: Number(adm.course_fee ?? 0),
      discount: Number(adm.discount ?? 0),
      discount_reason: adm.discount_reason ?? null,
      net_payable: Number(adm.net_payable ?? 0),
      payment_plan: adm.payment_plan || 'Full Payment',
      counsellor_id: adm.counsellor_id || null,
      status: adm.status || 'Confirmed',
      tenant_id: tenant,
      student_unique_id: adm.student_unique_id ?? null,
      our_bank_name: adm.our_bank_name ?? null,
      our_bank_account_name: adm.our_bank_account_name ?? null,
      our_bank_account_id: adm.our_bank_account_id ?? null,
      our_upi_details: adm.our_upi_details ?? null,
      lead_id: adm.lead_id || null,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await db.from('admissions').upsert(rows, { onConflict: 'id' });
    if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:admissions');
  }

  if (changedStudents.length > 0) {
    for (const stu of changedStudents as any[]) {
      let cId: string | null =
        stu.contact_id ||
        (stu.id ? contactIdByStudentId.get(String(stu.id)) : null) ||
        (stu.admission_id ? contactIdByAdmissionId.get(String(stu.admission_id)) : null) ||
        null;
      if (!cId) {
        cId = await resolveContactId(db, {
          studentId: stu.id || null,
          admissionId: stu.admission_id || null,
          leadId: stu.lead_id || null,
        });
      }
      if (!cId) {
        cId = await createContactRecord(db, tenant, {
          full_name: stu.full_name || 'Student',
          email: stu.email || null,
          phone: stu.phone || null,
          alternate_phone: stu.alternate_phone || null,
          dob: stu.dob || null,
          current_address: stu.address || null,
          current_city: stu.city || null,
          state: stu.state || null,
          photo_url: stu.photo_url || stu.profile_photo || null,
        });
      }
      if (cId) {
        stu.contact_id = cId;
      }
    }

    const rows = changedStudents.map((stu: any) => ({
      id: stu.id,
      ...(stu.contact_id ? { contact_id: stu.contact_id } : {}),
      admission_id: stu.admission_id || null,
      student_code: stu.student_code,
      admission_number: stu.admission_number,
      full_name: stu.full_name || 'Student',
      email: stu.email || '',
      phone: stu.phone || '',
      course_id: stu.course_id || null,
      total_fee: Number(stu.total_fee ?? 0),
      paid_amount: Number(stu.paid_amount ?? 0),
      outstanding_amount: Number(stu.outstanding_amount ?? 0),
      status: stu.status || 'Active',
      tenant_id: tenant,
      student_unique_id: stu.student_unique_id ?? null,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await db.from('students').upsert(rows, { onConflict: 'id' });
    if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:students');

    const lmsAccessRows: Array<{ user_id: string; tenant_id: string; enabled: boolean; updated_at: string }> = [];
    for (const stu of changedStudents as any[]) {
      if (stu.onboarding_required && stu.user_id) {
        const caseRecord = (snapshot.onboardingCases || []).find((oc: any) => oc.admission_id === stu.admission_id);
        const requiredKeys = [
          'admission_confirmation',
          'student_details_verification',
          'document_verification',
          'course_confirmation',
          'batch_allocation',
          'fee_clearance_verification',
        ];
        const enabled =
          Boolean(caseRecord?.lms_account_created) &&
          (caseRecord?.status || 'blocked') !== 'blocked' &&
          requiredKeys.every((k) => Boolean(caseRecord?.checklist?.[k]?.completed));
        lmsAccessRows.push({
          user_id: stu.user_id,
          tenant_id: tenant,
          enabled,
          updated_at: new Date().toISOString(),
        });
      }
    }
    if (lmsAccessRows.length > 0) {
      await db.from('student_lms_access').upsert(lmsAccessRows, { onConflict: 'user_id' });
    }
  }

  if (changedFeeAccounts.length > 0) {
    const validStatuses = new Set(['Paid', 'Partial', 'Pending', 'Overdue']);
    const rows = changedFeeAccounts.map((fa: any) => ({
      id: fa.id,
      student_id: fa.student_id,
      admission_id: fa.admission_id,
      original_fee: Number(fa.original_fee ?? 0),
      discount: Number(fa.discount ?? 0),
      net_payable: Number(fa.net_payable ?? 0),
      collected_amount: Number(fa.paid_amount ?? 0),
      outstanding_balance: Number(fa.outstanding_amount ?? 0),
      status: validStatuses.has(fa.status) ? fa.status : 'Pending',
      tenant_id: tenant,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await db.from('student_fee_accounts').upsert(rows, { onConflict: 'id' });
    if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:student_fee_accounts');
  }

  if (changedInstallments.length > 0) {
    const validStatuses = new Set(['Paid', 'Partial', 'Upcoming', 'Overdue']);
    const rows = changedInstallments.map((inst: any) => ({
      id: toDeterministicUuid('inst', tenant, String(inst.id)),
      fee_account_id: inst.fee_account_id,
      installment_number: Number(inst.installment_number ?? 1),
      due_date: inst.due_date || todayDate,
      due_amount: Number(inst.due_amount ?? inst.amount ?? 0),
      paid_amount: Number(inst.paid_amount ?? 0),
      status: validStatuses.has(inst.status) ? inst.status : 'Upcoming',
      paid_at: inst.paid_at || null,
      tenant_id: tenant,
    }));
    const { error } = await db.from('installments').upsert(rows, { onConflict: 'id' });
    if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:installments');
  }

  if (changedPayments.length > 0) {
    const feeAccountByStudent = new Map<string, string>();
    for (const fa of snapshot.feeAccounts || []) {
      if (fa?.student_id && fa?.id) feeAccountByStudent.set(fa.student_id, fa.id);
    }
    const rows = changedPayments.map((pay: any) => {
      const amount = Number(pay.amount_paid ?? 0);
      if (amount <= 0) {
        throw new Error('Payment amount must be greater than zero');
      }
      return {
        id: toDeterministicUuid('pay', tenant, String(pay.id)),
        external_payment_id: String(pay.id),
        receipt_number: pay.receipt_number || `PENDING-${pay.id}`,
        fee_account_id: feeAccountByStudent.get(pay.student_id) || null,
        student_id: pay.student_id,
        amount,
        payment_mode: pay.payment_mode || 'UPI',
        transaction_reference: (pay.transaction_reference || pay.bank_upi_reference || '').trim() || null,
        payment_date: pay.payment_date || todayDate,
        collected_by: pay.recorded_by || pay.verified_by || null,
        remarks: pay.notes ?? null,
        our_bank_profile_id: pay.our_bank_profile_id ?? null,
        our_bank_name: pay.our_bank_name ?? null,
        our_bank_account_name: pay.our_bank_account_name ?? null,
        our_bank_account_id: pay.our_bank_account_id ?? null,
        our_upi_details: pay.our_upi_details ?? null,
        status: pay.status || 'Pending Approval',
        verification_status: pay.verification_status || 'Pending Verification',
        verified_by: pay.verified_by || null,
        verified_at: pay.verified_at || null,
        rejection_reason: pay.rejection_reason ?? null,
        tenant_id: tenant,
      };
    });
    const { error } = await db.from('payments').upsert(rows, { onConflict: 'id' });
    if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:payments');
  }

  if (changedReceipts.length > 0) {
    const newReceipts: any[] = [];
    for (const rcpt of changedReceipts as any[]) {
      const issuer = UUID_REGEX.test(String(rcpt.issued_by || ''))
        ? String(rcpt.issued_by)
        : UUID_REGEX.test(String(rcpt.authorized_by || ''))
        ? String(rcpt.authorized_by)
        : null;
      if (!issuer) {
        throw new Error('Database failure: Receipt issuer identity is missing or invalid. Please sign in again and retry.');
      }
      const { data: issuerProfile } = await db
        .from('profiles')
        .select('id, role, is_active, tenant_id')
        .eq('id', issuer)
        .eq('tenant_id', tenant)
        .maybeSingle();
      if (!issuerProfile || !issuerProfile.is_active || !['accountant', 'admin', 'super_admin'].includes(issuerProfile.role)) {
        throw new Error('Forbidden: Receipt issuer is unauthorized, inactive, or belongs to a different tenant.');
      }
      const rawPayId = String(rcpt.payment_id || '');
      newReceipts.push({
        id: toDeterministicUuid('rcpt', tenant, String(rcpt.id)),
        receipt_number: rcpt.receipt_number,
        payment_id: UUID_REGEX.test(rawPayId)
          ? rawPayId
          : toDeterministicUuid('pay', tenant, rawPayId.replace(/^pay-/, '')),
        student_id: rcpt.student_id,
        student_name: rcpt.student_name || 'Student',
        student_code: rcpt.student_code || '',
        course_name: rcpt.course_name || 'Course',
        amount: Number(rcpt.payment_amount ?? rcpt.amount ?? 0),
        amount_in_words: rcpt.amount_in_words || '',
        payment_mode: rcpt.payment_mode || 'UPI',
        transaction_reference: (rcpt.transaction_reference || '').trim() || null,
        receipt_date: rcpt.payment_date || todayDate,
        issued_by: issuer,
        tenant_id: tenant,
      });
    }
    if (newReceipts.length > 0) {
      const { error } = await db
        .from('receipts')
        .upsert(newReceipts, { onConflict: 'receipt_number', ignoreDuplicates: true });
      if (error) throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:receipts');
    }
  }

  if (changedOnboarding.length > 0) {
    const validOnbStatuses = new Set(['pending', 'in_progress', 'blocked', 'completed']);
    const rows = changedOnboarding.map((oc: any) => {
      const normStatus = String(oc.status || '').toLowerCase().replace(/\s+/g, '_');
      return {
        id: toDeterministicUuid('onb', tenant, String(oc.id)),
        case_number: oc.case_number || `ONB-${oc.admission_number}`,
        admission_id: oc.admission_id,
        admission_number: oc.admission_number,
        student_id: oc.student_id,
        course_id: oc.course_id || null,
        course_name: oc.course_name || 'Course',
        status: validOnbStatuses.has(normStatus) ? normStatus : 'in_progress',
        checklist: oc.checklist || {},
        documents: oc.documents || [],
        assigned_staff_id: oc.assigned_staff_id || null,
        assigned_staff_name: oc.assigned_staff_name || null,
        tenant_id: tenant,
        updated_at: new Date().toISOString(),
      };
    });
    const { error } = await db.from('onboarding_cases').upsert(rows, { onConflict: 'id' });
    if (error) {
      if ((error.code === '42703' || error.code === 'PGRST204') && /assigned_staff/i.test(error.message || '')) {
        const stripped = rows.map(({ assigned_staff_id: _sid, assigned_staff_name: _sname, ...rest }) => rest);
        const { error: retryErr } = await db.from('onboarding_cases').upsert(stripped, { onConflict: 'id' });
        if (retryErr) throw mapRpcCommitError(retryErr, tenant, revision, 'commitDeltaToSupabase:onboarding_cases');
      } else {
        throw mapRpcCommitError(error, tenant, revision, 'commitDeltaToSupabase:onboarding_cases');
      }
    }
  }

  if (changedAuditLogs.length > 0) {
    const rows = changedAuditLogs.map((aud: any) => ({
      id: toDeterministicUuid('aud', tenant, String(aud.id)),
      user_id: UUID_REGEX.test(String(aud.user_id || '')) ? aud.user_id : null,
      user_email: aud.user_name || 'system@next-generpsolutions.com',
      module: aud.module || 'FINANCE',
      action: aud.action || 'WORKFLOW_EVENT',
      record_id: aud.record_id ?? null,
      payload: aud.new_value || {},
    }));
    await db.from('audit_logs').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  }

  return Number(revResult.data.revision) || revision + 1;
}

let currentPostCommitTasks: Array<() => Promise<void>> | null = null;

/**
 * Register an external action (emails, WhatsApp, webhooks) to run ONLY
 * after the database transaction successfully commits. Discarded if transaction conflicts or aborts.
 */
export function onTransactionCommit(task: () => Promise<void>): void {
  if (currentPostCommitTasks) {
    currentPostCommitTasks.push(task);
  } else {
    task().catch((err) => console.warn('Post-commit task failed outside transaction:', err));
  }
}

function mapRpcCommitError(
  error: { code?: string; message?: string; details?: string; hint?: string; constraint?: string },
  tenant: string,
  revision: number,
  source = 'unknown'
): Error {
  const pgCode = error.code;
  const pgMsg = error.message || '';
  console.error('[paymentTransaction] RPC commit failed:', {
    source,
    code: pgCode,
    message: pgMsg,
    tenant,
    expectedRevision: revision,
  });
  if (pgCode === '40001' || pgMsg.includes('Conflict: workflow revision changed')) {
    return new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
  }
  if (pgMsg.includes('Receipt issuer identity')) {
    return new Error('Database failure: Receipt issuer identity is missing or invalid. Please sign in again and retry.');
  }
  if (pgCode === '22023' && pgMsg) {
    return new Error(pgMsg);
  }
  if (pgCode === '42501' || pgMsg.includes('Unauthorized or inactive receipt issuer')) {
    return new Error('Forbidden: Receipt issuer is unauthorized, inactive, or belongs to a different tenant.');
  }
  if (pgCode === '23505') {
    const constraint = error.constraint || '';
    if (constraint === 'payments_transaction_reference_key' || pgMsg.includes('payments_transaction_reference_key')) {
      return new Error('Conflict: This transaction reference is already associated with another payment.');
    }
    if (
      constraint === 'payments_receipt_number_key' ||
      constraint === 'receipts_receipt_number_key' ||
      pgMsg.includes('payments_receipt_number_key') ||
      pgMsg.includes('receipts_receipt_number_key')
    ) {
      return new Error('Conflict: Receipt number already exists. No payment was verified. Contact Accounts support.');
    }
    if (constraint === 'receipts_payment_id_key' || pgMsg.includes('receipts_payment_id_key')) {
      return new Error('Conflict: This payment already has an issued receipt. Refresh and review the payment.');
    }
    if (
      constraint === 'onboarding_cases_case_number_key' ||
      pgMsg.includes('onboarding_cases_case_number_key')
    ) {
      return new Error('Conflict: Duplicate onboarding case number generated. Please retry.');
    }
    if (
      constraint === 'admissions_admission_number_key' ||
      pgMsg.includes('admissions_admission_number_key')
    ) {
      return new Error('Conflict: Duplicate admission number generated. Please retry.');
    }
    if (
      constraint === 'students_student_code_key' ||
      pgMsg.includes('students_student_code_key')
    ) {
      return new Error('Conflict: Duplicate student code generated. Please retry.');
    }
    if (constraint === 'students_email_key' || pgMsg.includes('students_email_key')) {
      return new Error('Conflict: A student with this email address already exists.');
    }
    const detail = constraint || pgMsg;
    return new Error(
      `Conflict: A duplicate database record prevented this operation${detail ? ` (${detail})` : ''}.`
    );
  }
  if (pgCode === '57014' || /statement timeout|canceling statement/i.test(pgMsg)) {
    return new Error('Database timeout: Payment verification timed out while committing. Please retry.');
  }
  const detailSuffix = pgMsg ? ` (${pgCode ? `${pgCode}: ` : ''}${pgMsg})` : '';
  return new Error(`Database failure: Payment verification could not be completed. Please try again after checking the transaction status.${detailSuffix}`);
}

function upsertScopedArray<T extends { id?: string }>(arr: T[], incoming: T | T[] | null | undefined): T[] {
  const list = Array.isArray(arr) ? [...arr] : [];
  const items = Array.isArray(incoming) ? incoming : incoming ? [incoming] : [];
  for (const item of items) {
    if (!item?.id) continue;
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...item };
    else list.unshift(item);
  }
  return list;
}

/**
 * Fast delta-only atomic transaction for single-payment Update & Approve.
 * Fetches & commits only the affected payment/student/fee/receipt/audit delta (~4 KB)
 * instead of the full 2.6 MB tenant snapshot, falling back to full paymentTransaction
 * if the delta RPC is not yet deployed.
 */
export function paymentTransactionDelta<T>(
  actor: UserProfile,
  paymentId: string,
  operation: () => Promise<T> | T
): Promise<T> {
  if (!isLiveSupabaseEnabled()) {
    return paymentTransaction(actor, operation, false, false);
  }

  const run = transactionQueue.then(async () => {
    const tenant = tenantId(actor);
    const db = createAdminClient();
    const deltaStartMs = Date.now();

    let ctxRes = await db.rpc('get_payment_delta_context', {
      p_tenant: tenant,
      p_payment_id: paymentId,
    });

    const isRpcMissing = (err: any) =>
      Boolean(
        err &&
          (err.code === 'PGRST202' ||
            err.code === '42883' ||
            /get_payment_delta_context/i.test(err.message || ''))
      );

    // If caller passed a normalized public.payments UUID (or pay-<id>) that didn't match
    // snapshot.studentPayments[].id directly, resolve external_payment_id and retry once.
    if (!ctxRes.error && !ctxRes.data?.found) {
      const strippedId = paymentId.replace(/^pay-/, '');
      if (UUID_REGEX.test(strippedId)) {
        const { data: normPay } = await db
          .from('payments')
          .select('id, external_payment_id')
          .eq('tenant_id', tenant)
          .eq('id', strippedId)
          .maybeSingle();
        if (normPay?.external_payment_id && normPay.external_payment_id !== paymentId) {
          ctxRes = await db.rpc('get_payment_delta_context', {
            p_tenant: tenant,
            p_payment_id: String(normPay.external_payment_id),
          });
        }
      }
    }

    const rpcMissing = isRpcMissing(ctxRes.error);

    if (rpcMissing || ctxRes.error || !ctxRes.data?.found) {
      const reason = rpcMissing
        ? 'rpc_missing'
        : ctxRes.error
          ? `rpc_error (${ctxRes.error.code || 'unknown'}: ${ctxRes.error.message})`
          : 'payment_not_in_snapshot';
      console.warn('[paymentTransactionDelta] Falling back to full transaction:', {
        tenant,
        paymentId,
        reason,
        elapsedMs: Date.now() - deltaStartMs,
      });
      return null;
    }

    const ctx = ctxRes.data as Record<string, any>;
    const revision = Number(ctx.revision || 0);

    // Hydrate only the scoped entities for this payment & student
    store.studentPayments = upsertScopedArray(store.studentPayments, [
      ...(ctx.studentPayments || []),
      ...(ctx.studentPayment ? [ctx.studentPayment] : []),
    ]);
    store.payments = upsertScopedArray(store.payments, ctx.payments || []);
    if (ctx.studentFee) store.studentFees = upsertScopedArray(store.studentFees, ctx.studentFee);
    if (ctx.feeAccount) store.feeAccounts = upsertScopedArray(store.feeAccounts, ctx.feeAccount);
    if (ctx.student) store.students = upsertScopedArray(store.students, ctx.student);
    if (ctx.admission) store.admissions = upsertScopedArray(store.admissions, ctx.admission);
    store.receipts = upsertScopedArray(store.receipts, ctx.receipts || []);
    if (ctx.onboardingCase) store.onboardingCases = upsertScopedArray(store.onboardingCases, ctx.onboardingCase);

    const userIndex = store.users.findIndex((u) => u.id === actor.id);
    if (userIndex < 0) store.users.push(actor);
    else store.users[userIndex] = actor;

    const prevAuditLen = (store.auditLogs || []).length;
    const originalPersist = store.persist;
    const previousPostCommitTasks = currentPostCommitTasks;
    const postCommitTasks: Array<() => Promise<void>> = [];
    store.persist = () => {};
    currentPostCommitTasks = postCommitTasks;

    // Delta hydration only loads this single student's receipts/payments; query the
    // global max REC-YYYY-NNNNNN sequence from Postgres so newly issued receipt numbers
    // never collide with another student's existing receipt.
    const receiptYear = new Date().getFullYear();
    // 6 underscores match exact 6-digit REC-YYYY-NNNNNN format (excludes shorter legacy
    // REC-YYYY-NNNN numbers that sort lexicographically higher in Postgres DESC order).
    const receiptPattern = `REC-${receiptYear}-______`;
    try {
      const [maxRcptRes, maxPayRes] = await Promise.all([
        db
          .from('receipts')
          .select('receipt_number')
          .like('receipt_number', receiptPattern)
          .order('receipt_number', { ascending: false })
          .limit(5),
        db
          .from('payments')
          .select('receipt_number')
          .like('receipt_number', receiptPattern)
          .order('receipt_number', { ascending: false })
          .limit(5),
      ]);
      let maxSeq = 0;
      for (const row of [...(maxRcptRes.data || []), ...(maxPayRes.data || [])] as Array<{ receipt_number?: string }>) {
        const seq = parseReceiptSequenceNumber(row?.receipt_number, receiptYear);
        if (seq > maxSeq) maxSeq = seq;
      }
      if (maxSeq > 0) setReceiptSequenceFloor(receiptYear, maxSeq);
    } catch (seqErr) {
      console.warn('[paymentTransactionDelta] Failed to query max receipt sequence:', seqErr);
    }

    try {
      const result = await operation();
      const spId = ctx.studentPayment?.id || paymentId.replace(/^pay-/, '');
      const updatedSp = (store.studentPayments || []).find(
        (p) => p.id === spId || p.id === paymentId || `pay-${p.id}` === paymentId
      );
      const updatedLeg = (store.payments || []).find(
        (p) => p.id === spId || p.id === `pay-${spId}` || p.id === paymentId
      );
      const updatedFee = updatedSp
        ? (store.studentFees || []).find((f) => f.id === updatedSp.fee_id)
        : null;
      const updatedFa = updatedSp
        ? (store.feeAccounts || []).find(
            (fa) => fa.student_id === updatedSp.student_id || fa.id === `fa-${updatedSp.fee_id}`
          )
        : null;
      const updatedStu = updatedSp
        ? (store.students || []).find((s) => s.id === updatedSp.student_id)
        : null;
      const updatedRcpt = updatedSp
        ? (store.receipts || []).find(
            (r) =>
              r.payment_id === updatedSp.id ||
              r.payment_id === `pay-${updatedSp.id}` ||
              (updatedSp.receipt_number && r.receipt_number === updatedSp.receipt_number)
          )
        : null;
      const updatedOc = updatedSp
        ? (store.onboardingCases || []).find((oc) => oc.student_id === updatedSp.student_id)
        : null;
      const newAudits = (store.auditLogs || []).slice(0, Math.max(0, (store.auditLogs || []).length - prevAuditLen));

      const commitStartMs = Date.now();
      const commitRes = await db.rpc('commit_fee_payment_delta', {
        p_tenant: tenant,
        p_revision: revision,
        p_delta: {
          studentPayment: updatedSp || null,
          payment: updatedLeg || null,
          studentFee: updatedFee || null,
          feeAccount: updatedFa || null,
          student: updatedStu || null,
          receipt: updatedRcpt || null,
          onboardingCase: updatedOc || null,
          auditLog: newAudits[0] || null,
        },
      });

      if (commitRes.error) {
        throw mapRpcCommitError(commitRes.error as any, tenant, revision, 'commit_fee_payment_delta');
      }

      console.info('[paymentTransactionDelta] Committed delta:', {
        tenant,
        paymentId,
        ctxElapsedMs: commitStartMs - deltaStartMs,
        commitElapsedMs: Date.now() - commitStartMs,
        totalElapsedMs: Date.now() - deltaStartMs,
      });

      hydrationCacheByTenant.set(tenant, { revision: revision + 1, hydratedAt: Date.now() });

      currentPostCommitTasks = previousPostCommitTasks;
      for (const task of postCommitTasks) {
        try {
          await task();
        } catch (taskErr) {
          console.warn('Post-commit task execution error:', taskErr);
        }
      }

      return { ok: true as const, value: result };
    } finally {
      clearReceiptSequenceFloor();
      currentPostCommitTasks = previousPostCommitTasks;
      store.persist = originalPersist;
    }
  });

  transactionQueue = run.catch(() => {});
  return run.then((res) => {
    if (res === null) {
      return paymentTransaction(actor, operation, false, false);
    }
    return res.value;
  });
}

/** Fetch all rows from a Supabase table in 1,000-row pages so PostgREST row caps do not truncate normalized hydration. */
export async function fetchPagedNormalizedRows(
  buildQuery: () => any,
  pageSize = 1000,
): Promise<{ data: any[] | null; error: any }> {
  const rows: any[] = [];
  const seenIds = new Set<string>();
  let from = 0;
  while (true) {
    const query = buildQuery();
    if (!query || typeof query.range !== 'function') {
      return await query;
    }
    const orderedQuery = typeof query.order === 'function' ? query.order('id', { ascending: true }) : query;
    const { data, error } = await orderedQuery.range(from, from + pageSize - 1);
    if (error) {
      return { data: null, error };
    }
    const batch = Array.isArray(data) ? data : [];
    for (const row of batch) {
      if (row && typeof row.id === 'string') {
        if (seenIds.has(row.id)) continue;
        seenIds.add(row.id);
      }
      rows.push(row);
    }
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }
  return { data: rows, error: null };
}

/** Serialize the local adapter; use compare-and-swap for cross-process PostgreSQL commits.
 * All financial effects, receipts, audits and in-app notifications commit in one row update.
 * A stale writer fails with 409; no partial ledger changes or external effects escape.
 */
export function paymentTransaction<T>(actor: UserProfile, operation: () => Promise<T> | T, readOnly = false, requireFresh = false): Promise<T> {
  const execute = async (): Promise<T> => {
    const live = isLiveSupabaseEnabled();
    const tenant = tenantId(actor);
    const db = live ? createAdminClient() : null;
    let revision = 0;
    if (db) {
      const hydrateFromRemote = async () => {
        try {
          const shouldHydrateNormalized = isLiveSupabaseEnabled() || isProductionEnvironment();
          const [state, roster, admsRes, studsRes, paysRes, rcptsRes, onbRes] = await Promise.all([
            db.from('fee_workflow_state').select('revision, snapshot').eq('tenant_id', tenant).maybeSingle(),
            tenant === 'default'
              ? db.from('profiles').select(PROFILE_AUTH_COLUMNS).or('tenant_id.eq.default,tenant_id.is.null')
              : db.from('profiles').select(PROFILE_AUTH_COLUMNS).eq('tenant_id', tenant),
            shouldHydrateNormalized
              ? fetchPagedNormalizedRows(() => db.from('admissions').select(ADMISSION_WORKFLOW_COLUMNS).eq('tenant_id', tenant))
              : Promise.resolve({ data: null, error: null }),
            shouldHydrateNormalized
              ? fetchPagedNormalizedRows(() => db.from('students').select('id, student_code, full_name, email, phone, total_fee, paid_amount, outstanding_amount, institute_id, institute_name').eq('tenant_id', tenant))
              : Promise.resolve({ data: null, error: null }),
            shouldHydrateNormalized
              ? fetchPagedNormalizedRows(() => db.from('payments').select('id, external_payment_id, amount, receipt_number').eq('tenant_id', tenant))
              : Promise.resolve({ data: null, error: null }),
            shouldHydrateNormalized
              ? fetchPagedNormalizedRows(() => db.from('receipts').select('id, payment_id, receipt_number, amount, institute_id, institute_name').eq('tenant_id', tenant))
              : Promise.resolve({ data: null, error: null }),
            shouldHydrateNormalized
              ? fetchPagedNormalizedRows(() => db.from('onboarding_cases').select(ONBOARDING_CASE_DETAIL_COLUMNS))
              : Promise.resolve({ data: null, error: null }),
          ]);
          const { data, error } = state;
          if (error) {
            if (readOnly && !requireFresh && !live && !isProductionEnvironment()) {
              console.warn('[paymentTransaction] Database query failed in readOnly mode:', error.message);
            } else {
              throw new Error(`Payment database unavailable: ${error.message}`);
            }
          }
          if (roster.error) {
            throw new Error('Payment database unavailable: Could not verify the current staff roster.');
          }
          if (Array.isArray(roster.data)) {
            const existingUsersById = new Map((store.users || []).map((u) => [u.id, u]));
            for (const row of roster.data as any[]) {
              if (!row?.id) continue;
              const existing = existingUsersById.get(row.id);
              if (existing) {
                Object.assign(existing, {
                  email: row.email ?? existing.email,
                  full_name: row.full_name ?? existing.full_name,
                  role: row.role ?? existing.role,
                  phone: row.phone ?? existing.phone,
                  is_active: typeof row.is_active === 'boolean' ? row.is_active : existing.is_active,
                  tenant_id: row.tenant_id || existing.tenant_id || tenant,
                  assigned_course_ids: row.assigned_course_ids ?? existing.assigned_course_ids,
                });
              } else {
                const hydratedUser = {
                  id: row.id,
                  email: row.email || '',
                  full_name: row.full_name || 'Staff Member',
                  role: row.role || 'counsellor',
                  phone: row.phone || undefined,
                  is_active: typeof row.is_active === 'boolean' ? row.is_active : true,
                  tenant_id: row.tenant_id || tenant,
                  assigned_course_ids: row.assigned_course_ids || [],
                  created_at: row.created_at || new Date().toISOString(),
                } as UserProfile;
                store.users.push(hydratedUser);
                existingUsersById.set(row.id, hydratedUser);
              }
            }
          }
          if (data) {
            revision = data.revision;
            setCachedFeeRevision(tenant, revision);
            mergeWorkflowSnapshot(data.snapshot, tenant);

            if (shouldHydrateNormalized) {
              if (admsRes.error) {
                throw new Error(`Payment database unavailable: Failed to load admissions (${admsRes.error.message}).`);
              } else {
                setCachedFeeRevision(tenant, 0);
              }
              if (studsRes.error) {
                throw new Error(`Payment database unavailable: Failed to load students (${studsRes.error.message}).`);
              }
              if (paysRes.error) {
                throw new Error(`Payment database unavailable: Failed to load payments (${paysRes.error.message}).`);
              }
              if (rcptsRes.error) {
                throw new Error(`Payment database unavailable: Failed to load receipts (${rcptsRes.error.message}).`);
              }

              const profileNameById = new Map<string, string>(
                (roster.data || [])
                  .filter((u: any) => Boolean(u?.id && u?.full_name))
                  .map((u: any): [string, string] => [String(u.id), String(u.full_name)])
              );
              if (Array.isArray(admsRes.data)) {
                const liveAdmMap = new Map(admsRes.data.map((r: any) => [r.id, r]));
                const existingAdmIds = new Set<string>();
                store.admissions = store.admissions
                  .filter((a) => tenantId(a) !== tenant || liveAdmMap.has(a.id))
                  .map((a) => {
                    existingAdmIds.add(a.id);
                    const row = liveAdmMap.get(a.id);
                    if (!row) return a;
                    const resolvedCounsellorId = row.counsellor_id || a.counsellor_id;
                    return {
                      ...a,
                      ...row,
                      tenant_id: tenant,
                      course_id: row.course_id || a.course_id,
                      status: row.status || a.status,
                      counsellor_id: resolvedCounsellorId,
                      counsellor_name:
                        row.counsellor_name ||
                        (resolvedCounsellorId ? profileNameById.get(resolvedCounsellorId) : undefined) ||
                        a.counsellor_name ||
                        undefined,
                      lead_id: row.lead_id || a.lead_id,
                      institute_id: row.institute_id ?? a.institute_id ?? null,
                      institute_name: row.institute_name ?? a.institute_name ?? null,
                    };
                  });
                for (const row of admsRes.data as any[]) {
                  if (!existingAdmIds.has(row.id)) {
                    store.admissions.push({
                      ...(row as any),
                      counsellor_name:
                        row.counsellor_name ||
                        (row.counsellor_id ? profileNameById.get(row.counsellor_id) : undefined) ||
                        undefined,
                      tenant_id: tenant,
                    });
                  }
                }
              }
              if (Array.isArray(studsRes.data)) {
                const liveStudMap = new Map(studsRes.data.map((r: any) => [r.id, r]));
                store.students = store.students
                  .filter((s) => tenantId(s) !== tenant || liveStudMap.has(s.id))
                  .map((s) => {
                    const row = liveStudMap.get(s.id);
                    if (!row) return s;
                    return {
                      ...s,
                      total_fee: typeof row.total_fee === 'number' ? row.total_fee : s.total_fee,
                      paid_amount: typeof row.paid_amount === 'number' ? row.paid_amount : s.paid_amount,
                      outstanding_amount: typeof row.outstanding_amount === 'number' ? row.outstanding_amount : s.outstanding_amount,
                      institute_id: row.institute_id ?? s.institute_id ?? null,
                      institute_name: row.institute_name ?? s.institute_name ?? null,
                    };
                  });
              }
              if (Array.isArray(paysRes.data)) {
                const livePayMap = new Map<string, any>();
                for (const r of paysRes.data as any[]) {
                  livePayMap.set(r.id, r);
                  if (r.external_payment_id) livePayMap.set(r.external_payment_id, r);
                }
                store.payments = store.payments
                  .filter((p) => tenantId(p) !== tenant || livePayMap.has(p.id))
                  .map((p) => {
                    const row = livePayMap.get(p.id);
                    if (!row) return p;
                    return {
                      ...p,
                      amount: typeof row.amount === 'number' ? row.amount : p.amount,
                      receipt_number: row.receipt_number || p.receipt_number,
                      payment_category: row.payment_category ?? p.payment_category,
                      fee_category: row.fee_category ?? p.fee_category,
                      server_type: row.server_type ?? p.server_type,
                      server_validity_months: row.server_validity_months ?? p.server_validity_months,
                      server_start_date: row.server_start_date ?? p.server_start_date,
                      server_expiry_date: row.server_expiry_date ?? p.server_expiry_date,
                      sap_allocation_id: row.sap_allocation_id ?? p.sap_allocation_id,
                    };
                  });
              }
              if (Array.isArray(rcptsRes.data)) {
                const liveRcptMap = new Map(rcptsRes.data.map((r: any) => [r.id, r]));
                store.receipts = store.receipts
                  .filter((r) => tenantId(r) !== tenant || liveRcptMap.has(r.id))
                  .map((r) => {
                    const row = liveRcptMap.get(r.id);
                    if (!row) return r;
                    return {
                      ...r,
                      payment_amount: typeof row.amount === 'number' ? row.amount : r.payment_amount,
                      receipt_number: row.receipt_number || r.receipt_number,
                      payment_category: row.payment_category ?? r.payment_category,
                      fee_category: row.fee_category ?? r.fee_category,
                      server_type: row.server_type ?? r.server_type,
                      server_validity_months: row.server_validity_months ?? r.server_validity_months,
                      server_start_date: row.server_start_date ?? r.server_start_date,
                      server_expiry_date: row.server_expiry_date ?? r.server_expiry_date,
                      sap_allocation_id: row.sap_allocation_id ?? r.sap_allocation_id,
                      institute_id: row.institute_id ?? r.institute_id ?? null,
                      institute_name: row.institute_name ?? r.institute_name ?? null,
                    };
                  });
              }
              const validStudentIds = new Set(store.students.filter((s) => tenantId(s) === tenant).map((s) => s.id));
              const validAdmissionIds = new Set(store.admissions.filter((a) => tenantId(a) === tenant).map((a) => a.id));
              const isValidOnboardingLink = (c: any) => {
                if (!c) return false;
                if (c.student_id && !validStudentIds.has(c.student_id)) return false;
                if (c.admission_id && !validAdmissionIds.has(c.admission_id)) return false;
                return Boolean(c.student_id || c.admission_id);
              };

              store.feeAccounts = store.feeAccounts.filter((fa) => tenantId(fa) !== tenant || validStudentIds.has(fa.student_id));
              store.studentFees = store.studentFees.filter((sf) => tenantId(sf) !== tenant || validStudentIds.has(sf.student_id));
              store.studentPayments = store.studentPayments.filter((sp) => tenantId(sp) !== tenant || validStudentIds.has(sp.student_id));

              if (!onbRes.error && Array.isArray(onbRes.data)) {
                const liveOnbById = new Map<string, any>();
                const liveOnbByAdmId = new Map<string, any>();
                const liveOnbByStuId = new Map<string, any>();
                const liveOnbByCaseNum = new Map<string, any>();
                for (const r of onbRes.data as any[]) {
                  if (r.id) liveOnbById.set(r.id, r);
                  if (r.admission_id) liveOnbByAdmId.set(r.admission_id, r);
                  if (r.student_id) liveOnbByStuId.set(r.student_id, r);
                  if (r.case_number) liveOnbByCaseNum.set(r.case_number, r);
                }
                const matchedDbIds = new Set<string>();
                const seenLogicalKeys = new Set<string>();
                const dedupedCases: any[] = [];
                const validStuMap = new Map(store.students.filter((s) => tenantId(s) === tenant).map((s) => [s.id, s]));
                const validAdmMap = new Map(store.admissions.filter((a) => tenantId(a) === tenant).map((a) => [a.id, a]));
                const hydrateOnbContact = (row: any) => {
                  const stu = row?.student_id ? validStuMap.get(row.student_id) : undefined;
                  const adm = row?.admission_id ? validAdmMap.get(row.admission_id) : undefined;
                  return {
                    ...row,
                    student_name: stu?.full_name || adm?.student_name || row.student_name || 'Student',
                    student_email: stu?.email ?? adm?.email ?? row.student_email ?? '',
                    student_phone: stu?.phone ?? adm?.phone ?? row.student_phone ?? '',
                    tenant_id: row.tenant_id || tenant,
                  };
                };
                for (const c of store.onboardingCases || []) {
                  if (tenantId(c) !== tenant) {
                    dedupedCases.push(c);
                    continue;
                  }
                  const row =
                    liveOnbById.get(c.id) ||
                    (c.admission_id ? liveOnbByAdmId.get(c.admission_id) : undefined) ||
                    (c.student_id ? liveOnbByStuId.get(c.student_id) : undefined) ||
                    (c.case_number ? liveOnbByCaseNum.get(c.case_number) : undefined);
                  // Never retain snapshot-only onboarding cases that were deleted from DB or whose student/admission no longer exists
                  if (!row) continue;
                  matchedDbIds.add(row.id);
                  const rowUpdated = row.updated_at ? new Date(row.updated_at).getTime() : 0;
                  const curUpdated = c.updated_at ? new Date(c.updated_at).getTime() : 0;
                  const merged = hydrateOnbContact(
                    rowUpdated >= curUpdated
                      ? { ...c, ...row, tenant_id: row.tenant_id || c.tenant_id || tenant }
                      : { ...row, ...c, tenant_id: row.tenant_id || c.tenant_id || tenant }
                  );
                  if (!isValidOnboardingLink(merged)) continue;
                  const logicalKey = merged.admission_id || merged.student_id || merged.case_number || merged.id;
                  if (seenLogicalKeys.has(logicalKey)) continue;
                  seenLogicalKeys.add(logicalKey);
                  dedupedCases.push(merged);
                }
                for (const row of onbRes.data as any[]) {
                  if (matchedDbIds.has(row.id)) continue;
                  const logicalKey = row.admission_id || row.student_id || row.case_number || row.id;
                  if (seenLogicalKeys.has(logicalKey)) continue;
                  if (isValidOnboardingLink(row)) {
                    seenLogicalKeys.add(logicalKey);
                    dedupedCases.push(hydrateOnbContact(row));
                  }
                }
                store.onboardingCases = dedupedCases;
              } else {
                store.onboardingCases = (store.onboardingCases || []).filter(
                  (c) => tenantId(c) !== tenant || isValidOnboardingLink(c)
                );
              }
            }
          } else {
            const tables = { users: 'profiles', students: 'students', admissions: 'admissions', feeAccounts: 'student_fee_accounts', installments: 'installments', payments: 'payments', receipts: 'receipts', onboardingCases: 'onboarding_cases' } as const;
            const bootstrapColumns: Partial<Record<keyof typeof tables, string>> = {
              students: STUDENT_DETAIL_COLUMNS,
              admissions: ADMISSION_WORKFLOW_COLUMNS,
              onboardingCases: ONBOARDING_CASE_DETAIL_COLUMNS,
            };
            const rows = await Promise.all(Object.entries(tables).map(async ([key, table]) => {
              const cols = bootstrapColumns[key as keyof typeof tables] || '*';
              const response = key === 'users' ? roster : await db.from(table).select(cols).eq('tenant_id', tenant);
              if (response.error) throw new Error(`Payment bootstrap failed: ${response.error.message}`);
              return { key, response };
            }));
            for (const { key, response } of rows) {
              (store as any)[key] = [...(store[key as keyof typeof tables] as any[]).filter((r) => tenantId(r) !== tenant), ...(response.data || [])];
            }
            for (const key of ['studentPayments', 'studentFees', 'studentFinancialLedgers'] as const) (store as any)[key] = store[key].filter((r) => tenantId(r) !== tenant);
            for (const payment of store.payments.filter((p) => tenantId(p) === tenant && !p.status)) {
              payment.status = store.receipts.some((r) => r.payment_id === payment.id && tenantId(r) === tenant) ? 'Success' : 'Pending';
            }
            store.reconcileAdmissionsAndStudents();
            store.reconcileDualLedgers();
          }
          const profileIds = new Set((roster.data || []).map((u) => u.id));
          store.users = [
            ...store.users.filter((u) => tenantId(u) !== tenant || (u.role === 'student' && !profileIds.has(u.id))),
            ...(roster.data || []) as UserProfile[],
          ];
          hydrationCacheByTenant.set(tenant, { revision, hydratedAt: Date.now() });
        } catch (dbErr: any) {
          if (readOnly && !requireFresh && !live && !isProductionEnvironment() && !dbErr?.message?.includes('current staff roster')) {
            console.warn('[paymentTransaction] Database network error in readOnly mode, using in-memory store:', dbErr?.message);
          } else {
            throw dbErr;
          }
        }
      };

      let skipFullHydration = false;
      if (readOnly) {
        const cached = hydrationCacheByTenant.get(tenant);
        if (cached && Date.now() - cached.hydratedAt < READ_HYDRATION_TTL_MS) {
          let currentRevision = getCachedFeeRevision(tenant);
          if (currentRevision === undefined) {
            const revCheck = await db
              .from('fee_workflow_state')
              .select('revision')
              .eq('tenant_id', tenant)
              .maybeSingle();
            if (revCheck.error) {
              throw new Error(`Payment database unavailable: ${revCheck.error.message}`);
            }
            if (revCheck.data) {
              currentRevision = Number(revCheck.data.revision);
              setCachedFeeRevision(tenant, currentRevision);
            } else {
              currentRevision = 0;
              setCachedFeeRevision(tenant, currentRevision);
            }
          }
          if (currentRevision !== undefined && currentRevision === cached.revision) {
            skipFullHydration = true;
          }
        }
      }

      if (!skipFullHydration) {
        if (readOnly) {
          let inflight = inflightHydrationByTenant.get(tenant);
          if (!inflight) {
            inflight = hydrateFromRemote().finally(() => {
              inflightHydrationByTenant.delete(tenant);
            });
            inflightHydrationByTenant.set(tenant, inflight);
          }
          await inflight;
        } else {
          await hydrateFromRemote();
        }
      }
    }
    const userIndex = store.users.findIndex((u) => u.id === actor.id);
    if (userIndex < 0) store.users.push(actor); else store.users[userIndex] = actor;
    const before = readOnly ? null : Object.fromEntries(workflowKeys.map((key) => [key, structuredClone(store[key])]));
    const originalPersist = store.persist;
    const previousPostCommitTasks = currentPostCommitTasks;
    let postCommitTasks: Array<() => Promise<void>> | null = null;
    if (!readOnly) {
      store.persist = () => {}; // no intermediate durable snapshots
      postCommitTasks = [];
      currentPostCommitTasks = postCommitTasks;
    }
    try {
      const result = await operation();
      if (!readOnly) {
        store.reconcileAdmissionsAndStudents();
        store.reconcileDualLedgers();
        const snapshot = workflowSnapshot(tenant);
        if (db) {
          const snapshotRowCount =
            (snapshot.admissions?.length || 0) +
            (snapshot.students?.length || 0) +
            (snapshot.studentPayments?.length || 0) +
            (snapshot.receipts?.length || 0);
          let useDeltaCommit =
            timedOutTenants.has(tenant) || snapshotRowCount > LARGE_SNAPSHOT_ROW_THRESHOLD;
          if (useDeltaCommit && !timedOutTenants.has(tenant)) {
            console.info('[paymentTransaction] Large snapshot detected; bypassing commit_fee_workflow loop:', {
              tenant,
              snapshotRowCount,
              threshold: LARGE_SNAPSHOT_ROW_THRESHOLD,
            });
          }
          if (!useDeltaCommit) {
            const response = await db.rpc('commit_fee_workflow', { p_tenant: tenant, p_revision: revision, p_snapshot: snapshot });
            if (response.error) {
              const pgCode = response.error.code;
              const pgMsg = response.error.message || '';
              if (pgCode === '57014' || /statement timeout|canceling statement/i.test(pgMsg)) {
                console.warn('[paymentTransaction] commit_fee_workflow timed out (57014); switching to fast delta commit for tenant:', tenant);
                timedOutTenants.add(tenant);
                useDeltaCommit = true;
              } else {
                throw mapRpcCommitError(response.error, tenant, revision, 'commit_fee_workflow');
              }
            } else if (!response.data) {
              throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
            }
            if (!response.error) invalidateFeeRevisionCache(tenant);
          }
          if (useDeltaCommit) {
            const deltaCommitStart = Date.now();
            await commitDeltaToSupabase(db, tenant, revision, snapshot, before as Record<string, any[]>);
            invalidateFeeRevisionCache(tenant);
            console.info('[paymentTransaction] Delta fallback commit completed:', {
              tenant,
              snapshotRowCount,
              elapsedMs: Date.now() - deltaCommitStart,
            });
          }
          hydrationCacheByTenant.set(tenant, { revision: revision + 1, hydratedAt: Date.now() });
        } else if (!store.persistSync()) {
          throw new Error('Payment storage failed; no changes were committed.');
        }
        currentPostCommitTasks = previousPostCommitTasks;
        if (postCommitTasks) {
          for (const task of postCommitTasks) {
            try {
              await task();
            } catch (taskErr) {
              console.warn('Post-commit task execution error:', taskErr);
            }
          }
        }
      }
      return result;
    } catch (error) {
      if (!readOnly && before) {
        currentPostCommitTasks = previousPostCommitTasks;
        Object.assign(store, before);
      }
      throw error;
    } finally {
      if (!readOnly) {
        store.persist = originalPersist;
      }
    }
  };
  if (readOnly) {
    return execute();
  }
  const run = transactionQueue.then(execute);
  transactionQueue = run.catch(() => {});
  return run;
}
