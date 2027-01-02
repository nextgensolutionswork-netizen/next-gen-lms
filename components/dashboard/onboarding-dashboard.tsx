'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  UserCheck,
  Clock,
  CheckCircle2,
  ListChecks,
  Server,
  Calendar,
  RefreshCw,
  ArrowRight,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/utils/formatters';

interface OnboardingDashboardPayload {
  success: boolean;
  filters: {
    courses: Array<{ id: string; course_name: string }>;
  };
  kpis: {
    totalCases: number;
    pendingCases: number;
    inProgressCases: number;
    completedCases: number;
    personalTrainingCount: number;
    normalTrainingCount: number;
    activeSapAllocations: number;
    pendingSapAllocations: number;
    expiringSoonSapCount: number;
    pendingExternalServers: number;
  };
  statusDistribution: Array<{
    status: string;
    count: number;
    percentage: number;
  }>;
  checklistProgress: Array<{
    key: string;
    label: string;
    completedCount: number;
    totalCount: number;
    percentage: number;
  }>;
  externalServersSummary: {
    total: number;
    pendingFinance: number;
    active: number;
    rejected: number;
  };
  pendingQueue: Array<{
    id: string;
    student_name: string;
    course_name: string;
    training_type: string;
    status: string;
    completedSteps: number;
    totalSteps: number;
    created_at: string;
  }>;
  revokedChecklistCount?: number;
  revokedChecklistCases?: Array<{
    id: string;
    student_id: string;
    student_name: string;
    admission_number: string;
    course_name: string;
    revoked_at: string;
    planned_rejoin_date?: string | null;
    note?: string | null;
  }>;
}

const STATUS_COLORS: Record<string, string> = {
  Pending: '#f59e0b',
  'In Progress': '#0A6ED1',
  Completed: '#22c55e',
};

