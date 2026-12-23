'use client';

import * as React from 'react';
import Link from 'next/link';
import { BarChart3, Download, ArrowLeft } from 'lucide-react';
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

export default function MonthlyTimesheetSummaryPage() {
  const toast = useToast();
  const [date, setDate] = React.useState(() => getKolkataTodayYmd());
  const [monthly, setMonthly] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);

  const loadMonthly = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/consultant/timesheets/reports?date=${encodeURIComponent(date)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (res.ok && json.success) setMonthly(json.monthly);
    } catch {
      toast.error('Failed to load monthly summary.');
    } finally {
      setLoading(false);
    }
  }, [date, toast]);

  React.useEffect(() => {
    loadMonthly();
  }, [loadMonthly]);

  const handleExport = () => {
    if (!monthly) return;
    const csv = buildCsvString(
      ['Student', 'Activities', 'Support Duration (HH:MM)'],
      (monthly.studentSupport || []).map((s: any) => [
        s.student_name,
        s.entries,
        formatDurationHhMm(s.minutes),
      ])
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `monthly-timesheet-${monthly.from}-to-${monthly.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Monthly Summary"
        description="Monthly consultant hours, student support distribution, and ticket-related time."
        icon={BarChart3}
        actions={
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <AppStatCard
              label="Monthly Logged Hours"
              value={`${formatDurationHhMm(monthly.finalizedMinutes)} hrs`}
              sublabel={`${monthly.from} to ${monthly.to}`}
              accent="sap"
            />
            <AppStatCard
              label="Approved Hours"
              value={`${formatDurationHhMm(monthly.approvedMinutes)} hrs`}
              accent="emerald"
            />
            <AppStatCard
              label="Pending Hours"
              value={`${formatDurationHhMm(monthly.pendingApprovalMinutes)} hrs`}
              accent="amber"
            />
            <AppStatCard
              label="Ticket-Related Hours"
              value={`${formatDurationHhMm(monthly.ticketRelatedMinutes)} hrs`}
              sublabel={`${monthly.finalizedCount} activities`}
              accent="indigo"
            />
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
        </div>
      )}
    </AppPageContainer>
  );
}
