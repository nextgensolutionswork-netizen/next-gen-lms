'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Users,
  GraduationCap,
  IndianRupee,
  Building2,
  CreditCard,
  Briefcase,
  Calendar,
  Layers,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  CheckCircle,
  FileText,
  Filter,
  AlertCircle,
  Plus,
  ArrowRight,
  ShieldAlert,
  X,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatINR, formatDate } from '@/lib/utils/formatters';
import { useAuth } from '@/components/providers/auth-provider';
import { InstituteFilterDropdown } from '@/components/ui/institute-filter-dropdown';
import { UpcomingPaymentDueItem } from '@/types';
import {
  UNASSIGNED_COURSE,
  DashboardPeriod,
  DateRange,
  formatDisplayDateRange,
} from '@/lib/utils/dashboard-metrics';
import { CustomDateRangePicker } from '@/components/ui/custom-date-range-picker';

export default function DashboardPage() {
  const { role, user } = useAuth();
  const [filterPeriod, setFilterPeriod] = React.useState<DashboardPeriod>('month');
  const [customDateRange, setCustomDateRange] = React.useState<DateRange | null>(null);
  const [isCustomPickerOpen, setIsCustomPickerOpen] = React.useState<boolean>(false);
  const [filterCourse, setFilterCourse] = React.useState<string>('All');
  const [filterInstitute, setFilterInstitute] = React.useState<string>('All');
  const [isMetricsLoading, setIsMetricsLoading] = React.useState<boolean>(true);
  const [dashboardError, setDashboardError] = React.useState<string | null>(null);
  const [metricsResponse, setMetricsResponse] = React.useState<any | null>(null);
  const requestSeqRef = React.useRef(0);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  const loadDashboardData = React.useCallback(() => {
    if (!user) return;
    if (filterPeriod === 'custom' && (!customDateRange?.startDate || !customDateRange?.endDate)) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestSeqRef.current;
    setIsMetricsLoading(true);

    const params = new URLSearchParams({
      period: filterPeriod,
      course_id: filterCourse,
      institute_id: filterInstitute,
    });
    if (filterPeriod === 'custom' && customDateRange) {
      params.set('start_date', customDateRange.startDate);
      params.set('end_date', customDateRange.endDate);
    }

    fetch(`/api/dashboard/metrics?${params.toString()}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || `Failed to load dashboard metrics (${res.status}).`);
        }
        return json;
      })
      .then((json) => {
        if (reqId !== requestSeqRef.current) return;
        setMetricsResponse(json);
        setDashboardError(null);
        setIsMetricsLoading(false);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError' || reqId !== requestSeqRef.current) return;
        setDashboardError(err?.message || 'Unable to load authoritative dashboard records. Please retry.');
        setIsMetricsLoading(false);
      });
  }, [user, filterPeriod, customDateRange, filterCourse, filterInstitute]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      loadDashboardData();
    }, 100);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadDashboardData]);

  const m = metricsResponse?.metrics;
  const availableCourses: Array<{ id: string; course_name: string }> = metricsResponse?.courses || [];
  const recentVerifiedCollections: any[] = metricsResponse?.recentVerifiedCollections || [];
  const periodAdmissions: any[] = metricsResponse?.recentAdmissions || [];
  const periodExpensesList: any[] = metricsResponse?.recentExpenses || [];
  const periodApprovedTransactionCount: number = m?.collections?.transactionCount ?? 0;
  const periodCollections: number = m?.collections?.periodCollections ?? 0;
  const instituteBreakdown: Array<{ id: string; name: string; amount: number; transactions: number; admissions: number }> =
    m?.instituteBreakdown || [];
  const instituteTotalCollections: number = m?.instituteTotalCollections ?? periodCollections;
  const instituteTotalAdmissions: number = m?.instituteTotalAdmissions ?? 0;
  const paymentApprovalMetrics = m?.paymentApproval || {
    approvedAmount: 0,
    approvedCount: 0,
    pendingAmount: 0,
    pendingCount: 0,
  };
  const enrollmentMetrics = m?.enrollment || {
    newEnrollmentsCount: 0,
    activeStudentsCount: 0,
  };
  const courseBreakdown: Array<{ id: string; name: string; transactions: number; amount: number; students: number; outstanding?: number }> = m?.courseBreakdown || [];
  const totalOutstanding: number = m?.outstandingFees?.totalOutstanding ?? 0;
  const pendingAccountsCount: number = m?.outstandingFees?.pendingAccountsCount ?? 0;
  const pendingAmountInPeriod: number = m?.outstandingFees?.pendingAmountInPeriod ?? 0;
  const totalLeads: number = m?.leads?.totalLeads ?? 0;
  const convertedLeads: number = m?.leads?.convertedLeads ?? 0;
  const conversionRate: string = m?.leads?.conversionRate ?? '0%';
  const totalStudents: number = m?.lifetime?.totalStudents ?? 0;
  const activeStudents: number = m?.lifetime?.activeStudents ?? 0;
  const inactiveStudents: number = m?.lifetime?.inactiveStudents ?? 0;
  const completedStudents: number = m?.lifetime?.completedStudents ?? 0;
  const totalCourses: number = m?.lifetime?.totalCourses ?? 0;
  const activeBatches: number | null = m?.lifetime?.activeBatches ?? null;
  const upcomingDemos: number | null = m?.lifetime?.upcomingDemos ?? null;
  const activeJobOpenings: number | null = m?.lifetime?.activeJobOpenings ?? null;
  const unavailableModules: string[] = metricsResponse?.unavailableModules || [];

  const collectionsPeriodTitle = {
    today: "Today's Collections",
    week: "This Week's Collections",
    month: "This Month's Collections",
    last_month: "Last Month's Collections",
    all: "Total Collections",
    custom: customDateRange
      ? `Collections (${formatDisplayDateRange(customDateRange.startDate, customDateRange.endDate)})`
      : "Custom Period Collections",
  }[filterPeriod];

  const periodLabel = {
    today: 'Today',
    week: 'This Week',
    month: 'This Month',
    last_month: 'Last Month',
    all: 'All Time',
    custom: customDateRange
      ? formatDisplayDateRange(customDateRange.startDate, customDateRange.endDate)
      : 'Custom Range',
  }[filterPeriod];

  const admissionsCardHref = React.useMemo(() => {
    const params = new URLSearchParams();
    if (filterInstitute && filterInstitute !== 'All') params.set('institute', filterInstitute);
    if (filterPeriod && filterPeriod !== 'all') params.set('period', filterPeriod);
    if (filterPeriod === 'custom' && customDateRange?.startDate && customDateRange?.endDate) {
      params.set('from', customDateRange.startDate);
      params.set('to', customDateRange.endDate);
    }
    const qs = params.toString();
    return qs ? `/admissions?${qs}` : '/admissions';
  }, [filterInstitute, filterPeriod, customDateRange]);



  // Upcoming Payment Dues state (Next 3 Days in Asia/Kolkata)
  const [upcomingDues, setUpcomingDues] = React.useState<UpcomingPaymentDueItem[]>([]);
  const [totalUpcomingDueAmount, setTotalUpcomingDueAmount] = React.useState<number>(0);
  const [upcomingDuesLoading, setUpcomingDuesLoading] = React.useState<boolean>(true);

  const fetchUpcomingDues = React.useCallback(async () => {
    try {
      const res = await fetch('/api/fees/upcoming-dues');
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.dues)) {
          setUpcomingDues(data.dues);
          setTotalUpcomingDueAmount(data.totalDueAmount || 0);
          setUpcomingDuesLoading(false);
          return;
        }
      }
    } catch {}

    setUpcomingDuesLoading(false);
  }, []);

  React.useEffect(() => {
    void (async () => {
      await fetchUpcomingDues();
    })();
  }, [fetchUpcomingDues]);

  if (role === 'student') {
    return (
      <div className="p-8 max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-slate-800">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          The Executive Operations Dashboard is reserved for institute faculty and administration. Please access your learning materials via the Student Learning Portal.
        </p>
        <Link href="/portal">
          <Button variant="sap" size="sm">
            Go to Student Portal
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header & Filter Controls */}
      <div className="flex max-w-full flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Enterprise Institute Executive Dashboard
          </h1>
        </div>

        {/* Global Filter Bar */}
        <div className="flex max-w-full flex-wrap items-center gap-2 bg-white p-2 rounded-xl border border-slate-200 shadow-xs text-xs">
          <div className="flex items-center space-x-1 pl-1 text-slate-500 font-medium">
            <Filter className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Period:</span>
          </div>

          <div className="flex flex-wrap items-center gap-1 max-w-full bg-slate-100 p-0.5 rounded-lg">
            {(['today', 'week', 'month', 'last_month', 'all'] as const).map((period) => (
              <button
                key={period}
                onClick={() => setFilterPeriod(period)}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  filterPeriod === period
                    ? 'bg-[#0A6ED1] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {period === 'today'
                  ? 'Today'
                  : period === 'week'
                  ? 'This Week'
                  : period === 'month'
                  ? 'This Month'
                  : period === 'last_month'
                  ? 'Last Month'
                  : 'All Time'}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setFilterPeriod('custom');
                setIsCustomPickerOpen(true);
              }}
              className={`px-2.5 py-1 rounded font-medium transition-colors flex items-center space-x-1.5 ${
                filterPeriod === 'custom'
                  ? 'bg-[#0A6ED1] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="h-3 w-3" />
              <span>Custom</span>
            </button>
          </div>

          {filterPeriod === 'custom' && customDateRange && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 border border-blue-200 rounded-lg text-xs font-semibold text-[#0A6ED1]">
              <span>{formatDisplayDateRange(customDateRange.startDate, customDateRange.endDate)}</span>
              <button
                type="button"
                onClick={() => setIsCustomPickerOpen(true)}
                className="ml-0.5 text-[11px] underline hover:text-[#0854A0]"
              >
                Change
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomDateRange(null);
                  setFilterPeriod('month');
                }}
                className="ml-0.5 text-slate-400 hover:text-slate-700 p-0.5 rounded"
                title="Reset to This Month"
                aria-label="Clear custom date filter"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          <div className="h-4 w-px bg-slate-200 mx-1 hidden sm:block" />

          <div className="flex flex-wrap items-center gap-1 max-w-full">
            <span className="text-[11px] text-slate-500 font-medium hidden sm:inline">Course:</span>
            <select
              value={filterCourse}
              onChange={(e) => setFilterCourse(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            >
              <option value="All">All Courses ({availableCourses.length})</option>
              <option value={UNASSIGNED_COURSE}>Unassigned / unknown course</option>
              {availableCourses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_name}
                </option>
              ))}
            </select>
          </div>

          <div className="h-4 w-px bg-slate-200 mx-1 hidden sm:block" />
          <InstituteFilterDropdown value={filterInstitute} onChange={setFilterInstitute} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={loadDashboardData}
            disabled={isMetricsLoading}
            className="h-7 px-2.5 text-xs flex items-center gap-1.5"
            title="Refresh Dashboard Metrics"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isMetricsLoading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <span>{isMetricsLoading && metricsResponse ? 'Refreshing' : 'Refresh'}</span>
          </Button>
        </div>
      </div>

      {/* Database / API Error Banner */}
      {dashboardError && (
        <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{dashboardError}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={loadDashboardData} className="h-7 text-xs border-rose-300 text-rose-700 hover:bg-rose-100">
            Retry
          </Button>
        </div>
      )}

      {unavailableModules.length > 0 && (
        <div role="status" className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs flex items-center justify-between">
          <span>Some non-financial dashboard widgets are temporarily unavailable ({unavailableModules.join(', ')}). Financial totals remain authoritative.</span>
          <Button type="button" variant="outline" size="sm" onClick={loadDashboardData} className="h-6 text-[11px] border-amber-300 text-amber-800 hover:bg-amber-100">
            Retry
          </Button>
        </div>
      )}

      {/* Loading / Error Guard: Never display misleading zero values when database requests fail */}
      {isMetricsLoading && !metricsResponse ? (
        <div className="space-y-6 animate-pulse">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Card key={i} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between">
                  <div className="space-y-2 flex-1">
                    <div className="h-3 w-28 bg-slate-200 rounded" />
                    <div className="h-7 w-24 bg-slate-200 rounded" />
                    <div className="h-3 w-40 bg-slate-100 rounded" />
                  </div>
                  <div className="h-12 w-12 rounded-xl bg-slate-200 shrink-0" />
                </div>
              </Card>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {Array.from({ length: 2 }).map((_, i) => (
              <Card key={i} className="p-4 space-y-3">
                <div className="h-4 w-44 bg-slate-200 rounded" />
                <div className="space-y-2">
                  <div className="h-8 bg-slate-100 rounded" />
                  <div className="h-8 bg-slate-100 rounded" />
                  <div className="h-8 bg-slate-100 rounded" />
                </div>
              </Card>
            ))}
          </div>
        </div>
      ) : dashboardError && !metricsResponse ? (
        <div className="p-8 text-center text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl space-y-2">
          <p className="font-semibold">Unable to display executive dashboard metrics due to a database or network error.</p>
          <Button type="button" variant="outline" size="sm" onClick={loadDashboardData} className="h-7 text-xs border-rose-300 text-rose-700 hover:bg-rose-100">
            Retry
          </Button>
        </div>
      ) : (
      <>
      {/* KPI Metric Cards (6 Cards: 3x2 Desktop, 2x3 Tablet, 1x6 Mobile) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* Card 1: This Month's Collections */}
        <Card className="border-l-4 border-l-[#0A6ED1] h-full shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{collectionsPeriodTitle}</p>
                <h3 className="text-2xl font-bold text-slate-900 mt-1">{formatINR(periodCollections)}</h3>
                <div className="flex items-center space-x-1 mt-1 text-emerald-600 text-xs font-semibold">
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span>
                    {filterPeriod === 'today'
                      ? `${periodApprovedTransactionCount} successful transactions today`
                      : filterPeriod === 'week'
                      ? `${periodApprovedTransactionCount} successful transactions this week`
                      : filterPeriod === 'month'
                      ? `${periodApprovedTransactionCount} successful transactions this month`
                      : filterPeriod === 'custom'
                      ? `${periodApprovedTransactionCount} successful transactions in selected range`
                      : `${periodApprovedTransactionCount} total successful transactions`}
                  </span>
                </div>
              </div>
              <div className="h-12 w-12 rounded-xl bg-blue-50 text-[#0A6ED1] flex items-center justify-center shrink-0">
                <IndianRupee className="h-6 w-6" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Total Outstanding Fees */}
        <Card className="border-l-4 border-l-amber-500 h-full shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Total Outstanding Fees
                </p>
                <h3 className="text-2xl font-bold text-slate-900 mt-1">
                  {formatINR(filterPeriod === 'all' ? totalOutstanding : pendingAmountInPeriod)}
                </h3>
                <p className="text-xs text-amber-600 font-medium mt-1">
                  Current balance across {pendingAccountsCount} {pendingAccountsCount === 1 ? 'account' : 'accounts'} (pending txns excluded)
                </p>
              </div>
              <div className="h-12 w-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <CreditCard className="h-6 w-6" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card 3: Institute-Wise Performance */}
        <Card className="border-l-4 border-l-emerald-500 h-full shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between gap-2 mb-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  INSTITUTE-WISE PERFORMANCE
                </p>
                <p className="text-[11px] text-slate-400">{periodLabel}</p>
              </div>
              <div className="h-9 w-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <Building2 className="h-5 w-5" />
              </div>
            </div>

            {dashboardError ? (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-2">
                Unable to load institute performance.
              </div>
            ) : isMetricsLoading && !metricsResponse ? (
              <div className="text-xs text-slate-400 py-2">Loading breakdown...</div>
            ) : instituteBreakdown.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">No collections or admissions recorded for this period.</div>
            ) : (
              <div className={`text-xs ${isMetricsLoading ? 'opacity-60' : ''}`}>
                <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 pb-1 mb-1 border-b border-slate-100 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Institute</span>
                  <span className="text-right">Admissions</span>
                  <span className="text-right">Collections</span>
                </div>
                <div className="space-y-1">
                  {instituteBreakdown.map((inst) => (
                    <div key={inst.id} className="grid grid-cols-[1fr_auto_auto] gap-x-3 items-center">
                      <span className="text-slate-600 truncate">{inst.name}</span>
                      <span className="font-medium text-slate-700 tabular-nums text-right">
                        {inst.admissions ?? 0}
                      </span>
                      <span className="font-semibold text-slate-900 tabular-nums text-right">
                        {formatINR(inst.amount)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-1.5 mt-1.5 border-t border-slate-200 grid grid-cols-[1fr_auto_auto] gap-x-3 items-center">
                  <span className="font-bold text-slate-900">Total</span>
                  <span className="font-bold text-slate-900 tabular-nums text-right">
                    {instituteTotalAdmissions}
                  </span>
                  <span className="font-bold text-emerald-700 tabular-nums text-right">
                    {formatINR(instituteTotalCollections)}
                  </span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Card 4: Admissions & Batches */}
        <Link href={admissionsCardHref} className="block group focus:outline-none">
          <Card className="border-l-4 border-l-indigo-500 h-full shadow-xs transition-shadow group-hover:shadow-md cursor-pointer">
            <CardContent className="p-4 flex flex-col justify-between h-full">
              <div className="flex items-start justify-between">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 group-hover:text-indigo-700 transition-colors">
                    {filterPeriod === 'all' ? 'Students & Batches' : `Admissions & Batches (${periodLabel})`}
                  </p>
                  <h3 className="text-2xl font-bold text-slate-900 mt-1">
                    {filterPeriod === 'all' ? `${totalStudents} Enrolled Students` : `${enrollmentMetrics.newEnrollmentsCount} New Admissions`}
                  </h3>
                  <p className="text-xs text-indigo-600 font-semibold mt-1">
                    {activeBatches === null ? 'Batches unavailable' : `${activeBatches} Active ${activeBatches === 1 ? 'Batch' : 'Batches'}`} | {conversionRate} Conv. ({convertedLeads}/{totalLeads} leads)
                  </p>
                </div>
                <div className="h-12 w-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <GraduationCap className="h-6 w-6" />
                </div>
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* Card 5: Payment Approval Status (NEW) */}
        <Card className="border-l-4 border-l-teal-500 h-full shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between">
              <div className="space-y-1.5 flex-1 min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Payment Approval Status
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Approved</p>
                    <h3 className="text-lg sm:text-xl font-bold text-emerald-700 truncate">
                      {formatINR(paymentApprovalMetrics.approvedAmount)}
                    </h3>
                    <p className="text-[11px] text-emerald-600 font-medium">
                      {paymentApprovalMetrics.approvedCount} verified
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Pending</p>
                    <h3 className="text-lg sm:text-xl font-bold text-amber-600 truncate">
                      {formatINR(paymentApprovalMetrics.pendingAmount)}
                    </h3>
                    <p className="text-[11px] text-amber-600 font-medium">
                      {paymentApprovalMetrics.pendingCount} awaiting
                    </p>
                  </div>
                </div>
              </div>
              <div className="h-12 w-12 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0 ml-2">
                <CheckCircle className="h-6 w-6" />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Card 6: Student Enrollment */}
        <Card className="border-l-4 border-l-violet-500 h-full shadow-xs">
          <CardContent className="p-4 flex flex-col justify-between h-full">
            <div className="flex items-start justify-between">
              <div className="space-y-1.5 flex-1 min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Student Enrollment
                </p>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div>
                    <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">New Enrolled</p>
                    <h3 className="text-lg font-bold text-slate-900 truncate">
                      {enrollmentMetrics.newEnrollmentsCount}
                    </h3>
                    <p className="text-[10px] text-violet-600 font-medium truncate" title="Enrollments with verified admission payment in selected period">
                      {filterPeriod === 'all' ? 'Verified adm.' : periodLabel}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Total Roster</p>
                    <h3 className="text-lg font-bold text-slate-900 truncate">
                      {totalStudents}
                    </h3>
                    <p className="text-[10px] text-slate-500 font-medium truncate">
                      All enrolled
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-medium text-slate-500 uppercase tracking-wider">Active</p>
                    <h3 className="text-lg font-bold text-emerald-700 truncate">
                      {activeStudents}
                    </h3>
                    <p className="text-[10px] text-slate-500 font-medium truncate">
                      {inactiveStudents} Inact · {completedStudents} Comp
                    </p>
                  </div>
                </div>
              </div>
              <div className="h-12 w-12 rounded-xl bg-violet-50 text-violet-600 flex items-center justify-center shrink-0 ml-2">
                <Users className="h-6 w-6" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Course reconciliation ({periodLabel})</CardTitle>
          <p className="text-xs text-slate-500">Collections and transactions use the selected period. Students are the current enrolled roster, not unique payers. All course rows, including unassigned records, sum to All Courses.</p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead><tr><th className="py-2">Course</th><th>Collections</th><th>Transactions</th><th>Enrolled students</th></tr></thead>
            <tbody>{courseBreakdown.map((row) => <tr key={row.id} className="border-t border-slate-100">
              <td className="py-2"><button className="text-blue-700 hover:underline" onClick={() => setFilterCourse(row.id)}>{row.name}</button></td>
              <td>{formatINR(row.amount)}</td><td>{row.transactions}</td><td>{row.students}</td>
            </tr>)}</tbody>
            <tfoot><tr className="border-t font-semibold"><td className="py-2">All Courses</td>
              <td>{formatINR(courseBreakdown.reduce((sum, row) => sum + row.amount, 0))}</td>
              <td>{courseBreakdown.reduce((sum, row) => sum + row.transactions, 0)}</td>
              <td>{courseBreakdown.reduce((sum, row) => sum + row.students, 0)}</td>
            </tr></tfoot>
          </table>
        </CardContent>
      </Card>

      {/* Operational Highlights Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex items-center space-x-3">
          <div className="p-2 rounded-lg bg-blue-50 text-blue-600"><Users className="h-5 w-5" /></div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Active Students</p>
            <p className="text-base font-bold text-slate-800">{activeStudents}</p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex items-center space-x-3">
          <div className="p-2 rounded-lg bg-purple-50 text-purple-600"><Layers className="h-5 w-5" /></div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">SAP Courses</p>
            <p className="text-base font-bold text-slate-800">{totalCourses} Modules</p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex items-center space-x-3">
          <div className="p-2 rounded-lg bg-amber-50 text-amber-600"><Calendar className="h-5 w-5" /></div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Upcoming Demos</p>
            <p className="text-base font-bold text-slate-800">{upcomingDemos} Scheduled</p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 flex items-center space-x-3">
          <div className="p-2 rounded-lg bg-emerald-50 text-emerald-600"><Briefcase className="h-5 w-5" /></div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Live Job Openings</p>
            <p className="text-base font-bold text-slate-800">{activeJobOpenings} Opportunities</p>
          </div>
        </div>
      </div>

      {/* SAP Server Entitlements & Fee Category Collections (Section E) */}
      {metricsResponse?.metrics?.sapServerMetrics && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">SAP Server Entitlements &amp; Add-on Collections</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <p className="text-slate-500">Complimentary Entitlements</p>
              <p className="text-lg font-bold text-slate-900">{metricsResponse.metrics.sapServerMetrics.totalComplimentaryEntitlements}</p>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <p className="text-amber-700">Pending Server Allocations</p>
              <p className="text-lg font-bold text-amber-900">{metricsResponse.metrics.sapServerMetrics.pendingServerAllocations}</p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <p className="text-emerald-700">Active Complimentary</p>
              <p className="text-lg font-bold text-emerald-900">{metricsResponse.metrics.sapServerMetrics.activeComplimentaryServers}</p>
            </div>
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
              <p className="text-blue-700">Active Paid Servers</p>
              <p className="text-lg font-bold text-blue-900">{metricsResponse.metrics.sapServerMetrics.activePaidServers}</p>
            </div>
            <div className="p-3 rounded-lg bg-orange-50 border border-orange-200">
              <p className="text-orange-700">Expiring (≤7d) / Expired</p>
              <p className="text-lg font-bold text-orange-900">
                {metricsResponse.metrics.sapServerMetrics.expiringServers} / {metricsResponse.metrics.sapServerMetrics.expiredServers}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
              <p className="text-indigo-700">ECC Renewal Collections</p>
              <p className="text-lg font-bold text-indigo-900">{formatINR(metricsResponse.metrics.sapServerMetrics.eccRenewalCollections)}</p>
            </div>
            <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
              <p className="text-indigo-700">S/4HANA Renewal Collections</p>
              <p className="text-lg font-bold text-indigo-900">{formatINR(metricsResponse.metrics.sapServerMetrics.s4hanaRenewalCollections)}</p>
            </div>
            <div className="p-3 rounded-lg bg-purple-50 border border-purple-200">
              <p className="text-purple-700">Rejoining Fee Collections</p>
              <p className="text-lg font-bold text-purple-900">{formatINR(metricsResponse.metrics.sapServerMetrics.rejoiningFeeCollections)}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main Content: Admissions & Collections Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Admissions */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Recent Admissions</CardTitle>
              <p className="text-xs text-slate-500">Newly registered SAP enterprise students</p>
            </div>
            <Link href="/admissions">
              <Button variant="outline" size="sm" className="text-xs flex items-center space-x-1">
                <span>View All</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Adm #</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-4 py-3">Fee / Net</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodAdmissions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        No admissions found for the selected {periodLabel.toLowerCase()}{filterCourse !== 'All' ? ` (${filterCourse})` : ''}.
                      </td>
                    </tr>
                  ) : (
                    periodAdmissions.slice(0, 5).map((adm) => (
                      <tr key={adm.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 font-semibold text-blue-600">{adm.admission_number}</td>
                        <td className="px-4 py-3 font-medium text-slate-800">{adm.student_name}</td>
                        <td className="px-4 py-3 text-slate-600 truncate max-w-[140px]">{adm.course_name}</td>
                        <td className="px-4 py-3 font-medium text-slate-800">{formatINR(adm.net_payable)}</td>
                        <td className="px-4 py-3">
                          <Badge variant="success">{adm.status}</Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Recent Payment Collections */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Recent Verified Fee Collections</CardTitle>
              <p className="text-xs text-slate-500">Verified fee collections and transaction receipts</p>
            </div>
            <Link href="/accounts/receipts">
              <Button variant="outline" size="sm" className="text-xs flex items-center space-x-1">
                <span>View All</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Receipt #</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Method</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentVerifiedCollections.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        No verified fee collections found for the selected {periodLabel.toLowerCase()}{filterCourse !== 'All' ? ` (${filterCourse})` : ''}.
                      </td>
                    </tr>
                  ) : (
                    recentVerifiedCollections.map((pay) => (
                      <tr key={pay.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3">
                          {pay.receipt_number && !pay.receipt_number.startsWith('PENDING-') ? (
                            <Link
                              href={`/accounts/receipts/${encodeURIComponent(pay.receipt_number)}`}
                              className="font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                            >
                              {pay.receipt_number}
                            </Link>
                          ) : (
                            <span className="font-semibold text-slate-800">{pay.receipt_number || '—'}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-800">{pay.student_name}</td>
                        <td className="px-4 py-3 font-bold text-emerald-600">{formatINR(pay.amount)}</td>
                        <td className="px-4 py-3">
                          <Badge variant="outline">{pay.payment_mode}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="success">Verified</Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-500">{formatDate(pay.payment_date)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Expenses & Placement Summary Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Expenses */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base">Recent Operating Expenses</CardTitle>
              <p className="text-xs text-slate-500">Classroom infrastructure, software licenses & salaries</p>
            </div>
            <Link href="/accounts/expenses">
              <Button variant="outline" size="sm" className="text-xs">Manage Expenses</Button>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodExpensesList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        No operating expenses recorded for the selected {periodLabel.toLowerCase()}.
                      </td>
                    </tr>
                  ) : (
                    periodExpensesList.slice(0, 5).map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 font-semibold text-slate-700">{exp.expense_code}</td>
                        <td className="px-4 py-3 font-medium text-slate-800">{exp.category}</td>
                        <td className="px-4 py-3 text-slate-600 max-w-[200px] truncate">{exp.description}</td>
                        <td className="px-4 py-3 font-bold text-slate-900">{formatINR(exp.amount)}</td>
                        <td className="px-4 py-3">
                          <Badge variant={exp.status === 'Paid' ? 'success' : 'warning'}>{exp.status}</Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Student Payment Due Dates — Next 3 Days Card */}
        <Card className="flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-600" />
                Student Payment Due Dates
              </CardTitle>
            </div>
            <div className="flex items-center justify-between pt-1">
              <p className="text-xs text-slate-500">Business timezone: Asia/Kolkata</p>
              <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                Total: {formatINR(totalUpcomingDueAmount)}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 flex-1 flex flex-col justify-between">
            {upcomingDuesLoading ? (
              <div className="py-12 text-center text-slate-400 text-xs">
                Loading upcoming dues...
              </div>
            ) : upcomingDues.length === 0 ? (
              <div className="py-10 text-center space-y-2 my-auto">
                <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-slate-700">No payments due in the next 3 days.</p>
                <p className="text-xs text-slate-400 max-w-xs mx-auto">
                  All active student installments are up to date or scheduled beyond the 3-day window.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                {upcomingDues.map((item) => {
                  const isDueToday = item.due_status === 'Due Today';
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-lg border transition-all text-xs space-y-2 ${
                        isDueToday
                          ? 'bg-rose-50/60 border-rose-200 border-l-4 border-l-rose-500 shadow-sm'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate text-sm">
                            {item.student_name}
                          </p>
                          <div className="flex items-center gap-2 text-slate-500 font-mono text-[11px]">
                            <span>{item.admission_number}</span>
                            <span>•</span>
                            <span className="font-sans font-medium text-slate-600 truncate">{item.course_name}</span>
                          </div>
                        </div>
                        <Badge
                          variant={
                            item.due_status === 'Due Today'
                              ? 'destructive'
                              : item.due_status === 'Due Tomorrow'
                              ? 'warning'
                              : 'outline'
                          }
                          className={
                            item.due_status === 'Due Today'
                              ? 'bg-rose-600 text-white font-bold shrink-0 animate-pulse'
                              : item.due_status === 'Due Tomorrow'
                              ? 'bg-amber-100 text-amber-800 border-amber-300 font-semibold shrink-0'
                              : 'bg-blue-50 text-blue-700 border-blue-200 font-semibold shrink-0'
                          }
                        >
                          {item.due_status}
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                        <div className="flex items-center gap-1.5 text-slate-500">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Due: {formatDate(item.due_date)}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-[11px] text-slate-500 block">Outstanding</span>
                          <span className="font-bold text-slate-900 text-sm">
                            {formatINR(item.outstanding_amount)}
                          </span>
                        </div>
                      </div>

                      <div className="pt-1 flex justify-end">
                        <Link
                          href={`/accounts/fees?search=${encodeURIComponent(item.admission_number || item.student_name)}`}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sap-blue hover:underline"
                        >
                          View Student Fee Ledger
                          <ArrowRight className="w-3 h-3" />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <Link href="/accounts/dues" className="block">
                <Button variant="sap" size="sm" className="w-full text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs">
                  <span>View All Due Dates</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </Link>
              <Link href="/accounts/fees" className="block text-center">
                <span className="text-[11px] text-slate-500 hover:text-slate-700 hover:underline">
                  Open Student Fee Ledger
                </span>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
      </>
      )}

      {/* Custom Date Range Picker Modal */}
      <CustomDateRangePicker
        isOpen={isCustomPickerOpen}
        onClose={() => setIsCustomPickerOpen(false)}
        currentRange={customDateRange}
        onApply={(range) => {
          setCustomDateRange(range);
          setFilterPeriod('custom');
        }}
        onClear={() => {
          setCustomDateRange(null);
          setFilterPeriod('month');
        }}
      />
    </div>
  );
}
