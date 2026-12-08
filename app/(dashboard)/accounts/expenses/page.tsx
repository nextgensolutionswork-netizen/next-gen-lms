'use client';

import React from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle,
  Download,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { useAuth } from '@/components/providers/auth-provider';
import { Expense, ExpenseCategory, PaymentMethod, Vendor } from '@/types';
import { useDataSync } from '@/lib/hooks/use-data-sync';
import { formatINR, formatDate, exportToCSV } from '@/lib/utils/formatters';
import { exportExpensesToExcel } from '@/lib/utils/excel-export';

interface ExpenseSummary {
  totalCount: number;
  totalSettledAmount: number;
  settledCount: number;
  approvedPendingAmount: number;
  approvedCount: number;
  pendingApprovalAmount: number;
  pendingApprovalCount: number;
  totalCommittedAmount: number;
}

interface InstituteOption {
  id: string;
  name: string;
  code: string;
}

interface BankAccountOption {
  id: string;
  label: string;
  account_holder_name: string;
  bank_name: string;
}

const DEFAULT_CATEGORIES: string[] = [
  'Facility Rent',
  'Trainer Honorarium',
  'Electricity & Utilities',
  'Cloud & Servers',
  'Marketing & Ads',
  'Software Licenses',
  'Office Supplies',
  'Miscellaneous',
];

const FALLBACK_BANK_ACCOUNTS: BankAccountOption[] = [
  {
    id: 'bank-hdfc-primary',
    label: 'HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)',
    account_holder_name: 'Next-Gen ERP Solutions',
    bank_name: 'HDFC Bank',
  },
  {
    id: 'bank-icici-vendor',
    label: 'ICICI Bank - Next-Gen Institute (A/C: 00120501928)',
    account_holder_name: 'Next-Gen Institute',
    bank_name: 'ICICI Bank',
  },
  {
    id: 'bank-sbi-ops',
    label: 'State Bank of India - Operations (A/C: 33182749102)',
    account_holder_name: 'Next-Gen ERP Solutions',
    bank_name: 'State Bank of India',
  },
];

const EMPTY_SUMMARY: ExpenseSummary = {
  totalCount: 0,
  totalSettledAmount: 0,
  settledCount: 0,
  approvedPendingAmount: 0,
  approvedCount: 0,
  pendingApprovalAmount: 0,
  pendingApprovalCount: 0,
  totalCommittedAmount: 0,
};

