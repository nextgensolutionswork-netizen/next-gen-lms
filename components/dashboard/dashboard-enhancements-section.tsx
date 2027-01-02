'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  CalendarClock,
  Users,
  IndianRupee,
  AlertTriangle,
  PieChart,
  RefreshCw,
  ArrowUpRight,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatINR, formatDate } from '@/lib/utils/formatters';
import type {
  CollectionPaymentRow,
  CourseCategoryEnrollmentRow,
  DashboardEnhancementsPayload,
  FeeFollowupDayBox,
  HardBalanceCaseRow,
  LeadSummaryItem,
  ModuleEnrollmentSlice,
  OutstandingStudentRow,
  RejectedAdmissionRow,
} from '@/lib/services/dashboard-enhancements-service';
import type { DrilldownConfig } from './dashboard-drilldown-modal';

const DashboardDrilldownModal = dynamic(
  () => import('./dashboard-drilldown-modal').then((m) => m.DashboardDrilldownModal),
  { ssr: false }
);
const ModuleEnrollmentPieChart = dynamic(
  () => import('./module-enrollment-pie-chart').then((m) => m.ModuleEnrollmentPieChart),
  { ssr: false }
);
const WantsToRejoinModal = dynamic(
  () => import('./wants-to-rejoin-modal').then((m) => m.WantsToRejoinModal),
  { ssr: false }
);

import type { DashboardPeriod, DateRange } from '@/lib/utils/dashboard-metrics';

export interface DashboardEnhancementsState {
  data: DashboardEnhancementsPayload | null;
  loading: boolean;
  error: string | null;
  reload: (full?: boolean) => Promise<void>;
  summaryMode?: boolean;
}

