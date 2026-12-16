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
  dayStart?: number;
  dayEnd?: number;
}

/**
 * Authoritative 30-day SAP FICO + S/4HANA + Project Preparation plan (26 working days, excluding Sundays).
 * Exact 1-to-1 topic breakdown by day (Day 1 to Day 26).
 */
export const SAP_FICO_30_DAY_PLAN: CoursePlanTemplateItem[] = [
  // Module 1: General Ledger (3 Days: Day 1 - Day 3)
  { module: 'General Ledger', topic: 'Enterprise Structure', baseDays: 1, dayStart: 1, dayEnd: 1 },
  { module: 'General Ledger', topic: 'Financial Accounting Global Settings', baseDays: 1, dayStart: 1, dayEnd: 1 },
  { module: 'General Ledger', topic: 'General Ledger Accounting', baseDays: 1, dayStart: 1, dayEnd: 1 },
  { module: 'General Ledger', topic: 'Controlling Area Basic Setting', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'General Ledger', topic: 'Accounting Concepts', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'General Ledger', topic: 'GL Master Data', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'General Ledger', topic: 'GL Transaction Data', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'General Ledger', topic: 'Park, Hold and Reference Doc', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'General Ledger', topic: 'General Ledger Mock', baseDays: 1, dayStart: 3, dayEnd: 3 },

  // Module 2: Accounts Payable (6 Days: Day 4 - Day 9)
  { module: 'Accounts Payable', topic: 'AP Configurations', baseDays: 1, dayStart: 4, dayEnd: 4 },
  { module: 'Accounts Payable', topic: 'AP Master Data', baseDays: 1, dayStart: 4, dayEnd: 4 },
  { module: 'Accounts Payable', topic: 'AP Transaction Data', baseDays: 1, dayStart: 4, dayEnd: 4 },
  { module: 'Accounts Payable', topic: 'Advance Payments', baseDays: 1, dayStart: 4, dayEnd: 4 },
  { module: 'Accounts Payable', topic: 'Reversals', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Accounts Payable', topic: 'Payment Terms', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Accounts Payable', topic: 'Cash Discounts', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Accounts Payable', topic: 'House Banking', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Accounts Payable', topic: 'Automatic Payment Program', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Accounts Payable', topic: 'GST / VAT / TAX', baseDays: 1, dayStart: 6, dayEnd: 6 },
  { module: 'Accounts Payable', topic: 'Withholding Tax / TDS', baseDays: 1, dayStart: 6, dayEnd: 6 },
  { module: 'Accounts Payable', topic: 'MM Configurations', baseDays: 1, dayStart: 7, dayEnd: 7 },
  { module: 'Accounts Payable', topic: 'FI-MM Integrations', baseDays: 1, dayStart: 7, dayEnd: 7 },
  { module: 'Accounts Payable', topic: 'Standard Costing', baseDays: 1, dayStart: 7, dayEnd: 7 },
  { module: 'Accounts Payable', topic: 'MAV Costing', baseDays: 1, dayStart: 7, dayEnd: 7 },
  { module: 'Accounts Payable', topic: 'P2P Cycle', baseDays: 1, dayStart: 7, dayEnd: 7 },
  { module: 'Accounts Payable', topic: 'P2P Scenarios', baseDays: 1, dayStart: 8, dayEnd: 8 },
  { module: 'Accounts Payable', topic: 'AP MOCK', baseDays: 1, dayStart: 9, dayEnd: 9 },

  // Module 3: Accounts Receivable (4 Days: Day 10 - Day 13)
  { module: 'Accounts Receivable', topic: 'AR Configurations', baseDays: 1, dayStart: 10, dayEnd: 10 },
  { module: 'Accounts Receivable', topic: 'AR Master Data', baseDays: 1, dayStart: 10, dayEnd: 10 },
  { module: 'Accounts Receivable', topic: 'AR Transaction Data', baseDays: 1, dayStart: 10, dayEnd: 10 },
  { module: 'Accounts Receivable', topic: 'Advance Payments', baseDays: 1, dayStart: 10, dayEnd: 10 },
  { module: 'Accounts Receivable', topic: 'Dunning', baseDays: 1, dayStart: 11, dayEnd: 11 },
  { module: 'Accounts Receivable', topic: 'SD Configurations', baseDays: 1, dayStart: 11, dayEnd: 11 },
  { module: 'Accounts Receivable', topic: 'FI-SD Integrations', baseDays: 1, dayStart: 11, dayEnd: 11 },
  { module: 'Accounts Receivable', topic: 'O2C Cycle', baseDays: 1, dayStart: 12, dayEnd: 12 },
  { module: 'Accounts Receivable', topic: 'AR MOCK', baseDays: 1, dayStart: 13, dayEnd: 13 },

  // Module 4: Controlling (3 Days: Day 14 - Day 16)
  { module: 'Controlling', topic: 'Cost Element Accounting', baseDays: 1, dayStart: 14, dayEnd: 14 },
  { module: 'Controlling', topic: 'Cost Center Accounting', baseDays: 1, dayStart: 14, dayEnd: 14 },
  { module: 'Controlling', topic: 'Profit Center Accounting', baseDays: 1, dayStart: 14, dayEnd: 14 },
  { module: 'Controlling', topic: 'Internal Orders', baseDays: 1, dayStart: 15, dayEnd: 15 },
  { module: 'Controlling', topic: 'Controlling Mock', baseDays: 1, dayStart: 16, dayEnd: 16 },

  // Module 5: S4 HANA (6 Days: Day 17 - Day 22)
  { module: 'S4 HANA', topic: 'GL Changes', baseDays: 1, dayStart: 17, dayEnd: 17 },
  { module: 'S4 HANA', topic: 'Customer & Vendor Business Partner', baseDays: 1, dayStart: 17, dayEnd: 17 },
  { module: 'S4 HANA', topic: 'House Banking', baseDays: 1, dayStart: 18, dayEnd: 18 },
  { module: 'S4 HANA', topic: 'Fiori Apps', baseDays: 1, dayStart: 18, dayEnd: 18 },
  { module: 'S4 HANA', topic: 'Asset Accounting Configurations', baseDays: 1, dayStart: 19, dayEnd: 19 },
  { module: 'S4 HANA', topic: 'Asset Accounting Testing', baseDays: 1, dayStart: 20, dayEnd: 20 },
  { module: 'S4 HANA', topic: 'Ledger', baseDays: 1, dayStart: 21, dayEnd: 21 },
  { module: 'S4 HANA', topic: 'Currencies', baseDays: 1, dayStart: 21, dayEnd: 21 },
  { module: 'S4 HANA', topic: 'S4 Hana Mock', baseDays: 1, dayStart: 22, dayEnd: 22 },

  // Module 6: Project Preparation (3 Days: Day 23 - Day 25)
  { module: 'Project Preparation', topic: 'Project Planning', baseDays: 1, dayStart: 23, dayEnd: 23 },
  { module: 'Project Preparation', topic: 'Business Blue Print', baseDays: 1, dayStart: 23, dayEnd: 23 },
  { module: 'Project Preparation', topic: 'KDS Preparation', baseDays: 1, dayStart: 23, dayEnd: 23 },
  { module: 'Project Preparation', topic: 'Final Mock Preparation', baseDays: 2, dayStart: 24, dayEnd: 25 },

  // Module 7: Full Mock (1 Day: Day 26)
  { module: 'Full Mock', topic: 'Full Mock', baseDays: 1, dayStart: 26, dayEnd: 26 },
];

/**
 * Authoritative 30-day SAP MM curriculum plan (Sundays excluded).
 * Exact 1-to-1 topic breakdown by day (Day 1 to Day 30).
 */
export const SAP_MM_30_DAY_PLAN: CoursePlanTemplateItem[] = [
  // Module 1: Enterprise Structure & FICO (Day 1 - Day 4)
  { module: 'Enterprise Structure & FICO', topic: 'Introduction', baseDays: 1, dayStart: 1, dayEnd: 1 },
  { module: 'Enterprise Structure & FICO', topic: 'Enterprise Structure', baseDays: 1, dayStart: 1, dayEnd: 1 },
  { module: 'Enterprise Structure & FICO', topic: 'Material Master', baseDays: 1, dayStart: 2, dayEnd: 2 },
  { module: 'Enterprise Structure & FICO', topic: 'FICO Configurations', baseDays: 1, dayStart: 3, dayEnd: 3 },
  { module: 'Enterprise Structure & FICO', topic: 'GL Creation', baseDays: 1, dayStart: 3, dayEnd: 3 },
  { module: 'Enterprise Structure & FICO', topic: 'FICO Master Data', baseDays: 1, dayStart: 3, dayEnd: 3 },
  { module: 'Enterprise Structure & FICO', topic: 'Vendor Master', baseDays: 1, dayStart: 4, dayEnd: 4 },
  { module: 'Enterprise Structure & FICO', topic: 'Mock Interview', baseDays: 1, dayStart: 4, dayEnd: 4 },

  // Module 2: Procurement (Day 5 - Day 9)
  { module: 'Procurement', topic: 'Purchase Requisition', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Procurement', topic: 'RFQ', baseDays: 1, dayStart: 5, dayEnd: 5 },
  { module: 'Procurement', topic: 'Purchase Info Record', baseDays: 1, dayStart: 6, dayEnd: 6 },
  { module: 'Procurement', topic: 'Outline Agreements', baseDays: 2, dayStart: 6, dayEnd: 7 },
  { module: 'Procurement', topic: 'Purchase Order', baseDays: 1, dayStart: 8, dayEnd: 8 },
  { module: 'Procurement', topic: 'Mock Interview', baseDays: 1, dayStart: 9, dayEnd: 9 },

  // Module 3: Inventory Management (Day 10 - Day 13)
  { module: 'Inventory Management', topic: 'FI-MM Integration', baseDays: 1, dayStart: 10, dayEnd: 10 },
  { module: 'Inventory Management', topic: 'Goods Receipt', baseDays: 1, dayStart: 11, dayEnd: 11 },
  { module: 'Inventory Management', topic: 'Goods Issue', baseDays: 1, dayStart: 11, dayEnd: 11 },
  { module: 'Inventory Management', topic: 'Stock Transfer', baseDays: 1, dayStart: 12, dayEnd: 12 },
  { module: 'Inventory Management', topic: 'Transfer Posting', baseDays: 1, dayStart: 12, dayEnd: 12 },
  { module: 'Inventory Management', topic: 'Invoice Verification', baseDays: 1, dayStart: 13, dayEnd: 13 },
  { module: 'Inventory Management', topic: 'Mock Interview', baseDays: 1, dayStart: 13, dayEnd: 13 },

  // Module 4: P2P Cycle Assignments & Physical Inventory (Day 14 - Day 16)
  { module: 'P2P Cycle Assignments & Physical Inventory', topic: 'P2P Cycle (PR -> PO -> Goods Receipt -> Invoice Verification)', baseDays: 1, dayStart: 14, dayEnd: 14 },
  { module: 'P2P Cycle Assignments & Physical Inventory', topic: 'Source List', baseDays: 1, dayStart: 15, dayEnd: 15 },
  { module: 'P2P Cycle Assignments & Physical Inventory', topic: 'Physical Inventory', baseDays: 1, dayStart: 15, dayEnd: 15 },
  { module: 'P2P Cycle Assignments & Physical Inventory', topic: 'Auto PO', baseDays: 1, dayStart: 16, dayEnd: 16 },
  { module: 'P2P Cycle Assignments & Physical Inventory', topic: 'Mock Interview', baseDays: 1, dayStart: 16, dayEnd: 16 },

  // Module 5: Special Procurement Process (Day 17 - Day 23)
  { module: 'Special Procurement Process', topic: 'Sub Contracting', baseDays: 1, dayStart: 17, dayEnd: 17 },
  { module: 'Special Procurement Process', topic: 'Vendor Consignment', baseDays: 1, dayStart: 18, dayEnd: 18 },
  { module: 'Special Procurement Process', topic: 'Pipe Line', baseDays: 1, dayStart: 19, dayEnd: 19 },
  { module: 'Special Procurement Process', topic: 'External Service Management', baseDays: 1, dayStart: 20, dayEnd: 20 },
  { module: 'Special Procurement Process', topic: 'RTP (Returnable Transport Packaging) Material', baseDays: 1, dayStart: 21, dayEnd: 21 },
  { module: 'Special Procurement Process', topic: 'Split Valuation', baseDays: 1, dayStart: 22, dayEnd: 22 },
  { module: 'Special Procurement Process', topic: 'Mock Interview', baseDays: 1, dayStart: 23, dayEnd: 23 },

  // Module 6: Release Procedure & Pricing Procedure (Day 24 - Day 27)
  { module: 'Release Procedure & Pricing Procedure', topic: 'Stock Transfer Order (STO)', baseDays: 1, dayStart: 24, dayEnd: 24 },
  { module: 'Release Procedure & Pricing Procedure', topic: 'Batch Management', baseDays: 1, dayStart: 25, dayEnd: 25 },
  { module: 'Release Procedure & Pricing Procedure', topic: 'Release Procedure', baseDays: 1, dayStart: 25, dayEnd: 25 },
  { module: 'Release Procedure & Pricing Procedure', topic: 'Pricing Procedure', baseDays: 1, dayStart: 26, dayEnd: 26 },
  { module: 'Release Procedure & Pricing Procedure', topic: 'Mock Interview', baseDays: 1, dayStart: 27, dayEnd: 27 },

  // Module 7: Project & Documentation (Day 28 - Day 30)
  { module: 'Project & Documentation', topic: 'Difference Between ECC & S4 HANA', baseDays: 1, dayStart: 28, dayEnd: 28 },
  { module: 'Project & Documentation', topic: 'SAP Tables', baseDays: 1, dayStart: 29, dayEnd: 29 },
  { module: 'Project & Documentation', topic: 'Fiori Apps', baseDays: 1, dayStart: 29, dayEnd: 29 },
  { module: 'Project & Documentation', topic: 'Landscape & Transport Request', baseDays: 1, dayStart: 29, dayEnd: 29 },
  { module: 'Project & Documentation', topic: 'Types of SAP Projects SDLC (ASAP & Activate Methodologies)', baseDays: 1, dayStart: 29, dayEnd: 29 },
  { module: 'Project & Documentation', topic: 'Documentation (BBP/KDS etc)', baseDays: 1, dayStart: 29, dayEnd: 29 },
  { module: 'Project & Documentation', topic: 'Final Mock', baseDays: 1, dayStart: 30, dayEnd: 30 },
];

export function resolveCoursePlanTemplate(courseNameOrId?: string | null): CoursePlanTemplateItem[] {
  const normalized = (courseNameOrId || '').trim().toLowerCase();
  if (normalized && /\bmm\b|sap[-_\s]?mm|material\s*management/.test(normalized)) {
    return SAP_MM_30_DAY_PLAN;
  }
  return SAP_FICO_30_DAY_PLAN;
}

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
  startDateStr?: string | null,
  courseNameOrId?: string | null
): {
  course_duration: string;
  planned_start_date: string;
  planned_end_date: string;
  topic_schedule: TopicScheduleItem[];
} {
  const option =
    COURSE_PLAN_DURATION_OPTIONS.find((o) => o.days === durationDays) ||
    COURSE_PLAN_DURATION_OPTIONS[0];

  const template = resolveCoursePlanTemplate(courseNameOrId);
  const baseStart = startDateStr
    ? parseIsoDate(startDateStr)
    : parseIsoDate(new Date().toISOString().slice(0, 10));

  let cursor = nextWorkingDay(baseStart);
  const overallStart = formatIsoDate(cursor);
  let overallEnd = overallStart;

  let cumBase = 0;
  const topic_schedule: TopicScheduleItem[] = template.map((item) => {
    let rowStart: Date;
    let rowEnd: Date;
    let scaledDays: number;
    let dayLabel: string;

    if (typeof item.dayStart === 'number' && typeof item.dayEnd === 'number') {
      const scaledStartDay = Math.round((item.dayStart - 1) * option.multiplier) + 1;
      const scaledEndDay = Math.max(scaledStartDay, Math.round(item.dayEnd * option.multiplier));
      scaledDays = scaledEndDay - scaledStartDay + 1;
      dayLabel =
        scaledStartDay === scaledEndDay
          ? `DAY ${scaledStartDay}`
          : `DAY ${scaledStartDay} & ${scaledEndDay}`;
      rowStart = advanceWorkingDays(baseStart, scaledStartDay);
      rowEnd = advanceWorkingDays(rowStart, scaledDays);
    } else {
      const prevScaled = Math.round(cumBase * option.multiplier);
      cumBase += item.baseDays;
      const nextScaled = Math.round(cumBase * option.multiplier);
      scaledDays = Math.max(1, nextScaled - prevScaled);
      dayLabel =
        prevScaled + 1 === nextScaled
          ? `DAY ${nextScaled}`
          : `DAY ${prevScaled + 1} & ${nextScaled}`;

      rowStart = nextWorkingDay(cursor);
      rowEnd = advanceWorkingDays(rowStart, scaledDays);

      const nextCursor = new Date(rowEnd.getTime());
      nextCursor.setUTCDate(nextCursor.getUTCDate() + 1);
      cursor = nextWorkingDay(nextCursor);
    }

    const plannedStartStr = formatIsoDate(rowStart);
    const plannedEndStr = formatIsoDate(rowEnd);
    if (plannedEndStr > overallEnd) {
      overallEnd = plannedEndStr;
    }

    return {
      id: globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `topic-${Math.random().toString(36).slice(2)}`,
      module: item.module,
      topic: item.topic,
      days: scaledDays,
      day_label: dayLabel,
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

const LEGACY_COMBINED_TOPIC_SPLITS: Record<string, string[]> = {
  'gl master data & transaction data': ['GL Master Data', 'GL Transaction Data'],
  'ap master data & transaction data': ['AP Master Data', 'AP Transaction Data'],
  'ap masterdata & transaction data': ['AP Master Data', 'AP Transaction Data'],
  'payment terms and cash discounts': ['Payment Terms', 'Cash Discounts'],
  'mm configurations & fi-mm integrations, p2p cycle': [
    'MM Configurations',
    'FI-MM Integrations',
    'Standard Costing',
    'MAV Costing',
    'P2P Cycle',
  ],
  'mm & fi-mm integrations': ['MM Configurations', 'FI-MM Integrations'],
  'standard & mav costing': ['Standard Costing', 'MAV Costing'],
  'ar master data & transaction data': ['AR Master Data', 'AR Transaction Data'],
  'ar master data & transaction data, advance payments': [
    'AR Master Data',
    'AR Transaction Data',
    'Advance Payments',
  ],
  'sd & fi sd integrations': ['SD Configurations', 'FI-SD Integrations'],
  'sd & fi-sd integrations, o2c cycle': ['SD Configurations', 'FI-SD Integrations', 'O2C Cycle'],
  'gl changes, customer & vendor business partner': [
    'GL Changes',
    'Customer & Vendor Business Partner',
  ],
  'house banking & fiori apps': ['House Banking', 'Fiori Apps'],
  'house banking & fiori apps, ledger & currencies': [
    'House Banking',
    'Fiori Apps',
    'Ledger',
    'Currencies',
  ],
  'ledger & currencies': ['Ledger', 'Currencies'],
  'project planning & business blue print': ['Project Planning', 'Business Blue Print'],
};

/**
 * Normalizes legacy saved topic_schedule rows:
 * - Splits combined topics into individual topic rows
 * - Replaces "Full Mock" module on Project Preparation rows with "Project Preparation"
 * - Ensures "Full Mock" is a separate row from "Project Preparation"
 */
export function normalizeTopicSchedule(rows: TopicScheduleItem[] = []): TopicScheduleItem[] {
  const result: TopicScheduleItem[] = [];
  let hasFullMockRow = false;

  for (const row of rows) {
    const modNorm = (row.module || '').trim();
    const topicNorm = (row.topic || '').trim();
    const topicLower = topicNorm.toLowerCase();

    if (topicLower === 'full mock' || topicLower === 'final mock') {
      hasFullMockRow = true;
      result.push({
        ...row,
        module: 'Full Mock',
        topic: 'Full Mock',
      });
      continue;
    }

    const effectiveModule = /^full\s*mock$/i.test(modNorm) ? 'Project Preparation' : row.module;
    const splitTopics = LEGACY_COMBINED_TOPIC_SPLITS[topicLower];
    if (splitTopics) {
      splitTopics.forEach((subTopic, subIdx) => {
        result.push({
          ...row,
          id: `${row.id || 'topic'}-split-${subIdx}`,
          module: effectiveModule,
          topic: subTopic,
        });
      });
    } else {
      result.push({
        ...row,
        module: effectiveModule,
      });
    }
  }

  if (result.length > 0 && !hasFullMockRow && result.some((r) => r.module === 'Project Preparation')) {
    const lastRow = result[result.length - 1];
    result.push({
      id: `${lastRow?.id || 'topic'}-full-mock`,
      module: 'Full Mock',
      topic: 'Full Mock',
      days: 1,
      day_label: 'DAY 26',
      planned_start_date: lastRow?.planned_end_date || '',
      planned_end_date: lastRow?.planned_end_date || '',
      actual_start_date: '',
      actual_end_date: '',
      status: 'Upcoming',
    });
  }

  return result;
}

