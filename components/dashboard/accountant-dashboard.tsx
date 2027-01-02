'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Clock,
  CheckCircle2,
  XCircle,
  IndianRupee,
  Wallet,
  TrendingUp,
  RefreshCw,
  Calendar,
  ArrowRight,
  Building2,
  Receipt,
  CreditCard,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatINR, formatDate } from '@/lib/utils/formatters';

interface AccountantDashboardPayload {
  success: boolean;
  filters: {
    institutes: Array<{ id: string; name: string }>;
  };
  kpis: {
    pendingApprovalsCount: number;
    pendingApprovalsAmount: number;
    verifiedCount: number;
    verifiedAmount: number;
    rejectedCount: number;
    rejectedAmount: number;
    totalPendingDues: number;
    expensesPendingCount: number;
    expensesPendingAmount: number;
    expensesApprovedAmount: number;
    netCashFlow: number;
  };
  paymentModeDistribution: Array<{
    mode: string;
    count: number;
    amount: number;
    percentage: number;
  }>;
  bankAccountBreakdown: Array<{
    account: string;
    count: number;
    amount: number;
  }>;
  pendingApprovalQueue: Array<{
    id: string;
    student_name: string;
    fee_category: string;
    amount_paid: number;
    payment_mode: string;
    payment_date: string;
    transaction_reference: string;
    account_holder: string;
    is_external: boolean;
  }>;
  recentExpenses: Array<{
    id: string;
    category: string;
    description: string;
    amount: number;
    status: string;
    expense_date: string;
  }>;
}

const MODE_COLORS = ['#0A6ED1', '#22c55e', '#f59e0b', '#8b5cf6', '#14b8a6', '#64748b'];

