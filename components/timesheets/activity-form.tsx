'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  Play,
  Pause,
  Square,
  Save,
  FileEdit,
  Clock,
  AlertCircle,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import {
  ACTIVITY_CATEGORY_MAP,
  TIMESHEET_ACTIVITY_CATEGORIES,
  TIMESHEET_WORK_STATUSES,
  computeTimesheetInterval,
  formatDurationHoursMinutes,
} from '@/lib/utils/timesheet-utils';
import type {
  ConsultantTimesheetEntry,
  ConsultantTimesheetTimer,
  TimesheetActivityType,
} from '@/types';

interface LookupStudent {
  id: string;
  full_name: string;
  student_code?: string;
  course_id?: string | null;
  course_name?: string | null;
}

interface LookupCourse {
  id: string;
  course_name: string;
}

interface LookupTicket {
  id: string;
  ticket_number: string;
  title: string;
  status: string;
}

interface LookupMock {
  id: string;
  module_id: string;
  status: string;
  interview_date: string;
}

interface LookupOnboarding {
  id: string;
  case_number: string;
  status: string;
}

export function ActivityForm({
  initialEntry,
  onSaved,
}: {
  initialEntry?: ConsultantTimesheetEntry | null;
  onSaved?: (entry: ConsultantTimesheetEntry) => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const router = useRouter();

  const todayYmd = React.useMemo(() => getKolkataTodayYmd(), []);

  const [activityDate, setActivityDate] = React.useState(
    initialEntry?.activity_date || todayYmd
  );
  const [activityType, setActivityType] = React.useState<TimesheetActivityType>(
    initialEntry?.activity_type || 'ONBOARDING'
  );
  const [subActivity, setSubActivity] = React.useState(
    initialEntry?.sub_activity || ''
  );
  const [studentId, setStudentId] = React.useState(initialEntry?.student_id || '');
  const [studentSearch, setStudentSearch] = React.useState(
    initialEntry?.student_name || ''
  );
  const [courseId, setCourseId] = React.useState(initialEntry?.course_id || '');
  const [ticketId, setTicketId] = React.useState(initialEntry?.ticket_id || '');
  const [isTicketLinked, setIsTicketLinked] = React.useState(
    initialEntry?.is_ticket_linked ?? false
  );
  const [mockInterviewId, setMockInterviewId] = React.useState(
    initialEntry?.mock_interview_id || ''
  );
  const [onboardingCaseId, setOnboardingCaseId] = React.useState(
    initialEntry?.onboarding_case_id || ''
  );
  const [entryMethod, setEntryMethod] = React.useState<'MANUAL' | 'TIMER'>(
    initialEntry?.entry_method || 'MANUAL'
  );
  const [startTime, setStartTime] = React.useState(
    initialEntry?.start_time_ist || ''
  );
  const [endTime, setEndTime] = React.useState(initialEntry?.end_time_ist || '');
  const [crossesMidnight, setCrossesMidnight] = React.useState(
    initialEntry?.crosses_midnight ?? false
  );
  const [description, setDescription] = React.useState(
    initialEntry?.description || ''
  );
  const [workStatus, setWorkStatus] = React.useState(
    initialEntry?.work_status || 'Completed'
  );
  const [remarks, setRemarks] = React.useState(initialEntry?.remarks || '');
  const [retroactiveReason, setRetroactiveReason] = React.useState(
    initialEntry?.retroactive_reason || ''
  );

  // Lookups
  const [students, setStudents] = React.useState<LookupStudent[]>([]);
  const [courses, setCourses] = React.useState<LookupCourse[]>([]);
  const [tickets, setTickets] = React.useState<LookupTicket[]>([]);
  const [mockInterviews, setMockInterviews] = React.useState<LookupMock[]>([]);
  const [onboardingCases, setOnboardingCases] = React.useState<LookupOnboarding[]>([]);
  const [studentDropdownOpen, setStudentDropdownOpen] = React.useState(false);

  // Timer state
  const [activeTimer, setActiveTimer] = React.useState<ConsultantTimesheetTimer | null>(
    null
  );
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [timerBusy, setTimerBusy] = React.useState(false);

  // Submission & dirty state
  const [savingIntent, setSavingIntent] = React.useState<'DRAFT' | 'SAVED' | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [isDirty, setIsDirty] = React.useState(false);

  // Warn on unsaved changes when leaving
  React.useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  // Load active timer on mount
  React.useEffect(() => {
    if (initialEntry) return;
    fetch('/api/consultant/timesheets/timer', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.timer) {
          setActiveTimer(d.timer);
          setEntryMethod('TIMER');
        }
      })
      .catch(() => {});
  }, [initialEntry]);

  // Tick elapsed timer display (excluding paused intervals)
  React.useEffect(() => {
    const update = () => {
      if (!activeTimer?.started_at) {
        setElapsedSeconds(0);
        return;
      }
      const startMs = Date.parse(activeTimer.started_at);
      const endMs =
        activeTimer.is_paused && activeTimer.paused_at
          ? Date.parse(activeTimer.paused_at)
          : Date.now();
      const pausedMs = (activeTimer.accumulated_paused_seconds || 0) * 1000;
      setElapsedSeconds(Math.max(0, Math.floor((endMs - startMs - pausedMs) / 1000)));
    };
    const initTimer = window.setTimeout(update, 0);
    if (!activeTimer?.started_at || activeTimer.is_paused) {
      return () => window.clearTimeout(initTimer);
    }
    const id = setInterval(update, 1000);
    return () => {
      window.clearTimeout(initTimer);
      clearInterval(id);
    };
  }, [activeTimer]);

  // Load student & course lookups
  React.useEffect(() => {
    const t = setTimeout(() => {
      const sp = new URLSearchParams();
      if (studentSearch && !studentId) sp.set('search', studentSearch);
      if (studentId) sp.set('student_id', studentId);
      fetch(`/api/consultant/timesheets/lookups?${sp.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      })
        .then((r) => r.json())
        .then((d) => {
          if (!d?.success) return;
          setStudents(d.students || []);
          setCourses(d.courses || []);
          if (studentId) {
            setTickets(d.tickets || []);
            setMockInterviews(d.mockInterviews || []);
            setOnboardingCases(d.onboardingCases || []);
          }
        })
        .catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [studentSearch, studentId]);

  const selectedCategory = ACTIVITY_CATEGORY_MAP[activityType];

  const timeValidation = React.useMemo(() => {
    if (!startTime || !endTime) return { interval: null, error: null as string | null };
    const res = computeTimesheetInterval({
      activityDate,
      startTime,
      endTime,
      allowMidnightCrossing: crossesMidnight,
      requirePositiveDuration: true,
    });
    return res.ok
      ? { interval: res.interval, error: null as string | null }
      : { interval: null, error: res.error };
  }, [activityDate, startTime, endTime, crossesMidnight]);
  const calculatedDuration = timeValidation.interval;
  const timeValidationError = timeValidation.error;

  const handleSelectStudent = (s: LookupStudent) => {
    setStudentId(s.id);
    setStudentSearch(s.full_name);
    if (s.course_id) setCourseId(s.course_id);
    setStudentDropdownOpen(false);
    setIsDirty(true);
  };

  const handleStartTimer = async () => {
    setTimerBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/consultant/timesheets/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'START',
          activity_type: activityType,
          sub_activity: subActivity || null,
          student_id: studentId || null,
          course_id: courseId || null,
          ticket_id: ticketId || null,
          mock_interview_id: mockInterviewId || null,
          onboarding_case_id: onboardingCaseId || null,
          description: description || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to start timer');
      setActiveTimer(json.timer);
      setEntryMethod('TIMER');
      toast.success('Timer started');
    } catch (err: any) {
      setErrorMsg(err.message);
      toast.error(err.message);
    } finally {
      setTimerBusy(false);
    }
  };

  const handlePauseOrResumeTimer = async (action: 'PAUSE' | 'RESUME') => {
    setTimerBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/consultant/timesheets/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || `Failed to ${action.toLowerCase()} timer`);
      setActiveTimer(json.timer);
      toast.success(action === 'PAUSE' ? 'Timer paused' : 'Timer resumed');
    } catch (err: any) {
      setErrorMsg(err.message);
      toast.error(err.message);
    } finally {
      setTimerBusy(false);
    }
  };

  const handleStopTimer = async () => {
    setTimerBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/consultant/timesheets/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'STOP' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to stop timer');
      setActiveTimer(null);
      setActivityDate(json.activity_date);
      setStartTime(json.start_time_ist);
      setEndTime(json.end_time_ist);
      setCrossesMidnight(Boolean(json.crosses_midnight));
      setEntryMethod('TIMER');
      setIsDirty(true);
      toast.success(`Timer stopped (${formatDurationHoursMinutes(json.duration_minutes)}). Complete details and Save.`);
    } catch (err: any) {
      setErrorMsg(err.message);
      toast.error(err.message);
    } finally {
      setTimerBusy(false);
    }
  };

  const handleSubmit = async (intent: 'DRAFT' | 'SAVED') => {
    setSavingIntent(intent);
    setErrorMsg(null);
    try {
      const payload = {
        intent,
        activity_date: activityDate,
        activity_type: activityType,
        sub_activity: subActivity || null,
        student_id: studentId || null,
        course_id: courseId || null,
        ticket_id: ticketId || null,
        is_ticket_linked: Boolean(ticketId || isTicketLinked),
        mock_interview_id: mockInterviewId || null,
        onboarding_case_id: onboardingCaseId || null,
        entry_method: entryMethod,
        start_time: startTime || null,
        end_time: endTime || null,
        crosses_midnight: crossesMidnight,
        description,
        work_status: workStatus || null,
        remarks: remarks || null,
        retroactive_reason: retroactiveReason || null,
      };

      const isEditing = Boolean(initialEntry?.id);
      const url = isEditing
        ? `/api/consultant/timesheets/${initialEntry!.id}`
        : '/api/consultant/timesheets';
      const method = isEditing ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save activity.');
      }

      setIsDirty(false);
      toast.success(
        intent === 'DRAFT'
          ? 'Activity saved as Draft.'
          : 'Activity saved to your timesheet.'
      );

      if (onSaved) {
        onSaved(json.entry);
      } else {
        router.push('/consultant/timesheet');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to save activity.');
      toast.error(err.message || 'Unable to save activity.');
    } finally {
      setSavingIntent(null);
    }
  };

  const formatTimerClock = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const isPastDate = activityDate < todayYmd;

  return (
    <Card className="border-slate-200 bg-white shadow-sm">
      <CardHeader className="border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <CardTitle className="text-lg font-bold text-slate-900">
            {initialEntry ? 'Edit Timesheet Activity' : 'Add Timesheet Activity'}
          </CardTitle>
          <p className="text-xs text-slate-500 mt-0.5">
            Record time spent supporting SAP students or internal responsibilities (Asia/Kolkata).
          </p>
        </div>

        {/* Method B: Start / Stop Timer */}
        {!initialEntry && (
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <Clock className="h-4 w-4 text-[#0A6ED1]" />
            <span className="font-mono text-sm font-semibold text-slate-800 min-w-[70px]">
              {formatTimerClock(elapsedSeconds)}
            </span>
            {!activeTimer ? (
              <Button
                type="button"
                size="sm"
                onClick={handleStartTimer}
                disabled={timerBusy}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Play className="h-3.5 w-3.5 mr-1" />
                START TIMER
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handlePauseOrResumeTimer(activeTimer.is_paused ? 'RESUME' : 'PAUSE')}
                  disabled={timerBusy}
                  className={
                    activeTimer.is_paused
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-amber-500 hover:bg-amber-600 text-white'
                  }
                >
                  {activeTimer.is_paused ? (
                    <>
                      <Play className="h-3.5 w-3.5 mr-1" />
                      RESUME
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 mr-1" />
                      PAUSE
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleStopTimer}
                  disabled={timerBusy}
                  className="bg-rose-600 hover:bg-rose-700 text-white"
                >
                  <Square className="h-3.5 w-3.5 mr-1" />
                  STOP TIMER
                </Button>
              </>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-6 space-y-5">
        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {initialEntry?.status === 'RETURNED' && initialEntry.return_reason && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <span className="font-semibold">Returned for Correction:</span> {initialEntry.return_reason}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* 1. Consultant Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Consultant Name
            </label>
            <Input
              value={initialEntry?.consultant_name || user?.full_name || ''}
              readOnly
              disabled
              className="bg-slate-50 text-slate-600"
            />
          </div>

          {/* 2. Activity Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Activity Date <span className="text-rose-500">*</span>
            </label>
            <Input
              type="date"
              value={activityDate}
              onChange={(e) => {
                setActivityDate(e.target.value);
                setIsDirty(true);
              }}
            />
          </div>

          {/* 3. Activity Type */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Activity Type <span className="text-rose-500">*</span>
            </label>
            <select
              value={activityType}
              onChange={(e) => {
                setActivityType(e.target.value as TimesheetActivityType);
                setSubActivity('');
                setIsDirty(true);
              }}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
            >
              {TIMESHEET_ACTIVITY_CATEGORIES.map((c) => (
                <option key={c.type} value={c.type}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 4. Searchable Student */}
          <div className="relative">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Student {selectedCategory.requiresStudent && <span className="text-rose-500">*</span>}
            </label>
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
              <Input
                value={studentSearch}
                placeholder={
                  selectedCategory.requiresStudent
                    ? 'Search enrolled student...'
                    : 'Optional for internal work...'
                }
                onFocus={() => setStudentDropdownOpen(true)}
                onChange={(e) => {
                  setStudentSearch(e.target.value);
                  if (studentId) setStudentId('');
                  setStudentDropdownOpen(true);
                  setIsDirty(true);
                }}
                className="pl-9"
              />
            </div>
            {studentDropdownOpen && (
              <div className="absolute z-30 mt-1 w-full max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                {!selectedCategory.requiresStudent && (
                  <button
                    type="button"
                    onClick={() => {
                      setStudentId('');
                      setStudentSearch('');
                      setCourseId('');
                      setStudentDropdownOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-slate-500 hover:bg-slate-50 border-b border-slate-100"
                  >
                    None (Internal / Non-student activity)
                  </button>
                )}
                {students.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-slate-400">No matching students</div>
                ) : (
                  students.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSelectStudent(s)}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex items-center justify-between"
                    >
                      <span className="font-medium text-slate-800">{s.full_name}</span>
                      <span className="text-slate-400">{s.student_code || ''}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 5. Course */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Course
            </label>
            <select
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setIsDirty(true);
              }}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
            >
              <option value="">Select course...</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Method A: Time Entry & Duration */}
        <div className="space-y-2 bg-slate-50/70 p-4 rounded-xl border border-slate-200">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Start Time (IST) <span className="text-rose-500">*</span>
              </label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value);
                  setIsDirty(true);
                }}
                className={timeValidationError ? 'border-rose-400 focus:border-rose-500' : ''}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                End Time (IST) <span className="text-rose-500">*</span>
              </label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setIsDirty(true);
                }}
                className={timeValidationError ? 'border-rose-400 focus:border-rose-500' : ''}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Calculated Duration
              </label>
              <div className="h-10 px-3 rounded-lg border border-slate-200 bg-white flex items-center justify-between text-sm font-semibold text-slate-800">
                <span>
                  {calculatedDuration
                    ? formatDurationHoursMinutes(calculatedDuration.durationMinutes)
                    : '00 Hours 00 Minutes'}
                </span>
                {calculatedDuration?.crossesMidnight && (
                  <Badge variant="info" className="text-[10px]">
                    +1 Day
                  </Badge>
                )}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={crossesMidnight}
                onChange={(e) => {
                  setCrossesMidnight(e.target.checked);
                  setIsDirty(true);
                }}
                className="rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1]"
              />
              <span>Activity crosses midnight (+1 day)</span>
            </label>
            {timeValidationError && (
              <span className="text-xs font-medium text-rose-600 flex items-center gap-1">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {timeValidationError}
              </span>
            )}
          </div>
        </div>

        {/* Work Description, Status & Remarks */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Work Description{' '}
              {selectedCategory.descriptionMandatory && <span className="text-rose-500">*</span>}
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Describe the work completed, issues resolved, or guidance provided..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
            />
          </div>
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Work Status
              </label>
              <select
                value={workStatus}
                onChange={(e) => {
                  setWorkStatus(e.target.value);
                  setIsDirty(true);
                }}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
              >
                {TIMESHEET_WORK_STATUSES.map((ws) => (
                  <option key={ws} value={ws}>
                    {ws}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Remarks (Optional)
              </label>
              <Input
                value={remarks}
                onChange={(e) => {
                  setRemarks(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Any follow-up notes..."
              />
            </div>
          </div>
        </div>

        {isPastDate && initialEntry && initialEntry.status !== 'DRAFT' && initialEntry.status !== 'RETURNED' && (
          <div>
            <label className="block text-xs font-semibold text-amber-700 mb-1">
              Retroactive Edit Reason <span className="text-rose-500">*</span>
            </label>
            <Input
              value={retroactiveReason}
              onChange={(e) => {
                setRetroactiveReason(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Explain why a past finalized activity is being modified..."
            />
          </div>
        )}

        {/* Mandatory Two-Button Action Bar */}
        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-3">
          {(!initialEntry || initialEntry.status === 'DRAFT') && (
            <Button
              type="button"
              variant="outline"
              onClick={() => handleSubmit('DRAFT')}
              disabled={savingIntent !== null}
              className="border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold"
            >
              <FileEdit className="h-4 w-4 mr-1.5" />
              {savingIntent === 'DRAFT' ? 'Saving Draft...' : 'SAVE AS DRAFT'}
            </Button>
          )}
          <Button
            type="button"
            onClick={() => handleSubmit('SAVED')}
            disabled={savingIntent !== null || Boolean(timeValidationError)}
            className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white font-semibold"
          >
            <Save className="h-4 w-4 mr-1.5" />
            {savingIntent === 'SAVED' ? 'Saving...' : 'SAVE'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
