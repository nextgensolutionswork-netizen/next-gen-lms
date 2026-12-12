import type { TopicScheduleItem } from '@/types';

export type CoursePlanDurationDays = 30 | 45 | 60 | 90;

export const COURSE_PLAN_DURATION_OPTIONS: Array<{
  days: CoursePlanDurationDays;
  multiplier: number;
  label: string;
}> = [
  { days: 30, multiplier: 1, label: '30 Days (Standard)' },
  { days: 45, multiplier: 1.5, label: '45 Days (1.5x)' },
  { days: 60, multiplier: 2, label: '60 Days (2x)' },
  { days: 90, multiplier: 3, label: '90 Days (3x)' },
];

export interface CoursePlanTemplateItem {
  module: string;
  topic: string;
  baseDays: number;
}

/**
 * Authoritative 30-day SAP FICO + S/4HANA + Project Execution plan (excluding Sundays).
 * Total baseDays = 30 (GL: 2, AP: 5, AR: 5, CO: 5, S4 HANA: 8, Project Execution: 5).
 */
export const SAP_FICO_30_DAY_PLAN: CoursePlanTemplateItem[] = [
  // Module 1: General Ledger (2 Days)
  {
    module: 'General Ledger',
    topic:
      'Enterprise Structure, General Ledger Accounting New, Basic Controlling Area Basic Setting, GL Master Data & Transaction Data, Park, Hold and Reference Doc',
    baseDays: 1,
  },
  {
    module: 'General Ledger',
    topic: 'General Ledger Mock',
    baseDays: 1,
  },

  // Module 2: Accounts Payable (5 Days)
  {
    module: 'Accounts Payable',
    topic: 'AP Configurations, AP Master Data & Transaction Data, Advance Payments',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'Reversals, Payment Terms and Cash Discounts, House Banking',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'Automatic Payment Program, GST, WHT',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'MM & FI-MM Integrations, Standard & MAV Configurations, P2P Cycle',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'AP MOCK',
    baseDays: 1,
  },

  // Module 3: Accounts Receivable (5 Days)
  {
    module: 'Accounts Receivable',
    topic: 'AR Configurations',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'AR Master Data & Transaction Data, Advance Payments',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'Dunning',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'SD & FI-SD Integrations, O2C Cycle',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'AR MOCK',
    baseDays: 1,
  },

  // Module 4: Controlling (5 Days)
  {
    module: 'Controlling',
    topic: 'Cost Element Accounting',
    baseDays: 1,
  },
  {
    module: 'Controlling',
    topic: 'Cost Center Accounting',
    baseDays: 1,
  },
  {
    module: 'Controlling',
    topic: 'Profit Center Accounting',
    baseDays: 1,
  },
  {
    module: 'Controlling',
    topic: 'Internal Orders',
    baseDays: 1,
  },
  {
    module: 'Controlling',
    topic: 'Controlling Mock',
    baseDays: 1,
  },

  // Module 5: S4 HANA (8 Days)
  {
    module: 'S4 HANA',
    topic: 'GL Changes, Customer & Vendor Business Partner',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'Asset Accounting',
    baseDays: 5,
  },
  {
    module: 'S4 HANA',
    topic: 'House Banking & Fiori Apps, Ledger & Currencies',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'S4 Hana Mock',
    baseDays: 1,
  },

  // Module 6: Project Execution (5 Days)
  {
    module: 'Project Execution',
    topic: 'Project Planning & Business Blue Print',
    baseDays: 1,
  },
  {
    module: 'Project Execution',
    topic: 'KDS Preparation',
    baseDays: 1,
  },
  {
    module: 'Project Execution',
    topic: 'Implementation Testing',
    baseDays: 3,
  },
];

function parseIsoDate(dateStr: string): Date {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function nextWorkingDay(date: Date): Date {
  const d = new Date(date.getTime());
  while (d.getUTCDay() === 0) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}

function advanceWorkingDays(start: Date, workingDaysCount: number): Date {
  let d = nextWorkingDay(start);
  let remaining = Math.max(0, workingDaysCount - 1);
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) {
      remaining -= 1;
    }
  }
  return d;
}

/**
 * Generates a complete Course Plan vs Actual schedule for 30, 45, 60, or 90 days
 * excluding Sundays.
 */
export function generateCoursePlanSchedule(
  durationDays: CoursePlanDurationDays,
  startDateStr?: string | null
): {
  course_duration: string;
  planned_start_date: string;
  planned_end_date: string;
  topic_schedule: TopicScheduleItem[];
} {
  const option =
    COURSE_PLAN_DURATION_OPTIONS.find((o) => o.days === durationDays) ||
    COURSE_PLAN_DURATION_OPTIONS[0];

  const baseStart = startDateStr
    ? parseIsoDate(startDateStr)
    : parseIsoDate(new Date().toISOString().slice(0, 10));

  let cursor = nextWorkingDay(baseStart);
  const overallStart = formatIsoDate(cursor);
  let overallEnd = overallStart;

  let cumBase = 0;
  const topic_schedule: TopicScheduleItem[] = SAP_FICO_30_DAY_PLAN.map((item) => {
    const prevScaled = Math.round(cumBase * option.multiplier);
    cumBase += item.baseDays;
    const nextScaled = Math.round(cumBase * option.multiplier);
    const scaledDays = Math.max(1, nextScaled - prevScaled);

    const rowStart = nextWorkingDay(cursor);
    const rowEnd = advanceWorkingDays(rowStart, scaledDays);

    const plannedStartStr = formatIsoDate(rowStart);
    const plannedEndStr = formatIsoDate(rowEnd);
    overallEnd = plannedEndStr;

    const nextCursor = new Date(rowEnd.getTime());
    nextCursor.setUTCDate(nextCursor.getUTCDate() + 1);
    cursor = nextWorkingDay(nextCursor);

    return {
      id: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `topic-${Math.random().toString(36).slice(2)}`,
      module: item.module,
      topic: item.topic,
      days: scaledDays,
      planned_start_date: plannedStartStr,
      planned_end_date: plannedEndStr,
      actual_start_date: '',
      actual_end_date: '',
      status: 'Upcoming',
    };
  });

  return {
    course_duration: `${option.days} Days`,
    planned_start_date: overallStart,
    planned_end_date: overallEnd,
    topic_schedule,
  };
}

