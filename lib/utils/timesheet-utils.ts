import {
  getKolkataTodayYmd,
  isValidYmd,
  resolveKolkataDateRange,
} from '@/lib/utils/kolkata-date';
import type {
  ConsultantTimesheetEntry,
  TimesheetActivityType,
  TimesheetEntryStatus,
} from '@/types';

export interface ActivityCategoryDefinition {
  type: TimesheetActivityType;
  label: string;
  requiresStudent: boolean;
  descriptionMandatory: boolean;
  subActivities: string[];
}

export const TIMESHEET_ACTIVITY_CATEGORIES: ActivityCategoryDefinition[] = [
  {
    type: 'ONBOARDING',
    label: 'Onboarding',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'Student onboarding',
      'Student orientation',
      'LMS access guidance',
      'Initial student setup',
      'Server access coordination',
    ],
  },
  {
    type: 'STUDENT_TRACKING',
    label: 'Student Tracking',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'Calling students',
      'Student progress tracking',
      'Practice follow-ups',
      'Pending task follow-ups',
      'Course progress discussions',
    ],
  },
  {
    type: 'ERROR_SOLVING',
    label: 'Error Solving',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'SAP configuration errors',
      'Ticket resolution',
      'Practice errors',
      'Transaction errors',
      'System troubleshooting',
    ],
  },
  {
    type: 'CONCEPTUAL_DOUBTS',
    label: 'Conceptual Doubts',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'SAP FICO doubts',
      'SAP MM doubts',
      'SAP SD doubts',
      'SAP ABAP doubts',
      'Configuration explanations',
      'Functional concept explanations',
    ],
  },
  {
    type: 'MOCK_INTERVIEWS',
    label: 'Mock Interviews',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'Conducting mock interviews',
      'Evaluating students',
      'Giving feedback',
      'Interview preparation support',
    ],
  },
  {
    type: 'RESUME_REVIEW',
    label: 'Resume Review',
    requiresStudent: true,
    descriptionMandatory: false,
    subActivities: [
      'Resume preparation',
      'Resume corrections',
      'Experience/project discussion',
      'Resume verification',
      'Resume improvement feedback',
    ],
  },
  {
    type: 'OTHERS',
    label: 'Others',
    requiresStudent: false,
    descriptionMandatory: true,
    subActivities: [
      'Internal meetings',
      'Documentation',
      'Training preparation',
      'Other consultant responsibilities',
    ],
  },
];

export const ACTIVITY_CATEGORY_MAP: Record<TimesheetActivityType, ActivityCategoryDefinition> =
  Object.fromEntries(
    TIMESHEET_ACTIVITY_CATEGORIES.map((c) => [c.type, c])
  ) as Record<TimesheetActivityType, ActivityCategoryDefinition>;

export function getActivityTypeLabel(type: TimesheetActivityType | string): string {
  return ACTIVITY_CATEGORY_MAP[type as TimesheetActivityType]?.label || type;
}

export const TIMESHEET_WORK_STATUSES = [
  'Completed',
  'In Progress',
  'Waiting for Student',
  'Resolved',
  'Follow-up Required',
] as const;

/**
 * Formats total minutes as "HH Hours MM Minutes" (e.g. "06 Hours 45 Minutes").
 */
export function formatDurationHoursMinutes(totalMinutes: number | null | undefined): string {
  const safe = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  return `${hh} Hours ${mm} Minutes`;
}

/**
 * Formats total minutes compactly as "HHh MMm" for tight table cells/charts.
 */
