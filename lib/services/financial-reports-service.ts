export interface FinancialReportPaymentRow {
  id: string;
  student_id?: string | null;
  student_name?: string | null;
  admission_number?: string | null;
  course_name?: string | null;
  amount: number;
  payment_date: string;
  payment_mode: string;
  status: string;
  verification_status?: string | null;
  receipt_number?: string | null;
  transaction_reference?: string | null;
  our_bank_name?: string | null;
  our_bank_account_name?: string | null;
  institute_id?: string | null;
  institute_name?: string | null;
  payment_category?: string | null;
  fee_category?: string | null;
}

export interface FinancialReportExpenseRow {
  id: string;
  amount: number;
  expense_date: string;
  status: string;
  category?: string | null;
  institute_id?: string | null;
  institute_name?: string | null;
  description?: string | null;
}

export interface FinancialReportFeeAccountRow {
  id: string;
  student_id?: string | null;
  net_payable?: number;
  collected_amount?: number;
  outstanding_balance?: number;
  institute_id?: string | null;
  institute_name?: string | null;
}

export interface FinancialReportFilters {
  startDate?: string;
  endDate?: string;
  institute?: string;
  paymentMode?: string;
  status?: string;
  page?: number;
  pageSize?: number;
  exportAll?: boolean;
}

