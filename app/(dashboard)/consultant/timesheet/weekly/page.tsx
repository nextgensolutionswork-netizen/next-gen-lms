'use client';

import * as React from 'react';
import Link from 'next/link';
import { CalendarDays, Download, ArrowLeft } from 'lucide-react';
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
import { buildCsvString, formatDurationHhMm } from '@/lib/utils/timesheet-utils';

export default function WeeklyTimesheetSummaryPage() {
  const toast = useToast();
  const [date, setDate] = React.useState(() => getKolkataTodayYmd());
  const [weekly, setWeekly] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  const loadWeekly = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/consultant/timesheets/reports?date=${encodeURIComponent(date)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (res.ok && json.success) setWeekly(json.weekly);
    } catch {
      toast.error('Failed to load weekly summary.');
    } finally {
      setLoading(false);
    }
  }, [date, toast]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadWeekly();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadWeekly]);

  const handleExport = () => {
    if (!weekly) return;
    const csv = buildCsvString(
      ['Date', 'Activities', 'Students', 'Logged Hours', 'Submitted Hours', 'Approved Hours'],
      (weekly.dailyBreakdown || []).map((d: any) => [
        d.date,
        d.entries,
        d.studentsSupported ?? 0,
        formatDurationHhMm(d.finalizedMinutes),
        formatDurationHhMm(d.submittedMinutes ?? 0),
        formatDurationHhMm(d.approvedMinutes),
      ])
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `weekly-timesheet-${weekly.from}-to-${weekly.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const maxMinutes = Math.max(
    1,
    ...((weekly?.dailyBreakdown || []).map((d: any) => d.finalizedMinutes) as number[])
  );

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Weekly Summary"
        description="Monday through Sunday consultant time utilization and approval breakdown."
        icon={CalendarDays}
        actions={
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
              aria-label="Select date in reporting week"
            />
            <Button variant="outline" size="sm" onClick={handleExport} disabled={!weekly}>
              <Download className="h-3.5 w-3.5 mr-1.5" />
              Export CSV
            </Button>
            <Link href="/consultant/timesheet">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
                My Timesheet
              </Button>
            </Link>
          </div>
        }
      />

      {loading || !weekly ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading weekly summary...</div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <AppStatCard
              label="Weekly Target"
              value={
                weekly.targetMinutes !== null && weekly.targetMinutes !== undefined
                  ? `${formatDurationHhMm(weekly.targetMinutes)} hrs`
                  : 'Not Configured'
              }
              sublabel={`${weekly.from} to ${weekly.to}`}
              accent="blue"
            />
            <AppStatCard
              label="Weekly Logged Hours"
              value={`${formatDurationHhMm(weekly.finalizedMinutes)} hrs`}
              sublabel={`${weekly.daysWithEntries} / 7 days • ${weekly.studentsSupported} students`}
              accent="sap"
            />
            <AppStatCard
              label="Weekly Remaining"
              value={
                weekly.remainingMinutes !== null && weekly.remainingMinutes !== undefined
                  ? `${formatDurationHhMm(weekly.remainingMinutes)} hrs`
                  : '—'
              }
              sublabel={
                weekly.utilizationPct !== null && weekly.utilizationPct !== undefined
                  ? `Utilization: ${weekly.utilizationPct.toFixed(1)}%`
                  : 'Requires target hours'
              }
              accent="amber"
            />
            <AppStatCard
              label="Approved / Submitted / Saved"
              value={`${formatDurationHhMm(weekly.approvedMinutes)} hrs`}
              sublabel={`Submitted: ${formatDurationHhMm(weekly.submittedMinutes)} | Saved: ${formatDurationHhMm(weekly.savedMinutes)}`}
              accent="emerald"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-slate-200 bg-white">
              <CardHeader className="border-b border-slate-100">
                <CardTitle className="text-base font-bold">
                  Daily Hours Bar Chart (Monday – Sunday)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 space-y-3">
                {(weekly.dailyBreakdown || []).map((d: any) => (
                  <Link
                    key={d.date}
                    href={`/consultant/timesheet?date=${d.date}`}
                    className="block space-y-1 group"
                  >
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-slate-700 group-hover:text-[#0A6ED1]">
                        {d.date}
                      </span>
                      <span className="text-slate-600">
                        {d.entries} activities •{' '}
                        <strong className="text-slate-900">
                          {formatDurationHhMm(d.finalizedMinutes)} hrs
                        </strong>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0A6ED1] transition-all"
                        style={{
                          width: `${Math.round((d.finalizedMinutes / maxMinutes) * 100)}%`,
                        }}
                      />
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>

            <Card className="border-slate-200 bg-white overflow-hidden">
              <CardHeader className="border-b border-slate-100">
                <CardTitle className="text-base font-bold">Activity Distribution</CardTitle>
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
                    {(weekly.activityBreakdown || []).length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-slate-400">
                          No activities recorded this week.
                        </td>
                      </tr>
                    ) : (
                      (weekly.activityBreakdown || []).map((a: any) => (
                        <tr key={a.activity_type}>
                          <td className="px-4 py-3 font-medium">{a.label}</td>
                          <td className="px-4 py-3">{a.entry_count}</td>
                          <td className="px-4 py-3 font-semibold">
                            {formatDurationHhMm(a.total_minutes)} hrs
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>

          <Card className="border-slate-200 bg-white overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">
                Daily Breakdown Table (Click a date to open Daily Timesheet)
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Activities</th>
                    <th className="px-4 py-3">Students</th>
                    <th className="px-4 py-3">Logged Hours</th>
                    <th className="px-4 py-3">Submitted Hours</th>
                    <th className="px-4 py-3">Approved Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(weekly.dailyBreakdown || []).map((d: any) => (
                    <tr key={d.date} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-3 font-semibold">
                        <Link
                          href={`/consultant/timesheet?date=${d.date}`}
                          className="text-[#0A6ED1] hover:underline"
                        >
                          {d.date}
                        </Link>
                      </td>
                      <td className="px-4 py-3">{d.entries}</td>
                      <td className="px-4 py-3">{d.studentsSupported ?? 0}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatDurationHhMm(d.finalizedMinutes)} hrs
                      </td>
                      <td className="px-4 py-3">
                        {formatDurationHhMm(d.submittedMinutes ?? 0)} hrs
                      </td>
                      <td className="px-4 py-3 text-emerald-700 font-semibold">
                        {formatDurationHhMm(d.approvedMinutes)} hrs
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
