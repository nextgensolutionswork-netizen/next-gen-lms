'use client';

import * as React from 'react';
import {
  Users,
  CheckCircle2,
  PauseCircle,
  XCircle,
  ArrowLeftRight,
  Flag,
  Briefcase,
  Trophy,
  Mic,
  Headphones,
  BookOpen,
  BarChart3,
  RefreshCw,
  Calendar,
  Clock,
  FolderOpen,
  AlertCircle,
  Hourglass,
  FileCheck,
  RotateCcw,
  CalendarCheck,
  Target,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface ConsultantDashboardPayload {
  success: boolean;
  filters: {
    institutes: Array<{ id: string; name: string }>;
    courses: Array<{ id: string; name: string }>;
  };
  totalStudents: number;
  statusCounts: Record<string, number>;
  studentStatusDistribution: Array<{
    status: string;
    count: number;
    percentage: number;
  }>;
  mockInterviewSummary: {
    rows: Array<{ label: string; today: number; week: number }>;
    passRateThisWeek: number;
    pendingConfirmation: number;
    pendingEvaluation: number;
    pendingReMock: number;
    upcomingMocks: number;
  };
  supportTicketSummary: {
    total: number;
    resolved: number;
    open: number;
    inProgress: number;
    overdue: number;
    resolvedPct: number;
    openPct: number;
    inProgressPct: number;
  };
  topicDistribution: Array<{ topic: string; count: number }>;
  consultantPerformance: {
    mocksConducted: number;
    mocksPassed: number;
    passPercentage: number;
    ticketsResolved: number;
    avgResolutionHours: number;
    studentsCompleted: number;
    studentsPlaced: number;
    followingTrainingPlanPct: number;
  };
}

const STATUS_COLORS: Record<string, string> = {
  Active: '#22c55e',
  Inactive: '#f59e0b',
  Removed: '#ef4444',
  Reassigned: '#8b5cf6',
  Completed: '#14b8a6',
  Placements: '#0ea5e9',
  Placed: '#16a34a',
};

function DonutChart({
  slices,
  centerValue,
  centerLabel,
  size = 152,
  strokeWidth = 24,
}: {
  slices: Array<{ label: string; value: number; color: string }>;
  centerValue: string | number;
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
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="text-xl font-bold text-slate-900 leading-none">{centerValue}</span>
        <span className="text-[11px] font-medium text-slate-500 mt-0.5">{centerLabel}</span>
      </div>
    </div>
  );
}

export function ConsultantDashboard() {
  const [courseId, setCourseId] = React.useState('All');
  const [trainingMode, setTrainingMode] = React.useState('All');
  const [dateRange, setDateRange] = React.useState('week');
  const [topicStatus, setTopicStatus] = React.useState('Active');

  const [data, setData] = React.useState<ConsultantDashboardPayload | null>(null);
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
          course_id: courseId,
          training_mode: trainingMode,
          date_range: dateRange,
          topic_status: topicStatus,
        });
        const res = await fetch(`/api/dashboard/consultant?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'Failed to load consultant dashboard.');
        }
        setData(json as ConsultantDashboardPayload);
      } catch (err: any) {
        setError(err?.message || 'Unable to load consultant dashboard metrics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [courseId, trainingMode, dateRange, topicStatus]
  );

  React.useEffect(() => {
    void loadData(false);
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

  const sc = data?.statusCounts || {};
  const topKpis = [
    {
      label: 'Total Students',
      value: data?.totalStudents ?? 0,
      icon: Users,
      bg: 'bg-blue-50/80 border-blue-200',
      iconColor: 'text-blue-600',
    },
    {
      label: 'Active',
      value: sc.Active ?? 0,
      icon: CheckCircle2,
      bg: 'bg-emerald-50/80 border-emerald-200',
      iconColor: 'text-emerald-600',
    },
    {
      label: 'Inactive',
      value: sc.Inactive ?? 0,
      icon: PauseCircle,
      bg: 'bg-amber-50/80 border-amber-200',
      iconColor: 'text-amber-600',
    },
    {
      label: 'Removed',
      value: sc.Removed ?? 0,
      icon: XCircle,
      bg: 'bg-rose-50/80 border-rose-200',
      iconColor: 'text-rose-600',
    },
    {
      label: 'Reassigned',
      value: sc.Reassigned ?? 0,
      icon: ArrowLeftRight,
      bg: 'bg-violet-50/80 border-violet-200',
      iconColor: 'text-violet-600',
    },
    {
      label: 'Completed',
      value: sc.Completed ?? 0,
      icon: Flag,
      bg: 'bg-teal-50/80 border-teal-200',
      iconColor: 'text-teal-600',
    },
    {
      label: 'Placements',
      value: sc.Placements ?? 0,
      icon: Briefcase,
      bg: 'bg-sky-50/80 border-sky-200',
      iconColor: 'text-sky-600',
    },
    {
      label: 'Placed',
      value: sc.Placed ?? 0,
      icon: Trophy,
      bg: 'bg-lime-50/80 border-lime-200',
      iconColor: 'text-green-600',
    },
  ];

  const statusSlices = (data?.studentStatusDistribution || []).map((item) => ({
    label: item.status,
    value: item.count,
    color: STATUS_COLORS[item.status] || '#64748b',
  }));

  const ticketSummary = data?.supportTicketSummary;
  const ticketSlices = [
    { label: 'Resolved', value: ticketSummary?.resolved ?? 0, color: '#22c55e' },
    { label: 'Open', value: ticketSummary?.open ?? 0, color: '#0ea5e9' },
    { label: 'In Progress', value: ticketSummary?.inProgress ?? 0, color: '#f59e0b' },
  ];

  const mockSummary = data?.mockInterviewSummary;
  const maxTopicCount = Math.max(
    1,
    ...(data?.topicDistribution || []).map((t) => t.count)
  );
  const perf = data?.consultantPerformance;

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Consultant Dashboard</h1>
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
              Module / Course
            </label>
            <select
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Modules</option>
              {(data?.filters.courses || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Training Mode
            </label>
            <select
              value={trainingMode}
              onChange={(e) => setTrainingMode(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Modes</option>
              <option value="Online">Online</option>
              <option value="Offline">Offline</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Date Range
            </label>
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="week">This Week (Mon - Sun)</option>
              <option value="month">This Month</option>
              <option value="today">Today</option>
              <option value="all">All Time</option>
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

      {/* Top Student Status KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {topKpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className={`rounded-xl border px-3 py-2.5 flex items-center gap-2.5 shadow-2xs ${kpi.bg}`}
            >
              <Icon className={`h-5 w-5 shrink-0 ${kpi.iconColor}`} />
              <div className="min-w-0">
                {loading && !data ? (
                  <div className="h-5 w-8 bg-slate-200 rounded animate-pulse mb-0.5" />
                ) : (
                  <p className="text-lg font-bold text-slate-900 leading-tight">{kpi.value}</p>
                )}
                <p className="text-[11px] font-medium text-slate-600 truncate">{kpi.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Row 1: 1. Student Status Distribution | 2. Mock Interview Summary | 3. Support Ticket Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 1. Student Status Distribution */}
        <Card className="lg:col-span-4 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0A6ED1]" />
              <span>Student Status Distribution</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-44 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <DonutChart
                  slices={statusSlices}
                  centerValue={data?.totalStudents ?? 0}
                  centerLabel="Students"
                />
                <div className="flex-1 w-full space-y-1.5 text-xs">
                  {(data?.studentStatusDistribution || []).map((item) => (
                    <div key={item.status} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: STATUS_COLORS[item.status] || '#64748b' }}
                        />
                        <span className="text-slate-700 font-medium truncate">{item.status}</span>
                      </div>
                      <span className="text-slate-600 font-semibold whitespace-nowrap">
                        {item.count} ({item.percentage}%)
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 2. Mock Interview Summary */}
        <Card className="lg:col-span-4 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Mic className="h-4 w-4 text-[#0A6ED1]" />
              <span>Mock Interview Summary</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-44 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-7 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-[11px] font-semibold text-[#0A6ED1] border-b border-slate-100">
                        <th className="text-left pb-1.5">Metric</th>
                        <th className="text-center pb-1.5">Today</th>
                        <th className="text-center pb-1.5 bg-blue-50/70 rounded-t">This Week</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(mockSummary?.rows || []).map((row) => (
                        <tr key={row.label}>
                          <td className="py-1.5 text-slate-700 font-medium pr-2">{row.label}</td>
                          <td className="py-1.5 text-center font-bold text-slate-800">{row.today}</td>
                          <td className="py-1.5 text-center font-bold text-slate-900 bg-blue-50/50">
                            {row.week}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="sm:col-span-5 flex flex-col items-center gap-2.5">
                  <DonutChart
                    slices={[
                      {
                        label: 'Pass',
                        value: mockSummary?.passRateThisWeek ?? 0,
                        color: '#22c55e',
                      },
                      {
                        label: 'Remaining',
                        value: Math.max(0, 100 - (mockSummary?.passRateThisWeek ?? 0)),
                        color: '#e2e8f0',
                      },
                    ]}
                    centerValue={`${mockSummary?.passRateThisWeek ?? 0}%`}
                    centerLabel="Pass Rate"
                    size={96}
                    strokeWidth={12}
                  />
                  <div className="w-full space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200">
                      <span className="flex items-center gap-1 text-slate-600">
                        <Hourglass className="h-3 w-3 text-slate-500" />
                        Open Slots
                      </span>
                      <span className="font-bold text-slate-900">
                        {mockSummary?.pendingConfirmation ?? 0}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200">
                      <span className="flex items-center gap-1 text-slate-600">
                        <FileCheck className="h-3 w-3 text-blue-600" />
                        Pending Eval
                      </span>
                      <span className="font-bold text-slate-900">
                        {mockSummary?.pendingEvaluation ?? 0}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200">
                      <span className="flex items-center gap-1 text-slate-600">
                        <RotateCcw className="h-3 w-3 text-amber-600" />
                        Re-Mock
                      </span>
                      <span className="font-bold text-slate-900">
                        {mockSummary?.pendingReMock ?? 0}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1 rounded bg-slate-50 border border-slate-200">
                      <span className="flex items-center gap-1 text-slate-600">
                        <CalendarCheck className="h-3 w-3 text-emerald-600" />
                        Upcoming
                      </span>
                      <span className="font-bold text-slate-900">
                        {mockSummary?.upcomingMocks ?? 0}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* 3. Support Ticket Summary */}
        <Card className="lg:col-span-4 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Headphones className="h-4 w-4 text-[#0A6ED1]" />
              <span>Support Ticket Summary</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            {loading && !data ? (
              <div className="h-44 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <>
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  <DonutChart
                    slices={ticketSlices}
                    centerValue={ticketSummary?.total ?? 0}
                    centerLabel="Tickets"
                    size={132}
                    strokeWidth={22}
                  />
                  <div className="flex-1 w-full space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-700 font-medium">
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                        Resolved
                      </span>
                      <span className="font-semibold text-slate-700">
                        {ticketSummary?.resolved ?? 0} ({ticketSummary?.resolvedPct ?? 0}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-700 font-medium">
                        <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
                        Open
                      </span>
                      <span className="font-semibold text-slate-700">
                        {ticketSummary?.open ?? 0} ({ticketSummary?.openPct ?? 0}%)
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-700 font-medium">
                        <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                        In Progress
                      </span>
                      <span className="font-semibold text-slate-700">
                        {ticketSummary?.inProgress ?? 0} ({ticketSummary?.inProgressPct ?? 0}%)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-1.5 text-center">
                  <div className="p-2 rounded-lg bg-blue-50 border border-blue-200">
                    <p className="text-sm font-bold text-slate-900">{ticketSummary?.total ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600">Raised</p>
                  </div>
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                    <p className="text-sm font-bold text-slate-900">{ticketSummary?.resolved ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600">Resolved</p>
                  </div>
                  <div className="p-2 rounded-lg bg-sky-50 border border-sky-200">
                    <FolderOpen className="h-3 w-3 text-sky-600 mx-auto mb-0.5" />
                    <p className="text-sm font-bold text-slate-900 leading-none">{ticketSummary?.open ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">Open</p>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
                    <Clock className="h-3 w-3 text-amber-600 mx-auto mb-0.5" />
                    <p className="text-sm font-bold text-slate-900 leading-none">{ticketSummary?.inProgress ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">In Prog</p>
                  </div>
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                    <AlertCircle className="h-3 w-3 text-rose-600 mx-auto mb-0.5" />
                    <p className="text-sm font-bold text-slate-900 leading-none">{ticketSummary?.overdue ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">Overdue</p>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Row 2: 4. Current Topic-wise Student Distribution | 5. Consultant Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 4. Current Topic-wise Student Distribution */}
        <Card className="lg:col-span-6 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#0A6ED1]" />
              <span>Current Topic-wise Student Distribution</span>
            </CardTitle>
            <select
              value={topicStatus}
              onChange={(e) => setTopicStatus(e.target.value)}
              className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700"
            >
              <option value="Active">Status : Active</option>
              <option value="All">Status : All</option>
            </select>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
            ) : (data?.topicDistribution || []).length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No topic distribution data available for the selected filter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {(data?.topicDistribution || []).map((row) => {
                  const pct = Math.max(6, Math.round((row.count / maxTopicCount) * 100));
                  return (
                    <div key={row.topic} className="flex items-center gap-3 text-xs">
                      <span
                        className="w-32 sm:w-40 shrink-0 text-slate-700 font-medium truncate text-left"
                        title={row.topic}
                      >
                        {row.topic}
                      </span>
                      <div className="flex-1 h-5 bg-slate-100 rounded-md overflow-hidden flex items-center">
                        <div
                          className="h-full rounded-md bg-gradient-to-r from-[#0A6ED1] to-sky-400 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-8 shrink-0 font-bold text-slate-800 text-right">
                        {row.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* 5. Consultant Performance (This Month) */}
        <Card className="lg:col-span-6 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-[#0A6ED1]" />
              <span>Consultant Performance</span>
              <span className="text-xs font-normal text-slate-500">(This Month)</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3">
            {loading && !data ? (
              <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-blue-50/80 border border-blue-200 flex items-center gap-3">
                    <Mic className="h-6 w-6 text-[#0A6ED1] shrink-0" />
                    <div>
                      <p className="text-xl font-bold text-slate-900 leading-tight">
                        {perf?.mocksConducted ?? 0}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Mocks Conducted</p>
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center gap-3">
                    <Trophy className="h-6 w-6 text-emerald-600 shrink-0" />
                    <div>
                      <p className="text-xl font-bold text-slate-900 leading-tight">
                        {perf?.mocksPassed ?? 0}
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Mocks Passed</p>
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-cyan-50/80 border border-cyan-200 flex items-center gap-3">
                    <Target className="h-6 w-6 text-teal-600 shrink-0" />
                    <div>
                      <p className="text-xl font-bold text-slate-900 leading-tight">
                        {perf?.passPercentage ?? 0}%
                      </p>
                      <p className="text-[11px] font-medium text-slate-600">Pass Percentage</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 text-center">
                    <p className="text-lg font-bold text-slate-900">{perf?.ticketsResolved ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">Tickets Resolved</p>
                  </div>
                  <div className="p-3 rounded-xl bg-violet-50/70 border border-violet-200 text-center">
                    <p className="text-lg font-bold text-slate-900">
                      {perf?.avgResolutionHours ?? 0} Hrs
                    </p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">
                      Avg. Resolution Time
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-center">
                    <p className="text-lg font-bold text-slate-900">
                      {perf?.studentsCompleted ?? 0}
                    </p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">
                      Students Completed
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-lime-50/70 border border-lime-200 text-center">
                    <p className="text-lg font-bold text-slate-900">{perf?.studentsPlaced ?? 0}</p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">Students Placed</p>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-center col-span-2 sm:col-span-1">
                    <p className="text-lg font-bold text-slate-900">
                      {perf?.followingTrainingPlanPct ?? 0}%
                    </p>
                    <p className="text-[10px] font-medium text-slate-600 mt-0.5">
                      Following Training Plan
                    </p>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
