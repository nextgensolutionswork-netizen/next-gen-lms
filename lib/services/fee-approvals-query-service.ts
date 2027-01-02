import { tenantId } from '@/lib/auth/tenant';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  getAuthorizedBankAccounts,
  findOriginalReceivingAccount,
} from '@/lib/utils/bank-autofill';
import {
  isPaymentApproved,
  isPaymentPending,
  unifyDualLedgerPayments,
} from '@/lib/utils/dashboard-metrics';
import { resolveKolkataDateRange, type PaymentDatePreset } from '@/lib/utils/kolkata-date';
import { getEligibleAdmissionsCounsellors, isStaleDemoCounsellor } from './counsellor-service';
import { store } from './data-store';
import { getInstitutes } from './institute-service';
import { listPaymentEmailDeliveriesForPaymentIds } from './payment-email-service';
import { visibleWorkflowSnapshot, type WorkflowSnapshot } from './payment-workflow-state';
import { paymentTransaction } from './payment-workflow-transaction';
import { listExternalSapServers, toApprovalPaymentRecord } from './external-sap-server-service';
import type { AuthorizedBankAccount, StudentPaymentRecord, UserProfile } from '@/types';

export type PaymentApprovalStatusFilter =
  | 'Pending Verification'
  | 'Verified'
  | 'Rejected'
  | 'All';

export type PaymentSortField = 'student_name' | 'amount_paid' | 'payment_date' | 'created_at';
export type SortDirection = 'asc' | 'desc';

export interface FeeApprovalsQueryParams {
  studentQuery?: string;
  phoneQuery?: string;
  globalSearch?: string;
  amountExact?: number;
  amountMin?: number;
  amountMax?: number;
  datePreset?: PaymentDatePreset;
  dateFrom?: string;
  dateTo?: string;
  accountHolder?: string;
  counsellor?: string;
  institute?: string;
  status?: PaymentApprovalStatusFilter;
  sortBy?: PaymentSortField;
  sortDir?: SortDirection;
  limit?: number;
  offset?: number;
  includeEmailDeliveries?: boolean;
  includeExternalSap?: boolean;
}

export interface FilterDropdownOption {
  value: string;
  label: string;
  subLabel?: string;
}

export interface FeeApprovalFilterOptions {
  accountHolders: FilterDropdownOption[];
  counsellors: FilterDropdownOption[];
  institutes: FilterDropdownOption[];
}

export interface EnrichedApprovalPayment extends StudentPaymentRecord {
  institute_id?: string | null;
  institute_name?: string | null;
  effective_account_holder?: string;
  effective_account_sub?: string;
  norm_status?: 'Pending Verification' | 'Verified' | 'Rejected';
}

export interface FeeApprovalsQueryResult {
  items: EnrichedApprovalPayment[];
  totalCount: number;
  totalAmount: number;
  statusCounts: Record<PaymentApprovalStatusFilter, number>;
  statusAmounts: Record<PaymentApprovalStatusFilter, number>;
  emailDeliveries: Record<string, any>;
}

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

function normalizeDigits(value: string | undefined | null): string {
  return (value || '').replace(/\D/g, '');
}

export function normalizePaymentStatusFilter(raw: string | undefined | null): PaymentApprovalStatusFilter {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'all') return 'All';
  if (v === 'verified' || v === 'approved' || v === 'approved & cleared') return 'Verified';
  if (v === 'rejected') return 'Rejected';
  if (v === 'pending' || v === 'pending verification' || v === 'pending approval') return 'Pending Verification';
  return 'Pending Verification';
}

