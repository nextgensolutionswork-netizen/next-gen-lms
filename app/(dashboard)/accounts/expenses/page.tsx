'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Wallet,
  Plus,
  Search,
  CheckCircle,
  XCircle,
  Clock,
  Filter,
  Download,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  ShieldAlert,
  CreditCard,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import { Expense, ExpenseCategory, ExpenseStatus, PaymentMethod } from '@/types';
import {
  getExpenses,
  createExpense,
  approveExpense,
  markExpenseAsPaid,
  validateAndSettleExpense,
  rejectExpense,
  submitExpenseForApproval,
  getExpenseCategories,
  createExpenseCategory,
} from '@/lib/services/finance-service';
import { useDataSync } from '@/lib/hooks/use-data-sync';
import { formatINR, formatDate, exportToCSV } from '@/lib/utils/formatters';
import { exportExpensesToExcel } from '@/lib/utils/excel-export';

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

export default function ExpensesPage() {
  const { user, role, hasPermission } = useAuth();
  const canAccessExpenses =
    hasPermission('expenses:read') ||
    hasPermission('accounts:read') ||
    role === 'accountant' ||
    role === 'admin' ||
    role === 'super_admin';

  const canApprove = role === 'super_admin' || role === 'admin' || hasPermission('expenses:approve');
  const canRecordExpense = role === 'super_admin' || role === 'admin' || role === 'accountant' || hasPermission('expenses:write');
  const canDisburse = role === 'super_admin' || role === 'admin' || role === 'accountant' || hasPermission('accounts:write');
  const [expenses, setExpenses] = React.useState<Expense[]>(() => store.expenses || []);
  const [categories, setCategories] = React.useState<string[]>(() => store.getExpenseCategories());
  const [search, setSearch] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const hasLoadedOnceRef = React.useRef(false);
  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination();
  const isFirstExpFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstExpFilterRun.current) {
      isFirstExpFilterRun.current = false;
      return;
    }
    resetPage();
  }, [categoryFilter, statusFilter, search, resetPage]);
  const pagedExpenses = React.useMemo(() => paginateItems(expenses, page, pageSize), [expenses, page, pageSize]);
  const [isAddModal, setIsAddModal] = React.useState(false);

  // New Category Modal State
  const [isAddCategoryModal, setIsAddCategoryModal] = React.useState(false);
  const [newCategoryName, setNewCategoryName] = React.useState('');
  const [categoryError, setCategoryError] = React.useState('');

  // New Expense form state - defaults strictly to Pending Approval (zero bypass)
  const [category, setCategory] = React.useState<ExpenseCategory>('Rent');
  const [vendorId, setVendorId] = React.useState((store.vendors || [])[0]?.id || '');
  const [description, setDescription] = React.useState('');
  const [amount, setAmount] = React.useState(25000);
  const [paymentMode, setPaymentMode] = React.useState<PaymentMethod>('Bank Transfer');
  const [date, setDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = React.useState('');
  const [status, setStatus] = React.useState<ExpenseStatus>('Pending Approval');

  // Validate Expense & Settlement Modal State
  const [validateExpense, setValidateExpense] = React.useState<Expense | null>(null);
  const [validateRef, setValidateRef] = React.useState('');
  const [validateMode, setValidateMode] = React.useState<PaymentMethod>('Bank Transfer');
  const [validateDate, setValidateDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [validateBankAccount, setValidateBankAccount] = React.useState(
    'HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)'
  );
  const [validateError, setValidateError] = React.useState('');

  const refreshList = React.useCallback(() => {
    let list = [...(store.expenses || [])];
    if (categoryFilter !== 'All') {
      list = list.filter((e) => e.category === categoryFilter);
    }
    if (statusFilter !== 'All') {
      if (statusFilter === 'Settled') {
        list = list.filter((e) => e.status === 'Settled' || e.status === 'Paid');
      } else {
        list = list.filter((e) => e.status === statusFilter);
      }
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.expense_code?.toLowerCase().includes(q) ||
          e.description?.toLowerCase().includes(q) ||
          e.vendor_name?.toLowerCase().includes(q) ||
          e.reference?.toLowerCase().includes(q) ||
          e.category?.toLowerCase().includes(q)
      );
    }
    setExpenses(list);
  }, [categoryFilter, statusFilter, search]);

  // expenses list is derived from store.expenses via refreshList upon sync

  const handleManualRefresh = React.useCallback(async () => {
    if (hasLoadedOnceRef.current) {
      setIsRefreshing(true);
    } else {
      setIsInitialLoading(true);
    }
    try {
      await getExpenses();
    } catch {}
    refreshList();
    hasLoadedOnceRef.current = true;
    setIsInitialLoading(false);
    setIsRefreshing(false);
  }, [refreshList]);

  useDataSync({
    domain: 'expenses',
    onSync: async () => {
      await handleManualRefresh();
    },
  });

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description || !amount) return;
    if (!user) {
      alert('Please log in to record an expense.');
      return;
    }
    if (!canRecordExpense) {
      alert('Access Denied: You do not have permission to record expenditures.');
      return;
    }

    // Workflow governance: new expense requisitions strictly enter 'Draft' or 'Pending Approval'
    const initialStatus: ExpenseStatus = status === 'Draft' ? 'Draft' : 'Pending Approval';

    await createExpense(
      {
        expense_date: date,
        category,
        vendor_id: vendorId,
        description,
        amount,
        payment_mode: paymentMode,
        reference,
        status: initialStatus,
      },
      user.id
    );

    setIsAddModal(false);
    setDescription('');
    setReference('');
    setStatus('Pending Approval');
    refreshList();
  };

  const handleApprove = async (id: string) => {
    const exp = (store.expenses || []).find((e) => e.id === id);
    if (!exp) return;

    if (!user) {
      alert('Please log in to approve expenses.');
      return;
    }

    if (exp.amount > 50000 && role !== 'super_admin') {
      alert(
        `Approval Policy Requirement: Expenses exceeding ₹50,000 (₹${exp.amount.toLocaleString(
          'en-IN'
        )}) require Super Admin (Director) authorization.`
      );
      return;
    }

    if (!canApprove) {
      alert('Access Denied: Only administrators or authorized managers can approve expenses.');
      return;
    }

    try {
      await approveExpense(id, user.id);
      refreshList();
    } catch (err: any) {
      alert(err.message || 'Failed to approve expense');
    }
  };

  const handleReject = async (id: string) => {
    const exp = (store.expenses || []).find((e) => e.id === id);
    if (!exp) return;

    if (!user) {
      alert('Please log in.');
      return;
    }
    if (!canApprove) {
      alert('Access Denied: Only administrators or authorized managers can reject expenses.');
      return;
    }

    const reason = prompt('Please enter the reason for rejecting this expenditure request:');
    if (!reason || !reason.trim()) return;

    try {
      await rejectExpense(id, user.id, reason.trim());
      refreshList();
    } catch (err: any) {
      alert(err.message || 'Failed to reject expense');
    }
  };

  const handleSubmitDraft = async (id: string) => {
    if (!user) {
      alert('Please log in.');
      return;
    }
    try {
      await submitExpenseForApproval(id, user.id);
      refreshList();
    } catch (err: any) {
      alert(err.message || 'Failed to submit draft expense');
    }
  };

  const handleExportCSV = () => {
    exportToCSV('expenses_register', expenses);
  };

  const handleExportExcel = () => {
    exportExpensesToExcel(expenses, 'FY 2025-26');
  };

  const totalSettledOutflows = expenses
    .filter((e) => e.status === 'Paid' || e.status === 'Settled')
    .reduce((sum, e) => sum + safeAmount(e.amount), 0);

  const approvedPendingPayment = expenses
    .filter((e) => e.status === 'Approved')
    .reduce((sum, e) => sum + safeAmount(e.amount), 0);

  const pendingApprovalAmount = expenses
    .filter((e) => e.status === 'Pending Approval')
    .reduce((sum, e) => sum + safeAmount(e.amount), 0);

  const totalCommittedOutflows = totalSettledOutflows + approvedPendingPayment;

  if (!canAccessExpenses) {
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
              {expenses.length} Expenses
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
            <RefreshCw className={`h-3.5 w-3.5 ${(isInitialLoading || isRefreshing) ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCSV} className="text-xs flex items-center space-x-1">
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportExcel} className="text-xs flex items-center space-x-1 text-emerald-700 border-emerald-300 hover:bg-emerald-50">
            <Download className="h-3.5 w-3.5" />
            <span>Excel Ledger</span>
          </Button>
          {canRecordExpense && (
            <Button
              variant="sap"
              size="sm"
              onClick={() => setIsAddModal(true)}
              className="text-xs flex items-center space-x-1"
            >
              <Plus className="h-4 w-4" />
              <span>Record Expense</span>
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards: Full Institutional Outflow Radar */}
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
            <h3 className="text-2xl font-bold text-emerald-700 mt-1">{formatINR(totalSettledOutflows)}</h3>
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
              <span>Settled & Reconciled</span>
              <span className="font-semibold text-emerald-600">
                {expenses.filter((e) => e.status === 'Paid' || e.status === 'Settled').length} settled
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-blue-600 shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Approved (Awaiting Payment)</p>
            <h3 className="text-2xl font-bold text-blue-700 mt-1">{formatINR(approvedPendingPayment)}</h3>
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
              <span>Ready for Disbursement</span>
              <span className="font-semibold text-blue-600">
                {expenses.filter((e) => e.status === 'Approved').length} approved
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-amber-500 shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Pending Approval</p>
            <h3 className="text-2xl font-bold text-amber-700 mt-1">{formatINR(pendingApprovalAmount)}</h3>
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
              <span>Under Review</span>
              <span className="font-semibold text-amber-600">
                {expenses.filter((e) => e.status === 'Pending Approval').length} pending
              </span>
            </p>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-slate-800 shadow-xs">
          <CardContent className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Committed Outflow</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">{formatINR(totalCommittedOutflows)}</h3>
            <p className="text-xs text-slate-500 mt-1 flex items-center justify-between">
              <span>Settled + Approved Liabilities</span>
              <span className="font-semibold text-slate-600">{(store.vendors || []).length} vendors</span>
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
        <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by code, description, vendor, or UTR..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          {/* Status Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <span className="text-xs text-slate-500 font-medium">Status:</span>
            {['All', 'Pending Approval', 'Approved', 'Settled', 'Draft', 'Rejected'].map((st) => (
              <button
                key={st}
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
          {(search || categoryFilter !== 'All' || statusFilter !== 'All') && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setCategoryFilter('All');
                setStatusFilter('All');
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
                      <p className="text-[11px] text-slate-400 mt-0.5">Use "Record Expense" to log operational expenditures.</p>
                    </td>
                  </tr>
                ) : (
                  pagedExpenses.items.map((exp) => (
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
                              onClick={() => handleSubmitDraft(exp.id)}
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
                                  onClick={() => handleApprove(exp.id)}
                                  className="text-xs px-2.5 py-1 h-7"
                                >
                                  Approve
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleReject(exp.id)}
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
                                  setValidateBankAccount(exp.bank_account || 'HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)');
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
            page={pagedExpenses.page}
            pageSize={pagedExpenses.pageSize}
            totalItems={pagedExpenses.totalItems}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="expenses"
          />
        </CardContent>
      </Card>

      {/* Record Expense Modal - Zero Approval Bypass */}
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
            <Button type="submit" form="create-expense-form" variant="sap" size="sm">
              Submit Expense Requisition
            </Button>
          </div>
        }
      >
        <form id="create-expense-form" onSubmit={handleCreateExpense} className="space-y-4 text-xs">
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
                    setCategory(e.target.value as any);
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
                {(store.vendors || []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.vendor_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
                onChange={(e) => setPaymentMode(e.target.value as any)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="Bank Transfer">Bank Transfer (NEFT/RTGS)</option>
                <option value="UPI">UPI</option>
                <option value="Card">Corporate Credit Card</option>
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
              onChange={(e) => setStatus(e.target.value as any)}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-medium"
            >
              <option value="Pending Approval">Pending Approval (Standard Requisition)</option>
              <option value="Draft">Draft (Save Work-in-Progress)</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1">
              Strict SOP Governance: Expenditures require authorization before disbursement. Direct settlement as "Paid" is not permitted at creation.
            </p>
          </div>

        </form>
      </Modal>

      {/* Add New Category Modal - Opens seamlessly without resetting parent expense form */}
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
              const exists = categories.some(
                (c) => c.trim().toLowerCase() === trimmed.toLowerCase()
              );
              if (exists) {
                setCategoryError(`Category "${trimmed}" already exists.`);
                return;
              }
              try {
                const created = await createExpenseCategory(trimmed, user?.id);
                const updatedCats = store.getExpenseCategories();
                setCategories(updatedCats);
                setCategory(created as any);
                setIsAddCategoryModal(false);
                setNewCategoryName('');
                setCategoryError('');
              } catch (err: any) {
                setCategoryError(err.message || 'Failed to create category.');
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
              {categoryError && (
                <p className="text-[11px] text-rose-600 font-medium mt-1">{categoryError}</p>
              )}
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
                  onChange={(e) => setValidateMode(e.target.value as any)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                >
                  <option value="Bank Transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
                  <option value="UPI">Corporate UPI</option>
                  <option value="Card">Corporate Credit Card</option>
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
                <option value="HDFC Bank - Next-Gen ERP Solutions (A/C: 50200088921)">
                  HDFC Bank - Current A/C: 50200088921 (Primary Operations)
                </option>
                <option value="ICICI Bank - Next-Gen Institute (A/C: 00120501928)">
                  ICICI Bank - Current A/C: 00120501928 (Vendor Settlements)
                </option>
                <option value="State Bank of India - Operations (A/C: 33182749102)">
                  State Bank of India - A/C: 33182749102 (Statutory / Utilities)
                </option>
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
              {validateError && (
                <p className="text-[11px] text-rose-600 font-medium mt-1">{validateError}</p>
              )}
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button variant="outline" size="sm" onClick={() => setValidateExpense(null)}>
                Cancel
              </Button>
              <Button
                variant="sap"
                size="sm"
                onClick={async () => {
                  if (!validateRef.trim()) {
                    setValidateError('Mandatory Requirement: Please provide a bank UTR or payment reference number.');
                    return;
                  }
                  if (!user) {
                    alert('Please log in.');
                    return;
                  }
                  try {
                    await validateAndSettleExpense(validateExpense.id, user.id, {
                      payment_mode: validateMode,
                      reference: validateRef.trim(),
                      expense_date: validateDate,
                      bank_account: validateBankAccount,
                    });
                    setValidateExpense(null);
                    setValidateRef('');
                    refreshList();
                  } catch (err: any) {
                    setValidateError(err.message || 'Failed to validate expense.');
                  }
                }}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center space-x-1"
              >
                <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                <span>Validate & Settle</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
