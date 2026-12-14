import { describe, it, expect } from 'vitest';
import {
  generateCoursePlanSchedule,
  SAP_FICO_30_DAY_PLAN,
  type CoursePlanDurationDays,
} from '@/lib/data/course-plan-templates';

describe('Course Plan vs Actual Schedule Generator', () => {
  it('sums base 30-day template to 26 working days across all 6 modules', () => {
    const totalBase = SAP_FICO_30_DAY_PLAN.reduce((sum, item) => sum + item.baseDays, 0);
    expect(totalBase).toBe(26);
    const modules = Array.from(new Set(SAP_FICO_30_DAY_PLAN.map((i) => i.module)));
    expect(modules).toEqual([
      'General Ledger',
      'Accounts Payable',
      'Accounts Receivable',
      'Controlling',
      'S4 HANA',
      'Project Preparation',
    ]);
  });

  it.each([30, 45, 60, 90] as CoursePlanDurationDays[])(
    'generates scaled working days for %d-day plan and skips all Sundays',
    (planDays) => {
      // Start on a Sunday (2026-12-13) to verify Sunday-skipping on start date too
      const result = generateCoursePlanSchedule(planDays, '2026-12-13');
      expect(result.course_duration).toBe(`${planDays} Days`);
      const totalDays = result.topic_schedule.reduce((sum, row) => sum + row.days, 0);
      expect(totalDays).toBeGreaterThanOrEqual(26);

      // Verify start date snapped to Monday 2026-12-14
      expect(result.planned_start_date).toBe('2026-12-14');

      for (const row of result.topic_schedule) {
        expect(row.planned_start_date).toBeTruthy();
        expect(row.planned_end_date).toBeTruthy();
        const startDay = new Date(`${row.planned_start_date}T00:00:00Z`).getUTCDay();
        const endDay = new Date(`${row.planned_end_date}T00:00:00Z`).getUTCDay();
        expect(startDay).not.toBe(0);
        expect(endDay).not.toBe(0);
      }
    }
  );
});

