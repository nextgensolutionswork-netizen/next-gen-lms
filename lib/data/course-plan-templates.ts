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
 * Authoritative 30-day SAP FICO + S/4HANA + Project Preparation plan (26 working days, excluding Sundays).
 * Total baseDays = 26 (GL: 3, AP: 6, AR: 4, CO: 3, S4 HANA: 6, Project Preparation: 4).
 */
export const SAP_FICO_30_DAY_PLAN: CoursePlanTemplateItem[] = [
  // Module 1: General Ledger (3 Days)
  {
    module: 'General Ledger',
    topic: 'Enterprise Structure, Financial Accounting Global Settings, General Ledger Accounting',
    baseDays: 1,
  },
  {
    module: 'General Ledger',
    topic:
      'Controlling Area Basic Setting, Accounting Concepts, GL Master Data & Transaction Data, Park, Hold and Reference Doc',
    baseDays: 1,
  },
  {
    module: 'General Ledger',
    topic: 'General Ledger Mock',
    baseDays: 1,
  },

  // Module 2: Accounts Payable (6 Days)
  {
    module: 'Accounts Payable',
    topic: 'AP Configurations, AP Master Data & Transaction Data, Advance Payments',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'Reversals, Payment Terms and Cash Discounts, House Banking, Automatic Payment Program',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'GST / VAT / TAX, Withholding Tax / TDS',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'MM Configurations & FI-MM Integrations, P2P Cycle',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'P2P Scenarios',
    baseDays: 1,
  },
  {
    module: 'Accounts Payable',
    topic: 'AP MOCK',
    baseDays: 1,
  },

  // Module 3: Accounts Receivable (4 Days)
  {
    module: 'Accounts Receivable',
    topic: 'AR Configurations, AR Master Data & Transaction Data, Advance Payments',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'Dunning, SD & FI SD Integrations',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'O2C Cycle',
    baseDays: 1,
  },
  {
    module: 'Accounts Receivable',
    topic: 'AR MOCK',
    baseDays: 1,
  },

  // Module 4: Controlling (3 Days)
  {
    module: 'Controlling',
    topic: 'Cost Element Accounting, Cost Center Accounting, Profit Center Accounting',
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

  // Module 5: S4 HANA (6 Days)
  {
    module: 'S4 HANA',
    topic: 'GL Changes, Customer & Vendor Business Partner',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'House Banking & Fiori Apps',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'Asset Accounting Configurations',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'Asset Accounting Testing',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'Ledger & Currencies',
    baseDays: 1,
  },
  {
    module: 'S4 HANA',
    topic: 'S4 Hana Mock',
    baseDays: 1,
  },

  // Module 6: Project Preparation (4 Days)
  {
    module: 'Project Preparation',
    topic: 'Project Planning & Business Blue Print, KDS Preparation',
    baseDays: 1,
  },
  {
    module: 'Project Preparation',
    topic: 'Final Mock Preparation',
    baseDays: 2,
  },
  {
    module: 'Project Preparation',
    topic: 'FINAL MOCK',
    baseDays: 1,
  },
];

/**
 * Authoritative 30-day SAP MM curriculum plan (Sundays excluded).
 * Total baseDays = 30 (Enterprise/FICO: 4, Procurement: 5, Inventory Mgmt: 4,
 * P2P/Physical Inv: 3, Special Procurement: 7, Release/Pricing: 4, Project/Docs: 3).
 */
export const SAP_MM_30_DAY_PLAN: CoursePlanTemplateItem[] = [
  // Module 1: Enterprise Structure & FICO (4 Days)
  {
    module: 'Enterprise Structure & FICO',
    topic: 'Introduction, Enterprise Structure',
    baseDays: 1,
  },
  {
    module: 'Enterprise Structure & FICO',
    topic: 'Material Master',
    baseDays: 1,
  },
  {
    module: 'Enterprise Structure & FICO',
    topic: 'FICO Configurations, GL Creation, FICO Master Data',
    baseDays: 1,
  },
  {
    module: 'Enterprise Structure & FICO',
    topic: 'Vendor Master, Mock Interview',
    baseDays: 1,
  },

  // Module 2: Procurement (5 Days)
  {
    module: 'Procurement',
    topic: 'Purchase Requisition, RFQ',
    baseDays: 1,
  },
  {
    module: 'Procurement',
    topic: 'Purchase Info Record',
    baseDays: 1,
  },
  {
    module: 'Procurement',
    topic: 'Outline Agreements',
    baseDays: 1,
  },
  {
    module: 'Procurement',
    topic: 'Purchase Order',
    baseDays: 1,
  },
  {
    module: 'Procurement',
    topic: 'Mock Interview',
    baseDays: 1,
  },

  // Module 3: Inventory Management (4 Days)
  {
    module: 'Inventory Management',
    topic: 'FI-MM Integration',
    baseDays: 1,
  },
  {
    module: 'Inventory Management',
    topic: 'Goods Receipt, Goods Issue',
    baseDays: 1,
  },
  {
    module: 'Inventory Management',
    topic: 'Stock Transfer, Transfer Posting',
    baseDays: 1,
  },
  {
    module: 'Inventory Management',
    topic: 'Invoice Verification, Mock Interview',
    baseDays: 1,
  },

  // Module 4: P2P Cycle Assignments & Physical Inventory (3 Days)
  {
    module: 'P2P Cycle Assignments & Physical Inventory',
    topic: 'P2P Cycle (PR -> PO -> Goods Receipt -> Invoice Verification)',
    baseDays: 1,
  },
  {
    module: 'P2P Cycle Assignments & Physical Inventory',
    topic: 'Source List, Physical Inventory',
    baseDays: 1,
  },
  {
    module: 'P2P Cycle Assignments & Physical Inventory',
    topic: 'Auto PO, Mock Interview',
    baseDays: 1,
  },

  // Module 5: Special Procurement Process (7 Days)
  {
    module: 'Special Procurement Process',
    topic: 'Sub Contracting',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'Vendor Consignment',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'Pipe Line',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'External Service Management',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'RTP (Returnable Transport Packaging) Material',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'Split Valuation',
    baseDays: 1,
  },
  {
    module: 'Special Procurement Process',
    topic: 'Mock Interview',
    baseDays: 1,
  },

  // Module 6: Release Procedure & Pricing Procedure (4 Days)
  {
    module: 'Release Procedure & Pricing Procedure',
    topic: 'Stock Transfer Order (STO)',
    baseDays: 1,
  },
  {
    module: 'Release Procedure & Pricing Procedure',
    topic: 'Batch Management, Release Procedure',
    baseDays: 1,
  },
  {
    module: 'Release Procedure & Pricing Procedure',
    topic: 'Pricing Procedure',
    baseDays: 1,
  },
  {
    module: 'Release Procedure & Pricing Procedure',
    topic: 'Mock Interview',
    baseDays: 1,
  },

  // Module 7: Project & Documentation (3 Days)
  {
    module: 'Project & Documentation',
    topic: 'Difference Between ECC & S4 HANA',
    baseDays: 1,
  },
  {
    module: 'Project & Documentation',
    topic:
      'SAP Tables, Fiori Apps, Landscape & Transport Request, Types of SAP Projects SDLC (ASAP & Activate Methodologies), Documentation (BBP/KDS etc)',
    baseDays: 1,
  },
  {
    module: 'Project & Documentation',
    topic: 'Final Mock',
    baseDays: 1,
  },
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