export function filterAndPaginateApprovalPayments(
  snapshot: Partial<WorkflowSnapshot>,
  authorizedBankAccounts: AuthorizedBankAccount[],
  params: FeeApprovalsQueryParams
): Omit<FeeApprovalsQueryResult, 'emailDeliveries'> {
  const students = snapshot.students || [];
  const admissions = snapshot.admissions || [];
  const feeAccounts = snapshot.feeAccounts || [];
  const studentFees = snapshot.studentFees || [];
  const receipts = snapshot.receipts || [];
  const auditLogs = snapshot.auditLogs || [];
  const users = snapshot.users || [];

  const unified = unifyDualLedgerPayments(
    snapshot.payments || [],
    snapshot.studentPayments || [],
    { receipts, students, studentFees, courses: store.courses || [] }
  );

  const studentPayments = snapshot.studentPayments || [];

  const enriched: EnrichedApprovalPayment[] = unified.map((u) => {
    const origSp = studentPayments.find(
      (sp) =>
        sp.id === u.id ||
        sp.id === (u as any).student_payment_id ||
        `pay-${sp.id}` === u.id ||
        sp.id === (u.id || '').replace(/^pay-/, '')
    );

    const base: StudentPaymentRecord = {
      id: origSp?.id || (u as any).student_payment_id || u.id.replace(/^pay-/, ''),
      fee_id: origSp?.fee_id || (u as any).fee_id || u.fee_account_id,
      enrollment_id: origSp?.enrollment_id || (u as any).enrollment_id,
      installment_id: origSp?.installment_id || u.installment_id,
      student_id: origSp?.student_id || u.student_id,
      student_name: origSp?.student_name || u.student_name || 'Student',
      admission_number: origSp?.admission_number || u.admission_number || '',
      student_unique_id: origSp?.student_unique_id || (u as any).student_unique_id,
      student_code: origSp?.student_code || (u as any).student_code,
      student_phone: origSp?.student_phone || (u as any).student_phone || (u as any).phone,
      counsellor_id: origSp?.counsellor_id || (u as any).counsellor_id,
      counsellor_name: origSp?.counsellor_name || (u as any).counsellor_name,
      fee_category: origSp?.fee_category || (u as any).fee_category || u.course_name || 'Course Fee',
      amount_paid: typeof u.amount === 'number' ? u.amount : origSp?.amount_paid || 0,
      payment_date: origSp?.payment_date || u.payment_date,
      payment_mode: origSp?.payment_mode || (u.payment_mode as any) || 'Cash',
      transaction_reference: origSp?.transaction_reference || u.transaction_reference,
      bank_upi_reference: origSp?.bank_upi_reference || (u as any).bank_upi_reference,
      receipt_number: origSp?.receipt_number || u.receipt_number,
      payment_proof_url:
        origSp?.payment_proof_url ||
        (origSp as any)?.proof_url ||
        (u as any).payment_proof_url ||
        (u as any).proof_url,
      notes: origSp?.notes || u.notes,
      recorded_by: origSp?.recorded_by || u.collected_by,
      recorded_by_name: origSp?.recorded_by_name || u.collected_by_name || 'Staff',
      recorded_by_role: origSp?.recorded_by_role || (u as any).recorded_by_role || 'counsellor',
      verification_status: (u.verification_status as any) || origSp?.verification_status || 'Pending Verification',
      verified_by: origSp?.verified_by || (u as any).verified_by,
      verified_by_name: origSp?.verified_by_name || (u as any).verified_by_name,
      verified_at: origSp?.verified_at || (u as any).verified_at,
      updated_at: origSp?.updated_at || (u as any).updated_at,
      updated_by: origSp?.updated_by || (u as any).updated_by,
      updated_by_name: origSp?.updated_by_name || (u as any).updated_by_name,
      created_at: origSp?.created_at || u.created_at || new Date().toISOString(),
      status: (u.status as any) || origSp?.status,
      our_bank_profile_id: origSp?.our_bank_profile_id || (u as any).our_bank_profile_id,
      our_bank_name: origSp?.our_bank_name || (u as any).our_bank_name,
      our_bank_account_name: origSp?.our_bank_account_name || (u as any).our_bank_account_name,
      our_bank_account_id: origSp?.our_bank_account_id || (u as any).our_bank_account_id,
      our_upi_details: origSp?.our_upi_details || (u as any).our_upi_details,
      verified_our_bank_name: origSp?.verified_our_bank_name || (u as any).verified_our_bank_name,
      verified_our_bank_account_name:
        origSp?.verified_our_bank_account_name || (u as any).verified_our_bank_account_name,
      verified_our_bank_account_id:
        origSp?.verified_our_bank_account_id || (u as any).verified_our_bank_account_id,
      verified_bank_profile_id:
        origSp?.verified_bank_profile_id || (u as any).verified_bank_profile_id,
      verified_our_upi_details:
        origSp?.verified_our_upi_details || (u as any).verified_our_upi_details,
      bank_account_discrepancy_reason:
        origSp?.bank_account_discrepancy_reason || (u as any).bank_account_discrepancy_reason,
    };

    const matchingStudent = students.find(
      (s) =>
        (base.student_id && s.id === base.student_id) ||
        (base.admission_number && s.admission_number === base.admission_number)
    );
    const matchingAdmission = admissions.find(
      (a) =>
        (base.enrollment_id && a.id === base.enrollment_id) ||
        (base.admission_number && a.admission_number === base.admission_number) ||
        (base.student_id && (a.student_id === base.student_id || a.id === base.student_id)) ||
        a.id === base.fee_id
    );
    const linkedFeeAccount = !matchingAdmission
      ? feeAccounts.find(
          (fa) =>
            (base.student_id && fa.student_id === base.student_id) ||
            (base.admission_number && fa.admission_id === base.admission_number) ||
            fa.id === base.fee_id
        )
      : null;
    const admissionFromFa = linkedFeeAccount?.admission_id
      ? admissions.find(
          (a) => a.id === linkedFeeAccount.admission_id || a.admission_number === linkedFeeAccount.admission_id
        )
      : null;
    const effectiveAdm = matchingAdmission || admissionFromFa;

    const studentName =
      matchingStudent?.full_name ||
      effectiveAdm?.student_name ||
      base.student_name ||
      'Student';
    const studentUniqueId =
      base.student_unique_id || matchingStudent?.student_unique_id || effectiveAdm?.student_unique_id;
    const studentCode = base.student_code || matchingStudent?.student_code;
    const studentPhone =
      effectiveAdm?.phone || matchingStudent?.phone || base.student_phone || '';

    const rawCounsellorId = effectiveAdm?.counsellor_id || base.counsellor_id;
    const counsellorStaff = users.find(
      (usr) => rawCounsellorId && usr.id === rawCounsellorId
    );
    const counsellorName =
      counsellorStaff?.full_name ||
      effectiveAdm?.counsellor_name ||
      base.counsellor_name ||
      'Unassigned';

    const instituteId =
      (origSp as any)?.institute_id ||
      effectiveAdm?.institute_id ||
      matchingStudent?.institute_id ||
      '';
    const instituteName =
      (origSp as any)?.institute_name ||
      effectiveAdm?.institute_name ||
      matchingStudent?.institute_name ||
      '';

    const isApproved = isPaymentApproved(base);
    const isPending = isPaymentPending(base);
    const normStatus: 'Pending Verification' | 'Verified' | 'Rejected' = isPending
      ? 'Pending Verification'
      : isApproved
      ? 'Verified'
      : 'Rejected';

    const isCash = base.payment_mode === 'Cash';
    const auditBankEvidence = auditLogs.find(
      (log) =>
        (log.action === 'PAYMENT_SUBMITTED' || log.action === 'PAYMENT_RECORDED') &&
        (log.record_id === base.id || log.record_id === `pay-${base.id}` || `spr-${log.record_id}` === base.id) &&
        log.new_value &&
        (log.new_value.our_bank_profile_id || log.new_value.our_bank_account_name)
    )?.new_value as
      | { our_bank_profile_id?: string; our_bank_name?: string; our_bank_account_name?: string; our_bank_account_id?: string }
      | undefined;

    const origAccount =
      findOriginalReceivingAccount(base, authorizedBankAccounts) ||
      (effectiveAdm ? findOriginalReceivingAccount(effectiveAdm, authorizedBankAccounts) : undefined) ||
      (auditBankEvidence ? findOriginalReceivingAccount(auditBankEvidence, authorizedBankAccounts) : undefined);

    let effectiveAccountHolder = '';
    if (isCash) {
      effectiveAccountHolder = 'Institute Cash Counter';
    } else if (isApproved && (base.verified_our_bank_account_name || base.verified_bank_profile_id)) {
      const vAcc = base.verified_bank_profile_id
        ? authorizedBankAccounts.find((a) => a.id === base.verified_bank_profile_id)
        : undefined;
      effectiveAccountHolder =
        base.verified_our_bank_account_name || vAcc?.account_holder_name || 'Verified Receiving Account';
    } else if (origAccount) {
      effectiveAccountHolder = origAccount.account_holder_name;
    } else if (base.our_bank_account_name) {
      effectiveAccountHolder = base.our_bank_account_name;
    }

    return {
      ...base,
      student_name: studentName,
      student_unique_id: studentUniqueId,
      student_code: studentCode,
      student_phone: studentPhone,
      counsellor_id: rawCounsellorId,
      counsellor_name: counsellorName,
      institute_id: instituteId,
      institute_name: instituteName,
      effective_account_holder: effectiveAccountHolder,
      norm_status: normStatus,
    };
  });

  // Resolve date range in Asia/Kolkata using actual payment_date
  const dateBounds = resolveKolkataDateRange(params.datePreset, params.dateFrom, params.dateTo);

  const studentQ = (params.studentQuery || '').trim().toLowerCase();
  const phoneQ = (params.phoneQuery || '').trim();
  const phoneQDigits = normalizeDigits(phoneQ);
  const globalQ = (params.globalSearch || '').trim().toLowerCase();
  const accountHolderFilter = (params.accountHolder || '').trim();
  const counsellorFilter = (params.counsellor || '').trim();
  const instituteFilter = (params.institute || '').trim();

  // Apply all column filters EXCEPT status first so status tabs show accurate counts for the active filters
  const baseFiltered = enriched.filter((p) => {
    if (studentQ) {
      const matchesStudent =
        (p.student_name || '').toLowerCase().includes(studentQ) ||
        (p.admission_number || '').toLowerCase().includes(studentQ) ||
        (p.student_unique_id || '').toLowerCase().includes(studentQ) ||
        (p.student_code || '').toLowerCase().includes(studentQ);
      if (!matchesStudent) return false;
    }

    if (phoneQ) {
      const rawPhone = p.student_phone || '';
      const phoneDigits = normalizeDigits(rawPhone);
      const matchesPhone =
        rawPhone.toLowerCase().includes(phoneQ.toLowerCase()) ||
        (phoneQDigits.length > 0 && phoneDigits.includes(phoneQDigits));
      if (!matchesPhone) return false;
    }

    if (globalQ) {
      const matchesGlobal =
        (p.id || '').toLowerCase().includes(globalQ) ||
        (p.student_name || '').toLowerCase().includes(globalQ) ||
        (p.admission_number || '').toLowerCase().includes(globalQ) ||
        (p.student_unique_id || '').toLowerCase().includes(globalQ) ||
        (p.student_code || '').toLowerCase().includes(globalQ) ||
        (p.student_phone || '').toLowerCase().includes(globalQ) ||
        (p.effective_account_holder || '').toLowerCase().includes(globalQ) ||
        (p.our_bank_name || '').toLowerCase().includes(globalQ) ||
        (p.our_bank_account_name || '').toLowerCase().includes(globalQ) ||
        (p.our_bank_account_id || '').toLowerCase().includes(globalQ) ||
        (p.receipt_number || '').toLowerCase().includes(globalQ) ||
        (p.fee_category || '').toLowerCase().includes(globalQ) ||
        (p.counsellor_name || '').toLowerCase().includes(globalQ) ||
        (p.transaction_reference || '').toLowerCase().includes(globalQ) ||
        (p.bank_upi_reference || '').toLowerCase().includes(globalQ);
      if (!matchesGlobal) return false;
    }

    const amt = safeAmount(p.amount_paid);
    if (typeof params.amountExact === 'number' && Number.isFinite(params.amountExact)) {
      if (amt !== params.amountExact) return false;
    }
    if (typeof params.amountMin === 'number' && Number.isFinite(params.amountMin)) {
      if (amt < params.amountMin) return false;
    }
    if (typeof params.amountMax === 'number' && Number.isFinite(params.amountMax)) {
      if (amt > params.amountMax) return false;
    }

    if (dateBounds.from || dateBounds.to) {
      const pDate = (p.payment_date || '').slice(0, 10);
      if (!pDate) return false;
      if (dateBounds.from && pDate < dateBounds.from) return false;
      if (dateBounds.to && pDate > dateBounds.to) return false;
    }

    if (accountHolderFilter) {
      if (accountHolderFilter === '__CASH__') {
        if (p.payment_mode !== 'Cash') return false;
      } else {
        const lowerFilter = accountHolderFilter.toLowerCase();
        const matchesBank =
          p.our_bank_profile_id === accountHolderFilter ||
          p.verified_bank_profile_id === accountHolderFilter ||
          (p.effective_account_holder || '').toLowerCase() === lowerFilter ||
          (p.our_bank_account_name || '').toLowerCase() === lowerFilter ||
          (p.verified_our_bank_account_name || '').toLowerCase() === lowerFilter;
        if (!matchesBank) return false;
      }
    }

    if (counsellorFilter) {
      if (counsellorFilter === '__UNASSIGNED__') {
        if (p.counsellor_id || (p.counsellor_name && p.counsellor_name !== 'Unassigned')) {
          return false;
        }
      } else {
        const lowerCounsellor = counsellorFilter.toLowerCase();
        const matchesCounsellor =
          p.counsellor_id === counsellorFilter ||
          (p.counsellor_name || '').toLowerCase() === lowerCounsellor;
        if (!matchesCounsellor) return false;
      }
    }

    if (instituteFilter) {
      if (instituteFilter === '__UNASSIGNED__') {
        if (p.institute_id || p.institute_name) return false;
      } else {
        const lowerInst = instituteFilter.toLowerCase();
        const matchesInst =
          p.institute_id === instituteFilter ||
          (p.institute_name || '').toLowerCase() === lowerInst;
        if (!matchesInst) return false;
      }
    }

    return true;
  });

  const statusCounts: Record<PaymentApprovalStatusFilter, number> = {
    'Pending Verification': 0,
    Verified: 0,
    Rejected: 0,
    All: baseFiltered.length,
  };
  const statusAmounts: Record<PaymentApprovalStatusFilter, number> = {
    'Pending Verification': 0,
    Verified: 0,
    Rejected: 0,
    All: 0,
  };

  for (const p of baseFiltered) {
    const amt = safeAmount(p.amount_paid);
    statusAmounts.All += amt;
    if (p.norm_status === 'Pending Verification') {
      statusCounts['Pending Verification'] += 1;
      statusAmounts['Pending Verification'] += amt;
    } else if (p.norm_status === 'Verified') {
      statusCounts.Verified += 1;
      statusAmounts.Verified += amt;
    } else {
      statusCounts.Rejected += 1;
      statusAmounts.Rejected += amt;
    }
  }

  const targetStatus = normalizePaymentStatusFilter(params.status);
  const statusFiltered =
    targetStatus === 'All'
      ? baseFiltered
      : baseFiltered.filter((p) => p.norm_status === targetStatus);

  const sortBy: PaymentSortField = params.sortBy || 'payment_date';
  const sortDir: SortDirection = params.sortDir === 'asc' ? 'asc' : 'desc';
  const dirFactor = sortDir === 'asc' ? 1 : -1;

  const sorted = [...statusFiltered].sort((a, b) => {
    if (sortBy === 'student_name') {
      return (a.student_name || '').localeCompare(b.student_name || '', undefined, {
        sensitivity: 'base',
      }) * dirFactor;
    }
    if (sortBy === 'amount_paid') {
      return (safeAmount(a.amount_paid) - safeAmount(b.amount_paid)) * dirFactor;
    }
    if (sortBy === 'payment_date') {
      const da = a.payment_date || '';
      const db = b.payment_date || '';
      if (da !== db) return da.localeCompare(db) * dirFactor;
    }
    return ((a.created_at || '').localeCompare(b.created_at || '')) * dirFactor;
  });

  const limit = Math.min(Math.max(Number(params.limit) || 25, 1), 200);
  const offset = Math.max(Number(params.offset) || 0, 0);
  const paged = sorted.slice(offset, offset + limit);

  const totalAmount = statusFiltered.reduce((sum, p) => sum + safeAmount(p.amount_paid), 0);

  return {
    items: paged,
    totalCount: statusFiltered.length,
    totalAmount,
    statusCounts,
    statusAmounts,
  };
}

