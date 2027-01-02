'use client';

import * as React from 'react';
import { BarChart3, CalendarDays, Download } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  AppPageContainer,
  AppPageHeader,
  AppStatCard,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import {
  buildCsvString,
  formatDurationCompact,
  formatDurationHoursMinutes,
} from '@/lib/utils/timesheet-utils';

export default function TimesheetReportsPage() {
  const toast = useToast();
  const [date, setDate] = React.useState(() => getKolkataTodayYmd());
  const [tab, setTab] = React.useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [reports, setReports] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  const loadReports = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/consultant/timesheets/reports?date=${encodeURIComponent(date)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (res.ok && json.success) setReports(json);
    } catch {
      toast.error('Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, [date, toast]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadReports();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadReports]);

  const handleExport = () => {
    if (!reports) return;
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (tab === 'daily') {
      headers = ['Activity', 'Entries', 'Duration'];
      rows = (reports.daily.activityBreakdown || []).map((a: any) => [
        a.label,
        a.entry_count,
        formatDurationHoursMinutes(a.total_minutes),
      ]);
    } else if (tab === 'weekly') {
      headers = ['Date', 'Entries', 'Logged Duration', 'Approved Duration'];
      rows = (reports.weekly.dailyBreakdown || []).map((d: any) => [
        d.date,
        d.entries,
        formatDurationHoursMinutes(d.finalizedMinutes),
        formatDurationHoursMinutes(d.approvedMinutes),
      ]);
    } else {
      headers = ['Student', 'Entries', 'Support Duration'];
      rows = (reports.monthly.studentSupport || []).map((s: any) => [
        s.student_name,
        s.entries,
        formatDurationHoursMinutes(s.minutes),
      ]);
    }

    const csv = buildCsvString(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `timesheet-${tab}-report-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Daily / Weekly / Monthly Reports"
        description="Authoritative single-source timesheet summaries in Asia/Kolkata timezone."
        icon={BarChart3}
        actions={
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
            />
            <Button variant="outline" size="sm" onClick={handleExport} disabled={!reports}>
              <Download className="h-3.5 w-3.5 mr-1.5" />
              Export CSV
            </Button>
          </div>
        }
      />

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        {(['daily', 'weekly', 'monthly'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-4 py-2 rounded-lg text-xs font-semibold capitalize transition-colors ${
              tab === t
                ? 'bg-[#0A6ED1] text-white shadow-sm'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t} Report
          </button>
        ))}
      </div>

      {loading || !reports ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading report data...</div>
      ) : tab === 'daily' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <AppStatCard
              label="Total Logged Hours"
              value={formatDurationHoursMinutes(reports.daily.finalizedMinutes)}
              accent="sap"
            />
            <AppStatCard
              label="Saved Hours"
              value={formatDurationHoursMinutes(reports.daily.savedMinutes)}
              accent="blue"
            />
            <AppStatCard
              label="Submitted Hours"
              value={formatDurationHoursMinutes(reports.daily.submittedMinutes)}
              accent="amber"
            />
            <AppStatCard
              label="Approved Hours"
              value={formatDurationHoursMinutes(reports.daily.approvedMinutes)}
              accent="emerald"
            />
            <AppStatCard
              label="Students Supported"
              value={reports.daily.studentsSupported}
              sublabel={`${reports.daily.finalizedCount} activities`}
              accent="indigo"
            />
          </div>

          <Card className="border-slate-200 bg-white">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">
                Time per Activity ({reports.daily.date})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Activity</th>
                    <th className="px-4 py-3">Entries</th>
                    <th className="px-4 py-3">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(reports.daily.activityBreakdown || []).map((a: any) => (
                    <tr key={a.activity_type}>
                      <td className="px-4 py-3 font-medium">{a.label}</td>
                      <td className="px-4 py-3">{a.entry_count}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatDurationHoursMinutes(a.total_minutes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : tab === 'weekly' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <AppStatCard
              label="Total Weekly Hours (Mon–Sun)"
              value={formatDurationHoursMinutes(reports.weekly.finalizedMinutes)}
              sublabel={`${reports.weekly.from} to ${reports.weekly.to}`}
              accent="sap"
              icon={CalendarDays}
            />
            <AppStatCard
              label="Days with Entries"
              value={`${reports.weekly.daysWithEntries} / 7`}
              accent="blue"
            />
            <AppStatCard
              label="Students Supported"
              value={reports.weekly.studentsSupported}
              accent="emerald"
            />
            <AppStatCard
              label="Pending Approval Hours"
              value={formatDurationHoursMinutes(reports.weekly.pendingApprovalMinutes)}
              accent="amber"
            />
          </div>

          <Card className="border-slate-200 bg-white">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">Daily Breakdown (Monday – Sunday)</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Entries</th>
                    <th className="px-4 py-3">Total Logged</th>
                    <th className="px-4 py-3">Approved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(reports.weekly.dailyBreakdown || []).map((d: any) => (
                    <tr key={d.date}>
                      <td className="px-4 py-3 font-medium">{d.date}</td>
                      <td className="px-4 py-3">{d.entries}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatDurationCompact(d.finalizedMinutes)}
                      </td>
                      <td className="px-4 py-3 text-emerald-700 font-semibold">
                        {formatDurationCompact(d.approvedMinutes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <AppStatCard
              label="Total Monthly Hours"
              value={formatDurationHoursMinutes(reports.monthly.finalizedMinutes)}
              sublabel={`${reports.monthly.from} to ${reports.monthly.to}`}
              accent="sap"
            />
            <AppStatCard
              label="Approved Hours"
              value={formatDurationHoursMinutes(reports.monthly.approvedMinutes)}
              accent="emerald"
            />
            <AppStatCard
              label="Pending Hours"
              value={formatDurationHoursMinutes(reports.monthly.pendingApprovalMinutes)}
              accent="amber"
            />
            <AppStatCard
              label="Ticket-Related Hours"
              value={formatDurationHoursMinutes(reports.monthly.ticketRelatedMinutes)}
              accent="indigo"
            />
          </div>

          <Card className="border-slate-200 bg-white">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">Student Support Hours</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Activities</th>
                    <th className="px-4 py-3">Support Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(reports.monthly.studentSupport || []).map((s: any) => (
                    <tr key={s.student_id}>
                      <td className="px-4 py-3 font-medium">{s.student_name}</td>
                      <td className="px-4 py-3">{s.entries}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatDurationHoursMinutes(s.minutes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </AppPageContainer>
  );
}