const REQUEST_TIMEOUT_MS = 10000;

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export default function ExpensesPage() {
  const { user, role, isLoading: isAuthLoading, hasPermission } = useAuth();
  const canAccessExpenses =
    hasPermission('expenses:read') ||
    hasPermission('accounts:read') ||
    ['super_admin', 'admin', 'accountant'].includes(role);
  const canApprove =
    hasPermission('expenses:approve') ||
    ['super_admin', 'admin'].includes(role);
  const canRecordExpense = ['super_admin', 'admin', 'accountant'].includes(role);
  const canDisburse = ['super_admin', 'admin', 'accountant'].includes(role);

  const [expenses, setExpenses] = React.useState<(Expense & { institute_id?: string; institute_name?: string })[]>([]);
  const [summary, setSummary] = React.useState<ExpenseSummary>(EMPTY_SUMMARY);
  const [totalCount, setTotalCount] = React.useState(0);
  const [categories, setCategories] = React.useState<string[]>(DEFAULT_CATEGORIES);
  const [vendors, setVendors] = React.useState<Vendor[]>([]);
  const [institutes, setInstitutes] = React.useState<InstituteOption[]>([]);
  const [bankAccounts, setBankAccounts] = React.useState<BankAccountOption[]>(FALLBACK_BANK_ACCOUNTS);

  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [instituteFilter, setInstituteFilter] = React.useState('All');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');

  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const hasLoadedOnceRef = React.useRef(false);

  const [isAddModal, setIsAddModal] = React.useState(false);
  const [isSubmittingCreate, setIsSubmittingCreate] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const [category, setCategory] = React.useState<ExpenseCategory>('Facility Rent');
  const [vendorId, setVendorId] = React.useState('');
  const [instituteId, setInstituteId] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [amount, setAmount] = React.useState(15000);
  const [paymentMode, setPaymentMode] = React.useState<PaymentMethod>('Bank Transfer');
  const [date, setDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [reference, setReference] = React.useState('');
  const [status, setStatus] = React.useState<'Pending Approval' | 'Draft'>('Pending Approval');

  const [isAddCategoryModal, setIsAddCategoryModal] = React.useState(false);
  const [newCategoryName, setNewCategoryName] = React.useState('');
  const [categoryError, setCategoryError] = React.useState('');

  const [validateExpense, setValidateExpense] = React.useState<Expense | null>(null);
  const [isSettling, setIsSettling] = React.useState(false);
  const [validateMode, setValidateMode] = React.useState<PaymentMethod>('Bank Transfer');
  const [validateRef, setValidateRef] = React.useState('');
  const [validateDate, setValidateDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [validateBankAccount, setValidateBankAccount] = React.useState(FALLBACK_BANK_ACCOUNTS[0].label);
  const [validateError, setValidateError] = React.useState('');

  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination({
    defaultPageSize: 10,
  });

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchExpenses = React.useCallback(
    async (opts?: { isBackgroundRefresh?: boolean; signal?: AbortSignal }) => {
      if (!canAccessExpenses) {
        return;
      }

      const controller = new AbortController();
      const parentSignal = opts?.signal;
      const onParentAbort = () => controller.abort();
      if (parentSignal) {
        if (parentSignal.aborted) {
          controller.abort();
        } else {
          parentSignal.addEventListener('abort', onParentAbort, { once: true });
        }
      }

      const timeoutId = setTimeout(() => {
        controller.abort(new Error('Expenses request timed out after 10 seconds.'));
      }, REQUEST_TIMEOUT_MS);

      try {
        const params = new URLSearchParams();
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (categoryFilter !== 'All') params.set('category', categoryFilter);
        if (statusFilter !== 'All') params.set('status', statusFilter);
        if (instituteFilter !== 'All') params.set('instituteId', instituteFilter);
        if (dateFrom) params.set('dateFrom', dateFrom);
        if (dateTo) params.set('dateTo', dateTo);
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));

        const res = await fetch(`/api/expenses?${params.toString()}`, {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.error || `Failed to load expenses (HTTP ${res.status})`);
        }

        setExpenses(Array.isArray(payload.items) ? payload.items : []);
        setSummary(payload.summary || EMPTY_SUMMARY);
        setTotalCount(typeof payload.totalCount === 'number' ? payload.totalCount : 0);
        if (Array.isArray(payload.categories) && payload.categories.length > 0) {
          setCategories(payload.categories);
        }
        if (Array.isArray(payload.vendors)) {
          setVendors(payload.vendors);
        }
        if (Array.isArray(payload.institutes)) {
          setInstitutes(payload.institutes);
        }
        if (Array.isArray(payload.authorizedBankAccounts) && payload.authorizedBankAccounts.length > 0) {
          setBankAccounts(payload.authorizedBankAccounts);
          setValidateBankAccount((prev) =>
            payload.authorizedBankAccounts.some((b: BankAccountOption) => b.label === prev)
              ? prev
              : payload.authorizedBankAccounts[0].label
          );
        }
        setLoadError(null);
        hasLoadedOnceRef.current = true;
      } catch (err: unknown) {
        if (parentSignal?.aborted) return;
        const msg =
          err instanceof Error && err.name === 'AbortError'
            ? 'Loading expenses timed out. Please check your connection and retry.'
            : getErrorMessage(err, 'Unable to load expenses from server.');
        setLoadError(msg);
      } finally {
        clearTimeout(timeoutId);
        if (parentSignal) {
          parentSignal.removeEventListener('abort', onParentAbort);
        }
        setIsInitialLoading(false);
        if (opts?.isBackgroundRefresh) {
          setIsRefreshing(false);
        }
      }
    },
    [
      canAccessExpenses,
      debouncedSearch,
      categoryFilter,
      statusFilter,
      instituteFilter,
      dateFrom,
      dateTo,
      page,
      pageSize,
    ]
  );

  React.useEffect(() => {
    if (isAuthLoading) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return fetchExpenses({ signal: controller.signal });
      }
      return undefined;
    });
    return () => controller.abort();
  }, [isAuthLoading, fetchExpenses]);

  const handleManualRefresh = React.useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setActionError(null);
    await fetchExpenses({ isBackgroundRefresh: true });
  }, [isRefreshing, fetchExpenses]);

  useDataSync({
    domain: 'expenses',
    onSync: async () => {
      if (hasLoadedOnceRef.current) {
        await handleManualRefresh();
      }
    },
  });

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingCreate) return;
    setCreateError('');
    setActionError(null);

    if (!description.trim() || !amount || amount <= 0) {
      setCreateError('Please enter a valid description and positive amount.');
      return;
    }
    if (!user) {
      setCreateError('Please log in to record an expense.');
      return;
    }
    if (!canRecordExpense) {
      setCreateError('Access Denied: You do not have permission to record expenditures.');
      return;
    }

    const selectedInst = institutes.find((i) => i.id === instituteId);
    setIsSubmittingCreate(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          expense_date: date,
          category,
          vendor_id: vendorId || null,
          institute_id: instituteId || null,
          institute_name: selectedInst?.name || null,
          description: description.trim(),
          amount: Number(amount),
          payment_mode: paymentMode,
          reference: reference.trim() || null,
          status: status === 'Draft' ? 'Draft' : 'Pending Approval',
          idempotency_key: idempotencyKey,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to record expense.');
      }

      setIsAddModal(false);
      setDescription('');
      setReference('');
      setVendorId('');
      setStatus('Pending Approval');
      resetPage();
      await fetchExpenses({ isBackgroundRefresh: true });
    } catch (err: unknown) {
      setCreateError(getErrorMessage(err, 'Failed to record expense.'));
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const handleApprove = async (id: string) => {
    const exp = expenses.find((e) => e.id === id);
    if (!exp) return;
    setActionError(null);

    if (!user) {
      setActionError('Please log in to approve expenses.');
      return;
    }

    if (exp.amount > 50000 && role !== 'super_admin') {
      setActionError(
        `Approval Policy Requirement: Expenses exceeding ₹50,000 (₹${exp.amount.toLocaleString(
          'en-IN'
        )}) require Super Admin (Director) authorization.`
      );
      return;
    }

    if (!canApprove) {
      setActionError('Access Denied: Only administrators or authorized managers can approve expenses.');
      return;
    }

    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', expenseId: id }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to approve expense.');
      }
      await fetchExpenses({ isBackgroundRefresh: true });
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'Failed to approve expense.'));
    }
  };

  const handleReject = async (id: string) => {
    const exp = expenses.find((e) => e.id === id);
    if (!exp) return;
    setActionError(null);

    if (!user) {
      setActionError('Please log in.');
      return;
    }
    if (!canApprove) {
      setActionError('Access Denied: Only administrators or authorized managers can reject expenses.');
      return;
    }

    const reason = prompt('Please enter the reason for rejecting this expenditure request:');
    if (!reason || !reason.trim()) return;

    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', expenseId: id, reason: reason.trim() }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to reject expense.');
      }
      await fetchExpenses({ isBackgroundRefresh: true });
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'Failed to reject expense.'));
    }
  };

  const handleSubmitDraft = async (id: string) => {
    setActionError(null);
    if (!user) {
      setActionError('Please log in.');
      return;
    }
    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit', expenseId: id }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Failed to submit draft expense.');
      }
      await fetchExpenses({ isBackgroundRefresh: true });
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, 'Failed to submit draft expense.'));
    }
  };

  const handleExportCSV = () => {
    exportToCSV('expenses_register', expenses);
  };

  const handleExportExcel = () => {
    exportExpensesToExcel(expenses, 'FY 2025-26');
  };

  const hasActiveFilters = Boolean(
    search ||
      categoryFilter !== 'All' ||
      statusFilter !== 'All' ||
      instituteFilter !== 'All' ||
      dateFrom ||
      dateTo
  );

  if (!isAuthLoading && !canAccessExpenses) {
    return (
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <Card className="border-red-200 bg-red-50/50 shadow-sm">
          <CardContent className="p-8 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-full bg-red-100 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6 text-red-600" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-red-950">Access Restricted</h2>
              <p className="text-xs text-red-700 mt-1 max-w-md mx-auto">
                You do not possess the required financial permissions to view or manage institutional expenditures.
              </p>
            </div>
            <div className="pt-2">
              <Link href={role === 'student' ? '/portal' : '/dashboard'}>
                <Button variant="outline" size="sm" className="text-xs">
                  {role === 'student' ? 'Go to Student Portal' : 'Return to Dashboard'}
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Institute Expense & Vendor Outflows</h1>
          {isInitialLoading ? (
            <Skeleton className="h-5 w-24 rounded-full" aria-hidden="true" />
          ) : (
            <Badge variant="outline" className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
              {totalCount} Expenses
            </Badge>
          )}
          {isRefreshing && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5"
            >
              <RefreshCw className="h-3 w-3 animate-spin motion-reduce:animate-none" />
              <span>Refreshing...</span>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleManualRefresh()}
            disabled={isInitialLoading || isRefreshing}
            className="text-xs flex items-center space-x-1"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isInitialLoading || isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
            />
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCSV} className="text-xs flex items-center space-x-1">
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportExcel}
            className="text-xs flex items-center space-x-1 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Excel Ledger</span>
          </Button>
          {canRecordExpense && (
            <Button
              variant="sap"
              size="sm"
              onClick={() => {
                setCreateError('');
                setIsAddModal(true);
              }}
              className="text-xs flex items-center space-x-1"
            >
              <Plus className="h-4 w-4" />
              <span>Record Expense</span>
            </Button>
          )}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-rose-200 bg-rose-50 text-rose-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold">Failed to load expenses</p>
              <p className="text-xs text-rose-700 mt-0.5">{loadError}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setIsInitialLoading(true);
              setLoadError(null);
              void fetchExpenses();
            }}
            className="text-xs border-rose-300 text-rose-800 hover:bg-rose-100 shrink-0"
          >
            Retry
          </Button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-amber-700 hover:text-amber-900 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Cards */}
      {isInitialLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-4 animate-pulse space-y-2">
              <div className="h-3 w-28 bg-slate-200 rounded" />
              <div className="h-7 w-20 bg-slate-200 rounded" />
              <div className="h-3 w-32 bg-slate-100 rounded" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="border-l-4 border-l-emerald-600 shadow-xs">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Settled Outflows</p>
              <h3 className="text-2xl font-bold text-emerald-700 mt-1">{formatINR(summary.totalSettledAmount)}</h3>
              <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
                <span>Settled & Reconciled</span>
                <span className="font-semibold text-emerald-600">{summary.settledCount} settled</span>
              </p>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-blue-600 shadow-xs">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Approved (Awaiting Payment)</p>
              <h3 className="text-2xl font-bold text-blue-700 mt-1">{formatINR(summary.approvedPendingAmount)}</h3>
              <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
                <span>Ready for Disbursement</span>
                <span className="font-semibold text-blue-600">{summary.approvedCount} approved</span>
              </p>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-amber-500 shadow-xs">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Pending Approval</p>
              <h3 className="text-2xl font-bold text-amber-700 mt-1">{formatINR(summary.pendingApprovalAmount)}</h3>
              <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
                <span>Under Review</span>
                <span className="font-semibold text-amber-600">{summary.pendingApprovalCount} pending</span>
              </p>
            </CardContent>
          </Card>

          <Card className="border-l-4 border-l-slate-800 shadow-xs">
            <CardContent className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Committed Outflow</p>
              <h3 className="text-2xl font-bold text-slate-900 mt-1">{formatINR(summary.totalCommittedAmount)}</h3>
              <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
                <span>Settled + Approved Liabilities</span>
                <span className="font-semibold text-slate-600">{vendors.length} vendors</span>
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Filters and Search Bar */}
      <Card className="p-4 shadow-xs space-y-3">
        {isInitialLoading ? (
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between animate-pulse">
            <div className="h-8 w-full sm:w-80 bg-slate-200 rounded-lg" />
            <div className="flex gap-2">
              <div className="h-7 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-24 bg-slate-200 rounded" />
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col lg:flex-row gap-3 items-start lg:items-center justify-between">
              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                <div className="relative w-full sm:w-72">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search code, description, vendor, UTR..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
                  />
                </div>

                {institutes.length > 0 && (
                  <select
                    aria-label="Filter by institute"
                    value={instituteFilter}
                    onChange={(e) => setInstituteFilter(e.target.value)}
                    className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700"
                  >
                    <option value="All">All Institutes</option>
                    {institutes.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name}
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Filter from date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700"
                  />
                  <span className="text-[11px] text-slate-400">to</span>
                  <input
                    type="date"
                    aria-label="Filter to date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-slate-700"
                  />
                </div>
              </div>

              {/* Status Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5 w-full lg:w-auto">
                <span className="text-xs text-slate-500 font-medium">Status:</span>
                {['All', 'Pending Approval', 'Approved', 'Settled', 'Draft', 'Rejected'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                      statusFilter === st
                        ? 'bg-[#0A6ED1] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st === 'All' ? 'All Statuses' : st}
                  </button>
                ))}
              </div>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500 font-medium">Category:</span>
                {['All', ...categories].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                      categoryFilter === cat
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setDebouncedSearch('');
                    setCategoryFilter('All');
                    setStatusFilter('All');
                    setInstituteFilter('All');
                    setDateFrom('');
                    setDateTo('');
                    resetPage();
                  }}
                  className="text-xs h-7 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                >
                  Reset
                </Button>
              )}
            </div>
          </>
        )}
      </Card>

      {/* Expense Register Table */}
      <Card className="shadow-xs">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Expense Code</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Vendor / Beneficiary</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isInitialLoading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-28 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-36 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-16 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                      <td className="px-4 py-3"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                      <td className="px-4 py-3 text-right"><div className="h-7 w-16 bg-slate-200 rounded ml-auto" /></td>
                    </tr>
                  ))
                ) : expenses.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-slate-400">
                      <Wallet className="h-8 w-8 mx-auto mb-2 opacity-40 text-slate-400" />
                      <p className="font-semibold text-slate-600">No expenses found</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {hasActiveFilters
                          ? 'No expenses match your active filters. Try clearing filters.'
                          : 'Use "Record Expense" to log operational expenditures.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-4 py-3 font-semibold text-blue-600">{exp.expense_code}</td>
                      <td className="px-4 py-3 text-slate-500">{formatDate(exp.expense_date)}</td>
                      <td className="px-4 py-3 font-medium text-slate-800">{exp.category}</td>
                      <td className="px-4 py-3 text-slate-700">{exp.vendor_name || 'Direct / Internal'}</td>
                      <td className="px-4 py-3 text-slate-600 truncate max-w-[200px]" title={exp.description}>
                        {exp.description}
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">{formatINR(exp.amount)}</td>
                      <td className="px-4 py-3">
                        <Badge variant="outline">{exp.payment_mode}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            exp.status === 'Paid' || exp.status === 'Settled'
                              ? 'success'
                              : exp.status === 'Approved'
                              ? 'default'
                              : exp.status === 'Pending Approval'
                              ? 'warning'
                              : exp.status === 'Rejected'
                              ? 'destructive'
                              : 'secondary'
                          }
                        >
                          {exp.status === 'Paid' ? 'Settled' : exp.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end space-x-1.5">
                          {exp.status === 'Draft' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleSubmitDraft(exp.id)}
                              className="text-xs px-2.5 py-1 h-7 text-blue-700 border-blue-300 hover:bg-blue-50"
                            >
                              Submit
                            </Button>
                          )}
                          {exp.status === 'Pending Approval' && (
                            canApprove ? (
                              <div className="flex items-center space-x-1">
                                <Button
                                  variant="sap"
                                  size="sm"
                                  onClick={() => void handleApprove(exp.id)}
                                  className="text-xs px-2.5 py-1 h-7"
                                >
                                  Approve
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void handleReject(exp.id)}
                                  className="text-xs px-2 py-1 h-7 text-rose-600 border-rose-200 hover:bg-rose-50"
                                >
                                  Reject
                                </Button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-amber-600 font-medium bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                Awaiting Approval
                              </span>
                            )
                          )}
                          {exp.status === 'Approved' && (
                            canDisburse ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setValidateExpense(exp);
                                  setValidateMode(exp.payment_mode || 'Bank Transfer');
                                  setValidateRef(exp.reference || '');
                                  setValidateDate(new Date().toISOString().slice(0, 10));
                                  setValidateBankAccount(
                                    exp.bank_account || bankAccounts[0]?.label || FALLBACK_BANK_ACCOUNTS[0].label
                                  );
                                  setValidateError('');
                                }}
                                className="text-xs px-2.5 py-1 h-7 text-emerald-700 border-emerald-400 bg-emerald-50/50 hover:bg-emerald-100 font-bold flex items-center space-x-1"
                              >
                                <ShieldCheck className="h-3.5 w-3.5 mr-1 text-emerald-600" />
                                <span>Validate</span>
                              </Button>
                            ) : (
                              <span className="text-[10px] text-blue-600 font-medium bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                                Approved – Awaiting Payment
                              </span>
                            )
                          )}
                          {(exp.status === 'Paid' || exp.status === 'Settled') && (
                            <div className="text-right">
                              <span className="text-[10px] text-emerald-700 font-bold flex items-center justify-end space-x-1">
                                <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                                <span>Settled</span>
                              </span>
                              {exp.reference && (
                                <span className="text-[9px] text-slate-400 font-mono block truncate max-w-[120px]">
                                  Ref: {exp.reference}
                                </span>
                              )}
                            </div>
                          )}
                          {exp.status === 'Rejected' && (
                            <span className="text-[10px] text-rose-600 font-medium bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                              Rejected
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            page={page}
            pageSize={pageSize}
            totalItems={totalCount}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="expenses"
          />
        </CardContent>
      </Card>

      {/* Record Expense Modal */}
      <Modal
        isOpen={isAddModal}
        onClose={() => setIsAddModal(false)}
        title="Record New Expense"
        description="Book operating expenditure with vendor tagging and mandatory multi-tier approval workflow."
        footer={
          <div className="flex justify-end space-x-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsAddModal(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-expense-form"
              variant="sap"
              size="sm"
              disabled={isSubmittingCreate}
            >
              {isSubmittingCreate ? 'Submitting...' : 'Submit Expense Requisition'}
            </Button>
          </div>
        }
      >
        <form id="create-expense-form" onSubmit={(e) => void handleCreateExpense(e)} className="space-y-4 text-xs">
          {createError && (
            <div className="p-2.5 rounded border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium">
              {createError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => {
                  if (e.target.value === '__ADD_NEW_CATEGORY__') {
                    setIsAddCategoryModal(true);
                  } else {
                    setCategory(e.target.value as ExpenseCategory);
                  }
                }}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__ADD_NEW_CATEGORY__" className="text-blue-600 font-bold">
                  + Add New Category
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Vendor / Beneficiary
              </label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="">Direct / No Vendor Tag</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.vendor_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {institutes.length > 0 && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Institute
              </label>
              <select
                value={instituteId}
                onChange={(e) => setInstituteId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="">Central / Shared Operations</option>
                {institutes.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <Input
            label="Description *"
            placeholder="e.g. Dedicated 1 Gbps Leased Line for SAP Sandboxes - Feb 2026"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Amount (₹) *"
              type="number"
              min={1}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              required
            />
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Requested Payment Mode *
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMethod)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="Bank Transfer">Bank Transfer (NEFT/RTGS)</option>
                <option value="UPI">UPI</option>
                <option value="Credit Card">Corporate Credit Card</option>
                <option value="Cheque">Cheque</option>
                <option value="Cash">Cash</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Expense Date *"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <Input
              label="Invoice / Proforma Reference"
              placeholder="e.g. INV-2026-9921"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Workflow Status *
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value === 'Draft' ? 'Draft' : 'Pending Approval')}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-medium"
            >
              <option value="Pending Approval">Pending Approval (Standard Requisition)</option>
              <option value="Draft">Draft (Save Work-in-Progress)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Strict SOP Governance: Expenditures require authorization before disbursement. Direct settlement as &quot;Paid&quot; is not permitted at creation.
            </p>
          </div>
        </form>
      </Modal>

      {/* Add New Category Modal */}
      {isAddCategoryModal && (
        <Modal
          isOpen={isAddCategoryModal}
          onClose={() => {
            setIsAddCategoryModal(false);
            setNewCategoryName('');
            setCategoryError('');
          }}
          title="Add New Category"
          description="Create a new institutional expense category for tracking operational outflows."
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newCategoryName.trim();
              if (!trimmed) {
                setCategoryError('Category Name is mandatory and cannot be empty.');
                return;
              }
              const exists = categories.some((c) => c.trim().toLowerCase() === trimmed.toLowerCase());
              if (exists) {
                setCategoryError(`Category "${trimmed}" already exists.`);
                return;
              }
              try {
                const res = await fetch('/api/expenses', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'create_category', name: trimmed }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok) {
                  throw new Error(payload?.error || 'Failed to create category.');
                }
                const created = payload.name || trimmed;
                setCategories((prev) => Array.from(new Set([...prev, created])));
                setCategory(created as ExpenseCategory);
                setIsAddCategoryModal(false);
                setNewCategoryName('');
                setCategoryError('');
              } catch (err: unknown) {
                setCategoryError(getErrorMessage(err, 'Failed to create category.'));
              }
            }}
            className="space-y-4 text-xs"
          >
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Category Name *
              </label>
              <Input
                placeholder="e.g. Cloud Infrastructure, Hardware AMC, Legal Retainer"
                value={newCategoryName}
                onChange={(e) => {
                  setNewCategoryName(e.target.value);
                  if (categoryError) setCategoryError('');
                }}
                required
                autoFocus
              />
              {categoryError && <p className="text-[11px] text-rose-600 font-medium mt-1">{categoryError}</p>}
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsAddCategoryModal(false);
                  setNewCategoryName('');
                  setCategoryError('');
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm">
                Add
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Validate Expense & Settlement Modal */}
      {validateExpense && (
        <Modal
          isOpen={!!validateExpense}
          onClose={() => setValidateExpense(null)}
          title="Validate Expense"
          description="Are you sure you want to validate this expense? Once payment is confirmed and validated, the expense status will be updated to Settled."
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <div className="flex justify-between items-start">
                <div>
                  <p className="font-bold text-slate-800">{validateExpense.description}</p>
                  <p className="text-slate-500 mt-0.5">
                    Expense Code: <strong className="text-blue-600 font-mono">{validateExpense.expense_code}</strong> · Category:{' '}
                    <strong>{validateExpense.category}</strong>
                  </p>
                  <p className="text-slate-500">
                    Vendor / Beneficiary: <strong>{validateExpense.vendor_name || 'Direct / Internal'}</strong>
                  </p>
                </div>
                <Badge variant="default">Approved</Badge>
              </div>
              <p className="text-emerald-700 font-bold text-base pt-1">{formatINR(validateExpense.amount)}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Payment Mode *
                </label>
                <select
                  value={validateMode}
                  onChange={(e) => setValidateMode(e.target.value as PaymentMethod)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                >
                  <option value="Bank Transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
                  <option value="UPI">Corporate UPI</option>
                  <option value="Credit Card">Corporate Credit Card</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Cash">Petty Cash</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Payment Date *
                </label>
                <Input
                  type="date"
                  value={validateDate}
                  onChange={(e) => setValidateDate(e.target.value)}
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Institute Bank Account *
              </label>
              <select
                value={validateBankAccount}
                onChange={(e) => setValidateBankAccount(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                {bankAccounts.map((acc) => (
                  <option key={acc.id} value={acc.label}>
                    {acc.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Input
                label="Bank UTR / Transaction Reference (Mandatory) *"
                placeholder="e.g. UTR-HDFC-99281928, NEFT260228001 or Cheque #102918"
                value={validateRef}
                onChange={(e) => {
                  setValidateRef(e.target.value);
                  if (validateError) setValidateError('');
                }}
                required
              />
              {validateError && <p className="text-[11px] text-rose-600 font-medium mt-1">{validateError}</p>}
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button variant="outline" size="sm" onClick={() => setValidateExpense(null)}>
                Cancel
              </Button>
              <Button
                variant="sap"
                size="sm"
                disabled={isSettling}
                onClick={async () => {
                  if (isSettling) return;
                  if (!validateRef.trim()) {
                    setValidateError('Mandatory Requirement: Please provide a bank UTR or payment reference number.');
                    return;
                  }
                  if (!user) {
                    setValidateError('Please log in.');
                    return;
                  }
                  const selectedBank = bankAccounts.find((b) => b.label === validateBankAccount);
                  setIsSettling(true);
                  try {
                    const res = await fetch('/api/expenses', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        action: 'settle',
                        expenseId: validateExpense.id,
                        payment_mode: validateMode,
                        reference: validateRef.trim(),
                        expense_date: validateDate,
                        bank_account: validateBankAccount,
                        bank_account_profile_id: selectedBank?.id || null,
                        idempotency_key: `settle_${validateExpense.id}_${validateRef.trim()}`,
                      }),
                    });
                    const payload = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      throw new Error(payload?.error || 'Failed to validate expense.');
                    }
                    setValidateExpense(null);
                    setValidateRef('');
                    await fetchExpenses({ isBackgroundRefresh: true });
                  } catch (err: unknown) {
                    setValidateError(getErrorMessage(err, 'Failed to validate expense.'));
                  } finally {
                    setIsSettling(false);
                  }
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center space-x-1"
              >
                <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                <span>{isSettling ? 'Settling...' : 'Validate & Settle'}</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
