import { describe, expect, it } from 'vitest';
import {
  buildCalendarWeekBuckets,
  formatYmdDisplay,
  getCalendarWeekNumberForYmd,
  type DailyBreakdownItem,
} from '@/lib/utils/calendar-week';
import { formatDurationHhMm } from '@/lib/utils/timesheet-utils';

function buildMonthBreakdown(year: number, month: number): DailyBreakdownItem[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const list: DailyBreakdownItem[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    list.push({
      date: dt.toISOString().slice(0, 10),
      dayOfMonth: d,
      weekday: dt.getUTCDay(),
      entries: 0,
      finalizedMinutes: 0,
      approvedMinutes: 0,
    });
  }
  return list;
}

describe('Calendar Heatmap & Week-wise Comparison Synchronization', () => {
  it('maps December 2026 dates accurately to Sunday-to-Saturday calendar weeks', () => {
    // Dec 1, 2026 is Tuesday (weekday 2)
    expect(getCalendarWeekNumberForYmd('2026-12-01')).toBe(1);
    expect(getCalendarWeekNumberForYmd('2026-12-05')).toBe(1); // Sat

    expect(getCalendarWeekNumberForYmd('2026-12-06')).toBe(2); // Sun
    expect(getCalendarWeekNumberForYmd('2026-12-07')).toBe(2); // Mon (Prompt example)
    expect(getCalendarWeekNumberForYmd('2026-12-12')).toBe(2); // Sat

    expect(getCalendarWeekNumberForYmd('2026-12-13')).toBe(3); // Sun
    expect(getCalendarWeekNumberForYmd('2026-12-19')).toBe(3); // Sat

    expect(getCalendarWeekNumberForYmd('2026-12-20')).toBe(4); // Sun
    expect(getCalendarWeekNumberForYmd('2026-12-26')).toBe(4); // Sat (Prompt example)

    expect(getCalendarWeekNumberForYmd('2026-12-27')).toBe(5); // Sun
    expect(getCalendarWeekNumberForYmd('2026-12-31')).toBe(5); // Thu
  });

  it('handles month boundaries without timezone shifting', () => {
    expect(getCalendarWeekNumberForYmd('2026-11-30')).toBe(5);
    expect(getCalendarWeekNumberForYmd('2026-12-01')).toBe(1);
    expect(getCalendarWeekNumberForYmd('2026-12-31')).toBe(5);
    expect(getCalendarWeekNumberForYmd('2027-01-01')).toBe(1);

    expect(formatYmdDisplay('2026-12-26')).toBe('26 Dec 2026');
    expect(formatYmdDisplay('2026-12-07')).toBe('7 Dec 2026');
    expect(formatYmdDisplay('2027-01-01')).toBe('1 Jan 2027');
  });

  it('preserves full Sunday-to-Saturday weekly totals and handles empty days', () => {
    const dec = buildMonthBreakdown(2026, 12);
    const setDay = (date: string, entries: number, minutes: number) => {
      const row = dec.find((d) => d.date === date);
      if (row) {
        row.entries = entries;
        row.finalizedMinutes = minutes;
      }
    };

    // Week 2 data (including 7 Dec)
    setDay('2026-12-07', 2, 90);
    setDay('2026-12-09', 1, 30);

    // Week 4 data (totalling 3 activities and 01:38 hrs = 98 mins, matching prompt example)
    setDay('2026-12-22', 1, 38);
    setDay('2026-12-26', 2, 60);

    const weeks = buildCalendarWeekBuckets(dec);
    expect(weeks).toHaveLength(5);

    const week2 = weeks.find((w) => w.weekNumber === 2)!;
    expect(week2.startDate).toBe('2026-12-06');
    expect(week2.endDate).toBe('2026-12-12');
    expect(week2.entries).toBe(3);
    expect(formatDurationHhMm(week2.minutes)).toBe('02:00');

    const week4 = weeks.find((w) => w.weekNumber === 4)!;
    expect(week4.startDate).toBe('2026-12-20');
    expect(week4.endDate).toBe('2026-12-26');
    expect(week4.entries).toBe(3);
    expect(formatDurationHhMm(week4.minutes)).toBe('01:38');

    // Empty day has 0 activities and 00:00 hrs
    const emptyDay = dec.find((d) => d.date === '2026-12-15')!;
    expect(emptyDay.entries).toBe(0);
    expect(formatDurationHhMm(emptyDay.finalizedMinutes)).toBe('00:00');

    // Updating a day entry immediately updates the recomputed week total
    setDay('2026-12-26', 3, 90);
    const updatedWeek4 = buildCalendarWeekBuckets(dec).find((w) => w.weekNumber === 4)!;
    expect(updatedWeek4.entries).toBe(4);
    expect(formatDurationHhMm(updatedWeek4.minutes)).toBe('02:08');
  });
});
