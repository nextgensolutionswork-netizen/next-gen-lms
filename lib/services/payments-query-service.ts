import { tenantId } from '@/lib/auth/tenant';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { isPaymentApproved, isPaymentPending } from '@/lib/utils/dashboard-metrics';
import { normalizePaymentCategory } from '@/lib/utils/payment-categories';
import { buildPhoneIlikePattern } from '@/lib/utils/phone-validation';
import { resolveCanonicalCounsellorId } from './counsellor-service';
import { listPaymentEmailDeliveries } from './payment-email-service';
import { visibleWorkflowSnapshot } from './payment-workflow-state';
import { paymentTransaction } from './payment-workflow-transaction';
import type { UserProfile } from '@/types';

export type PaymentsSortField = 'payment_date' | 'created_at' | 'amount' | 'status';
export type PaymentsSortDir = 'asc' | 'desc';
export type PaymentsStatusFilter = 'All' | 'Pending Verification' | 'Verified' | 'Rejected';

export const ALLOWED_PAYMENT_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_PAYMENT_PAGE_SIZE = 25;
export const MAX_PAYMENT_PAGE_SIZE = 100;

export interface PaymentsQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  studentId?: string;
  feeId?: string;
  paymentId?: string;
  status?: PaymentsStatusFilter;
  paymentMode?: string;
  paymentCategory?: string;
  instituteId?: string;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: PaymentsSortField;
  sortDir?: PaymentsSortDir;
  includeDetails?: boolean;
}

export interface PaymentListItem {
  id: string;
  external_payment_id?: string | null;
  receipt_number?: string | null;
  fee_account_id?: string | null;
  fee_id?: string | null;
  student_id: string;
  student_name: string;
  student_code?: string | null;
  admission_number?: string | null;
  student_phone?: string | null;
  amount: number;
  amount_paid: number;
  payment_mode: string;
  transaction_reference?: string | null;
  payment_date: string;
  collected_by?: string | null;
  status: string;
  verification_status?: string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  payment_category?: string | null;
  fee_category?: string | null;
  server_type?: string | null;
  server_validity_months?: number | null;
  server_start_date?: string | null;
  server_expiry_date?: string | null;
  sap_allocation_id?: string | null;
  institute_id?: string | null;
  created_at?: string | null;
  // Detail-only fields (populated when includeDetails=true or paymentId is requested)
  remarks?: string | null;
  notes?: string | null;
  rejection_reason?: string | null;
  our_bank_profile_id?: string | null;
  our_bank_name?: string | null;
  our_bank_account_name?: string | null;
  our_bank_account_id?: string | null;
  our_upi_details?: string | null;
  payment_proof_url?: string | null;
}

export interface PaymentsPaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaymentsAggregateTotals {
  filteredCount: number;
  filteredAmount: number;
  approvedAmount: number;
  pendingAmount: number;
  rejectedAmount: number;
}

export interface PaymentsQueryResult {
  payments: PaymentListItem[];
  pagination: PaymentsPaginationMeta;
  totals: PaymentsAggregateTotals;
  emailDeliveries?: Record<string, any>;
}

const SUMMARY_PAYMENT_COLUMNS = [
  'id',
  'external_payment_id',
  'receipt_number',
  'fee_account_id',
  'student_id',
  'amount',
  'payment_mode',
  'transaction_reference',
  'payment_date',
  'collected_by',
  'status',
  'verification_status',
  'verified_by',
  'verified_at',
  'payment_category',
  'fee_category',
  'server_type',
  'server_validity_months',
  'server_start_date',
  'server_expiry_date',
  'sap_allocation_id',
  'institute_id',
  'created_at',
  'student:students(full_name, student_code, admission_number, phone, institute_id)',
].join(', ');

let postgrestAggregatesSupported: boolean | null = null;

const DETAIL_PAYMENT_COLUMNS = [
  SUMMARY_PAYMENT_COLUMNS,
  'remarks',
  'rejection_reason',
  'our_bank_profile_id',
  'our_bank_name',
  'our_bank_account_name',
  'our_bank_account_id',
  'our_upi_details',
].join(', ');