function DonutChart({
  slices,
  centerValue,
  centerLabel,
  size = 148,
  strokeWidth = 22,
}: {
  slices: Array<{ label: string; value: number; color: string }>;
  centerValue: string;
  centerLabel: string;
  size?: number;
  strokeWidth?: number;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  let cumulative = 0;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
        />
        {total > 0 &&
          slices.map((slice) => {
            if (slice.value <= 0) return null;
            const dashLength = (slice.value / total) * circumference;
            const dashOffset = -cumulative;
            cumulative += dashLength;
            return (
              <circle
                key={slice.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${dashLength} ${circumference}`}
                strokeDashoffset={dashOffset}
              />
            );
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
        <span className="text-sm font-bold text-slate-900 leading-tight">{centerValue}</span>
        <span className="text-[10px] font-medium text-slate-500 mt-0.5">{centerLabel}</span>
      </div>
    </div>
  );
}

export function AccountantDashboard() {
  const [period, setPeriod] = React.useState('month');
  const [instituteId, setInstituteId] = React.useState('All');
  const [paymentMode, setPaymentMode] = React.useState('All');

  const [data, setData] = React.useState<AccountantDashboardPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadData = React.useCallback(
    async (isManual = false) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          period,
          institute_id: instituteId,
          payment_mode: paymentMode,
        });
        const res = await fetch(`/api/dashboard/accountant?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'Failed to load accountant dashboard.');
        }
        setData(json as AccountantDashboardPayload);
      } catch (err: any) {
        setError(err?.message || 'Unable to load accountant dashboard metrics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, instituteId, paymentMode]
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const todayFormatted = React.useMemo(() => {
    return new Date().toLocaleDateString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      weekday: 'short',
    });
  }, []);

  const k = data?.kpis;
  const modeSlices = (data?.paymentModeDistribution || []).map((m, idx) => ({
    label: m.mode,
    value: m.amount,
    color: MODE_COLORS[idx % MODE_COLORS.length],
  }));
  const maxBankAmount = Math.max(
    1,
    ...(data?.bankAccountBreakdown || []).map((b) => b.amount)
  );

  const kpiCards = [
    {
      label: 'Pending Approvals',
      value: formatINR(k?.pendingApprovalsAmount ?? 0),
      sub: `${k?.pendingApprovalsCount ?? 0} payments waiting`,
      icon: Clock,
      bg: 'bg-amber-50/80 border-amber-200',
      iconColor: 'text-amber-600',
      href: '/accounts/approvals',
    },
    {
      label: 'Verified Collections',
      value: formatINR(k?.verifiedAmount ?? 0),
      sub: `${k?.verifiedCount ?? 0} receipts issued`,
      icon: CheckCircle2,
      bg: 'bg-emerald-50/80 border-emerald-200',
      iconColor: 'text-emerald-600',
      href: '/accounts/approvals',
    },
    {
      label: 'Rejected Payments',
      value: formatINR(k?.rejectedAmount ?? 0),
      sub: `${k?.rejectedCount ?? 0} rejected`,
      icon: XCircle,
      bg: 'bg-rose-50/80 border-rose-200',
      iconColor: 'text-rose-600',
      href: '/accounts/approvals',
    },
    {
      label: 'Total Pending Dues',
      value: formatINR(k?.totalPendingDues ?? 0),
      sub: 'Across student fee accounts',
      icon: IndianRupee,
      bg: 'bg-blue-50/80 border-blue-200',
      iconColor: 'text-[#0A6ED1]',
      href: '/accounts/dues',
    },
    {
      label: 'Approved Expenses',
      value: formatINR(k?.expensesApprovedAmount ?? 0),
      sub: `${k?.expensesPendingCount ?? 0} pending (${formatINR(k?.expensesPendingAmount ?? 0)})`,
      icon: Wallet,
      bg: 'bg-violet-50/80 border-violet-200',
      iconColor: 'text-violet-600',
      href: '/accounts/expenses',
    },
    {
      label: 'Net Cash Flow',
      value: formatINR(k?.netCashFlow ?? 0),
      sub: 'Verified Collections − Expenses',
      icon: TrendingUp,
      bg: 'bg-teal-50/80 border-teal-200',
      iconColor: 'text-teal-600',
      href: '/accounts/reports',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Accounts &amp; Finance Dashboard</h1>
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 shadow-xs">
            <Calendar className="h-3.5 w-3.5 text-slate-500" />
            <span>{todayFormatted}</span>
          </div>
          <Button
            type="button"
            variant="sap"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="h-8 px-2.5 text-xs"
            title="Refresh Dashboard"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      {loading && !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="space-y-1.5">
              <div className="h-3 w-24 bg-slate-200 rounded animate-pulse" />
              <div className="h-8 w-full bg-slate-100 rounded-lg animate-pulse" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white p-3 rounded-xl border border-slate-200 shadow-xs text-xs">
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Period
            </label>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="all">All Time</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Institute
            </label>
            <select
              value={instituteId}
              onChange={(e) => setInstituteId(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Institutes</option>
              {(data?.filters.institutes || []).map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Payment Mode
            </label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Modes</option>
              <option value="UPI">UPI</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Net Banking">Net Banking</option>
              <option value="Credit Card">Credit Card</option>
              <option value="Debit Card">Debit Card</option>
              <option value="Cash">Cash</option>
            </select>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => void loadData(true)} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link key={kpi.label} href={kpi.href} className="block group">
              <div
                className={`h-full rounded-xl border p-3.5 shadow-2xs transition-all group-hover:shadow-sm ${kpi.bg}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[11px] font-semibold text-slate-600">{kpi.label}</span>
                  <Icon className={`h-4 w-4 shrink-0 ${kpi.iconColor}`} />
                </div>
                {loading && !data ? (
                  <div className="h-6 w-24 bg-slate-200 rounded animate-pulse my-1" />
                ) : (
                  <p className="text-lg font-bold text-slate-900 leading-tight">{kpi.value}</p>
                )}
                <p className="text-[11px] text-slate-500 mt-1 truncate">{kpi.sub}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Row 1: Payment Mode Distribution + Receiving Bank Account Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#0A6ED1]" />
              <span>Payment Mode Distribution</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-44 bg-slate-100 rounded-lg animate-pulse" />
            ) : (data?.paymentModeDistribution || []).length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No payment transactions found for the selected filter.
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <DonutChart
                  slices={modeSlices}
                  centerValue={formatINR((k?.verifiedAmount ?? 0) + (k?.pendingApprovalsAmount ?? 0))}
                  centerLabel="Submitted"
                />
                <div className="flex-1 w-full space-y-2 text-xs">
                  {(data?.paymentModeDistribution || []).map((item, idx) => (
                    <div key={item.mode} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: MODE_COLORS[idx % MODE_COLORS.length] }}
                        />
                        <span className="text-slate-700 font-medium truncate">
                          {item.mode} ({item.count})
                        </span>
                      </div>
                      <span className="text-slate-800 font-semibold whitespace-nowrap">
                        {formatINR(item.amount)} ({item.percentage}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-7 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#0A6ED1]" />
              <span>Receiving Bank Account Collections (Verified)</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-44 bg-slate-100 rounded-lg animate-pulse" />
            ) : (data?.bankAccountBreakdown || []).length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No verified bank collections for the selected filter.
              </div>
            ) : (
              <div className="space-y-3">
                {(data?.bankAccountBreakdown || []).map((row) => {
                  const pct = Math.max(6, Math.round((row.amount / maxBankAmount) * 100));
                  return (
                    <div key={row.account} className="flex items-center gap-3 text-xs">
                      <span
                        className="w-36 sm:w-48 shrink-0 text-slate-700 font-medium truncate"
                        title={row.account}
                      >
                        {row.account}
                      </span>
                      <div className="flex-1 h-5 bg-slate-100 rounded-md overflow-hidden flex items-center">
                        <div
                          className="h-full rounded-md bg-gradient-to-r from-emerald-600 to-emerald-400"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-28 shrink-0 font-bold text-slate-800 text-right">
                        {formatINR(row.amount)} ({row.count})
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Pending Fee Approval Queue + Recent Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              <span>Pending Fee Approval Queue</span>
            </CardTitle>
            <Link
              href="/accounts/approvals"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>Open Fee Approvals</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading && !data ? (
              <div className="p-4 space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : (data?.pendingApprovalQueue || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                All submitted payments are verified. No pending approvals!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Mode / UTR</th>
                      <th className="py-2.5 px-4">Amount</th>
                      <th className="py-2.5 px-4">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {(data?.pendingApprovalQueue || []).map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                            <span>{item.student_name}</span>
                            {item.is_external && (
                              <Badge variant="info" className="text-[9px]">
                                External SAP
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{item.fee_category}</div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <div>{item.payment_mode}</div>
                          {item.transaction_reference && (
                            <div className="text-[11px] text-slate-400">
                              UTR: {item.transaction_reference}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">
                          {formatINR(item.amount_paid)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-500">
                          {formatDate(item.payment_date)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Receipt className="h-4 w-4 text-violet-600" />
              <span>Recent Expenses</span>
            </CardTitle>
            <Link
              href="/accounts/expenses"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>Manage Expenses</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading && !data ? (
              <div className="p-4 space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : (data?.recentExpenses || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No recent expense entries found.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.recentExpenses || []).map((exp) => (
                  <div key={exp.id} className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 truncate">{exp.category}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {exp.description || formatDate(exp.expense_date)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-slate-900">{formatINR(exp.amount)}</p>
                      <Badge
                        variant={
                          exp.status === 'Approved' || exp.status === 'Paid' || exp.status === 'Settled'
                            ? 'success'
                            : exp.status === 'Rejected'
                            ? 'danger'
                            : 'warning'
                        }
                        className="text-[10px] mt-0.5"
                      >
                        {exp.status}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
