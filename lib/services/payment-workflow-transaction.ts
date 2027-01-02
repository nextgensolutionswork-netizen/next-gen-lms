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

let transactionQueue: Promise<unknown> = Promise.resolve();

const READ_HYDRATION_TTL_MS = 60_000;
const hydrationCacheByTenant = new Map<string, { revision: number; hydratedAt: number }>();
const inflightHydrationByTenant = new Map<string, Promise<void>>();

export function clearPaymentTransactionHydrationCache(tenant?: string): void {
  if (tenant) {
    hydrationCacheByTenant.delete(tenant);
    inflightHydrationByTenant.delete(tenant);
  } else {
    hydrationCacheByTenant.clear();
    inflightHydrationByTenant.clear();
  }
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

function buildWorkflowDelta(
  before: Record<string, any[]>,
  snapshot: WorkflowSnapshot,
  tenant: string
) {
  const scope = (arr: any[] | undefined) => (arr || []).filter((item) => !item?.tenant_id || item.tenant_id === tenant);
  return {
    admissions: getChangedRows(scope(before.admissions), snapshot.admissions),
    students: getChangedRows(scope(before.students), snapshot.students),
    feeAccounts: getChangedRows(scope(before.feeAccounts), snapshot.feeAccounts),
    installments: getChangedRows(scope(before.installments), snapshot.installments),
    studentPayments: getChangedRows(scope(before.studentPayments), snapshot.studentPayments),
    receipts: getChangedRows(scope(before.receipts), snapshot.receipts),
    onboardingCases: getChangedRows(scope(before.onboardingCases), snapshot.onboardingCases),
    auditLogs: getChangedRows(scope(before.auditLogs), snapshot.auditLogs),
  };
}

/**
 * Atomic delta-only commit used when commit_fee_workflow hits 57014 statement timeout
 * on large tenants. Executes inside a single PostgreSQL transaction via
 * commit_fee_workflow_delta so no partial writes can ever commit on error or timeout.
 */
async function commitDeltaToSupabase(
  db: ReturnType<typeof createAdminClient>,
  tenant: string,
  revision: number,
  snapshot: WorkflowSnapshot,
  before: Record<string, any[]>
): Promise<number> {
  const delta = buildWorkflowDelta(before, snapshot, tenant);
  const response = await db.rpc('commit_fee_workflow_delta', {
    p_tenant: tenant,
    p_revision: revision,
    p_snapshot: snapshot,
    p_delta: delta,
  });

  if (response.error) {
    throw mapRpcCommitError(response.error, tenant, revision);
  }
  if (!response.data) {
    throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
  }

  return Number(response.data) || revision + 1;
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

function withStatusCode(message: string, statusCode: number): Error {
  const err = new Error(message);
  (err as any).statusCode = statusCode;
  return err;
}

function mapRpcCommitError(error: { code?: string; message?: string; details?: string; hint?: string; constraint?: string }, tenant: string, revision: number): Error {
  const pgCode = error.code;
  const pgMsg = error.message || '';
  console.error('[paymentTransaction] RPC commit failed:', {
    code: pgCode,
    message: pgMsg,
    tenant,
    expectedRevision: revision,
  });
  if (pgCode === '40001' || pgMsg.includes('Conflict: workflow revision changed')) {
    return withStatusCode('Conflict: This payment was updated by another user. Review the latest payment details before continuing.', 409);
  }
  if (pgMsg.includes('Receipt issuer identity')) {
    return new Error('Database failure: Receipt issuer identity is missing or invalid. Please sign in again and retry.');
  }
  if (pgCode === '22023' && pgMsg) {
    return withStatusCode(pgMsg, 400);
  }
  if (pgCode === '42501' || pgMsg.includes('Unauthorized or inactive receipt issuer')) {
    return withStatusCode('Forbidden: Receipt issuer is unauthorized, inactive, or belongs to a different tenant.', 403);
  }
  if (pgCode === '23505') {
    const constraint = error.constraint || '';
    if (constraint === 'students_admission_id_key' || pgMsg.includes('students_admission_id_key')) {
      return withStatusCode(
        'Conflict: A student record already exists for this admission. Refresh and review the existing admission before retrying.',
        409
      );
    }
    if (constraint === 'payments_transaction_reference_key' || pgMsg.includes('payments_transaction_reference_key')) {
      return withStatusCode('Conflict: This transaction reference is already associated with another payment.', 409);
    }
    if (
      constraint === 'payments_receipt_number_key' ||
      constraint === 'receipts_receipt_number_key' ||
      pgMsg.includes('payments_receipt_number_key') ||
      pgMsg.includes('receipts_receipt_number_key')
    ) {
      return withStatusCode('Conflict: Receipt number already exists. No payment was verified. Contact Accounts support.', 409);
    }
    if (constraint === 'receipts_payment_id_key' || pgMsg.includes('receipts_payment_id_key')) {
      return withStatusCode('Conflict: This payment already has an issued receipt. Refresh and review the payment.', 409);
    }
    if (
      constraint === 'onboarding_cases_case_number_key' ||
      pgMsg.includes('onboarding_cases_case_number_key')
    ) {
      return withStatusCode('Conflict: Duplicate onboarding case number generated. Please retry.', 409);
    }
    if (
      constraint === 'admissions_admission_number_key' ||
      pgMsg.includes('admissions_admission_number_key')
    ) {
      return withStatusCode('Conflict: Duplicate admission number generated. Please retry.', 409);
    }
    if (
      constraint === 'students_student_code_key' ||
      pgMsg.includes('students_student_code_key')
    ) {
      return withStatusCode('Conflict: Duplicate student code generated. Please retry.', 409);
    }
    if (constraint === 'students_email_key' || pgMsg.includes('students_email_key')) {
      return withStatusCode('Conflict: A student with this email address already exists.', 409);
    }
    const detail = constraint || pgMsg;
    return withStatusCode(
      `Conflict: A duplicate database record prevented this operation${detail ? ` (${detail})` : ''}.`,
      409
    );
  }
  if (pgCode === '57014' || /statement timeout|canceling statement/i.test(pgMsg)) {
    return withStatusCode('Database timeout: Payment verification timed out while committing. Please retry.', 504);
  }
  const detailSuffix = pgMsg ? ` (${pgCode ? `${pgCode}: ` : ''}${pgMsg})` : '';
  return withStatusCode(`Database failure: Payment verification could not be completed. Please try again after checking the transaction status.${detailSuffix}`, 500);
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

    const ctxRes = await db.rpc('get_payment_delta_context', {
      p_tenant: tenant,
      p_payment_id: paymentId,
    });

    const rpcMissing =
      ctxRes.error &&
      (ctxRes.error.code === 'PGRST202' ||
        ctxRes.error.code === '42883' ||
        /get_payment_delta_context/i.test(ctxRes.error.message || ''));

    if (rpcMissing || ctxRes.error || !ctxRes.data?.found) {
      if (ctxRes.error && !rpcMissing) {
        console.warn('[paymentTransactionDelta] Falling back to full transaction:', ctxRes.error.message);
      }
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
        throw mapRpcCommitError(commitRes.error as any, tenant, revision);
      }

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

const STUDENT_WORKFLOW_HYDRATION_COLUMNS =
  'id, user_id, admission_id, student_code, admission_number, full_name, email, phone, alternate_phone, photo_url, profile_photo, address, state, state_code, gstin, course_id, batch_id, trainer_id, joining_date, status, total_fee, paid_amount, outstanding_amount, attendance_percentage, course_progress, placement_status, created_at, updated_at, tenant_id, institute_id, institute_name, student_unique_id';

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
              ? fetchPagedNormalizedRows(() => db.from('students').select(STUDENT_WORKFLOW_HYDRATION_COLUMNS).eq('tenant_id', tenant))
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
            mergeWorkflowSnapshot(data.snapshot, tenant);

            if (shouldHydrateNormalized) {
              if (admsRes.error) {
                throw new Error(`Payment database unavailable: Failed to load admissions (${admsRes.error.message}).`);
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
                const existingStudIds = new Set<string>();
                store.students = store.students
                  .filter((s) => tenantId(s) !== tenant || liveStudMap.has(s.id))
                  .map((s) => {
                    const row = liveStudMap.get(s.id);
                    if (!row) return s;
                    existingStudIds.add(s.id);
                    return {
                      ...s,
                      tenant_id: tenant,
                      id: row.id,
                      user_id: row.user_id ?? s.user_id,
                      admission_id: row.admission_id ?? s.admission_id,
                      admission_number: row.admission_number ?? s.admission_number,
                      student_code: row.student_code ?? s.student_code,
                      student_unique_id: row.student_unique_id ?? s.student_unique_id,
                      full_name: row.full_name ?? s.full_name,
                      email: row.email ?? s.email,
                      phone: row.phone ?? s.phone,
                      alternate_phone: row.alternate_phone ?? s.alternate_phone,
                      photo_url: row.photo_url ?? s.photo_url,
                      profile_photo: row.profile_photo ?? s.profile_photo,
                      address: row.address ?? s.address,
                      state: row.state ?? s.state,
                      state_code: row.state_code ?? s.state_code,
                      gstin: row.gstin ?? s.gstin,
                      course_id: row.course_id ?? s.course_id,
                      batch_id: row.batch_id ?? s.batch_id,
                      trainer_id: row.trainer_id ?? s.trainer_id,
                      joining_date: row.joining_date ?? s.joining_date,
                      status: row.status ?? s.status,
                      total_fee: typeof row.total_fee === 'number' ? row.total_fee : s.total_fee,
                      paid_amount: typeof row.paid_amount === 'number' ? row.paid_amount : s.paid_amount,
                      outstanding_amount: typeof row.outstanding_amount === 'number' ? row.outstanding_amount : s.outstanding_amount,
                      attendance_percentage: typeof row.attendance_percentage === 'number' ? row.attendance_percentage : s.attendance_percentage,
                      course_progress: typeof row.course_progress === 'number' ? row.course_progress : s.course_progress,
                      placement_status: row.placement_status ?? s.placement_status,
                      institute_id: row.institute_id ?? s.institute_id ?? null,
                      institute_name: row.institute_name ?? s.institute_name ?? null,
                      created_at: row.created_at ?? s.created_at,
                      updated_at: row.updated_at ?? s.updated_at,
                    };
                  });
                for (const row of studsRes.data as any[]) {
                  if (!existingStudIds.has(row.id)) {
                    store.students.push({
                      ...(row as any),
                      tenant_id: tenant,
                    });
                    existingStudIds.add(row.id);
                  }
                }
                // Backfill authoritative admission.student_id from normalized students
                // (public.admissions does not store student_id directly)
                const studentIdByAdmissionId = new Map<string, string>();
                for (const row of studsRes.data as any[]) {
                  if (row?.admission_id && row?.id) {
                    studentIdByAdmissionId.set(String(row.admission_id), String(row.id));
                  }
                }
                for (const adm of store.admissions) {
                  if (tenantId(adm) !== tenant) continue;
                  const authoritativeStudentId = studentIdByAdmissionId.get(adm.id);
                  if (authoritativeStudentId && adm.student_id !== authoritativeStudentId) {
                    adm.student_id = authoritativeStudentId;
                  }
                }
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
                  const merged =
                    rowUpdated >= curUpdated
                      ? { ...c, ...row, tenant_id: row.tenant_id || c.tenant_id || tenant }
                      : { ...row, ...c, tenant_id: row.tenant_id || c.tenant_id || tenant };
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
                    dedupedCases.push({ ...row, tenant_id: row.tenant_id || tenant });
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
          const revCheck = await db
            .from('fee_workflow_state')
            .select('revision')
            .eq('tenant_id', tenant)
            .maybeSingle();
          if (!revCheck.error && revCheck.data && Number(revCheck.data.revision) === cached.revision) {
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
          const response = await db.rpc('commit_fee_workflow', { p_tenant: tenant, p_revision: revision, p_snapshot: snapshot });
          let nextRevision = revision + 1;
          if (response.error) {
            const pgCode = response.error.code;
            const pgMsg = response.error.message || '';
            if (pgCode === '57014' || /statement timeout|canceling statement/i.test(pgMsg)) {
              console.warn('[paymentTransaction] commit_fee_workflow timed out (57014); retrying via atomic delta RPC for tenant:', tenant);
              nextRevision = await commitDeltaToSupabase(db, tenant, revision, snapshot, before as Record<string, any[]>);
            } else {
              throw mapRpcCommitError(response.error, tenant, revision);
            }
          } else if (!response.data) {
            throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
          } else {
            nextRevision = Number(response.data) || revision + 1;
          }
          hydrationCacheByTenant.set(tenant, { revision: nextRevision, hydratedAt: Date.now() });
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