function DonutChart({
  slices,
  centerValue,
  centerLabel,
  size = 148,
  strokeWidth = 22,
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

export function OnboardingDashboard() {
  const [period, setPeriod] = React.useState('all');
  const [courseId, setCourseId] = React.useState('All');
  const [trainingType, setTrainingType] = React.useState('All');

  const [data, setData] = React.useState<OnboardingDashboardPayload | null>(null);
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
          course_id: courseId,
          training_type: trainingType,
        });
        const res = await fetch(`/api/dashboard/onboarding?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'Failed to load onboarding dashboard.');
        }
        setData(json as OnboardingDashboardPayload);
      } catch (err: any) {
        setError(err?.message || 'Unable to load onboarding dashboard metrics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [period, courseId, trainingType]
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

  const k = data?.kpis;
  const statusSlices = (data?.statusDistribution || []).map((s) => ({
    label: s.status,
    value: s.count,
    color: STATUS_COLORS[s.status] || '#64748b',
  }));

  const kpiCards = [
    {
      label: 'Total Cases',
      value: k?.totalCases ?? 0,
      sub: `${k?.personalTrainingCount ?? 0} Personal · ${k?.normalTrainingCount ?? 0} Normal`,
      icon: Users,
      bg: 'bg-blue-50/80 border-blue-200',
      iconColor: 'text-[#0A6ED1]',
      href: '/onboarding',
    },
    {
      label: 'Pending',
      value: k?.pendingCases ?? 0,
      sub: 'Awaiting onboarding start',
      icon: Clock,
      bg: 'bg-amber-50/80 border-amber-200',
      iconColor: 'text-amber-600',
      href: '/onboarding',
    },
    {
      label: 'In Progress',
      value: k?.inProgressCases ?? 0,
      sub: 'Checklist partially completed',
      icon: ListChecks,
      bg: 'bg-sky-50/80 border-sky-200',
      iconColor: 'text-sky-600',
      href: '/onboarding',
    },
    {
      label: 'Completed',
      value: k?.completedCases ?? 0,
      sub: 'All 7 checklist steps done',
      icon: CheckCircle2,
      bg: 'bg-emerald-50/80 border-emerald-200',
      iconColor: 'text-emerald-600',
      href: '/onboarding',
    },
    {
      label: 'Active SAP Servers',
      value: k?.activeSapAllocations ?? 0,
      sub: `${k?.expiringSoonSapCount ?? 0} expiring in 7 days`,
      icon: Server,
      bg: 'bg-violet-50/80 border-violet-200',
      iconColor: 'text-violet-600',
      href: '/academics/sap-allocations',
    },
    {
      label: 'External Server Queue',
      value: k?.pendingExternalServers ?? 0,
      sub: `${data?.externalServersSummary.total ?? 0} total standalone`,
      icon: AlertTriangle,
      bg: 'bg-teal-50/80 border-teal-200',
      iconColor: 'text-teal-600',
      href: '/academics/sap-servers',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-900">Onboarding Operations Dashboard</h1>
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
              <option value="all">All Time</option>
              <option value="month">This Month</option>
              <option value="week">This Week</option>
              <option value="today">Today</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Course / Module
            </label>
            <select
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Courses</option>
              {(data?.filters.courses || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
              Training Type
            </label>
            <select
              value={trainingType}
              onChange={(e) => setTrainingType(e.target.value)}
              disabled={loading}
              className="w-full h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 disabled:opacity-60"
            >
              <option value="All">All Types</option>
              <option value="Personal Training">Personal Training</option>
              <option value="Normal Training">Normal Training</option>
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
                  <div className="h-6 w-14 bg-slate-200 rounded animate-pulse my-1" />
                ) : (
                  <p className="text-xl font-bold text-slate-900 leading-tight">{kpi.value}</p>
                )}
                <p className="text-[11px] text-slate-500 mt-1 truncate">{kpi.sub}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Row 1: Onboarding Status Distribution + 7-Step Checklist Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-5 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-[#0A6ED1]" />
              <span>Onboarding Status Distribution</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <DonutChart
                  slices={statusSlices}
                  centerValue={k?.totalCases ?? 0}
                  centerLabel="Cases"
                />
                <div className="flex-1 w-full space-y-2.5 text-xs">
                  {(data?.statusDistribution || []).map((item) => (
                    <div key={item.status} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: STATUS_COLORS[item.status] || '#64748b' }}
                        />
                        <span className="text-slate-700 font-medium">{item.status}</span>
                      </div>
                      <span className="font-semibold text-slate-800">
                        {item.count} ({item.percentage}%)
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
              <ListChecks className="h-4 w-4 text-[#0A6ED1]" />
              <span>7-Step Checklist Completion</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            {loading && !data ? (
              <div className="h-48 bg-slate-100 rounded-lg animate-pulse" />
            ) : (
              <div className="space-y-2.5">
                {(data?.checklistProgress || []).map((item) => (
                  <div key={item.key} className="flex items-center gap-3 text-xs">
                    <span className="w-40 sm:w-48 shrink-0 text-slate-700 font-medium truncate">
                      {item.label}
                    </span>
                    <div className="flex-1 h-4 bg-slate-100 rounded-md overflow-hidden flex items-center">
                      <div
                        className="h-full rounded-md bg-gradient-to-r from-[#0A6ED1] to-sky-400 transition-all"
                        style={{ width: `${Math.max(item.percentage > 0 ? 4 : 0, item.percentage)}%` }}
                      />
                    </div>
                    <span className="w-20 shrink-0 font-bold text-slate-800 text-right">
                      {item.completedCount}/{item.totalCount} ({item.percentage}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Pending Onboarding Queue + SAP Lab Servers Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-600" />
              <span>Pending Onboarding Queue</span>
            </CardTitle>
            <Link
              href="/onboarding"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>Open Onboarding</span>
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
            ) : (data?.pendingQueue || []).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                All onboarding cases are completed!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Student</th>
                      <th className="py-2.5 px-4">Course / Type</th>
                      <th className="py-2.5 px-4">Checklist</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {(data?.pendingQueue || []).map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold text-slate-800">
                          {c.student_name}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <div>{c.course_name}</div>
                          <div className="text-[11px] text-slate-400">{c.training_type}</div>
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800">
                          {c.completedSteps} / {c.totalSteps}
                        </td>
                        <td className="py-2.5 px-4">
                          <Badge
                            variant={c.status === 'In Progress' ? 'info' : 'warning'}
                            className="text-[10px]"
                          >
                            {c.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-4 text-slate-500">{formatDate(c.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-4 border-slate-200">
          <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Server className="h-4 w-4 text-violet-600" />
              <span>SAP Lab Servers Overview</span>
            </CardTitle>
            <Link
              href="/academics/sap-servers"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>Open Servers</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-4 space-y-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-slate-600 font-medium">Active Student Allocations</span>
              <span className="text-base font-bold text-slate-900">
                {k?.activeSapAllocations ?? 0}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between">
              <span className="text-amber-800 font-medium">Pending Student Allocations</span>
              <span className="text-base font-bold text-amber-900">
                {k?.pendingSapAllocations ?? 0}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 flex items-center justify-between">
              <span className="text-rose-800 font-medium">Expiring in 7 Days</span>
              <span className="text-base font-bold text-rose-900">
                {k?.expiringSoonSapCount ?? 0}
              </span>
            </div>
            <div className="pt-2 border-t border-slate-100">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                External / Standalone Servers
              </p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
                  <p className="text-sm font-bold text-slate-900">
                    {data?.externalServersSummary.pendingFinance ?? 0}
                  </p>
                  <p className="text-[10px] text-slate-600">Pending Fin.</p>
                </div>
                <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                  <p className="text-sm font-bold text-slate-900">
                    {data?.externalServersSummary.active ?? 0}
                  </p>
                  <p className="text-[10px] text-slate-600">Active</p>
                </div>
                <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                  <p className="text-sm font-bold text-slate-900">
                    {data?.externalServersSummary.rejected ?? 0}
                  </p>
                  <p className="text-[10px] text-slate-600">Rejected</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Row 3: Revoked Access / Checklist Removal Queue */}
      <Card className="border-slate-200 border-l-4 border-l-rose-500">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            <span>Revoked Access — Pending Checklist Removal ({data?.revokedChecklistCount ?? 0})</span>
          </CardTitle>
          <Link
            href="/onboarding/checklist-removal"
            className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
          >
            <span>Open Checklist Removal</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {loading && !data ? (
            <div className="p-4 space-y-2">
              {[0, 1].map((i) => (
                <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : (data?.revokedChecklistCases || []).length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No revoked students pending checklist removal.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase">
                    <th className="px-4 py-2.5">Student</th>
                    <th className="px-4 py-2.5">Admission #</th>
                    <th className="px-4 py-2.5">Course</th>
                    <th className="px-4 py-2.5">Revoked Date</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {(data?.revokedChecklistCases || []).map((rc) => (
                    <tr key={rc.id} className="hover:bg-rose-50/30">
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        <Link href={`/students/${encodeURIComponent(rc.student_id)}`} className="text-[#0A6ED1] hover:underline">
                          {rc.student_name}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{rc.admission_number}</td>
                      <td className="px-4 py-2.5 text-slate-600 truncate max-w-[200px]">{rc.course_name}</td>
                      <td className="px-4 py-2.5 text-slate-500">{rc.revoked_at ? formatDate(rc.revoked_at) : '—'}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Link
                          href="/onboarding/checklist-removal"
                          className="inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-semibold border border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        >
                          Remove Checklist
                        </Link>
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
  );
}
