'use client';

import * as React from 'react';
import {
  Clock,
  Plus,
  Users,
  CheckCircle2,
  Send,
  AlertTriangle,
  BarChart3,
  Target,
  Hourglass,
  Eye,
  Edit3,
  Trash2,
  CalendarClock,
  Ticket,
  Award,
  FileText,
  Database,
  Play,
  Pause,
  Square,
  ExternalLink,
  User,
} from 'lucide-react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import {
  AppPageContainer,
  AppPageHeader,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { TimesheetStatusBadge } from '@/components/timesheets/timesheet-status-badge';
import { ActivityForm } from '@/components/timesheets/activity-form';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd, isValidYmd } from '@/lib/utils/kolkata-date';
import {
  TIMESHEET_ACTIVITY_CATEGORIES,
  formatDurationHhMm,
  formatIstTimeDisplay,
  getActivityTypeLabel,
  parseTimeToMinutes,
} from '@/lib/utils/timesheet-utils';
import type {
  ConsultantTimesheetEntry,
  ConsultantTimesheetTimer,
  TimesheetActivityType,
} from '@/types';

const CATEGORY_COLORS: Record<TimesheetActivityType, string> = {
  ONBOARDING: '#0A6ED1',
  STUDENT_TRACKING: '#10b981',
  ERROR_SOLVING: '#ef4444',
  CONCEPTUAL_DOUBTS: '#8b5cf6',
  MOCK_INTERVIEWS: '#f59e0b',
  RESUME_REVIEW: '#06b6d4',
  OTHERS: '#64748b',
};

interface SummaryPayload {
  reportingDate: string;
  cards: {
    targetMinutes: number | null;
    todayMinutes: number;
    remainingMinutes: number | null;
    overtimeMinutes: number;
    utilizationPct: number | null;
    weekMinutes: number;
    monthMinutes: number;
    todayActivities: number;
    studentsSupportedToday: number;
    pendingDraftCount: number;
  };
  highlights: {
    studentsSupported: number;
    ticketsResolved: number;
    mocksCompleted: number;
    resumesReviewed: number;
  };
  today: {
    draftMinutes: number;
    savedMinutes: number;
    submittedMinutes: number;
    approvedMinutes: number;
    returnedMinutes: number;
    finalizedMinutes: number;
    draftCount: number;
    savedCount: number;
    submittedCount: number;
    approvedCount: number;
    returnedCount: number;
    activityBreakdown: Array<{
      activity_type: TimesheetActivityType;
      label: string;
      total_minutes: number;
      entry_count: number;
    }>;
    entries: ConsultantTimesheetEntry[];
  };
}

