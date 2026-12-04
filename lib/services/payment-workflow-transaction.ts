import { store } from './data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { UserProfile } from '@/types';
import { workflowKeys, workflowSnapshot, mergeWorkflowSnapshot } from './payment-workflow-state';
import {
  normalizeCanonicalPaymentState,
  toLegacyPaymentStatus,
  toStudentPaymentStatuses,
} from '@/lib/utils/dashboard-metrics';

let transactionQueue: Promise<unknown> = Promise.resolve();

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

/** Serialize the local adapter; use compare-and-swap for cross-process PostgreSQL commits.
 * All financial effects, receipts, audits and in-app notifications commit in one row update.
 * A stale writer fails with 409; no partial ledger changes or external effects escape.
 */
export function paymentTransaction<T>(actor: UserProfile, operation: () => Promise<T> | T, readOnly = false, requireFresh = false): Promise<T> {
  const run = transactionQueue.then(async () => {
    const live = isLiveSupabaseEnabled();
    const tenant = tenantId(actor);
    const db = live ? createAdminClient() : null;
    let revision = 0;
    if (db) {
      try {
        const [state, roster] = await Promise.all([
          db.from('fee_workflow_state').select('revision, snapshot').eq('tenant_id', tenant).maybeSingle(),
          db.from('profiles').select('*').eq('tenant_id', tenant),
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
        if (data) {
          revision = data.revision;
          mergeWorkflowSnapshot(data.snapshot, tenant);

          // TASK-01: In live Supabase mode or production, PostgreSQL tables are the authoritative source.
          // Never allow a stale JSON snapshot in fee_workflow_state to restore records that were deleted from PostgreSQL.
          if (isLiveSupabaseEnabled() || isProductionEnvironment()) {
            const [admsRes, studsRes, paysRes, rcptsRes] = await Promise.all([
              db.from('admissions').select('*').eq('tenant_id', tenant),
              db.from('students').select('id, total_fee, paid_amount, outstanding_amount, institute_id, institute_name').eq('tenant_id', tenant),
              db
                .from('payments')
                .select(
                  'id, external_payment_id, amount, receipt_number, status, verification_status, payment_category, fee_category, server_type, server_validity_months, server_start_date, server_expiry_date, sap_allocation_id, institute_id, institute_name'
                )
                .eq('tenant_id', tenant),
              db.from('receipts').select('id, payment_id, receipt_number, amount, institute_id, institute_name').eq('tenant_id', tenant),
            ]);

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
                livePayMap.set(`pay-${r.id}`, r);
                if (r.external_payment_id) {
                  livePayMap.set(r.external_payment_id, r);
                  livePayMap.set(`pay-${r.external_payment_id}`, r);
                }
              }
              store.payments = store.payments
                .filter((p) => tenantId(p) !== tenant || livePayMap.has(p.id))
                .map((p) => {
                  const row = livePayMap.get(p.id);
                  if (!row) return p;
                  const canonical = normalizeCanonicalPaymentState({
                    status: row.status ?? p.status,
                    verification_status: row.verification_status,
                  });
                  return {
                    ...p,
                    amount: typeof row.amount === 'number' ? row.amount : p.amount,
                    receipt_number: row.receipt_number || p.receipt_number,
                    status: toLegacyPaymentStatus(canonical),
                    payment_category: row.payment_category ?? p.payment_category,
                    fee_category: row.fee_category ?? p.fee_category,
                    server_type: row.server_type ?? p.server_type,
                    server_validity_months: row.server_validity_months ?? p.server_validity_months,
                    server_start_date: row.server_start_date ?? p.server_start_date,
                    server_expiry_date: row.server_expiry_date ?? p.server_expiry_date,
                    sap_allocation_id: row.sap_allocation_id ?? p.sap_allocation_id,
                    institute_id: row.institute_id ?? p.institute_id ?? null,
                    institute_name: row.institute_name ?? p.institute_name ?? null,
                  };
                });
              store.studentPayments = store.studentPayments.map((sp) => {
                const row = livePayMap.get(sp.id) || livePayMap.get(String(sp.id || '').replace(/^pay-/, ''));
                if (!row) return sp;
                const mapped = toStudentPaymentStatuses(
                  normalizeCanonicalPaymentState({
                    status: row.status ?? sp.status,
                    verification_status: row.verification_status ?? sp.verification_status,
                  })
                );
                return {
                  ...sp,
                  amount_paid: typeof row.amount === 'number' ? row.amount : sp.amount_paid,
                  receipt_number: row.receipt_number || sp.receipt_number,
                  status: mapped.status,
                  verification_status: mapped.verification_status,
                  payment_category: row.payment_category ?? sp.payment_category,
                  fee_category: row.fee_category ?? sp.fee_category,
                  server_type: row.server_type ?? sp.server_type,
                  server_validity_months: row.server_validity_months ?? sp.server_validity_months,
                  server_start_date: row.server_start_date ?? sp.server_start_date,
                  server_expiry_date: row.server_expiry_date ?? sp.server_expiry_date,
                  sap_allocation_id: row.sap_allocation_id ?? sp.sap_allocation_id,
                  institute_id: row.institute_id ?? sp.institute_id ?? null,
                  institute_name: row.institute_name ?? sp.institute_name ?? null,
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
            store.feeAccounts = store.feeAccounts.filter((fa) => tenantId(fa) !== tenant || validStudentIds.has(fa.student_id));
            store.studentFees = store.studentFees.filter((sf) => tenantId(sf) !== tenant || validStudentIds.has(sf.student_id));
            store.studentPayments = store.studentPayments.filter((sp) => tenantId(sp) !== tenant || validStudentIds.has(sp.student_id));
          }
        } else {
        // Explicit bootstrap, performed from trusted database rows, never a browser snapshot.
        const tables = { users: 'profiles', students: 'students', admissions: 'admissions', feeAccounts: 'student_fee_accounts', installments: 'installments', payments: 'payments', receipts: 'receipts', onboardingCases: 'onboarding_cases' } as const;
        const rows = await Promise.all(Object.entries(tables).map(async ([key, table]) => {
          const response = key === 'users' ? roster : await db.from(table).select('*').eq('tenant_id', tenant);
          if (response.error) throw new Error(`Payment bootstrap failed: ${response.error.message}`);
          return { key, response };
        }));
        for (const { key, response } of rows) {
          (store as any)[key] = [...(store[key as keyof typeof tables] as any[]).filter((r) => tenantId(r) !== tenant), ...(response.data || [])];
        }
        for (const key of ['studentPayments', 'studentFees', 'studentFinancialLedgers'] as const) (store as any)[key] = store[key].filter((r) => tenantId(r) !== tenant);
        // The original SQL payments table predates a status column. Only an
        // existing official receipt establishes historical verification.
        for (const payment of store.payments.filter((p) => tenantId(p) === tenant && !p.status)) {
          payment.status = store.receipts.some((r) => r.payment_id === payment.id && tenantId(r) === tenant) ? 'Success' : 'Pending';
        }
        store.reconcileAdmissionsAndStudents();
        store.reconcileDualLedgers();
      }
      // Assignment and notification recipients must use current membership, not
      // roles or active flags from an older financial snapshot.
      const profileIds = new Set((roster.data || []).map((u) => u.id));
      store.users = [
        ...store.users.filter((u) => tenantId(u) !== tenant || (u.role === 'student' && !profileIds.has(u.id))),
        ...(roster.data || []) as UserProfile[],
      ];
      } catch (dbErr: any) {
        if (readOnly && !requireFresh && !live && !isProductionEnvironment() && !dbErr?.message?.includes('current staff roster')) {
          console.warn('[paymentTransaction] Database network error in readOnly mode, using in-memory store:', dbErr?.message);
        } else {
          throw dbErr;
        }
      }
    }
    const userIndex = store.users.findIndex((u) => u.id === actor.id);
    if (userIndex < 0) store.users.push(actor); else store.users[userIndex] = actor;
    const before = {
      ...Object.fromEntries(workflowKeys.map((key) => [key, structuredClone(store[key])])),
      sapAllocations: structuredClone(store.sapAllocations || []),
      batches: structuredClone(store.batches || []),
      highestStudentSequence: structuredClone((store as any).highestStudentSequence || {}),
      highestAdmissionSequence: structuredClone((store as any).highestAdmissionSequence || {}),
    };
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
          if (response.error) {
            const pgError = response.error as {
              code?: string;
              message?: string;
              details?: string;
              hint?: string;
              constraint?: string;
            };
            const pgCode = pgError.code;
            const pgMsg = pgError.message || '';
            const constraint = pgError.constraint || '';
            console.error('[paymentTransaction] commit_fee_workflow failed:', {
              code: pgCode,
              message: pgMsg,
              details: pgError.details,
              hint: pgError.hint,
              constraint,
              tenant,
              expectedRevision: revision,
            });
            if (pgCode === '40001' || pgMsg.includes('Conflict: workflow revision changed')) {
              throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
            }
            if (pgCode === '22023' || pgMsg.includes('Receipt issuer identity')) {
              throw new Error('Database failure: Receipt issuer identity is missing or invalid. Please sign in again and retry.');
            }
            if (pgCode === '42501' || pgMsg.includes('Unauthorized or inactive receipt issuer')) {
              throw new Error('Forbidden: Receipt issuer is unauthorized, inactive, or belongs to a different tenant.');
            }
            if (pgCode === '23505') {
              console.error('[paymentTransaction] Unique constraint violation:', {
                constraint,
                message: pgError.message,
                details: pgError.details,
                hint: pgError.hint,
                tenant,
                expectedRevision: revision,
              });

              if (
                constraint === 'payments_transaction_reference_key' ||
                pgMsg.includes('payments_transaction_reference_key')
              ) {
                throw new Error(
                  'Conflict: This transaction reference is already associated with another payment.'
                );
              }
              if (
                constraint === 'payments_receipt_number_key' ||
                constraint === 'receipts_receipt_number_key' ||
                pgMsg.includes('payments_receipt_number_key') ||
                pgMsg.includes('receipts_receipt_number_key')
              ) {
                throw new Error(
                  'Conflict: Receipt number already exists. No payment was verified. Contact Accounts support.'
                );
              }
              if (
                constraint === 'receipts_payment_id_key' ||
                pgMsg.includes('receipts_payment_id_key')
              ) {
                throw new Error(
                  'Conflict: This payment already has an issued receipt. Refresh and review the payment.'
                );
              }
              if (
                constraint === 'admissions_admission_number_key' ||
                constraint === 'students_student_id_key' ||
                constraint === 'onboarding_cases_case_number_key' ||
                pgMsg.includes('admissions_admission_number_key') ||
                pgMsg.includes('students_student_id_key') ||
                pgMsg.includes('onboarding_cases_case_number_key')
              ) {
                throw new Error(
                  'Conflict: Concurrent admission allocation detected. Please refresh and submit again.'
                );
              }
              throw new Error(
                'Conflict: A duplicate database record prevented approval. No payment was verified.'
              );
            }
            if (pgCode === '23514') {
              throw new Error(
                'Database validation failed: One or more admission or payment fields do not satisfy database rules. Please verify training mode, payment mode, amounts, and retry.'
              );
            }
            if (pgCode === '23503') {
              throw new Error(
                'Database validation failed: A referenced course, batch, bank profile, or user record was not found. Refresh the page and try again.'
              );
            }
            if (pgCode === '23502') {
              throw new Error(
                'Database validation failed: A required admission or payment field is missing.'
              );
            }
            throw new Error('Database failure: Payment verification could not be completed. Please try again after checking the transaction status.');
          }
          if (!response.data) {
            throw new Error('Conflict: This payment was updated by another user. Review the latest payment details before continuing.');
          }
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
      if (!readOnly) {
        currentPostCommitTasks = previousPostCommitTasks;
        Object.assign(store, before);
      }
      throw error;
    } finally {
      if (!readOnly) {
        store.persist = originalPersist;
      }
    }
  });
  // Serialize all store-backed transactions (including readOnly) so concurrent requests cannot race on store hydration.
  transactionQueue = run.catch(() => {});
  return run;
}