export function normalizePaymentPageSize(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_PAYMENT_PAGE_SIZE;
  }
  const intVal = Math.floor(raw);
  if ((ALLOWED_PAYMENT_PAGE_SIZES as readonly number[]).includes(intVal)) {
    return intVal;
  }
  return Math.min(MAX_PAYMENT_PAGE_SIZE, Math.max(1, intVal));
}

export function normalizePaymentsStatusFilter(raw?: string | null): PaymentsStatusFilter {
  const v = (raw || '').trim().toLowerCase();
  if (!v || v === 'all') return 'All';
  if (v === 'verified' || v === 'approved' || v === 'approved & cleared') return 'Verified';
  if (v === 'rejected') return 'Rejected';
  if (v === 'pending' || v === 'pending verification' || v === 'pending approval') {
    return 'Pending Verification';
  }
  return 'All';
}

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

function classifyPaymentStatus(row: { status?: string | null; verification_status?: string | null }): 'Verified' | 'Rejected' | 'Pending Verification' {
  const v = String(row.verification_status || '').toLowerCase();
  const s = String(row.status || '').toLowerCase();
  if (v === 'rejected' || s === 'rejected') return 'Rejected';
  if (
    v === 'verified' ||
    v === 'approved' ||
    s === 'approved' ||
    s === 'approved & cleared' ||
    s === 'paid' ||
    s === 'success' ||
    isPaymentApproved({
      status: row.status ?? undefined,
      verification_status: row.verification_status ?? undefined,
    })
  ) {
    return 'Verified';
  }
  return 'Pending Verification';
}

function emptyResult(page: number, pageSize: number, includeDetails: boolean): PaymentsQueryResult {
  return {
    payments: [],
    pagination: {
      page,
      pageSize,
      totalItems: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    },
    totals: {
      filteredCount: 0,
      filteredAmount: 0,
      approvedAmount: 0,
      pendingAmount: 0,
      rejectedAmount: 0,
    },
    ...(includeDetails ? { emailDeliveries: {} } : {}),
  };
}

/**
 * Resolves the set of student IDs the actor is authorized to read in live Supabase mode.
 * Returns `null` when the actor has full tenant-wide visibility (accountant, admin, super_admin).
 */
async function resolveAllowedStudentIdsLive(
  db: ReturnType<typeof createAdminClient>,
  actor: UserProfile,
  actorTenant: string
): Promise<string[] | null> {
  if (['accountant', 'admin', 'super_admin'].includes(actor.role)) {
    return null;
  }

  if (actor.role === 'student') {
    const { data, error } = await db
      .from('students')
      .select('id')
      .eq('tenant_id', actorTenant)
      .eq('user_id', actor.id);
    if (error) throw new Error(`Database failure: ${error.message}`);
    return (data || []).map((r: any) => String(r.id));
  }

  if (actor.role === 'onboarding_team') {
    const { data, error } = await db
      .from('onboarding_cases')
      .select('student_id')
      .eq('tenant_id', actorTenant)
      .eq('assigned_staff_id', actor.id);
    if (error) throw new Error(`Database failure: ${error.message}`);
    return Array.from(new Set((data || []).map((r: any) => String(r.student_id)).filter(Boolean)));
  }

  if (actor.role === 'counsellor') {
    const canonicalId = resolveCanonicalCounsellorId(actor.id) || actor.id;
    const counsellorIds = Array.from(new Set([actor.id, canonicalId].filter(Boolean)));
    const { data: admRows, error: admErr } = await db
      .from('admissions')
      .select('id')
      .eq('tenant_id', actorTenant)
      .in('counsellor_id', counsellorIds);
    if (admErr) throw new Error(`Database failure: ${admErr.message}`);

    const admIds = (admRows || []).map((r: any) => String(r.id)).filter(Boolean);
    const studentIdSet = new Set<string>();

    if (admIds.length > 0) {
      const { data: stuByAdm, error: stuErr } = await db
        .from('students')
        .select('id')
        .eq('tenant_id', actorTenant)
        .in('admission_id', admIds);
      if (stuErr) throw new Error(`Database failure: ${stuErr.message}`);
      for (const s of stuByAdm || []) {
        if (s?.id) studentIdSet.add(String(s.id));
      }
    }

    // Legacy fallback for unlinked students assigned directly to counsellor
    const { data: unlinkedStu, error: unlinkedErr } = await db
      .from('students')
      .select('id')
      .eq('tenant_id', actorTenant)
      .is('admission_id', null)
      .in('counsellor_id', counsellorIds);
    if (!unlinkedErr) {
      for (const s of unlinkedStu || []) {
        if (s?.id) studentIdSet.add(String(s.id));
      }
    }

    return Array.from(studentIdSet);
  }

  return [];
}