export async function getFeeApprovalFilterOptions(
  actor: UserProfile
): Promise<FeeApprovalFilterOptions> {
  const actorTenant = tenantId(actor) || 'default';

  // 1. Authorized Bank Accounts (dynamically from bank account settings)
  const bankAccounts = getAuthorizedBankAccounts(actor.role, { includePending: false });
  const accountHolders: FilterDropdownOption[] = [
    ...bankAccounts.map((acc) => {
      const rawDigits = (acc.account_number || '').replace(/\D/g, '');
      const last4 = rawDigits ? rawDigits.slice(-4) : '';
      return {
        value: acc.id,
        label: acc.account_holder_name,
        subLabel: last4 ? `${acc.bank_name} — XXXX${last4}` : acc.bank_name,
      };
    }),
    {
      value: '__CASH__',
      label: 'Institute Cash Counter',
      subLabel: 'Cash Collection',
    },
  ];

  // 2. Counsellors (dynamically from live Supabase profiles or authoritative store)
  let userCandidates: UserProfile[] = [];
  if (isLiveSupabaseEnabled()) {
    const adminClient = createAdminClient();
    const { data: profiles } = await adminClient
      .from('profiles')
      .select('id, full_name, email, role, designation, is_active, tenant_id')
      .eq('is_active', true)
      .order('full_name', { ascending: true });
    userCandidates = (profiles || []) as unknown as UserProfile[];
  } else {
    store.reconcileAuthoritativeStaffProfiles();
    userCandidates = store.users || [];
  }

  const eligibleCounsellors = getEligibleAdmissionsCounsellors(userCandidates, actorTenant).filter(
    (c) => !isStaleDemoCounsellor(c)
  );
  const counsellors: FilterDropdownOption[] = [
    ...eligibleCounsellors.map((c) => ({
      value: c.id,
      label: c.full_name,
      subLabel: c.role,
    })),
    {
      value: '__UNASSIGNED__',
      label: 'Unassigned',
      subLabel: 'No assigned counsellor',
    },
  ];

  // 3. Institutes (dynamically from Institute Master)
  const activeInstitutes = getInstitutes({ activeOnly: true });
  const institutes: FilterDropdownOption[] = [
    ...activeInstitutes.map((inst) => ({
      value: inst.id,
      label: inst.name,
      subLabel: inst.code || undefined,
    })),
    {
      value: '__UNASSIGNED__',
      label: 'Not Assigned',
      subLabel: 'No institute linked',
    },
  ];

  return { accountHolders, counsellors, institutes };
}

