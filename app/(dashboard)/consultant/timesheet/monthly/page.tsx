'use client';

import * as React from 'react';
import Link from 'next/link';
import { BarChart3, Download, ArrowLeft, X, ExternalLink, CalendarDays } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  AppPageContainer,
  AppPageHeader,
  AppStatCard,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { TimesheetStatusBadge } from '@/components/timesheets/timesheet-status-badge';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import { buildCsvString, formatDurationHhMm } from '@/lib/utils/timesheet-utils';
import {
  buildCalendarWeekBuckets,
  formatYmdDisplay,
  getCalendarWeekNumberForYmd,
  type DailyBreakdownItem,
} from '@/lib/utils/calendar-week';

export default function MonthlyTimesheetSummaryPage() {
  const toast = useToast();
  const [monthYm, setMonthYm] = React.useState(() => getKolkataTodayYmd().slice(0, 7));
  const [selectedDate, setSelectedDate] = React.useState<string | null>(null);
  const [monthly, setMonthly] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  const loadMonthly = React.useCallback(async () => {
    setLoading(true);
    try {
      const anchorDate = `${monthYm}-01`;
      const res = await fetch(
        `/api/consultant/timesheets/reports?date=${encodeURIComponent(anchorDate)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (res.ok && json.success) setMonthly(json.monthly);
    } catch {
      toast.error('Failed to load monthly summary.');
    } finally {
      setLoading(false);
    }
  }, [monthYm, toast]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMonthly();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMonthly]);

  const handleExport = () => {
    if (!monthly) return;
    const csv = buildCsvString(
      ['Date', 'Activities', 'Students Supported', 'Logged Hours', 'Approval Status'],
      (monthly.dailyBreakdown || []).map((d: any) => [
        d.date,
        d.entries,
        d.studentsSupported,
        formatDurationHhMm(d.finalizedMinutes),
        d.approvalStatus,
      ])
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `monthly-timesheet-${monthYm}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dailyBreakdown: DailyBreakdownItem[] = React.useMemo(
    () => (Array.isArray(monthly?.dailyBreakdown) ? monthly.dailyBreakdown : []),
    [monthly]
  );

  // Sunday-to-Saturday week buckets synchronized with the Calendar Heatmap grid
  const calendarWeeks = React.useMemo(
    () => buildCalendarWeekBuckets(dailyBreakdown),
    [dailyBreakdown]
  );

  const selectedDayRecord = React.useMemo(() => {
    if (!selectedDate) return null;
    const found = dailyBreakdown.find((d) => d.date === selectedDate);
    if (found) {
      return {
        date: found.date,
        entries: found.entries || 0,
        finalizedMinutes: found.finalizedMinutes || 0,
        studentsSupported: found.studentsSupported || 0,
      };
    }
    return {
      date: selectedDate,
      entries: 0,
      finalizedMinutes: 0,
      studentsSupported: 0,
    };
  }, [dailyBreakdown, selectedDate]);

  const selectedWeekNumber = React.useMemo(
    () => (selectedDate ? getCalendarWeekNumberForYmd(selectedDate) : null),
    [selectedDate]
  );

  const maxWeekMinutes = Math.max(
    1,
    ...calendarWeeks.map((w) => w.minutes)
  );

  const firstWeekday = dailyBreakdown[0]?.weekday ?? 0; // 0=Sun..6=Sat

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Monthly Summary"
        description="Monthly consultant hours, calendar heatmap, week-wise comparison, and student support."
        icon={BarChart3}
        actions={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={monthYm}
              onChange={(e) => {
                if (e.target.value) {
                  setMonthYm(e.target.value);
                  setSelectedDate(null);
                }
              }}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
              aria-label="Select month and year"
            />
            <Button variant="outline" size="sm" onClick={handleExport} disabled={!monthly}>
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

      {loading || !monthly ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading monthly summary...</div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <AppStatCard
              label="Monthly Target Hours"
              value={
                monthly.targetMinutes !== null && monthly.targetMinutes !== undefined
                  ? `${formatDurationHhMm(monthly.targetMinutes)} hrs`
                  : 'Not Configured'
              }
              sublabel={`${monthly.workingDaysInMonth} working days`}
              accent="blue"
            />
            <AppStatCard
              label="Monthly Logged Hours"
              value={`${formatDurationHhMm(monthly.finalizedMinutes)} hrs`}
              sublabel={`${monthly.from} to ${monthly.to}`}
              accent="sap"
            />
            <AppStatCard
              label="Monthly Utilization"
              value={
                monthly.utilizationPct !== null && monthly.utilizationPct !== undefined
                  ? `${monthly.utilizationPct.toFixed(1)}%`
                  : '—'
              }
              sublabel={`Ticket hours: ${formatDurationHhMm(monthly.ticketRelatedMinutes)} hrs`}
              accent="indigo"
            />
            <AppStatCard
              label="Approved Hours"
              value={`${formatDurationHhMm(monthly.approvedMinutes)} hrs`}
              accent="emerald"
            />
            <AppStatCard
              label="Total Activities"
              value={monthly.finalizedCount ?? 0}
              sublabel={`${monthly.studentsSupported ?? 0} students supported`}
              accent="amber"
            />
          </div>

          {/* Calendar Heatmap & Week-wise Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-slate-200 bg-white">
              <CardHeader className="border-b border-slate-100 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base font-bold">
                  Calendar Heatmap ({monthYm})
                </CardTitle>
                {selectedDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(null)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1]"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Clear Selection</span>
                  </button>
                )}
              </CardHeader>
              <CardContent className="p-5">
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-slate-400 mb-2">
                  <span>Sun</span>
                  <span>Mon</span>
                  <span>Tue</span>
                  <span>Wed</span>
                  <span>Thu</span>
                  <span>Fri</span>
                  <span>Sat</span>
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: firstWeekday }).map((_, idx) => (
                    <div key={`pad-${idx}`} className="h-12 rounded-lg bg-slate-50/50" />
                  ))}
                  {dailyBreakdown.map((d) => {
                    const mins = d.finalizedMinutes || 0;
                    const isSelected = selectedDate === d.date;
                    const weekNum = getCalendarWeekNumberForYmd(d.date);
                    const tone =
                      mins === 0
                        ? 'bg-slate-50 text-slate-500 border-slate-200'
                        : mins < 180
                        ? 'bg-blue-50 text-blue-800 border-blue-200'
                        : mins < 360
                        ? 'bg-blue-200 text-blue-950 border-blue-300'
                        : 'bg-[#0A6ED1] text-white border-[#0A6ED1]';
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => setSelectedDate(d.date)}
                        aria-pressed={isSelected}
                        aria-label={`${formatYmdDisplay(d.date)}, Week ${weekNum}: ${d.entries || 0} activities, ${formatDurationHhMm(mins)} hrs`}
                        className={`h-12 rounded-lg border p-1.5 flex flex-col justify-between text-left transition-all hover:scale-[1.02] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] focus-visible:ring-offset-1 ${tone} ${
                          isSelected
                            ? 'ring-2 ring-indigo-600 ring-offset-1 border-indigo-600 shadow-sm'
                            : ''
                        }`}
                        title={`${d.date} (Week ${weekNum}): ${d.entries || 0} activities • ${formatDurationHhMm(mins)} hrs`}
                      >
                        <span className="text-[11px] font-bold">{d.dayOfMonth}</span>
                        <span className="text-[10px] font-medium truncate">
                          {mins > 0 ? formatDurationHhMm(mins) : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            <Card className="border-slate-200 bg-white">
              <CardHeader className="border-b border-slate-100 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-base font-bold">Week-wise Comparison</CardTitle>
                {selectedDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(null)}
                    className="text-xs font-semibold text-[#0A6ED1] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] rounded px-1"
                  >
                    Clear Selection
                  </button>
                )}
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                {selectedDayRecord && selectedWeekNumber && (
                  <div
                    data-testid="selected-day-details"
                    className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-bold text-indigo-950 flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 text-indigo-600" />
                        <span>{formatYmdDisplay(selectedDayRecord.date)}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 border border-indigo-200">
                          Week {selectedWeekNumber}
                        </span>
                      </p>
                      <p className="text-indigo-900">
                        {selectedDayRecord.entries}{' '}
                        {selectedDayRecord.entries === 1 ? 'activity' : 'activities'} •{' '}
                        <strong className="font-bold">
                          {formatDurationHhMm(selectedDayRecord.finalizedMinutes)} hrs
                        </strong>
                      </p>
                    </div>
                    <Link
                      href={`/consultant/timesheet?date=${selectedDayRecord.date}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0A6ED1] hover:underline"
                    >
                      <span>View Day Log</span>
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                )}

                <div className="space-y-2.5">
                  {calendarWeeks.map((w) => {
                    const isHighlighted = selectedWeekNumber === w.weekNumber;
                    return (
                      <div
                        key={w.weekLabel}
                        data-week-number={w.weekNumber}
                        aria-current={isHighlighted ? 'true' : undefined}
                        className={`space-y-1.5 p-2 rounded-lg border transition-colors ${
                          isHighlighted
                            ? 'border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500/30'
                            : 'border-transparent'
                        }`}
                      >
                        <div className="flex flex-wrap justify-between gap-1 text-xs">
                          <span
                            className={`font-semibold flex items-center gap-1.5 ${
                              isHighlighted ? 'text-indigo-900' : 'text-slate-700'
                            }`}
                          >
                            <span>{w.weekLabel}</span>
                            <span className="text-[10px] font-normal text-slate-400">
                              ({formatYmdDisplay(w.startDate)} – {formatYmdDisplay(w.endDate)})
                            </span>
                            {isHighlighted && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                                Selected
                              </span>
                            )}
                          </span>
                          <span className="text-slate-600">
                            {w.entries} {w.entries === 1 ? 'activity' : 'activities'} •{' '}
                            <strong className="text-slate-900">
                              {formatDurationHhMm(w.minutes)} hrs
                            </strong>
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isHighlighted ? 'bg-[#0A6ED1]' : 'bg-indigo-600'
                            }`}
                            style={{
                              width: `${Math.round((w.minutes / maxWeekMinutes) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
                    {(monthly.activityBreakdown || []).map((a: any) => (
                      <tr key={a.activity_type}>
                        <td className="px-4 py-3 font-medium">{a.label}</td>
                        <td className="px-4 py-3">{a.entry_count}</td>
                        <td className="px-4 py-3 font-semibold">
                          {formatDurationHhMm(a.total_minutes)} hrs
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            <Card className="border-slate-200 bg-white overflow-hidden">
              <CardHeader className="border-b border-slate-100">
                <CardTitle className="text-base font-bold">Student-wise Support Hours</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={APP_UI_TOKENS.tableHeaderRow}>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Activities</th>
                      <th className="px-4 py-3">Support Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                    {(monthly.studentSupport || []).map((s: any) => (
                      <tr key={s.student_id}>
                        <td className="px-4 py-3 font-medium">{s.student_name}</td>
                        <td className="px-4 py-3">{s.entries}</td>
                        <td className="px-4 py-3 font-semibold">
                          {formatDurationHhMm(s.minutes)} hrs
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>

          <Card className="border-slate-200 bg-white overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">
                Daily Log Summary ({monthYm})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Activities</th>
                    <th className="px-4 py-3">Students Supported</th>
                    <th className="px-4 py-3">Logged Hours</th>
                    <th className="px-4 py-3">Approval Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(monthly.dailyBreakdown || [])
                    .filter((d: any) => d.entries > 0)
                    .map((d: any) => (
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
                        <td className="px-4 py-3">{d.studentsSupported}</td>
                        <td className="px-4 py-3 font-semibold">
                          {formatDurationHhMm(d.finalizedMinutes)} hrs
                        </td>
                        <td className="px-4 py-3">
                          <TimesheetStatusBadge status={d.approvalStatus} />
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
