'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Clock,
  Users,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  Download,
  Calendar,
  Ticket,
  FileCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import {
  AppStatCard,
  AppFilterBar,
  AppSelect,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { TimesheetStatusBadge } from '@/components/timesheets/timesheet-status-badge';
import {
  TIMESHEET_ACTIVITY_CATEGORIES,
  buildCsvString,
  formatDurationCompact,
  formatDurationHoursMinutes,
  formatIstTimeDisplay,
  getActivityTypeLabel,
} from '@/lib/utils/timesheet-utils';
import type { ConsultantTimesheetEntry } from '@/types';

export function ManagementConsultantPerformance() {
  const [preset, setPreset] = React.useState('this_month');
  const [customFrom, setCustomFrom] = React.useState('');
  const [customTo, setCustomTo] = React.useState('');
  const [consultantFilter, setConsultantFilter] = React.useState('All');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [studentFilter, setStudentFilter] = React.useState('All');
  const [activityFilter, setActivityFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [consultantsList, setConsultantsList] = React.useState<Array<{ id: string; full_name: string }>>([]);
  const [coursesList, setCoursesList] = React.useState<Array<{ id: string; course_name: string }>>([]);
  const [studentsList, setStudentsList] = React.useState<Array<{ id: string; full_name: string }>>([]);

  const [data, setData] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [activeReportTab, setActiveReportTab] = React.useState<
    'consultant' | 'activity' | 'student' | 'ticket' | 'approval' | 'missing'
  >('consultant');
  const [drilldownTitle, setDrilldownTitle] = React.useState<string | null>(null);
  const [drilldownEntries, setDrilldownEntries] = React.useState<ConsultantTimesheetEntry[]>([]);

  React.useEffect(() => {
    fetch('/api/consultant/timesheets/lookups', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) {
          if (Array.isArray(d.consultants)) setConsultantsList(d.consultants);
          if (Array.isArray(d.courses)) setCoursesList(d.courses);
          if (Array.isArray(d.students)) setStudentsList(d.students);
        }
      })
      .catch(() => {});
  }, []);

  const loadAnalytics = React.useCallback(async () => {
    if (preset === 'custom' && (!customFrom || !customTo)) return;
    setLoading(true);
    try {
      const sp = new URLSearchParams({ preset });
      if (preset === 'custom') {
        sp.set('from', customFrom);
        sp.set('to', customTo);
      }
      if (consultantFilter !== 'All') sp.set('consultant_id', consultantFilter);
      if (courseFilter !== 'All') sp.set('course_id', courseFilter);
      if (studentFilter !== 'All') sp.set('student_id', studentFilter);
      if (activityFilter !== 'All') sp.set('activity_type', activityFilter);
      if (statusFilter !== 'All') sp.set('status', statusFilter);

      const res = await fetch(`/api/consultant/timesheets/analytics?${sp.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.ok && json.success) setData(json);
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }, [preset, customFrom, customTo, consultantFilter, courseFilter, studentFilter, activityFilter, statusFilter]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAnalytics();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAnalytics]);

  const handleExportCsv = () => {
    if (!data?.entries) return;
    const headers = [
      'Date',
      'Consultant',
      'Student',
      'Course',
      'Activity',
      'Ticket',
      'Duration',
      'Status',
    ];
    const rows = (data.entries as ConsultantTimesheetEntry[]).map((e) => [
      e.activity_date,
      e.consultant_name,
      e.student_name || 'Internal',
      e.course_name || '—',
      getActivityTypeLabel(e.activity_type),
      e.ticket_number || '—',
      formatDurationHoursMinutes(e.duration_minutes),
      e.status,
    ]);
    const csv = buildCsvString(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `management-consultant-timesheets-${preset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openDrilldown = (title: string, filterFn: (e: ConsultantTimesheetEntry) => boolean) => {
    const matched = ((data?.entries || []) as ConsultantTimesheetEntry[]).filter(filterFn);
    setDrilldownTitle(title);
    setDrilldownEntries(matched);
  };

  const cards = data?.cards || {};
  const maxTrendMinutes = Math.max(
    1,
    ...((data?.charts?.dailyTrend || []).map((d: any) => d.total) as number[])
  );
  const maxConsultantMinutes = Math.max(
    1,
    ...((data?.charts?.consultantComparison || []).map((c: any) => c.minutes) as number[])
  );
  const totalStatusMinutes = Math.max(
    1,
    (data?.statusTotals?.savedMinutes || 0) +
      (data?.statusTotals?.submittedMinutes || 0) +
      (data?.statusTotals?.approvedMinutes || 0)
  );

  return (
    <section className="space-y-5 pt-4 border-t border-slate-200">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900 uppercase">
            CONSULTANT PERFORMANCE
          </h2>
          <p className="text-xs text-slate-500">
            Authoritative consultant productivity, activity utilization, and timesheet approvals.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/consultant/team-timesheets">
            <Button size="sm" className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white">
              <FileCheck className="h-3.5 w-3.5 mr-1.5" />
              Review Team Timesheets ({cards.pendingTimesheetApprovals ?? 0})
            </Button>
          </Link>
          <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={!data}>
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Filters */}
      <AppFilterBar>
        <AppSelect
          value={preset}
          onChange={(e) => setPreset(e.target.value)}
          aria-label="Date preset"
        >
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="this_week">This Week</option>
          <option value="last_week">Last Week</option>
          <option value="this_month">This Month</option>
          <option value="last_month">Last Month</option>
          <option value="custom">Custom Date Range</option>
        </AppSelect>
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs"
            />
          </div>
        )}
        <AppSelect
          value={consultantFilter}
          onChange={(e) => setConsultantFilter(e.target.value)}
          aria-label="Consultant filter"
        >
          <option value="All">All Consultants</option>
          {consultantsList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={courseFilter}
          onChange={(e) => setCourseFilter(e.target.value)}
          aria-label="Course filter"
        >
          <option value="All">All Courses</option>
          {coursesList.map((c) => (
            <option key={c.id} value={c.id}>
              {c.course_name}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={studentFilter}
          onChange={(e) => setStudentFilter(e.target.value)}
          aria-label="Student filter"
        >
          <option value="All">All Students</option>
          {studentsList.map((s) => (
            <option key={s.id} value={s.id}>
              {s.full_name}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={activityFilter}
          onChange={(e) => setActivityFilter(e.target.value)}
          aria-label="Activity type filter"
        >
          <option value="All">All Activity Types</option>
          {TIMESHEET_ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.type} value={c.type}>
              {c.label}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Submission status filter"
        >
          <option value="All">All Statuses</option>
          <option value="SAVED">Saved</option>
          <option value="SUBMITTED">Submitted</option>
          <option value="APPROVED">Approved</option>
          <option value="RETURNED">Returned</option>
        </AppSelect>
      </AppFilterBar>

      {/* 8 Management KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <AppStatCard
          label="Total Consultant Hours Today"
          value={formatDurationHoursMinutes(cards.totalHoursTodayMinutes)}
          accent="sap"
          icon={Clock}
        />
        <AppStatCard
          label="Total Consultant Hours This Week"
          value={formatDurationHoursMinutes(cards.totalHoursWeekMinutes)}
          accent="blue"
          icon={Calendar}
        />
        <AppStatCard
          label="Total Consultant Hours This Month"
          value={formatDurationHoursMinutes(cards.totalHoursMonthMinutes)}
          accent="indigo"
          icon={BarChart3}
        />
        <AppStatCard
          label="Active Consultants"
          value={cards.activeConsultants ?? 0}
          accent="emerald"
          icon={Users}
        />
        <AppStatCard
          label="Activities Completed"
          value={cards.activitiesCompleted ?? 0}
          accent="sap"
          icon={CheckCircle2}
        />
        <AppStatCard
          label="Students Supported"
          value={cards.studentsSupported ?? 0}
          accent="blue"
          icon={Users}
        />
        <AppStatCard
          label="Pending Timesheet Approvals"
          value={cards.pendingTimesheetApprovals ?? 0}
          accent="amber"
          icon={FileCheck}
        />
        <AppStatCard
          label="Consultants Missing Timesheets"
          value={cards.consultantsMissingTimesheets ?? 0}
          accent="rose"
          icon={AlertTriangle}
        />
      </div>

      {/* Visual Charts (Trend, Activity Distribution, Consultant Comparison, Status Breakdown) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="border-slate-200 bg-white">
          <CardHeader className="border-b border-slate-100 py-3">
            <CardTitle className="text-sm font-bold text-slate-900">
              Daily Hours Trend
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-2">
            {(data?.charts?.dailyTrend || []).length === 0 ? (
              <p className="text-xs text-slate-400">No trend data for selected filter.</p>
            ) : (
              (data.charts.dailyTrend as any[]).slice(-10).map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() =>
                    openDrilldown(`Entries on ${d.date}`, (e) => e.activity_date === d.date)
                  }
                  className="w-full text-left group"
                >
                  <div className="flex justify-between text-[11px] text-slate-600 mb-0.5">
                    <span>{d.date}</span>
                    <span className="font-semibold group-hover:text-[#0A6ED1]">
                      {formatDurationCompact(d.total)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#0A6ED1] rounded-full"
                      style={{ width: `${Math.round((d.total / maxTrendMinutes) * 100)}%` }}
                    />
                  </div>
                </button>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardHeader className="border-b border-slate-100 py-3">
            <CardTitle className="text-sm font-bold text-slate-900">
              Activity-wise Time Distribution
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-2">
            {(data?.charts?.activityDistribution || []).length === 0 ? (
              <p className="text-xs text-slate-400">No activity data.</p>
            ) : (
              (data.charts.activityDistribution as any[]).map((a) => (
                <button
                  key={a.activity_type}
                  type="button"
                  onClick={() =>
                    openDrilldown(
                      `${a.label} Entries`,
                      (e) => e.activity_type === a.activity_type
                    )
                  }
                  className="w-full text-left flex items-center justify-between text-xs py-1 hover:bg-slate-50 rounded px-1"
                >
                  <span className="text-slate-700 font-medium">{a.label}</span>
                  <span className="font-semibold text-slate-900">
                    {formatDurationCompact(a.total_minutes)} ({a.entry_count})
                  </span>
                </button>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardHeader className="border-b border-slate-100 py-3">
            <CardTitle className="text-sm font-bold text-slate-900">
              Saved vs Submitted vs Approved & Consultant Comparison
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3">
            <div className="space-y-1.5">
              {(data?.charts?.statusComparison || []).map((s: any) => (
                <div key={s.status} className="text-xs">
                  <div className="flex justify-between mb-0.5">
                    <span className="text-slate-600">{s.status}</span>
                    <span className="font-semibold">{formatDurationCompact(s.minutes)}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        s.status === 'Approved'
                          ? 'bg-emerald-500'
                          : s.status === 'Submitted'
                          ? 'bg-amber-500'
                          : 'bg-[#0A6ED1]'
                      }`}
                      style={{ width: `${Math.round((s.minutes / totalStatusMinutes) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              {(data?.charts?.consultantComparison || []).slice(0, 5).map((c: any) => (
                <div key={c.consultant_name} className="text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-700 truncate">{c.consultant_name}</span>
                    <span className="font-semibold">{formatDurationCompact(c.minutes)}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 rounded-full"
                      style={{ width: `${Math.round((c.minutes / maxConsultantMinutes) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 5 Management Report Tables */}
      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-2.5 flex flex-wrap gap-2 bg-slate-50/70">
          {[
            { id: 'consultant', label: 'Consultant-wise Hours' },
            { id: 'activity', label: 'Activity-wise Hours' },
            { id: 'student', label: 'Student-wise Support' },
            { id: 'ticket', label: 'Ticket-wise Hours' },
            { id: 'approval', label: 'Approval Report' },
            { id: 'missing', label: 'Missing Timesheets' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveReportTab(t.id as any)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                activeReportTab === t.id
                  ? 'bg-[#0A6ED1] text-white'
                  : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading consultant analytics...</div>
          ) : activeReportTab === 'consultant' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Consultant Name</th>
                  <th className="px-4 py-2.5">Today</th>
                  <th className="px-4 py-2.5">This Week</th>
                  <th className="px-4 py-2.5">This Month</th>
                  <th className="px-4 py-2.5">Activities</th>
                  <th className="px-4 py-2.5">Students</th>
                  <th className="px-4 py-2.5">Approval Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.consultantWise || []).map((r: any) => (
                  <tr key={r.consultant_user_id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{r.consultant_name}</td>
                    <td className="px-4 py-2.5">{formatDurationCompact(r.today_minutes)}</td>
                    <td className="px-4 py-2.5">{formatDurationCompact(r.week_minutes)}</td>
                    <td className="px-4 py-2.5 font-semibold">{formatDurationCompact(r.month_minutes)}</td>
                    <td className="px-4 py-2.5">{r.activities_count}</td>
                    <td className="px-4 py-2.5">{r.students_supported}</td>
                    <td className="px-4 py-2.5">
                      {r.approval_status === 'NONE' ? (
                        <span className="text-slate-400">No Submission</span>
                      ) : (
                        <TimesheetStatusBadge status={r.approval_status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeReportTab === 'activity' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Activity</th>
                  <th className="px-4 py-2.5">Total Duration</th>
                  <th className="px-4 py-2.5">Number of Entries</th>
                  <th className="px-4 py-2.5">Consultants Involved</th>
                  <th className="px-4 py-2.5">Students Supported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.activityWise || []).map((r: any) => (
                  <tr key={r.activity_type} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{r.label}</td>
                    <td className="px-4 py-2.5 font-semibold">{formatDurationHoursMinutes(r.total_minutes)}</td>
                    <td className="px-4 py-2.5">{r.entry_count}</td>
                    <td className="px-4 py-2.5">{r.consultant_count}</td>
                    <td className="px-4 py-2.5">{r.student_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeReportTab === 'student' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Student</th>
                  <th className="px-4 py-2.5">Course</th>
                  <th className="px-4 py-2.5">Consultant</th>
                  <th className="px-4 py-2.5">Activity</th>
                  <th className="px-4 py-2.5">Ticket</th>
                  <th className="px-4 py-2.5">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.studentWise || []).map((r: any) => (
                  <tr key={r.entry_id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{r.student_name}</td>
                    <td className="px-4 py-2.5">{r.course_name}</td>
                    <td className="px-4 py-2.5">{r.consultant_name}</td>
                    <td className="px-4 py-2.5">{r.activity_label}</td>
                    <td className="px-4 py-2.5">{r.ticket_number}</td>
                    <td className="px-4 py-2.5 font-semibold">{formatDurationCompact(r.duration_minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeReportTab === 'ticket' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Ticket ID</th>
                  <th className="px-4 py-2.5">Student</th>
                  <th className="px-4 py-2.5">Consultant</th>
                  <th className="px-4 py-2.5">Issue Category</th>
                  <th className="px-4 py-2.5">Time Spent</th>
                  <th className="px-4 py-2.5">Ticket Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.ticketWise || []).map((r: any) => (
                  <tr key={r.ticket_id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-2.5 font-semibold text-[#0A6ED1]">{r.ticket_number}</td>
                    <td className="px-4 py-2.5">{r.student_name}</td>
                    <td className="px-4 py-2.5">{r.consultant_name}</td>
                    <td className="px-4 py-2.5">{r.issue_category}</td>
                    <td className="px-4 py-2.5 font-semibold">{formatDurationHoursMinutes(r.time_spent_minutes)}</td>
                    <td className="px-4 py-2.5">{r.ticket_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : activeReportTab === 'approval' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Consultant</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Total Hours</th>
                  <th className="px-4 py-2.5">Submitted At</th>
                  <th className="px-4 py-2.5">Approval Status</th>
                  <th className="px-4 py-2.5">Approver</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.approvalReport || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-4 text-center text-slate-400">
                      No timesheet submissions recorded yet.
                    </td>
                  </tr>
                ) : (
                  (data?.reports?.approvalReport || []).map((a: any) => (
                    <tr key={a.id} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{a.consultant_name}</td>
                      <td className="px-4 py-2.5">{a.reporting_date}</td>
                      <td className="px-4 py-2.5 font-semibold">{formatDurationHoursMinutes(a.total_minutes)}</td>
                      <td className="px-4 py-2.5">{formatIstTimeDisplay(a.submitted_at)}</td>
                      <td className="px-4 py-2.5">
                        <TimesheetStatusBadge status={a.status} />
                      </td>
                      <td className="px-4 py-2.5">{a.reviewed_by_name || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-2.5">Consultant Name</th>
                  <th className="px-4 py-2.5">Missing Working Dates</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(data?.reports?.missingTimesheets || []).length === 0 ? (
                  <tr>
                    <td colSpan={2} className="px-4 py-4 text-center text-emerald-700 font-medium">
                      All active consultants have logged timesheets for expected working days.
                    </td>
                  </tr>
                ) : (
                  (data?.reports?.missingTimesheets || []).map((m: any) => (
                    <tr key={m.consultant_user_id} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{m.consultant_name}</td>
                      <td className="px-4 py-2.5 text-rose-700">{m.missing_dates.join(', ')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Drill-down Modal */}
      {drilldownTitle && (
        <Modal
          isOpen={Boolean(drilldownTitle)}
          onClose={() => setDrilldownTitle(null)}
          title={drilldownTitle}
          className="max-w-4xl"
        >
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Consultant</th>
                  <th className="px-3 py-2">Student</th>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Duration</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {drilldownEntries.map((e) => (
                  <tr key={e.id}>
                    <td className="px-3 py-2">{e.activity_date}</td>
                    <td className="px-3 py-2">{e.consultant_name}</td>
                    <td className="px-3 py-2">{e.student_name || 'Internal'}</td>
                    <td className="px-3 py-2">
                      {formatIstTimeDisplay(e.start_time_ist)} – {formatIstTimeDisplay(e.end_time_ist)}
                    </td>
                    <td className="px-3 py-2 font-semibold">{formatDurationCompact(e.duration_minutes)}</td>
                    <td className="px-3 py-2">
                      <TimesheetStatusBadge status={e.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </section>
  );
}