export async function queryFeeApprovalPayments(
  actor: UserProfile,
  params: FeeApprovalsQueryParams
): Promise<FeeApprovalsQueryResult> {
  const actorTenant = tenantId(actor) || 'default';
  const authorizedBankAccounts = getAuthorizedBankAccounts(actor.role, { includePending: false });
  const normalizedStatus = normalizePaymentStatusFilter(params.status);
  const clampedLimit = Math.min(Math.max(Number(params.limit) || 25, 1), 100);
  const clampedOffset = Math.max(Number(params.offset) || 0, 0);
  const shouldFetchExternalSap =
    params.includeExternalSap === true ||
    (params.includeExternalSap !== false && normalizedStatus !== 'Rejected');
  const shouldFetchEmails =
    params.includeEmailDeliveries === true ||
    (params.includeEmailDeliveries !== false &&
      (normalizedStatus === 'Verified' || normalizedStatus === 'All'));

  const externalPromise = shouldFetchExternalSap
    ? listExternalSapServers(actorTenant).catch(() => [])
    : Promise.resolve([]);

  // Attempt fast Postgres RPC when live Supabase is enabled
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const dateBounds = resolveKolkataDateRange(params.datePreset, params.dateFrom, params.dateTo);
    const allowedCounsellorIds =
      actor.role === 'counsellor' ? [actor.id] : null;

    const rpcFilters = {
      studentQuery: params.studentQuery || '',
      phoneQuery: params.phoneQuery || '',
      globalSearch: params.globalSearch || '',
      amountExact: params.amountExact ?? null,
      amountMin: params.amountMin ?? null,
      amountMax: params.amountMax ?? null,
      dateFrom: dateBounds.from ?? null,
      dateTo: dateBounds.to ?? null,
      accountHolder: params.accountHolder || '',
      counsellor: params.counsellor || '',
      institute: params.institute || '',
      status: normalizedStatus,
      sortBy: params.sortBy || 'payment_date',
      sortDir: params.sortDir === 'asc' ? 'asc' : 'desc',
      limit: clampedLimit,
      offset: clampedOffset,
    };

    const [rpcRes, externalRecords] = await Promise.all([
      db.rpc('query_fee_approval_payments', {
        p_tenant: actorTenant,
        p_allowed_counsellor_ids: allowedCounsellorIds,
        p_filters: rpcFilters,
      }),
      externalPromise,
    ]);
    const externalPayments = externalRecords.map(toApprovalPaymentRecord);

    if (!rpcRes.error && rpcRes.data && !rpcRes.data.use_snapshot_fallback) {
      const payload = rpcRes.data as any;
      let items = (payload.items || []) as EnrichedApprovalPayment[];
      let totalCount = Number(payload.totalCount || 0);
      let totalAmount = Number(payload.totalAmount || 0);
      const statusCounts = {
        'Pending Verification': Number(payload.statusCounts?.['Pending Verification'] || 0),
        Verified: Number(payload.statusCounts?.Verified || 0),
        Rejected: Number(payload.statusCounts?.Rejected || 0),
        All: Number(payload.statusCounts?.All || 0),
      };
      const statusAmounts = {
        'Pending Verification': Number(payload.statusAmounts?.['Pending Verification'] || 0),
        Verified: Number(payload.statusAmounts?.Verified || 0),
        Rejected: Number(payload.statusAmounts?.Rejected || 0),
        All: Number(payload.statusAmounts?.All || 0),
      };

      if (externalPayments.length > 0) {
        const extResult = filterAndPaginateApprovalPayments(
          {
            studentPayments: externalPayments,
            payments: [],
            students: [],
            admissions: [],
            feeAccounts: [],
            users: [],
            auditLogs: [],
          } as unknown as WorkflowSnapshot,
          authorizedBankAccounts,
          { ...params, limit: 100, offset: 0 }
        );
        statusCounts['Pending Verification'] += extResult.statusCounts['Pending Verification'];
        statusCounts.Verified += extResult.statusCounts.Verified;
        statusCounts.Rejected += extResult.statusCounts.Rejected;
        statusCounts.All += extResult.statusCounts.All;

        statusAmounts['Pending Verification'] += extResult.statusAmounts['Pending Verification'];
        statusAmounts.Verified += extResult.statusAmounts.Verified;
        statusAmounts.Rejected += extResult.statusAmounts.Rejected;
        statusAmounts.All += extResult.statusAmounts.All;

        totalCount += extResult.totalCount;
        totalAmount += extResult.totalAmount;

        if (rpcFilters.offset === 0 && extResult.items.length > 0) {
          items = [...extResult.items, ...items].slice(0, clampedLimit);
        }
      }

      const emailDeliveries = shouldFetchEmails ? await fetchEmailDeliveriesMap(actor, items) : {};
      return {
        items,
        totalCount,
        totalAmount,
        statusCounts,
        statusAmounts,
        emailDeliveries,
      };
    }

    // Fallback when RPC is unavailable/unmigrated
    const snapshot = await paymentTransaction(actor, () => visibleWorkflowSnapshot(actor), true);
    const mergedSnapshot =
      externalPayments.length > 0
        ? {
            ...snapshot,
            studentPayments: [...(snapshot.studentPayments || []), ...externalPayments],
          }
        : snapshot;
    const filteredResult = filterAndPaginateApprovalPayments(
      mergedSnapshot,
      authorizedBankAccounts,
      { ...params, limit: clampedLimit, offset: clampedOffset }
    );
    const emailDeliveries = shouldFetchEmails
      ? await fetchEmailDeliveriesMap(actor, filteredResult.items)
      : {};

    return {
      ...filteredResult,
      emailDeliveries,
    };
  }

  // Non-live / Vitest fallback: execute server-side filtering & pagination over visible workflow snapshot
  const [snapshot, externalRecords] = await Promise.all([
    paymentTransaction(actor, () => visibleWorkflowSnapshot(actor), true),
    externalPromise,
  ]);
  const externalPayments = externalRecords.map(toApprovalPaymentRecord);
  const mergedSnapshot =
    externalPayments.length > 0
      ? {
          ...snapshot,
          studentPayments: [...(snapshot.studentPayments || []), ...externalPayments],
        }
      : snapshot;
  const filteredResult = filterAndPaginateApprovalPayments(
    mergedSnapshot,
    authorizedBankAccounts,
    { ...params, limit: clampedLimit, offset: clampedOffset }
  );
  const emailDeliveries = shouldFetchEmails
    ? await fetchEmailDeliveriesMap(actor, filteredResult.items)
    : {};

  return {
    ...filteredResult,
    emailDeliveries,
  };
}

async function fetchEmailDeliveriesMap(
  actor: UserProfile,
  items: EnrichedApprovalPayment[]
): Promise<Record<string, any>> {
  if (!['accountant', 'admin', 'super_admin'].includes(actor.role) || items.length === 0) {
    return {};
  }
  const itemIds = items.map((i) => i.id).filter(Boolean);
  const deliveries = await listPaymentEmailDeliveriesForPaymentIds(
    actor.tenant_id || 'default',
    itemIds
  ).catch(() => []);
  const map: Record<string, any> = {};
  for (const d of deliveries) {
    if (d?.payment_id) {
      map[d.payment_id] = d;
    }
  }
  return map;
}