export function useDashboardEnhancements(
  userId?: string,
  filters?: { period?: DashboardPeriod; customDateRange?: DateRange | null }
): DashboardEnhancementsState {
  const period = filters?.period || 'month';
  const startDate = filters?.customDateRange?.startDate || '';
  const endDate = filters?.customDateRange?.endDate || '';
  const [data, setData] = React.useState<DashboardEnhancementsPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [summaryMode, setSummaryMode] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const reqSeqRef = React.useRef(0);

  const reload = React.useCallback(async (full = false) => {
    if (!userId) return;
    if (period === 'custom' && (!startDate || !endDate)) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqSeqRef.current;
    if (!full) setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams({ period });
      if (period === 'custom' && startDate && endDate) {
        sp.set('start_date', startDate);
        sp.set('end_date', endDate);
      }
      if (full) sp.set('full', 'true');
      const res = await fetch(`/api/dashboard/enhancements?${sp.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.data) {
        throw new Error(json?.error || `Failed to load dashboard insights (${res.status})`);
      }
      if (reqId === reqSeqRef.current) {
        setData(json.data as DashboardEnhancementsPayload);
        setSummaryMode(Boolean(json.summaryMode));
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || reqId !== reqSeqRef.current) return;
      setError(err?.message || 'Unable to load dashboard insights.');
    } finally {
      if (reqId === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [userId, period, startDate, endDate]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void reload();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [reload]);

  return { data, loading, error, reload, summaryMode };
}

interface DashboardEnhancementsSectionProps {
  userId?: string;
  state?: DashboardEnhancementsState;
  period?: DashboardPeriod;
  isSalesRole?: boolean;
  part?: 'top' | 'bottom' | 'all';
  courseReconciliationSlot?: React.ReactNode;
  paymentApprovalSlot?: React.ReactNode;
}

const ENHANCEMENT_PERIOD_LABELS: Record<DashboardPeriod, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month',
  last_month: 'Last month',
  all: 'All time',
  custom: 'Custom range',
};

export function DashboardEnhancementsSection({
  userId,
  state: externalState,
  period = 'month',
  isSalesRole = false,
  part = 'all',
  courseReconciliationSlot,
  paymentApprovalSlot,
}: DashboardEnhancementsSectionProps) {
  const periodLabel = ENHANCEMENT_PERIOD_LABELS[period] || 'This month';
  const internalState = useDashboardEnhancements(externalState ? undefined : userId);
  const { data, loading, error, reload, summaryMode } = externalState || internalState;
  const [drilldown, setDrilldown] = React.useState<(DrilldownConfig & { getRows?: (d: typeof data) => any[] }) | null>(null);
  const [isWantsToRejoinOpen, setIsWantsToRejoinOpen] = React.useState(false);
  const fullHydratedRef = React.useRef(false);

  React.useEffect(() => {
    fullHydratedRef.current = false;
  }, [period]);

  React.useEffect(() => {
    if (!summaryMode) {
      fullHydratedRef.current = true;
    } else if (drilldown && !fullHydratedRef.current) {
      fullHydratedRef.current = true;
      void reload(true);
    }
  }, [drilldown, summaryMode, reload]);

  const activeDrilldown = React.useMemo<DrilldownConfig | null>(() => {
    if (!drilldown) return null;
    const liveRows = drilldown.getRows && data ? drilldown.getRows(data) : drilldown.rows;
    const loadingSuffix = summaryMode ? ' — loading full list...' : '';
    return {
      ...drilldown,
      rows: liveRows,
      subtitle: drilldown.subtitle ? `${drilldown.subtitle}${loadingSuffix}` : loadingSuffix ? 'Loading full list...' : undefined,
    };
  }, [drilldown, data, summaryMode]);
  const [rejoinTarget, setRejoinTarget] = React.useState<HardBalanceCaseRow | null>(null);
  const [rejoinDateInput, setRejoinDateInput] = React.useState('');
  const [hbActionBusy, setHbActionBusy] = React.useState(false);
  const [hbActionError, setHbActionError] = React.useState<string | null>(null);

  const openFollowupDrilldown = (box: FeeFollowupDayBox) => {
    setDrilldown({
      title: `Fee Follow-ups — ${box.label}`,
      subtitle: `Due date: ${formatDate(box.date)} • ${box.count} student(s) • Total ${formatINR(box.totalAmount)}`,
      rows: box.items,
      getRows: (d) => d?.feeFollowupDays.find((b) => b.key === box.key)?.items || box.items,
      searchPlaceholder: 'Search student or course...',
      getSearchText: (r) => `${r.student_name} ${r.course_name} ${r.followup_status}`,
      emptyMessage: `No fee follow-ups due on ${formatDate(box.date)}.`,
      columns: [
        {
          key: 'student_name',
          label: 'Student Name',
          render: (r) => (
            <Link href={`/students/${r.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
              {r.student_name}
            </Link>
          ),
        },
        { key: 'course_name', label: 'Course Name', render: (r) => r.course_name },
        {
          key: 'due_amount',
          label: 'Due Amount',
          align: 'right',
          render: (r) => <span className="font-semibold text-amber-700">{formatINR(r.due_amount)}</span>,
        },
        { key: 'due_date', label: 'Due Date', render: (r) => formatDate(r.due_date) },
        {
          key: 'followup_status',
          label: 'Follow-up Status',
          render: (r) => <Badge variant="warning">{r.followup_status}</Badge>,
        },
      ],
    });
  };

  const openEnrollmentDrilldown = (
    title: string,
    subtitle: string,
    rows: CourseCategoryEnrollmentRow[],
    getRows?: (d: typeof data) => CourseCategoryEnrollmentRow[]
  ) => {
    setDrilldown({
      title,
      subtitle,
      rows,
      getRows,
      searchPlaceholder: 'Search student, course, or sales member...',
      getSearchText: (r) => `${r.student_name} ${r.course} ${r.assigned_sales_member}`,
      emptyMessage: 'No enrollments found for this selection.',
      columns: [
        {
          key: 'student_name',
          label: 'Student Name',
          render: (r) => (
            <Link href={`/students/${r.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
              {r.student_name}
            </Link>
          ),
        },
        { key: 'course', label: 'Course', render: (r) => r.course },
        { key: 'enrollment_date', label: 'Enrollment Date', render: (r) => formatDate(r.enrollment_date) },
        {
          key: 'fee_details',
          label: 'Fee Details',
          render: (r) => (
            <div className="space-y-0.5">
              <div>Net: <strong>{formatINR(r.net_payable)}</strong></div>
              <div className="text-[11px] text-slate-500">
                Paid: <span className="text-emerald-700">{formatINR(r.paid_amount)}</span> • Due:{' '}
                <span className={r.outstanding_amount > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                  {formatINR(r.outstanding_amount)}
                </span>
              </div>
            </div>
          ),
        },
        { key: 'assigned_sales_member', label: 'Assigned Sales Team Member', render: (r) => r.assigned_sales_member },
      ],
    });
  };

  const openLeadsDrilldown = (
    title: string,
    subtitle: string,
    rows: LeadSummaryItem[],
    getRows?: (d: typeof data) => LeadSummaryItem[]
  ) => {
    setDrilldown({
      title,
      subtitle,
      rows,
      getRows,
      searchPlaceholder: 'Search lead name, phone, course, or counsellor...',
      getSearchText: (r) => `${r.lead_code} ${r.full_name} ${r.phone} ${r.course_name} ${r.stage} ${r.counsellor_name}`,
      emptyMessage: 'No leads found.',
      columns: [
        { key: 'lead_code', label: 'Lead #', render: (r) => <span className="font-mono text-slate-600">{r.lead_code || '—'}</span> },
        { key: 'full_name', label: 'Lead Name', render: (r) => <span className="font-semibold text-slate-900">{r.full_name}</span> },
        { key: 'phone', label: 'Phone', render: (r) => r.phone || '—' },
        { key: 'course_name', label: 'Course', render: (r) => r.course_name },
        { key: 'stage', label: 'Stage', render: (r) => <Badge variant="secondary">{r.stage}</Badge> },
        { key: 'counsellor_name', label: 'Sales Member', render: (r) => r.counsellor_name },
      ],
    });
  };

  const openCollectionDrilldown = (rows: CollectionPaymentRow[]) => {
    setDrilldown({
      title: 'This Month Collection (Approved Payments)',
      subtitle: `${rows.length} approved payment(s) in the current month`,
      rows,
      getRows: (d) => d?.financialSummary.thisMonthCollectionItems || rows,
      searchPlaceholder: 'Search student, receipt #, or payment mode...',
      getSearchText: (r) => `${r.receipt_number} ${r.student_name} ${r.course_name} ${r.payment_mode}`,
      emptyMessage: 'No approved payments recorded this month.',
      columns: [
        { key: 'receipt_number', label: 'Receipt #', render: (r) => <span className="font-mono text-[#0A6ED1]">{r.receipt_number}</span> },
        {
          key: 'student_name',
          label: 'Student Name',
          render: (r) => (
            <Link href={`/students/${r.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
              {r.student_name}
            </Link>
          ),
        },
        { key: 'course_name', label: 'Course', render: (r) => r.course_name },
        {
          key: 'amount',
          label: 'Approved Amount',
          align: 'right',
          render: (r) => <span className="font-semibold text-emerald-700">{formatINR(r.amount)}</span>,
        },
        { key: 'payment_mode', label: 'Mode', render: (r) => r.payment_mode },
        { key: 'payment_date', label: 'Date', render: (r) => formatDate(r.payment_date) },
      ],
    });
  };

  const openOutstandingDrilldown = (
    title: string,
    subtitle: string,
    rows: OutstandingStudentRow[],
    getRows?: (d: typeof data) => OutstandingStudentRow[]
  ) => {
    setDrilldown({
      title,
      subtitle,
      rows,
      getRows,
      searchPlaceholder: 'Search student, course, or phone...',
      getSearchText: (r) => `${r.student_name} ${r.course_name} ${r.phone}`,
      emptyMessage: 'No outstanding balances found.',
      columns: [
        {
          key: 'student_name',
          label: 'Student Name',
          render: (r) => (
            <Link href={`/students/${r.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
              {r.student_name}
            </Link>
          ),
        },
        { key: 'course_name', label: 'Course', render: (r) => r.course_name },
        { key: 'enrollment_date', label: 'Enrollment Date', render: (r) => r.enrollment_date ? formatDate(r.enrollment_date) : '—' },
        { key: 'paid_amount', label: 'Approved Paid', align: 'right', render: (r) => <span className="text-emerald-700">{formatINR(r.paid_amount)}</span> },
        { key: 'outstanding_amount', label: 'Pending Balance', align: 'right', render: (r) => <span className="font-semibold text-amber-700">{formatINR(r.outstanding_amount)}</span> },
        { key: 'due_date', label: 'Due Date', render: (r) => (r.due_date ? formatDate(r.due_date) : 'Unscheduled') },
      ],
    });
  };

  const handleSetRejoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejoinTarget || !rejoinDateInput) return;
    setHbActionBusy(true);
    setHbActionError(null);
    try {
      const res = await fetch('/api/fees/hard-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_rejoin_date',
          student_id: rejoinTarget.student_id,
          fee_account_id: rejoinTarget.id,
          rejoin_date: rejoinDateInput,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to save rejoining date.');
      }
      setRejoinTarget(null);
      setDrilldown(null);
      await reload();
    } catch (err: any) {
      setHbActionError(err?.message || 'Failed to save rejoining date.');
    } finally {
      setHbActionBusy(false);
    }
  };

  const handleCloseHardBalance = async (row: HardBalanceCaseRow) => {
    setHbActionBusy(true);
    setHbActionError(null);
    try {
      const res = await fetch('/api/fees/hard-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'close_hard_balance',
          student_id: row.student_id,
          fee_account_id: row.id,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to close Hard Balance case.');
      }
      setDrilldown(null);
      await reload();
    } catch (err: any) {
      setHbActionError(err?.message || 'Failed to close Hard Balance case.');
    } finally {
      setHbActionBusy(false);
    }
  };

  const openHardBalanceDrilldown = (
    title: string,
    subtitle: string,
    rows: HardBalanceCaseRow[],
    allowActions = true,
    getRows?: (d: typeof data) => HardBalanceCaseRow[]
  ) => {
    setHbActionError(null);
    setDrilldown({
      title,
      subtitle,
      rows,
      getRows,
      searchPlaceholder: 'Search student, course, or status...',
      getSearchText: (r) => `${r.student_name} ${r.course_name} ${r.status} ${r.phone}`,
      emptyMessage: 'No cases in this category.',
      columns: [
        {
          key: 'student_name',
          label: 'Student Name',
          render: (r) => (
            <Link href={`/students/${r.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
              {r.student_name}
            </Link>
          ),
        },
        { key: 'course_name', label: 'Course', render: (r) => r.course_name },
        { key: 'outstanding_amount', label: 'Balance', align: 'right', render: (r) => <span className="font-semibold text-amber-700">{formatINR(r.outstanding_amount)}</span> },
        { key: 'reminder_date', label: 'Reminder Date', render: (r) => (r.reminder_date ? formatDate(r.reminder_date) : '—') },
        { key: 'status', label: 'Status', render: (r) => <Badge variant="secondary">{r.status}</Badge> },
        ...(allowActions
          ? [
              {
                key: 'actions',
                label: 'Actions',
                render: (r: HardBalanceCaseRow) => (
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={hbActionBusy}
                      onClick={() => {
                        setHbActionError(null);
                        setRejoinDateInput(r.reminder_date || new Date().toISOString().slice(0, 10));
                        setRejoinTarget(r);
                      }}
                      className="h-6 px-2 text-[11px]"
                    >
                      Set Rejoin Date
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={hbActionBusy}
                      onClick={() => void handleCloseHardBalance(r)}
                      className="h-6 px-2 text-[11px] text-rose-700 border-rose-200 hover:bg-rose-50"
                    >
                      Close
                    </Button>
                  </div>
                ),
              },
            ]
          : []),
      ],
    });
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="p-4 space-y-2 animate-pulse">
              <div className="h-3 w-28 bg-slate-200 rounded" />
              <div className="h-7 w-16 bg-slate-200 rounded" />
              <div className="h-3 w-36 bg-slate-100 rounded" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    if (part === 'bottom') return null;
    return (
      <Card className="border-rose-200 bg-rose-50/70">
        <CardContent className="p-4 flex items-center justify-between gap-4 text-xs text-rose-700">
          <span>{error || 'Unable to load operational dashboard insights.'}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void reload()} className="h-7 text-xs">
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const showTop = part === 'all' || part === 'top';
  const showBottom = part === 'all' || part === 'bottom';

  const renderFinancialTopCards = () => (
    <div className={`grid grid-cols-1 sm:grid-cols-2 ${paymentApprovalSlot ? 'xl:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
      <button
        type="button"
        onClick={() => openCollectionDrilldown(data.financialSummary.thisMonthCollectionItems)}
        className="text-left p-4 rounded-xl border border-blue-200 bg-blue-50/50 hover:bg-blue-50 transition-colors shadow-xs h-full flex flex-col justify-between"
      >
        <p className="text-xs font-semibold uppercase text-[#0A6ED1]">This Month Collection</p>
        <p className="text-2xl font-bold text-slate-900 mt-1">{formatINR(data.financialSummary.thisMonthCollection)}</p>
        <p className="text-xs text-slate-500 mt-1">
          {data.financialSummary.thisMonthCollectionCount ?? data.financialSummary.thisMonthCollectionItems.length} approved txns →
        </p>
      </button>

      <button
        type="button"
        onClick={() =>
          openOutstandingDrilldown(
            'This Month Outstanding Fee',
            'Pending balances for enrollments made during the current month',
            data.financialSummary.thisMonthOutstandingItems,
            (d) => d?.financialSummary.thisMonthOutstandingItems || []
          )
        }
        className="text-left p-4 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-50 transition-colors shadow-xs h-full flex flex-col justify-between"
      >
        <p className="text-xs font-semibold uppercase text-amber-700">This Month Outstanding Fee</p>
        <p className="text-2xl font-bold text-slate-900 mt-1">{formatINR(data.financialSummary.thisMonthOutstanding)}</p>
        <p className="text-xs text-slate-500 mt-1">
          {data.financialSummary.thisMonthOutstandingCount ?? data.financialSummary.thisMonthOutstandingItems.length} student(s) →
        </p>
      </button>

      <button
        type="button"
        onClick={() =>
          openOutstandingDrilldown(
            'Total Outstanding Fee',
            'Pending balances across all enrollments including previous months',
            data.financialSummary.totalOutstandingItems,
            (d) => d?.financialSummary.totalOutstandingItems || []
          )
        }
        className="text-left p-4 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-50 transition-colors shadow-xs h-full flex flex-col justify-between"
      >
        <p className="text-xs font-semibold uppercase text-rose-700">Total Outstanding Fee</p>
        <p className="text-2xl font-bold text-slate-900 mt-1">{formatINR(data.financialSummary.totalOutstanding)}</p>
        <p className="text-xs text-slate-500 mt-1">
          {data.financialSummary.totalOutstandingCount ?? data.financialSummary.totalOutstandingItems.length} student(s) →
        </p>
      </button>

      {paymentApprovalSlot}
    </div>
  );

  const renderFollowupCard = () => (
    <Card>
      <CardHeader className="pb-3 flex flex-row items-center justify-between">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[#0A6ED1]" />
            Fee Follow-up Dashboard (Next 3 Days)
          </CardTitle>
        </div>
        <Link href="/accounts/dues" className="text-xs font-medium text-[#0A6ED1] hover:underline flex items-center gap-1">
          Open Fee Follow-ups <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </CardHeader>
      <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {data.feeFollowupDays.map((box, idx) => (
          <button
            key={box.key}
            type="button"
            onClick={() => openFollowupDrilldown(box)}
            className={`text-left p-4 rounded-xl border transition-all hover:shadow-sm ${
              idx === 0
                ? 'border-rose-200 bg-rose-50/50 hover:bg-rose-50'
                : idx === 1
                  ? 'border-amber-200 bg-amber-50/50 hover:bg-amber-50'
                  : 'border-blue-200 bg-blue-50/50 hover:bg-blue-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">{box.label}</span>
              <span className="text-[11px] text-slate-500">{formatDate(box.date)}</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-slate-900">{box.count}</span>
              <span className="text-xs font-semibold text-slate-700">{formatINR(box.totalAmount)}</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {box.count === 1 ? '1 student due' : `${box.count} students due`}
            </p>
          </button>
        ))}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      {showTop && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-8">{renderFollowupCard()}</div>
            <Card className="lg:col-span-4 h-full flex flex-col justify-between">
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Users className="h-4 w-4 text-indigo-600" />
                  Admissions Overview
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 flex-1 items-stretch">
                <button
                  type="button"
                  onClick={() =>
                    openEnrollmentDrilldown(
                      `Total Admissions (${periodLabel})`,
                      `${data.leadSummary.thisMonthEnrollmentsCount} confirmed admission(s) (${periodLabel.toLowerCase()})`,
                      data.leadSummary.thisMonthEnrollments,
                      (d) => d?.leadSummary.thisMonthEnrollments || []
                    )
                  }
                  className="text-left p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 transition-colors flex flex-col justify-between"
                >
                  <p className="text-[11px] font-semibold uppercase text-indigo-700">Total Admissions</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{data.leadSummary.thisMonthEnrollmentsCount}</p>
                  <p className="text-[11px] text-indigo-700 mt-1">{periodLabel} &rarr;</p>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openLeadsDrilldown(
                      'Pending to Convert',
                      `${data.leadSummary.pendingToConvertCount} lead(s) pending conversion`,
                      data.leadSummary.pendingToConvert,
                      (d) => d?.leadSummary.pendingToConvert || []
                    )
                  }
                  className="text-left p-3.5 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-50 transition-colors flex flex-col justify-between"
                >
                  <p className="text-[11px] font-semibold uppercase text-amber-700">Pending to Convert</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{data.leadSummary.pendingToConvertCount}</p>
                  <p className="text-[11px] text-amber-700 mt-1">View leads →</p>
                </button>
              </CardContent>
            </Card>
          </div>
          {renderFinancialTopCards()}
        </>
      )}

      {showBottom && (
        <>
          {/* Dedicated Rejected Admissions / Returned Payments Section */}
          {data.rejectedAdmissions && (
            <Card className="border-l-4 border-l-rose-500">
              <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                    <span>Rejected Admissions &amp; Returned Payments</span>
                    <Badge variant={data.rejectedAdmissions.count > 0 ? 'destructive' : 'secondary'}>
                      {data.rejectedAdmissions.count}
                    </Badge>
                  </CardTitle>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {data.rejectedAdmissions.count > 0
                      ? `${formatINR(data.rejectedAdmissions.totalAmount)} returned by Accounts for correction & resubmission`
                      : 'All submitted admissions and payments are clear of rejections.'}
                  </p>
                </div>
                {data.rejectedAdmissions.count > data.rejectedAdmissions.items.length && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs"
                    onClick={() =>
                      setDrilldown({
                        title: 'Rejected Admissions & Returned Payments',
                        subtitle: `${data.rejectedAdmissions!.count} returned entry(s) totaling ${formatINR(data.rejectedAdmissions!.totalAmount)}`,
                        rows: data.rejectedAdmissions!.items,
                        getRows: (d) => d?.rejectedAdmissions?.items || [],
                        searchPlaceholder: 'Search student, admission #, course, reason, or sales rep...',
                        getSearchText: (r: RejectedAdmissionRow) =>
                          `${r.student_name} ${r.admission_number} ${r.course_name} ${r.rejection_reason} ${r.counsellor_name}`,
                        emptyMessage: 'No rejected admissions or returned payments.',
                        columns: [
                          {
                            key: 'student_name',
                            label: 'Student',
                            render: (r: RejectedAdmissionRow) => (
                              <Link
                                href={`/students/${encodeURIComponent(r.admission_number !== '—' ? r.admission_number : r.student_id)}?recordPayment=1`}
                                className="font-semibold text-[#0A6ED1] hover:underline"
                              >
                                {r.student_name}
                              </Link>
                            ),
                          },
                          { key: 'admission_number', label: 'Admission #', render: (r: RejectedAdmissionRow) => <span className="font-mono text-xs">{r.admission_number}</span> },
                          { key: 'course_name', label: 'Course', render: (r: RejectedAdmissionRow) => r.course_name },
                          {
                            key: 'amount',
                            label: 'Amount',
                            align: 'right',
                            render: (r: RejectedAdmissionRow) => <span className="font-semibold text-rose-700">{formatINR(r.amount)}</span>,
                          },
                          { key: 'counsellor_name', label: 'Sales Rep', render: (r: RejectedAdmissionRow) => r.counsellor_name },
                          { key: 'rejection_reason', label: 'Rejection Reason', render: (r: RejectedAdmissionRow) => <span className="text-rose-700 text-[11px]">{r.rejection_reason}</span> },
                        ],
                      })
                    }
                  >
                    View all ({data.rejectedAdmissions.count})
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-0">
                {data.rejectedAdmissions.items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No rejected admissions or returned payments right now.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[340px]">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-rose-50/70 text-rose-900 uppercase border-b border-rose-100 font-semibold sticky top-0">
                        <tr>
                          <th className="px-4 py-2.5">Student</th>
                          <th className="px-4 py-2.5">Admission #</th>
                          <th className="px-4 py-2.5">Course</th>
                          <th className="px-4 py-2.5 text-right">Amount</th>
                          <th className="px-4 py-2.5">Sales Rep</th>
                          <th className="px-4 py-2.5">Reason</th>
                          <th className="px-4 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.rejectedAdmissions.items.map((row) => {
                          const targetHref = isSalesRole
                            ? `/students/${encodeURIComponent(row.admission_number !== '—' ? row.admission_number : row.student_id)}?recordPayment=1`
                            : `/accounts/approvals?desk=payments&status=Rejected&paymentId=${encodeURIComponent(row.payment_id)}`;
                          return (
                            <tr key={row.payment_id} className="hover:bg-rose-50/30">
                              <td className="px-4 py-2.5 font-semibold text-slate-900">{row.student_name}</td>
                              <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{row.admission_number}</td>
                              <td className="px-4 py-2.5 text-slate-600 truncate max-w-[160px]">{row.course_name}</td>
                              <td className="px-4 py-2.5 text-right font-semibold text-rose-700 tabular-nums whitespace-nowrap">
                                {formatINR(row.amount)}
                              </td>
                              <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{row.counsellor_name}</td>
                              <td className="px-4 py-2.5 text-rose-700 max-w-[240px] truncate" title={row.rejection_reason}>
                                {row.rejection_reason}
                              </td>
                              <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                <Link
                                  href={targetHref}
                                  className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                >
                                  {isSalesRole ? 'Fix Payment' : 'Review'}
                                </Link>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {courseReconciliationSlot && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              {courseReconciliationSlot}
              <Card>
                <CardHeader className="pb-3 flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base">Below ₹5,000 Outstanding List</CardTitle>
                    <p className="text-xs text-slate-500">
                      Students with pending balance less than ₹5,000 ({data.salesVisualizations.below5000Outstanding.length})
                    </p>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {data.salesVisualizations.below5000Outstanding.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      No students currently have a pending balance below ₹5,000.
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[340px]">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold sticky top-0">
                          <tr>
                            <th className="px-4 py-2.5">Student</th>
                            <th className="px-4 py-2.5">Course</th>
                            <th className="px-4 py-2.5 text-right">Pending</th>
                            <th className="px-4 py-2.5">Due Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {data.salesVisualizations.below5000Outstanding.map((row) => (
                            <tr key={row.student_id} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5">
                                <Link href={`/students/${row.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
                                  {row.student_name}
                                </Link>
                              </td>
                              <td className="px-4 py-2.5 text-slate-600 truncate max-w-[160px]">{row.course_name}</td>
                              <td className="px-4 py-2.5 text-right font-semibold text-amber-700 tabular-nums">
                                {formatINR(row.outstanding_amount)}
                              </td>
                              <td className="px-4 py-2.5 text-slate-500">
                                {row.due_date ? formatDate(row.due_date) : 'Unscheduled'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* Hard Balance Dashboard & Module-Wise Enrollment Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          <Card className="h-full flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                Hard Balance Dashboard
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 flex-1 justify-center">
              <button
                type="button"
                onClick={() =>
                  openHardBalanceDrilldown(
                    'Hard Balance — Active Cases',
                    `${data.hardBalance.activeCount} active hard balance case(s)`,
                    data.hardBalance.activeItems,
                    true,
                    (d) => d?.hardBalance.activeItems || []
                  )
                }
                className="w-full text-left px-4 py-3 rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-50 transition-colors flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <AlertTriangle className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase text-amber-800">Hard Balance Count</p>
                    <p className="text-[11px] text-slate-500">Active overdue / paused balance cases</p>
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums shrink-0">{data.hardBalance.activeCount}</p>
              </button>

              <button
                type="button"
                onClick={() => setIsWantsToRejoinOpen(true)}
                className="w-full text-left px-4 py-3 rounded-xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 transition-colors flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase text-indigo-800">Wants to Rejoin</p>
                    <p className="text-[11px] text-indigo-700">
                      {data.hardBalance.wantsToRejoinItems[0]?.reminder_date
                        ? `Next Reminder: ${formatDate(data.hardBalance.wantsToRejoinItems[0].reminder_date)}`
                        : 'Scheduled rejoining students'}
                    </p>
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums shrink-0">{data.hardBalance.wantsToRejoinCount}</p>
              </button>

              <button
                type="button"
                onClick={() =>
                  openHardBalanceDrilldown(
                    'Hard Balance — Closed',
                    `${data.hardBalance.closedCount} closed / discontinued case(s)`,
                    data.hardBalance.closedItems,
                    false,
                    (d) => d?.hardBalance.closedItems || []
                  )
                }
                className="w-full text-left px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 transition-colors flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-lg bg-slate-200/80 text-slate-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase text-slate-600">Hard Balance - Closed</p>
                    <p className="text-[11px] text-slate-500">Tracked separately from active cases</p>
                  </div>
                </div>
                <p className="text-2xl font-bold text-slate-900 tabular-nums shrink-0">{data.hardBalance.closedCount}</p>
              </button>
            </CardContent>
          </Card>

          <Card className="h-full flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <PieChart className="h-4 w-4 text-[#0A6ED1]" />
                Module-Wise Enrollment
              </CardTitle>
            </CardHeader>
            <CardContent className="flex-1 flex items-center">
              <div className="w-full">
                <ModuleEnrollmentPieChart
                  slices={data.salesVisualizations.moduleWiseEnrollments}
                  totalEnrollments={data.salesVisualizations.totalEnrollments}
                  onSelectSlice={(slice: ModuleEnrollmentSlice) =>
                    openEnrollmentDrilldown(
                      `${slice.module} Enrollments`,
                      `${slice.count} enrollment(s) (${slice.percentage}% of total)`,
                      slice.items,
                      (d) => d?.salesVisualizations.moduleWiseEnrollments.find((s) => s.module === slice.module)?.items || slice.items
                    )
                  }
                />
              </div>
            </CardContent>
          </Card>
          </div>

          {/* Fallback Below ₹5,000 Outstanding List when no courseReconciliationSlot */}
          <div className="space-y-6">

            {/* Visualization 3: Below ₹5,000 Outstanding List (fallback when no courseReconciliationSlot) */}
            {!courseReconciliationSlot && (
            <Card>
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Below ₹5,000 Outstanding List</CardTitle>
                  <p className="text-xs text-slate-500">
                    Students with pending balance less than ₹5,000 ({data.salesVisualizations.below5000Outstanding.length})
                  </p>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {data.salesVisualizations.below5000Outstanding.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No students currently have a pending balance below ₹5,000.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[340px]">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold sticky top-0">
                        <tr>
                          <th className="px-4 py-2.5">Student</th>
                          <th className="px-4 py-2.5">Course</th>
                          <th className="px-4 py-2.5">Balance Progress</th>
                          <th className="px-4 py-2.5 text-right">Pending</th>
                          <th className="px-4 py-2.5">Due Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.salesVisualizations.below5000Outstanding.map((row) => {
                          const pct = Math.min(100, Math.max(4, Math.round((row.outstanding_amount / 5000) * 100)));
                          return (
                            <tr key={row.student_id} className="hover:bg-slate-50">
                              <td className="px-4 py-2.5">
                                <Link href={`/students/${row.student_id}`} className="font-semibold text-[#0A6ED1] hover:underline">
                                  {row.student_name}
                                </Link>
                              </td>
                              <td className="px-4 py-2.5 text-slate-600 truncate max-w-[180px]">{row.course_name}</td>
                              <td className="px-4 py-2.5 w-40">
                                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                  <div className="h-full bg-amber-500 rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                              </td>
                              <td className="px-4 py-2.5 text-right font-semibold text-amber-700 tabular-nums">
                                {formatINR(row.outstanding_amount)}
                              </td>
                              <td className="px-4 py-2.5 text-slate-500">
                                {row.due_date ? formatDate(row.due_date) : 'Unscheduled'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
            )}
          </div>
        </>
      )}

      {Boolean(activeDrilldown) && (
        <DashboardDrilldownModal config={activeDrilldown} onClose={() => setDrilldown(null)} />
      )}

      {rejoinTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-sm w-full p-5 space-y-4 text-xs">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Set Rejoining Date</h3>
              <p className="text-slate-500 mt-0.5">{rejoinTarget.student_name}</p>
            </div>
            {hbActionError && (
              <div className="p-2 bg-rose-50 border border-rose-200 rounded text-rose-700">{hbActionError}</div>
            )}
            <form onSubmit={handleSetRejoinSubmit} className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Rejoining Reminder Date *</label>
                <input
                  type="date"
                  value={rejoinDateInput}
                  onChange={(e) => setRejoinDateInput(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={() => setRejoinTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="sap" size="sm" disabled={hbActionBusy}>
                  {hbActionBusy ? 'Saving...' : 'Save Date'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
      <WantsToRejoinModal
        open={isWantsToRejoinOpen}
        onClose={() => setIsWantsToRejoinOpen(false)}
        onChanged={() => {
          void reload();
        }}
      />
    </div>
  );
}