export function formatDurationCompact(totalMinutes: number | null | undefined): string {
  const safe = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`;
}

/**
 * Formats total minutes as "HH:MM" (e.g., 330 -> "05:30").
 */
export function formatDurationHhMm(totalMinutes: number | null | undefined): string {
  const safe = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Resolves configured target working minutes from consultant_shift, or null if unconfigured.
 */
export function resolveConsultantTargetMinutes(shift?: string | null): number | null {
  if (!shift) return null;
  if (shift === '9_to_6') return 480; // 8h working target (1h break)
  if (shift === '6_to_2') return 480; // 8h
  if (shift === '2_to_10') return 480; // 8h
  return null;
}

/**
 * Parses a time string ("HH:mm", "HH:mm:ss", or "10:00 AM" / "02:30 PM") into minutes since midnight [0..1439].
 */
export function parseTimeToMinutes(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();

  // 12-hour format: HH:MM AM/PM
  const ampmMatch = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (ampmMatch) {
    let hour = Number(ampmMatch[1]);
    const min = Number(ampmMatch[2]);
    const period = ampmMatch[3];
    if (hour < 1 || hour > 12 || min < 0 || min > 59) return null;
    if (period === 'AM' && hour === 12) hour = 0;
    if (period === 'PM' && hour !== 12) hour += 12;
    return hour * 60 + min;
  }

  // 24-hour format: HH:MM or HH:MM:SS
  const h24Match = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (h24Match) {
    const hour = Number(h24Match[1]);
    const min = Number(h24Match[2]);
    if (hour < 0 || hour > 23 || min < 0 || min > 59) return null;
    return hour * 60 + min;
  }

  return null;
}

/**
 * Normalizes any valid time string to "HH:mm" (24-hour).
 */
export function normalizeTo24HourTime(raw: string | null | undefined): string | null {
  const mins = parseTimeToMinutes(raw);
  if (mins === null) return null;
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Formats "HH:mm" or ISO timestamp to user-friendly IST "hh:mm AM/PM".
 */
export function formatIstTimeDisplay(raw: string | null | undefined): string {
  if (!raw) return '—';
  const mins = parseTimeToMinutes(raw);
  if (mins !== null) {
    const h24 = Math.floor(mins / 60);
    const m = mins % 60;
    const period = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return String(raw);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

/**
 * Converts (activityDate YYYY-MM-DD, time HH:mm in Asia/Kolkata) to a UTC ISO timestamp.
 * Asia/Kolkata is fixed UTC+05:30 (no DST).
 */
export function kolkataDateTimeToUtcIso(
  activityDate: string,
  timeStr: string,
  addDays: number = 0
): string | null {
  if (!isValidYmd(activityDate)) return null;
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return null;
  const [y, m, d] = activityDate.split('-').map(Number);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  // Build UTC timestamp corresponding to IST time: subtract 5h 30m
  const utcMs = Date.UTC(y, m - 1, d + addDays, hh, mm, 0, 0) - 330 * 60 * 1000;
  return new Date(utcMs).toISOString();
}

export interface ComputedTimeInterval {
  startedAtIso: string;
  endedAtIso: string;
  startTimeIst: string;
  endTimeIst: string;
  crossesMidnight: boolean;
  durationMinutes: number;
}

/**
 * Server-authoritative time interval and duration calculation.
 * Supports midnight crossing (e.g., 23:00 -> 01:30 = 150 minutes) when allowMidnightCrossing is true
 * or when endTime < startTime. Rejects zero-minute finalized entries if requirePositiveDuration is true.
 */
export function computeTimesheetInterval(params: {
  activityDate: string;
  startTime: string;
  endTime: string;
  allowMidnightCrossing?: boolean;
  requirePositiveDuration?: boolean;
}): { ok: true; interval: ComputedTimeInterval } | { ok: false; error: string } {
  const { activityDate, startTime, endTime, allowMidnightCrossing = false, requirePositiveDuration = true } = params;

  if (!isValidYmd(activityDate)) {
    return { ok: false, error: 'Invalid activity date. Expected YYYY-MM-DD.' };
  }

  const startMins = parseTimeToMinutes(startTime);
  const endMins = parseTimeToMinutes(endTime);
  if (startMins === null || endMins === null) {
    return { ok: false, error: 'Invalid start or end time format.' };
  }

  let crossesMidnight = false;
  let durationMinutes = endMins - startMins;

  if (durationMinutes < 0) {
    if (!allowMidnightCrossing) {
      return { ok: false, error: 'End Time (IST) must be greater than Start Time (IST).' };
    }
    crossesMidnight = true;
    durationMinutes = 1440 - startMins + endMins;
  }

  if (requirePositiveDuration && durationMinutes <= 0) {
    return { ok: false, error: 'End Time (IST) must be greater than Start Time (IST) (minimum 1 minute).' };
  }

  if (durationMinutes > 24 * 60) {
    return { ok: false, error: 'Single activity duration cannot exceed 24 hours.' };
  }

  const startTimeIst = normalizeTo24HourTime(startTime)!;
  const endTimeIst = normalizeTo24HourTime(endTime)!;
  const startedAtIso = kolkataDateTimeToUtcIso(activityDate, startTimeIst, 0)!;
  const endedAtIso = kolkataDateTimeToUtcIso(activityDate, endTimeIst, crossesMidnight ? 1 : 0)!;

  return {
    ok: true,
    interval: {
      startedAtIso,
      endedAtIso,
      startTimeIst,
      endTimeIst,
      crossesMidnight,
      durationMinutes,
    },
  };
}

/**
 * Checks whether two [startMs, endMs) intervals overlap.
 * Adjacent intervals (e.g., 09:30-10:00 and 10:00-11:15) do NOT overlap.
 */
export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && startB < endA;
}

export function getEntryTimeBoundsMs(entry: Pick<ConsultantTimesheetEntry, 'activity_date' | 'started_at' | 'ended_at' | 'start_time_ist' | 'end_time_ist' | 'crosses_midnight'>): { startMs: number; endMs: number } | null {
  if (entry.started_at && entry.ended_at) {
    const s = Date.parse(entry.started_at);
    const e = Date.parse(entry.ended_at);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
      return { startMs: s, endMs: e };
    }
  }
  if (entry.activity_date && entry.start_time_ist && entry.end_time_ist) {
    const sIso = kolkataDateTimeToUtcIso(entry.activity_date, entry.start_time_ist, 0);
    const eIso = kolkataDateTimeToUtcIso(entry.activity_date, entry.end_time_ist, entry.crosses_midnight ? 1 : 0);
    if (sIso && eIso) {
      const s = Date.parse(sIso);
      const e = Date.parse(eIso);
      if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) {
        return { startMs: s, endMs: e };
      }
    }
  }
  return null;
}

/**
 * Statuses that count toward finalized/provisional non-draft hours (SAVED, SUBMITTED, APPROVED, RETURNED).
 * DRAFT entries are NEVER counted in finalized hours.
 */
export const NON_DRAFT_STATUSES: ReadonlySet<TimesheetEntryStatus> = new Set([
  'SAVED',
  'SUBMITTED',
  'APPROVED',
  'RETURNED',
]);

export function isNonDraftStatus(status: TimesheetEntryStatus): boolean {
  return NON_DRAFT_STATUSES.has(status);
}

/**
 * Returns Asia/Kolkata date string (YYYY-MM-DD) for an ISO timestamp.
 */
export function isoToKolkataYmd(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return getKolkataTodayYmd();
  return getKolkataTodayYmd(d);
}

/**
 * Returns Asia/Kolkata HH:mm string for an ISO timestamp.
 */
export function isoToKolkataHm(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '00:00';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hh === '24' ? '00' : hh}:${mm}`;
}

