export interface DailyBreakdownItem {
  date: string; // YYYY-MM-DD
  dayOfMonth: number;
  weekday: number; // 0=Sun..6=Sat
  entries: number;
  studentsSupported?: number;
  finalizedMinutes: number;
  approvedMinutes?: number;
  submittedMinutes?: number;
  approvalStatus?: string;
}

export interface CalendarWeekBucket {
  weekNumber: number;
  weekLabel: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  entries: number;
  minutes: number;
  approvedMinutes: number;
}

/**
 * Pure timezone-safe parser for YYYY-MM-DD keys.
 * Returns null if the string is not a valid calendar date key.
 */
export function parseYmdParts(ymd?: string | null): { year: number; month: number; day: number } | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { year: y, month: m, day: d };
}

/**
 * Returns the 1-indexed Sunday-to-Saturday calendar week row number for a YYYY-MM-DD date
 * within its own calendar month.
 *
 * Example (December 2026, where Dec 1 is Tuesday / weekday 2):
 * - Week 1: Dec 1 – Dec 5
 * - Week 2: Dec 6 – Dec 12 (Dec 7 -> Week 2)
 * - Week 3: Dec 13 – Dec 19
 * - Week 4: Dec 20 – Dec 26 (Dec 26 -> Week 4)
 * - Week 5: Dec 27 – Dec 31
 */
export function getCalendarWeekNumberForYmd(ymd: string): number {
  const parts = parseYmdParts(ymd);
  if (!parts) return 0;
  const firstOfMonthWeekday = new Date(Date.UTC(parts.year, parts.month - 1, 1)).getUTCDay();
  return Math.floor((parts.day - 1 + firstOfMonthWeekday) / 7) + 1;
}

/**
 * Groups a month's dailyBreakdown entries into Sunday-to-Saturday calendar week buckets
 * consistent with the Calendar Heatmap grid. Keeps each week's true total activity count
 * and minutes untouched.
 */
export function buildCalendarWeekBuckets(
  dailyBreakdown: DailyBreakdownItem[]
): CalendarWeekBucket[] {
  const buckets = new Map<number, CalendarWeekBucket>();

  for (const d of dailyBreakdown || []) {
    const weekNumber = getCalendarWeekNumberForYmd(d.date);
    if (weekNumber <= 0) continue;

    const existing = buckets.get(weekNumber);
    if (!existing) {
      buckets.set(weekNumber, {
        weekNumber,
        weekLabel: `Week ${weekNumber}`,
        startDate: d.date,
        endDate: d.date,
        entries: d.entries || 0,
        minutes: d.finalizedMinutes || 0,
        approvedMinutes: d.approvedMinutes || 0,
      });
    } else {
      if (d.date < existing.startDate) existing.startDate = d.date;
      if (d.date > existing.endDate) existing.endDate = d.date;
      existing.entries += d.entries || 0;
      existing.minutes += d.finalizedMinutes || 0;
      existing.approvedMinutes += d.approvedMinutes || 0;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.weekNumber - b.weekNumber);
}

/**
 * Formats a YYYY-MM-DD key into a readable local-safe label (e.g. "26 Dec 2026")
 * without timezone shifting.
 */
const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function formatYmdDisplay(ymd: string): string {
  const parts = parseYmdParts(ymd);
  if (!parts) return ymd;
  return `${parts.day} ${SHORT_MONTHS[parts.month - 1]} ${parts.year}`;
}