export default function MyTimesheetPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [reportingDate, setReportingDate] = React.useState(() => getKolkataTodayYmd());
  const [summary, setSummary] = React.useState<SummaryPayload | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const qp = new URLSearchParams(window.location.search).get('date');
    if (!qp || !isValidYmd(qp)) return;
    const timer = window.setTimeout(() => setReportingDate(qp), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const [loading, setLoading] = React.useState(true);
  const [storageBlockedError, setStorageBlockedError] = React.useState<string | null>(null);

  // Timer state
  const [activeTimer, setActiveTimer] = React.useState<ConsultantTimesheetTimer | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [timerBusy, setTimerBusy] = React.useState(false);

  // Modals / Drawers
  const [addModalOpen, setAddModalOpen] = React.useState(false);
  const [timerPrefillEntry, setTimerPrefillEntry] = React.useState<Partial<ConsultantTimesheetEntry> | null>(null);
  const [editEntry, setEditEntry] = React.useState<ConsultantTimesheetEntry | null>(null);
  const [viewEntry, setViewEntry] = React.useState<ConsultantTimesheetEntry | null>(null);
  const [timelineOpen, setTimelineOpen] = React.useState(false);
  const [submitModalOpen, setSubmitModalOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  const loadSummary = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/consultant/timesheets?summary=true&date=${encodeURIComponent(reportingDate)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        const msg = json?.error || 'Failed to load timesheet summary.';
        if (msg.includes('consultant_timesheet_entries') || msg.includes('schema cache')) {
          setStorageBlockedError(msg);
        } else {
          toast.error(msg);
        }
        return;
      }
      setStorageBlockedError(null);
      setSummary(json);
    } catch {
      toast.error('Failed to load timesheet summary.');
    } finally {
      setLoading(false);
    }
  }, [reportingDate, toast]);

  const loadActiveTimer = React.useCallback(async () => {
    try {
      const res = await fetch('/api/consultant/timesheets/timer', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setActiveTimer(json.timer || null);
      }
    } catch {
      // Ignore transient timer fetch error
    }
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSummary();
      void loadActiveTimer();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSummary, loadActiveTimer]);

  // Live timer clock excluding paused intervals
  React.useEffect(() => {
    const calcElapsed = () => {
      if (!activeTimer?.started_at) return 0;
      const startMs = Date.parse(activeTimer.started_at);
      const endMs =
        activeTimer.is_paused && activeTimer.paused_at
          ? Date.parse(activeTimer.paused_at)
          : Date.now();
      const pausedMs = (activeTimer.accumulated_paused_seconds || 0) * 1000;
      return Math.max(0, Math.floor((endMs - startMs - pausedMs) / 1000));
    };
    const initTimer = window.setTimeout(() => setElapsedSeconds(calcElapsed()), 0);
    if (!activeTimer?.started_at || activeTimer.is_paused) {
      return () => window.clearTimeout(initTimer);
    }
    const id = setInterval(() => setElapsedSeconds(calcElapsed()), 1000);
    return () => {
      window.clearTimeout(initTimer);
      clearInterval(id);
    };
  }, [activeTimer]);

  const handleTimerAction = async (action: 'START' | 'PAUSE' | 'RESUME' | 'STOP') => {
    setTimerBusy(true);
    try {
      const res = await fetch('/api/consultant/timesheets/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Timer ${action.toLowerCase()} failed.`);
      }
      if (action === 'STOP') {
        setActiveTimer(null);
        setTimerPrefillEntry({
          activity_date: json.activity_date,
          start_time_ist: json.start_time_ist,
          end_time_ist: json.end_time_ist,
          crosses_midnight: Boolean(json.crosses_midnight),
          entry_method: 'TIMER',
          activity_type: json.timer?.activity_type || 'ONBOARDING',
          sub_activity: json.timer?.sub_activity || null,
          student_id: json.timer?.student_id || null,
          course_id: json.timer?.course_id || null,
          ticket_id: json.timer?.ticket_id || null,
          mock_interview_id: json.timer?.mock_interview_id || null,
          onboarding_case_id: json.timer?.onboarding_case_id || null,
          description: json.timer?.description || '',
        });
        setAddModalOpen(true);
        toast.success(`Timer stopped (${formatDurationHhMm(json.duration_minutes)} hrs). Complete details to save.`);
      } else {
        setActiveTimer(json.timer);
        toast.success(
          action === 'START'
            ? 'Timer started.'
            : action === 'PAUSE'
            ? 'Timer paused.'
            : 'Timer resumed.'
        );
      }
    } catch (err: any) {
      toast.error(err.message || 'Timer action failed.');
    } finally {
      setTimerBusy(false);
    }
  };

  const handleDeleteDraft = async (entry: ConsultantTimesheetEntry) => {
    if (!confirm('Delete this draft activity?')) return;
    try {
      const res = await fetch(`/api/consultant/timesheets/${entry.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Delete failed.');
      toast.success('Draft deleted.');
      loadSummary();
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete draft.');
    }
  };

  const handleConfirmSubmit = async () => {
    setSubmitting(true);
    try {
      const idempotencyKey = `submit-${reportingDate}-${summary?.today.savedCount || 0}-${Date.now()}`;
      const res = await fetch('/api/consultant/timesheets/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          reporting_date: reportingDate,
          idempotency_key: idempotencyKey,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Submission failed.');
      toast.success('Daily timesheet submitted for management approval.');
      setSubmitModalOpen(false);
      loadSummary();
    } catch (err: any) {
      toast.error(err.message || 'Unable to submit timesheet.');
    } finally {
      setSubmitting(false);
    }
  };

  const formatTimerClock = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const cards = summary?.cards;
  const todayEntries = React.useMemo(() => summary?.today.entries || [], [summary?.today.entries]);
  const draftEntries = todayEntries.filter((e) => e.status === 'DRAFT');
  const savedEntries = todayEntries.filter((e) => e.status === 'SAVED');

  // Donut Chart Calculations
  const breakdownMap = new Map(
    (summary?.today.activityBreakdown || []).map((b) => [b.activity_type, b.total_minutes])
  );
  const totalLoggedMinutes = summary?.today.finalizedMinutes || 0;
  const donutSize = 160;
  const strokeWidth = 26;
  const radius = (donutSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = TIMESHEET_ACTIVITY_CATEGORIES.reduce<
    Array<{ type: (typeof TIMESHEET_ACTIVITY_CATEGORIES)[number]['type']; dashLen: number; dashOffset: number }>
  >((acc, cat) => {
    const mins = breakdownMap.get(cat.type) || 0;
    if (mins <= 0 || totalLoggedMinutes <= 0) return acc;
    const dashLen = (mins / totalLoggedMinutes) * circumference;
    const prevEnd = acc.length > 0 ? Math.abs(acc[acc.length - 1].dashOffset) + acc[acc.length - 1].dashLen : 0;
    acc.push({ type: cat.type, dashLen, dashOffset: -prevEnd });
    return acc;
  }, []);

  // Chronological timeline entries
  const chronologicalEntries = React.useMemo(
    () =>
      [...todayEntries].sort((a, b) =>
        (a.start_time_ist || '').localeCompare(b.start_time_ist || '')
      ),
    [todayEntries]
  );

  return (
    <AppPageContainer>
      {/* Page Header */}
      <AppPageHeader
        title="My Timesheet"
        description="Track your daily activities, time utilization and productivity."
        icon={Clock}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {user?.full_name && (
              <div className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700">
                <User className="h-3.5 w-3.5 text-[#0A6ED1]" />
                <span>{user.full_name}</span>
              </div>
            )}
            <input
              type="date"
              value={reportingDate}
              onChange={(e) => setReportingDate(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
              aria-label="Select timesheet date"
            />
            <Button
              type="button"
              onClick={() => {
                setTimerPrefillEntry(null);
                setAddModalOpen(true);
              }}
              className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
              size="sm"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add Activity
            </Button>
          </div>
        }
      />

      {/* Honest Storage Blocker Notice (when live Supabase schema is pending approval) */}
      {storageBlockedError && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900">
          <Database className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Live Database Persistence Pending Schema Approval</p>
            <p className="mt-0.5">
              Existing Supabase tables cannot store mutable consultant timesheet entries or active
              timers without schema changes ({storageBlockedError}). No fake persistence is used;
              apply the approved migration when ready.
            </p>
          </div>
        </div>
      )}

      {/* ROW 1: 4 Premium KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Target Hours */}
        <Card className="border-blue-100 bg-gradient-to-br from-blue-50/90 to-white shadow-sm">
          <CardContent className="p-5 flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                Target Hours
              </p>
              <p className="text-2xl font-bold text-slate-900 mt-1.5">
                {cards?.targetMinutes !== null && cards?.targetMinutes !== undefined
                  ? `${formatDurationHhMm(cards.targetMinutes)} hrs`
                  : 'Not Configured'}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {cards?.targetMinutes !== null && cards?.targetMinutes !== undefined
                  ? 'Based on consultant shift'
                  : 'No shift target configured'}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-blue-100 text-[#0A6ED1] flex items-center justify-center shrink-0">
              <Target className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Logged Hours */}
        <Card className="border-emerald-100 bg-gradient-to-br from-emerald-50/90 to-white shadow-sm">
          <CardContent className="p-5 flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Logged Hours
              </p>
              <p className="text-2xl font-bold text-slate-900 mt-1.5">
                {formatDurationHhMm(cards?.todayMinutes)} hrs
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Saved, Submitted &amp; Approved ({cards?.todayActivities ?? 0} activities)
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        {/* Card 3: Remaining Hours */}
        <Card className="border-amber-100 bg-gradient-to-br from-amber-50/90 to-white shadow-sm">
          <CardContent className="p-5 flex items-start justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
                Remaining Hours
              </p>
              <p className="text-2xl font-bold text-slate-900 mt-1.5">
                {cards?.remainingMinutes !== null && cards?.remainingMinutes !== undefined
                  ? `${formatDurationHhMm(cards.remainingMinutes)} hrs`
                  : '—'}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {cards?.overtimeMinutes && cards.overtimeMinutes > 0
                  ? `Overtime: +${formatDurationHhMm(cards.overtimeMinutes)} hrs`
                  : cards?.targetMinutes !== null
                  ? 'Target minus logged'
                  : 'Requires target hours'}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
              <Hourglass className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        {/* Card 4: Utilization */}
        <Card className="border-purple-100 bg-gradient-to-br from-purple-50/90 to-white shadow-sm">
          <CardContent className="p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-purple-700">
                  Utilization
                </p>
                <p className="text-2xl font-bold text-slate-900 mt-1.5">
                  {cards?.utilizationPct !== null && cards?.utilizationPct !== undefined
                    ? `${cards.utilizationPct.toFixed(1)}%`
                    : '—'}
                </p>
              </div>
              <div className="h-10 w-10 rounded-xl bg-purple-100 text-purple-600 flex items-center justify-center shrink-0">
                <BarChart3 className="h-5 w-5" />
              </div>
            </div>
            <div className="mt-3 h-2 w-full rounded-full bg-purple-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-purple-600 transition-all"
                style={{ width: `${Math.min(100, cards?.utilizationPct ?? 0)}%` }}
              />
            </div>
            {cards?.overtimeMinutes && cards.overtimeMinutes > 0 ? (
              <p className="text-[11px] font-semibold text-purple-700 mt-1">
                Overtime: +{formatDurationHhMm(cards.overtimeMinutes)} hrs
              </p>
            ) : (
              <p className="text-[11px] text-slate-500 mt-1">
                Drafts excluded ({cards?.pendingDraftCount ?? 0} draft)
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ROW 2: Time Utilization Donut + Today's Highlights */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Time Utilization — Today Donut Chart */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-bold text-slate-900">
              Time Utilization — Today
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5">
            {totalLoggedMinutes === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No completed activities logged for {reportingDate}.
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-5">
                <div className="relative shrink-0" style={{ width: donutSize, height: donutSize }}>
                  <svg width={donutSize} height={donutSize} className="-rotate-90">
                    <circle
                      cx={donutSize / 2}
                      cy={donutSize / 2}
                      r={radius}
                      fill="none"
                      stroke="#f1f5f9"
                      strokeWidth={strokeWidth}
                    />
                    {donutSegments.map((seg) => (
                      <circle
                        key={seg.type}
                        cx={donutSize / 2}
                        cy={donutSize / 2}
                        r={radius}
                        fill="none"
                        stroke={CATEGORY_COLORS[seg.type]}
                        strokeWidth={strokeWidth}
                        strokeDasharray={`${seg.dashLen} ${circumference}`}
                        strokeDashoffset={seg.dashOffset}
                      />
                    ))}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-lg font-bold text-slate-900">
                      {formatDurationHhMm(totalLoggedMinutes)}
                    </span>
                    <span className="text-[10px] font-medium text-slate-500">hrs logged</span>
                  </div>
                </div>

                <div className="flex-1 w-full space-y-1.5 text-xs">
                  {TIMESHEET_ACTIVITY_CATEGORIES.map((cat) => {
                    const mins = breakdownMap.get(cat.type) || 0;
                    const pct =
                      totalLoggedMinutes > 0
                        ? ((mins / totalLoggedMinutes) * 100).toFixed(1)
                        : '0.0';
                    return (
                      <div key={cat.type} className="flex items-center justify-between">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: CATEGORY_COLORS[cat.type] }}
                          />
                          <span className="truncate text-slate-700">{cat.label}</span>
                        </div>
                        <span className="font-semibold text-slate-900 whitespace-nowrap ml-2">
                          {formatDurationHhMm(mins)} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Today's Highlights */}
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3">
            <CardTitle className="text-base font-bold text-slate-900">
              Today&apos;s Highlights
            </CardTitle>
          </CardHeader>
          <CardContent className="p-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-blue-50/70 border border-blue-100 p-3.5">
              <div className="flex items-center gap-2 text-blue-700 text-xs font-semibold">
                <Users className="h-4 w-4" />
                <span>Students Supported</span>
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                {summary?.highlights?.studentsSupported ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 p-3.5">
              <div className="flex items-center gap-2 text-emerald-700 text-xs font-semibold">
                <Ticket className="h-4 w-4" />
                <span>Tickets Resolved</span>
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                {summary?.highlights?.ticketsResolved ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-100 p-3.5">
              <div className="flex items-center gap-2 text-amber-700 text-xs font-semibold">
                <Award className="h-4 w-4" />
                <span>Mocks Completed</span>
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                {summary?.highlights?.mocksCompleted ?? 0}
              </p>
            </div>
            <div className="rounded-xl bg-purple-50/70 border border-purple-100 p-3.5">
              <div className="flex items-center gap-2 text-purple-700 text-xs font-semibold">
                <FileText className="h-4 w-4" />
                <span>Resumes Reviewed</span>
              </div>
              <p className="text-2xl font-bold text-slate-900 mt-2">
                {summary?.highlights?.resumesReviewed ?? 0}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ROW 3: Today's Activity Log */}
      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <CardHeader className="border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <CardTitle className="text-base font-bold text-slate-900">
              Today&apos;s Activity Log ({reportingDate})
            </CardTitle>
            <p className="text-xs text-slate-500">
              Total Logged Duration:{' '}
              <strong className="text-slate-800">{formatDurationHhMm(totalLoggedMinutes)} hrs</strong>{' '}
              (Drafts excluded)
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setTimelineOpen(true)}
            disabled={todayEntries.length === 0}
          >
            <CalendarClock className="h-3.5 w-3.5 mr-1.5" />
            VIEW TIMELINE
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading activities...</div>
          ) : todayEntries.length === 0 ? (
            <AppEmptyState
              title="No activities logged for this date"
              description="Click Add Activity or Start Timer to record your work."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Time (IST)</th>
                    <th className="px-4 py-3">Activity</th>
                    <th className="px-4 py-3">Student / Reference</th>
                    <th className="px-4 py-3">Topic / Details</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {chronologicalEntries.map((entry, idx) => {
                    const editable =
                      entry.status === 'DRAFT' ||
                      entry.status === 'SAVED' ||
                      entry.status === 'RETURNED';
                    return (
                      <tr key={entry.id} className={APP_UI_TOKENS.tableRow}>
                        <td className="px-4 py-3 font-medium text-slate-500">{idx + 1}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {formatIstTimeDisplay(entry.start_time_ist)} –{' '}
                          {formatIstTimeDisplay(entry.end_time_ist)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: CATEGORY_COLORS[entry.activity_type] }}
                            />
                            {getActivityTypeLabel(entry.activity_type)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div>{entry.student_name || 'Internal'}</div>
                          {entry.course_name && (
                            <div className="text-[11px] text-slate-500">{entry.course_name}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-xs truncate">
                          {entry.description || '—'}
                        </td>
                        <td className="px-4 py-3 font-semibold whitespace-nowrap">
                          {formatDurationHhMm(entry.duration_minutes)} hrs
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <TimesheetStatusBadge status={entry.status} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewEntry(entry)}
                              title="View"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {editable && (
                              <button
                                type="button"
                                onClick={() => setEditEntry(entry)}
                                title="Edit"
                                className="p-1.5 rounded hover:bg-blue-50 text-[#0A6ED1]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {entry.student_id && (
                              <Link
                                href={`/students/${entry.student_id}`}
                                title="Open Student"
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            )}
                            {entry.ticket_id && (
                              <Link
                                href={`/ticketing?ticket=${entry.ticket_id}`}
                                title="Open Ticket"
                                className="p-1.5 rounded hover:bg-amber-50 text-amber-600"
                              >
                                <Ticket className="h-3.5 w-3.5" />
                              </Link>
                            )}
                            {entry.status === 'DRAFT' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteDraft(entry)}
                                title="Delete Draft"
                                className="p-1.5 rounded hover:bg-rose-50 text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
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

      {/* Bottom Daily Submission Bar */}
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900">
              Daily Timesheet Submission ({reportingDate})
            </h3>
            <p className="text-xs text-slate-600">
              Saved Activities: <strong>{savedEntries.length}</strong> | Saved Duration:{' '}
              <strong>{formatDurationHhMm(summary?.today.savedMinutes)} hrs</strong>
            </p>
            {draftEntries.length > 0 && (
              <p className="text-xs text-amber-700 flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {draftEntries.length} draft activities will not be included in this submission.
              </p>
            )}
          </div>
          <Button
            type="button"
            onClick={() => setSubmitModalOpen(true)}
            disabled={savedEntries.length === 0}
            className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white font-semibold"
          >
            <Send className="h-4 w-4 mr-1.5" />
            SUBMIT DAILY TIMESHEET
          </Button>
        </CardContent>
      </Card>

      {/* Add Activity Modal */}
      {addModalOpen && (
        <Modal
          isOpen={addModalOpen}
          onClose={() => {
            setAddModalOpen(false);
            setTimerPrefillEntry(null);
          }}
          title="Add Timesheet Activity"
          className="max-w-4xl"
        >
          <ActivityForm
            initialEntry={
              timerPrefillEntry
                ? ({
                    ...(timerPrefillEntry as any),
                    id: '',
                    activity_type: 'ONBOARDING',
                  } as ConsultantTimesheetEntry)
                : null
            }
            onSaved={() => {
              setAddModalOpen(false);
              setTimerPrefillEntry(null);
              loadSummary();
            }}
          />
        </Modal>
      )}

      {/* Edit Activity Modal */}
      {editEntry && (
        <Modal
          isOpen={Boolean(editEntry)}
          onClose={() => setEditEntry(null)}
          title="Edit Timesheet Activity"
          className="max-w-4xl"
        >
          <ActivityForm
            initialEntry={editEntry}
            onSaved={() => {
              setEditEntry(null);
              loadSummary();
            }}
          />
        </Modal>
      )}

      {/* View Details Modal */}
      {viewEntry && (
        <Modal
          isOpen={Boolean(viewEntry)}
          onClose={() => setViewEntry(null)}
          title="Activity Details"
        >
          <div className="space-y-3 text-sm text-slate-700">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{getActivityTypeLabel(viewEntry.activity_type)}</span>
              <TimesheetStatusBadge status={viewEntry.status} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg">
              <div><span className="text-slate-500">Date:</span> {viewEntry.activity_date}</div>
              <div><span className="text-slate-500">Duration:</span> {formatDurationHhMm(viewEntry.duration_minutes)} hrs</div>
              <div><span className="text-slate-500">Start:</span> {formatIstTimeDisplay(viewEntry.start_time_ist)}</div>
              <div><span className="text-slate-500">End:</span> {formatIstTimeDisplay(viewEntry.end_time_ist)}</div>
              <div><span className="text-slate-500">Student:</span> {viewEntry.student_name || 'Internal'}</div>
              <div><span className="text-slate-500">Course:</span> {viewEntry.course_name || '—'}</div>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-1">Topic / Work Description</p>
              <p className="text-sm text-slate-800 whitespace-pre-wrap">{viewEntry.description || '—'}</p>
            </div>
          </div>
        </Modal>
      )}

      {/* Chronological Timeline Modal */}
      {timelineOpen && (
        <Modal
          isOpen={timelineOpen}
          onClose={() => setTimelineOpen(false)}
          title={`Daily Timeline — ${reportingDate} (Total: ${formatDurationHhMm(totalLoggedMinutes)} hrs)`}
          className="max-w-2xl"
        >
          <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
            {chronologicalEntries.map((item, idx) => {
              const prev = idx > 0 ? chronologicalEntries[idx - 1] : null;
              const prevEnd = prev ? parseTimeToMinutes(prev.end_time_ist) : null;
              const curStart = parseTimeToMinutes(item.start_time_ist);
              const gapMinutes =
                prevEnd !== null && curStart !== null && curStart > prevEnd
                  ? curStart - prevEnd
                  : 0;
              return (
                <React.Fragment key={item.id}>
                  {gapMinutes > 0 && prev && (
                    <div className="flex items-center gap-3 px-3 py-2 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                      <Hourglass className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span>
                        {formatIstTimeDisplay(prev.end_time_ist)} –{' '}
                        {formatIstTimeDisplay(item.start_time_ist)} • Working Gap / Break (
                        {formatDurationHhMm(gapMinutes)} hrs — not counted as working time)
                      </span>
                    </div>
                  )}
                  <div className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-white">
                    <div
                      className="w-1.5 self-stretch rounded-full shrink-0"
                      style={{ backgroundColor: CATEGORY_COLORS[item.activity_type] }}
                    />
                    <div className="flex-1 min-w-0 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          {formatIstTimeDisplay(item.start_time_ist)} –{' '}
                          {formatIstTimeDisplay(item.end_time_ist)} •{' '}
                          {getActivityTypeLabel(item.activity_type)}
                        </span>
                        <TimesheetStatusBadge status={item.status} />
                      </div>
                      <p className="text-slate-600 mt-0.5">
                        {item.student_name || 'Internal'} — {item.description || 'No description'}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500 mt-1">
                        Duration: {formatDurationHhMm(item.duration_minutes)} hrs
                      </p>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
            {activeTimer && (
              <div className="flex items-start gap-3 p-3 rounded-lg border border-indigo-200 bg-indigo-50/70 text-xs">
                <Clock className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <span className="font-bold text-indigo-900">
                    {formatIstTimeDisplay(activeTimer.started_at)} – Now •{' '}
                    {activeTimer.activity_type
                      ? getActivityTypeLabel(activeTimer.activity_type)
                      : 'Active Timer'}
                  </span>
                  <p className="text-indigo-700 mt-0.5">
                    Elapsed: {formatTimerClock(elapsedSeconds)} (
                    {activeTimer.is_paused ? 'Paused' : 'Running'})
                  </p>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Submission Confirmation Modal */}
      {submitModalOpen && (
        <Modal
          isOpen={submitModalOpen}
          onClose={() => setSubmitModalOpen(false)}
          title={`Confirm Daily Submission (${reportingDate})`}
        >
          <div className="space-y-4 text-sm text-slate-700">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg text-xs">
              <div>
                <span className="text-slate-500 block">Saved Activities</span>
                <strong className="text-slate-900 text-sm">{savedEntries.length}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Saved Duration</span>
                <strong className="text-slate-900 text-sm">
                  {formatDurationHhMm(summary?.today.savedMinutes)} hrs
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Students Supported</span>
                <strong className="text-slate-900 text-sm">
                  {new Set(savedEntries.map((e) => e.student_id).filter(Boolean)).size}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Pending Drafts</span>
                <strong className="text-amber-700 text-sm">{draftEntries.length}</strong>
              </div>
            </div>

            {draftEntries.length > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Draft activities will not be included in this submission and will remain editable
                  as Drafts.
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSubmitModalOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={submitting}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
              >
                {submitting ? 'Submitting...' : 'Confirm & Submit'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </AppPageContainer>
  );
}