export interface FinancialReportAggregate {
  filters: {
    startDate: string | null;
    endDate: string | null;
    institute: string;
    paymentMode: string;
    status: string;
  };
  totals: {
    totalPaymentsCount: number;
    verifiedCollections: number;
    verifiedCount: number;
    pendingAmount: number;
    pendingCount: number;
    rejectedAmount: number;
    rejectedCount: number;
    periodExpenses: number;
    expensesCount: number;
    netCashFlow: number;
    totalOutstanding: number;
  };
  breakdowns: {
    byInstitute: Array<{ name: string; count: number; amount: number }>;
    byPaymentMode: Array<{ mode: string; count: number; amount: number }>;
    byBank: Array<{ bank: string; count: number; amount: number }>;
    byCourse: Array<{ course: string; count: number; amount: number }>;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  transactions: FinancialReportPaymentRow[];
  expenses: FinancialReportExpenseRow[];
}

function safeNum(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function isApproved(p: FinancialReportPaymentRow): boolean {
  const s = (p.status || '').toLowerCase();
  const v = (p.verification_status || '').toLowerCase();
  return s === 'approved' || s === 'success' || v === 'verified';
}

function isRejected(p: FinancialReportPaymentRow): boolean {
  const s = (p.status || '').toLowerCase();
  const v = (p.verification_status || '').toLowerCase();
  return s === 'rejected' || v === 'rejected';
}

function inDateRange(ymdRaw?: string | null, start?: string, end?: string): boolean {
  if (!start && !end) return true;
  if (!ymdRaw) return false;
  const d = String(ymdRaw).slice(0, 10);
  if (start && d < start) return false;
  if (end && d > end) return false;
  return true;
}

function canonicalInstLabel(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'Unassigned';
  const low = trimmed.toLowerCase();
  if (low === 'techno pad' || low === 'tecopad') return 'Tecopad';
  if (low === 'nextgen' || low === 'next-gen erp solutions' || low === 'next-gen') {
    return 'Next-Gen ERP Solutions';
  }
  if (low === 'myerp hub' || low === 'myerphub') return 'MyERP Hub';
  return trimmed;
}

/**
 * Pure server-side aggregation over the COMPLETE matching dataset.
 * Pagination applies ONLY to the returned `transactions` slice, never to totals or breakdowns.
 */
export function computeFinancialReport(
  allPayments: readonly FinancialReportPaymentRow[],
  allExpenses: readonly FinancialReportExpenseRow[],
  allFeeAccounts: readonly FinancialReportFeeAccountRow[],
  filters: FinancialReportFilters = {}
): FinancialReportAggregate {
  const startDate = filters.startDate?.trim() || undefined;
  const endDate = filters.endDate?.trim() || undefined;
  const instituteFilter = (filters.institute || 'All').trim();
  const paymentModeFilter = (filters.paymentMode || 'All').trim();
  const statusFilter = (filters.status || 'All').trim();
  const pageSize = Math.min(500, Math.max(1, Math.floor(Number(filters.pageSize) || 25)));
  const requestedPage = Math.max(1, Math.floor(Number(filters.page) || 1));

  const matchesInst = (instId?: string | null, instName?: string | null) => {
    if (!instituteFilter || instituteFilter === 'All') return true;
    const target = instituteFilter.toLowerCase();
    return (
      String(instId || '').trim().toLowerCase() === target ||
      canonicalInstLabel(instName).toLowerCase() === canonicalInstLabel(instituteFilter).toLowerCase()
    );
  };

  const scopedPayments = allPayments.filter((p) => {
    if (!inDateRange(p.payment_date, startDate, endDate)) return false;
    if (!matchesInst(p.institute_id, p.institute_name)) return false;
    if (paymentModeFilter && paymentModeFilter !== 'All' && p.payment_mode !== paymentModeFilter) {
      return false;
    }
    if (statusFilter && statusFilter !== 'All') {
      const app = isApproved(p);
      const rej = isRejected(p);
      if (statusFilter === 'Verified' && !app) return false;
      if (statusFilter === 'Rejected' && !rej) return false;
      if (statusFilter === 'Pending' && (app || rej)) return false;
    }
    return true;
  });

  let verifiedCollections = 0;
  let verifiedCount = 0;
  let pendingAmount = 0;
  let pendingCount = 0;
  let rejectedAmount = 0;
  let rejectedCount = 0;

  const instMap = new Map<string, { count: number; amount: number }>();
  const modeMap = new Map<string, { count: number; amount: number }>();
  const bankMap = new Map<string, { count: number; amount: number }>();
  const courseMap = new Map<string, { count: number; amount: number }>();

  for (const p of scopedPayments) {
    const amt = Math.max(0, safeNum(p.amount));
    if (isApproved(p)) {
      verifiedCollections += amt;
      verifiedCount += 1;

      const inst = canonicalInstLabel(p.institute_name);
      const ic = instMap.get(inst) || { count: 0, amount: 0 };
      instMap.set(inst, { count: ic.count + 1, amount: ic.amount + amt });

      const mode = p.payment_mode || 'Other';
      const mc = modeMap.get(mode) || { count: 0, amount: 0 };
      modeMap.set(mode, { count: mc.count + 1, amount: mc.amount + amt });

      const bank = p.our_bank_name
        ? `${p.our_bank_account_name || 'Account'} — ${p.our_bank_name}`
        : 'Unassigned';
      const bc = bankMap.get(bank) || { count: 0, amount: 0 };
      bankMap.set(bank, { count: bc.count + 1, amount: bc.amount + amt });

      const course = p.course_name?.trim() || p.fee_category?.trim() || 'General Tuition';
      const cc = courseMap.get(course) || { count: 0, amount: 0 };
      courseMap.set(course, { count: cc.count + 1, amount: cc.amount + amt });
    } else if (isRejected(p)) {
      rejectedAmount += amt;
      rejectedCount += 1;
    } else {
      pendingAmount += amt;
      pendingCount += 1;
    }
  }

  const scopedExpenses = allExpenses.filter((e) => {
    if (!inDateRange(e.expense_date, startDate, endDate)) return false;
    if (!matchesInst(e.institute_id, e.institute_name)) return false;
    return true;
  });

  const periodExpenses = scopedExpenses
    .filter((e) => ['Approved', 'Paid', 'Settled'].includes(e.status || ''))
    .reduce((sum, e) => sum + Math.max(0, safeNum(e.amount)), 0);

  const totalOutstanding = allFeeAccounts
    .filter((fa) => matchesInst(fa.institute_id, fa.institute_name))
    .reduce((sum, fa) => sum + Math.max(0, safeNum(fa.outstanding_balance)), 0);

  const totalItems = scopedPayments.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const startIdx = (page - 1) * pageSize;

  const sortedPayments = [...scopedPayments].sort(
    (a, b) =>
      String(b.payment_date || '').localeCompare(String(a.payment_date || '')) ||
      String(b.id || '').localeCompare(String(a.id || ''))
  );

  return {
    filters: {
      startDate: startDate || null,
      endDate: endDate || null,
      institute: instituteFilter || 'All',
      paymentMode: paymentModeFilter || 'All',
      status: statusFilter || 'All',
    },
    totals: {
      totalPaymentsCount: scopedPayments.length,
      verifiedCollections: Number(verifiedCollections.toFixed(2)),
      verifiedCount,
      pendingAmount: Number(pendingAmount.toFixed(2)),
      pendingCount,
      rejectedAmount: Number(rejectedAmount.toFixed(2)),
      rejectedCount,
      periodExpenses: Number(periodExpenses.toFixed(2)),
      expensesCount: scopedExpenses.length,
      netCashFlow: Number((verifiedCollections - periodExpenses).toFixed(2)),
      totalOutstanding: Number(totalOutstanding.toFixed(2)),
    },
    breakdowns: {
      byInstitute: Array.from(instMap.entries())
        .map(([name, v]) => ({ name, ...v }))
        .sort((a, b) => b.amount - a.amount),
      byPaymentMode: Array.from(modeMap.entries())
        .map(([mode, v]) => ({ mode, ...v }))
        .sort((a, b) => b.amount - a.amount),
      byBank: Array.from(bankMap.entries())
        .map(([bank, v]) => ({ bank, ...v }))
        .sort((a, b) => b.amount - a.amount),
      byCourse: Array.from(courseMap.entries())
        .map(([course, v]) => ({ course, ...v }))
        .sort((a, b) => b.amount - a.amount),
    },
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages,
    },
    transactions: filters.exportAll ? sortedPayments : sortedPayments.slice(startIdx, startIdx + pageSize),
    expenses: scopedExpenses,
  };
}