function sanitizeSearchTerm(raw: string): string {
  return raw.replace(/[,%()]/g, ' ').trim();
}

export async function queryPaymentsPaginated(
  actor: UserProfile,
  rawParams: PaymentsQueryParams = {}
): Promise<PaymentsQueryResult> {
  const pageSize = normalizePaymentPageSize(rawParams.pageSize);
  const requestedPage = typeof rawParams.page === 'number' && Number.isFinite(rawParams.page)
    ? Math.max(1, Math.floor(rawParams.page))
    : 1;
  const includeDetails = Boolean(rawParams.includeDetails || rawParams.paymentId);
  const statusFilter = rawParams.status ?? 'All';
  const sortBy: PaymentsSortField = rawParams.sortBy || 'payment_date';
  const sortDir: PaymentsSortDir = rawParams.sortDir === 'asc' ? 'asc' : 'desc';
  const actorTenant = tenantId(actor);

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const allowedStudentIds = await resolveAllowedStudentIdsLive(db, actor, actorTenant);

    if (allowedStudentIds !== null && allowedStudentIds.length === 0) {
      return emptyResult(requestedPage, pageSize, includeDetails);
    }

    // If studentId filter is specified, intersect with RBAC scope
    let scopedStudentIds: string[] | null = allowedStudentIds;
    if (rawParams.studentId) {
      if (allowedStudentIds !== null && !allowedStudentIds.includes(rawParams.studentId)) {
        return emptyResult(requestedPage, pageSize, includeDetails);
      }
      scopedStudentIds = [rawParams.studentId];
    }

    // Resolve student IDs matching search term if search is provided
    let searchStudentIds: string[] = [];
    const searchTerm = rawParams.search ? sanitizeSearchTerm(rawParams.search) : '';
    if (searchTerm) {
      const stuOrClauses = [
        `full_name.ilike.%${searchTerm}%`,
        `student_code.ilike.%${searchTerm}%`,
        `admission_number.ilike.%${searchTerm}%`,
        `phone.ilike.%${searchTerm}%`,
      ];
      const phonePattern = buildPhoneIlikePattern(rawParams.search);
      if (phonePattern) {
        stuOrClauses.push(`phone.ilike.%${phonePattern}%`);
      }
      let stuSearchQuery = db
        .from('students')
        .select('id')
        .eq('tenant_id', actorTenant)
        .or(stuOrClauses.join(','))
        .limit(200);
      if (scopedStudentIds !== null) {
        stuSearchQuery = stuSearchQuery.in('id', scopedStudentIds);
      }
      const { data: matchedStudents } = await stuSearchQuery.limit(250);
      searchStudentIds = (matchedStudents || []).map((s: any) => String(s.id)).filter(Boolean);
    }

    const applyFilters = (q: any) => {
      let query = q.eq('tenant_id', actorTenant);
      if (scopedStudentIds !== null) {
        query = query.in('student_id', scopedStudentIds);
      }
      if (rawParams.paymentId) {
        query = query.or(`id.eq.${rawParams.paymentId},external_payment_id.eq.${rawParams.paymentId}`);
      }
      if (rawParams.feeId) {
        query = query.eq('fee_account_id', rawParams.feeId);
      }
      if (rawParams.instituteId && rawParams.instituteId !== 'All') {
        query = query.eq('institute_id', rawParams.instituteId);
      }
      if (rawParams.paymentMode && rawParams.paymentMode !== 'All') {
        query = query.eq('payment_mode', rawParams.paymentMode);
      }
      if (rawParams.paymentCategory && rawParams.paymentCategory !== 'All') {
        query = query.eq('payment_category', normalizePaymentCategory(rawParams.paymentCategory));
      }
      if (rawParams.dateFrom) {
        query = query.gte('payment_date', rawParams.dateFrom);
      }
      if (rawParams.dateTo) {
        query = query.lte('payment_date', rawParams.dateTo);
      }
      if (statusFilter === 'Pending Verification') {
        query = query.or('verification_status.eq.Pending Verification,status.eq.Pending Approval,status.eq.Pending Verification');
      } else if (statusFilter === 'Verified') {
        query = query.or('verification_status.eq.Verified,status.eq.Approved & Cleared,status.eq.Approved,status.eq.Paid,status.eq.Success');
      } else if (statusFilter === 'Rejected') {
        query = query.or('verification_status.eq.Rejected,status.eq.Rejected');
      }
      if (searchTerm) {
        const orParts = [
          `receipt_number.ilike.%${searchTerm}%`,
          `transaction_reference.ilike.%${searchTerm}%`,
          `external_payment_id.ilike.%${searchTerm}%`,
        ];
        if (searchStudentIds.length > 0) {
          orParts.push(`student_id.in.(${searchStudentIds.join(',')})`);
        }
        query = query.or(orParts.join(','));
      }
      return query;
    };

    const offset = (requestedPage - 1) * pageSize;
    const ascending = sortDir === 'asc';
    const selectCols = includeDetails ? DETAIL_PAYMENT_COLUMNS : SUMMARY_PAYMENT_COLUMNS;

    const listQuery = applyFilters(
      db.from('payments').select(selectCols, { count: 'exact' })
    )
      .order(sortBy, { ascending, nullsFirst: false })
      .order('id', { ascending })
      .range(offset, offset + pageSize - 1);

    const buildSumQuery = (extraStatus?: 'Verified' | 'Rejected' | 'Pending Verification') => {
      let q = applyFilters(db.from('payments').select('total:amount.sum()'));
      if (extraStatus === 'Verified') {
        q = q.or('verification_status.eq.Verified,status.eq.Approved & Cleared,status.eq.Approved,status.eq.Paid,status.eq.Success');
      } else if (extraStatus === 'Rejected') {
        q = q.or('verification_status.eq.Rejected,status.eq.Rejected');
      } else if (extraStatus === 'Pending Verification') {
        q = q.or('verification_status.eq.Pending Verification,status.eq.Pending Approval,status.eq.Pending Verification');
      }
      return q;
    };

    let listRes: any;
    const totals: PaymentsAggregateTotals = {
      filteredCount: 0,
      filteredAmount: 0,
      approvedAmount: 0,
      pendingAmount: 0,
      rejectedAmount: 0,
    };

    const scanPagedAggregates = async () => {
      const PAGE_SIZE = 1000;
      let aggOffset = 0;
      while (true) {
        const aggRes = await applyFilters(
          db.from('payments').select('amount, status, verification_status')
        )
          .order('id', { ascending: true })
          .range(aggOffset, aggOffset + PAGE_SIZE - 1);
        if (aggRes.error) throw new Error(`Database failure: ${aggRes.error.message}`);
        const rows = (aggRes.data || []) as any[];
        for (const row of rows) {
          const amt = safeAmount(row.amount);
          totals.filteredAmount += amt;
          const bucket = classifyPaymentStatus(row);
          if (bucket === 'Verified') totals.approvedAmount += amt;
          else if (bucket === 'Rejected') totals.rejectedAmount += amt;
          else totals.pendingAmount += amt;
        }
        if (rows.length < PAGE_SIZE) break;
        aggOffset += PAGE_SIZE;
      }
    };

    if (postgrestAggregatesSupported === false) {
      const [lr] = await Promise.all([listQuery, scanPagedAggregates()]);
      listRes = lr;
    } else {
      const [lr, totalSumRes, approvedSumRes, pendingSumRes, rejectedSumRes] = await Promise.all([
        listQuery,
        buildSumQuery(),
        buildSumQuery('Verified'),
        buildSumQuery('Pending Verification'),
        buildSumQuery('Rejected'),
      ]);
      listRes = lr;

      const dbAggregatesSucceeded =
        !totalSumRes.error && !approvedSumRes.error && !pendingSumRes.error && !rejectedSumRes.error;

      if (dbAggregatesSucceeded) {
        postgrestAggregatesSupported = true;
        totals.filteredAmount = safeAmount((totalSumRes.data as any)?.[0]?.total);
        totals.approvedAmount = safeAmount((approvedSumRes.data as any)?.[0]?.total);
        totals.pendingAmount = safeAmount((pendingSumRes.data as any)?.[0]?.total);
        totals.rejectedAmount = safeAmount((rejectedSumRes.data as any)?.[0]?.total);
      } else {
        postgrestAggregatesSupported = false;
        await scanPagedAggregates();
      }
    }

    if (listRes.error) {
      throw new Error(`Database failure: ${listRes.error.message}`);
    }

    const rawRows = (listRes.data || []) as any[];
    const totalItems = typeof listRes.count === 'number' ? listRes.count : rawRows.length;
    totals.filteredCount = totalItems;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const clampedPage = Math.min(requestedPage, totalPages);

    const payments: PaymentListItem[] = rawRows.map((r) => {
      const stu = Array.isArray(r.student) ? r.student[0] : r.student;
      const amt = safeAmount(r.amount);
      const item: PaymentListItem = {
        id: String(r.id),
        external_payment_id: r.external_payment_id ?? null,
        receipt_number: r.receipt_number ?? null,
        fee_account_id: r.fee_account_id ?? null,
        fee_id: r.fee_account_id ?? null,
        student_id: String(r.student_id),
        student_name: stu?.full_name || 'Student',
        student_code: stu?.student_code ?? null,
        admission_number: stu?.admission_number ?? null,
        student_phone: stu?.phone ?? null,
        amount: amt,
        amount_paid: amt,
        payment_mode: r.payment_mode || 'Cash',
        transaction_reference: r.transaction_reference ?? null,
        payment_date: r.payment_date || '',
        collected_by: r.collected_by ?? null,
        status: r.status || 'Pending Approval',
        verification_status: r.verification_status ?? null,
        verified_by: r.verified_by ?? null,
        verified_at: r.verified_at ?? null,
        payment_category: r.payment_category ?? null,
        fee_category: r.fee_category ?? null,
        server_type: r.server_type ?? null,
        server_validity_months: r.server_validity_months ?? null,
        server_start_date: r.server_start_date ?? null,
        server_expiry_date: r.server_expiry_date ?? null,
        sap_allocation_id: r.sap_allocation_id ?? null,
        institute_id: r.institute_id ?? stu?.institute_id ?? null,
        created_at: r.created_at ?? null,
      };
      if (includeDetails) {
        item.remarks = r.remarks ?? null;
        item.notes = r.remarks ?? null;
        item.rejection_reason = r.rejection_reason ?? null;
        item.our_bank_profile_id = r.our_bank_profile_id ?? null;
        item.our_bank_name = r.our_bank_name ?? null;
        item.our_bank_account_name = r.our_bank_account_name ?? null;
        item.our_bank_account_id = r.our_bank_account_id ?? null;
        item.our_upi_details = r.our_upi_details ?? null;
      }
      return item;
    });

    let emailDeliveries: Record<string, any> | undefined;
    if (includeDetails) {
      emailDeliveries = {};
      if (['accountant', 'admin', 'super_admin'].includes(actor.role) && payments.length > 0) {
        const paymentIds = new Set(
          payments.flatMap((p) => [p.id, p.external_payment_id].filter(Boolean) as string[])
        );
        const deliveries = await listPaymentEmailDeliveries(actorTenant).catch(() => []);
        for (const d of deliveries) {
          if (d?.payment_id && paymentIds.has(String(d.payment_id))) {
            emailDeliveries[String(d.payment_id)] = d;
          }
        }
      }
    }

    return {
      payments,
      pagination: {
        page: clampedPage,
        pageSize,
        totalItems,
        totalPages,
        hasNextPage: clampedPage < totalPages,
        hasPreviousPage: clampedPage > 1,
      },
      totals,
      ...(emailDeliveries !== undefined ? { emailDeliveries } : {}),
    };
  }

  // Non-live / Vitest fallback: filter, aggregate, sort, and paginate visibleWorkflowSnapshot(actor)
  const snapshot = await paymentTransaction(actor, () => visibleWorkflowSnapshot(actor), true);
  const studentMap = new Map<string, any>((snapshot.students || []).map((s: any) => [s.id, s]));
  const rawList = [...(snapshot.studentPayments || [])] as any[];

  let filtered = rawList.filter((p) => {
    if (rawParams.paymentId && p.id !== rawParams.paymentId) return false;
    if (rawParams.studentId && p.student_id !== rawParams.studentId) return false;
    if (rawParams.feeId && p.fee_id !== rawParams.feeId && p.fee_account_id !== rawParams.feeId) return false;
    if (rawParams.instituteId && rawParams.instituteId !== 'All') {
      const stu = studentMap.get(p.student_id);
      const inst = p.institute_id || stu?.institute_id;
      if (inst !== rawParams.instituteId) return false;
    }
    if (rawParams.paymentMode && rawParams.paymentMode !== 'All' && p.payment_mode !== rawParams.paymentMode) {
      return false;
    }
    if (rawParams.paymentCategory && rawParams.paymentCategory !== 'All') {
      const cat = normalizePaymentCategory(p.payment_category || p.fee_category);
      if (cat !== normalizePaymentCategory(rawParams.paymentCategory)) return false;
    }
    if (rawParams.dateFrom && (p.payment_date || '') < rawParams.dateFrom) return false;
    if (rawParams.dateTo && (p.payment_date || '') > rawParams.dateTo) return false;
    if (statusFilter !== 'All' && classifyPaymentStatus(p) !== statusFilter) return false;
    if (rawParams.search && rawParams.search.trim()) {
      const q = rawParams.search.trim().toLowerCase();
      const stu = studentMap.get(p.student_id);
      const hay = [
        p.receipt_number,
        p.transaction_reference,
        p.bank_upi_reference,
        p.student_name,
        p.admission_number,
        p.student_code,
        stu?.full_name,
        stu?.student_code,
        stu?.admission_number,
        stu?.phone,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totals: PaymentsAggregateTotals = {
    filteredCount: filtered.length,
    filteredAmount: 0,
    approvedAmount: 0,
    pendingAmount: 0,
    rejectedAmount: 0,
  };
  for (const p of filtered) {
    const amt = safeAmount(p.amount_paid ?? p.amount);
    totals.filteredAmount += amt;
    const bucket = classifyPaymentStatus(p);
    if (bucket === 'Verified') totals.approvedAmount += amt;
    else if (bucket === 'Rejected') totals.rejectedAmount += amt;
    else totals.pendingAmount += amt;
  }

  filtered.sort((a, b) => {
    let cmp = 0;
    if (sortBy === 'amount') {
      cmp = safeAmount(a.amount_paid ?? a.amount) - safeAmount(b.amount_paid ?? b.amount);
    } else if (sortBy === 'status') {
      cmp = String(a.status || '').localeCompare(String(b.status || ''));
    } else if (sortBy === 'created_at') {
      cmp = String(a.created_at || '').localeCompare(String(b.created_at || ''));
    } else {
      cmp = String(a.payment_date || '').localeCompare(String(b.payment_date || ''));
    }
    if (cmp === 0) {
      cmp = String(a.id || '').localeCompare(String(b.id || ''));
    }
    return sortDir === 'asc' ? cmp : -cmp;
  });

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const clampedPage = Math.min(requestedPage, totalPages);
  const start = (clampedPage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const payments: PaymentListItem[] = pageRows.map((p) => {
    const stu = studentMap.get(p.student_id);
    const amt = safeAmount(p.amount_paid ?? p.amount);
    const item: PaymentListItem = {
      id: String(p.id),
      external_payment_id: p.external_payment_id ?? null,
      receipt_number: p.receipt_number ?? null,
      fee_account_id: p.fee_id ?? p.fee_account_id ?? null,
      fee_id: p.fee_id ?? p.fee_account_id ?? null,
      student_id: String(p.student_id),
      student_name: p.student_name || stu?.full_name || 'Student',
      student_code: p.student_code || stu?.student_code || null,
      admission_number: p.admission_number || stu?.admission_number || null,
      student_phone: p.student_phone || stu?.phone || null,
      amount: amt,
      amount_paid: amt,
      payment_mode: p.payment_mode || 'Cash',
      transaction_reference: p.transaction_reference ?? p.bank_upi_reference ?? null,
      payment_date: p.payment_date || '',
      collected_by: p.recorded_by ?? p.collected_by ?? null,
      status: p.status || (isPaymentPending(p) ? 'Pending Approval' : 'Approved & Cleared'),
      verification_status: p.verification_status ?? null,
      verified_by: p.verified_by ?? null,
      verified_at: p.verified_at ?? null,
      payment_category: p.payment_category ?? null,
      fee_category: p.fee_category ?? null,
      server_type: p.server_type ?? null,
      server_validity_months: p.server_validity_months ?? null,
      server_start_date: p.server_start_date ?? null,
      server_expiry_date: p.server_expiry_date ?? null,
      sap_allocation_id: p.sap_allocation_id ?? null,
      institute_id: p.institute_id ?? stu?.institute_id ?? null,
      created_at: p.created_at ?? null,
    };
    if (includeDetails) {
      item.remarks = p.notes ?? p.remarks ?? null;
      item.notes = p.notes ?? p.remarks ?? null;
      item.rejection_reason = p.rejection_reason ?? null;
      item.our_bank_profile_id = p.our_bank_profile_id ?? null;
      item.our_bank_name = p.our_bank_name ?? null;
      item.our_bank_account_name = p.our_bank_account_name ?? null;
      item.our_bank_account_id = p.our_bank_account_id ?? null;
      item.our_upi_details = p.our_upi_details ?? null;
      item.payment_proof_url = p.payment_proof_url ?? null;
    }
    return item;
  });

  let emailDeliveries: Record<string, any> | undefined;
  if (includeDetails) {
    emailDeliveries = {};
    if (['accountant', 'admin', 'super_admin'].includes(actor.role) && payments.length > 0) {
      const paymentIds = new Set(payments.map((p) => p.id));
      const deliveries = await listPaymentEmailDeliveries(actorTenant).catch(() => []);
      for (const d of deliveries) {
        if (d?.payment_id && paymentIds.has(String(d.payment_id))) {
          emailDeliveries[String(d.payment_id)] = d;
        }
      }
    }
  }

  return {
    payments,
    pagination: {
      page: clampedPage,
      pageSize,
      totalItems,
      totalPages,
      hasNextPage: clampedPage < totalPages,
      hasPreviousPage: clampedPage > 1,
    },
    totals,
    ...(emailDeliveries !== undefined ? { emailDeliveries } : {}),
  };
}