/**
 * Resolves reporting presets (today, yesterday, this_week, last_week, this_month, last_month, custom)
 * in Asia/Kolkata timezone. Weekly uses Monday through Sunday.
 */
export function resolveTimesheetDateRange(
  preset: string | undefined | null,
  customFrom?: string | null,
  customTo?: string | null,
  now: Date = new Date()
): { from?: string; to?: string } {
  const today = getKolkataTodayYmd(now);
  const [y, m, d] = today.split('-').map(Number);

  const addDays = (ymd: string, delta: number) => {
    const [yy, mm, dd] = ymd.split('-').map(Number);
    return new Date(Date.UTC(yy, mm - 1, dd + delta)).toISOString().slice(0, 10);
  };

  if (preset === 'yesterday') {
    const yest = addDays(today, -1);
    return { from: yest, to: yest };
  }

  if (preset === 'last_week') {
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
    const thisMonday = addDays(today, -daysSinceMonday);
    const lastMonday = addDays(thisMonday, -7);
    const lastSunday = addDays(lastMonday, 6);
    return { from: lastMonday, to: lastSunday };
  }

  return resolveKolkataDateRange(preset as any, customFrom, customTo, now);
}

/**
 * Generates RFC 4180 compliant CSV text from headers and rows.
 */
export function buildCsvString(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    if (typeof val === 'number') return String(val);
    const raw = String(val);
    const isNumericNeg = /^-\d+(\.\d+)?$/.test(raw);
    const str = !isNumericNeg && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');
}
