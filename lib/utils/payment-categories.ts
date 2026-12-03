export type PaymentCategoryCode = 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';
export type SapServerTypeCode = 'SAP_ECC' | 'SAP_S4HANA';

export const PAYMENT_CATEGORY_OPTIONS: Array<{
  code: PaymentCategoryCode;
  label: string;
}> = [
  { code: 'COURSE_FEE', label: 'Course Admission Fee' },
  { code: 'SERVER_FEE', label: 'Server Fee' },
  { code: 'REJOINING_FEE', label: 'Rejoining Fee' },
];

export const SAP_SERVER_PRICING: Record<
  SapServerTypeCode,
  {
    code: SapServerTypeCode;
    label: string;
    unitMonths: number;
    pricePerUnit: number;
    validityOptions: number[];
    sidHints: string[];
  }
> = {
  SAP_ECC: {
    code: 'SAP_ECC',
    label: 'SAP ECC',
    unitMonths: 3,
    pricePerUnit: 1000,
    validityOptions: [3, 6, 9, 12],
    sidHints: ['DEV', 'ECC'],
  },
  SAP_S4HANA: {
    code: 'SAP_S4HANA',
    label: 'SAP S/4HANA',
    unitMonths: 1,
    pricePerUnit: 1000,
    validityOptions: [1, 2, 3, 6, 9, 12],
    sidHints: ['S4H', 'S4HANA'],
  },
};

export function getSapServerTypeLabel(serverType?: string | null): string {
  if (serverType === 'SAP_ECC') return 'SAP ECC';
  if (serverType === 'SAP_S4HANA') return 'SAP S/4HANA';
  return String(serverType || '');
}

export function validateServerValidityMonths(
  serverType: SapServerTypeCode,
  validityMonths: number
): number {
  const rule = SAP_SERVER_PRICING[serverType];
  if (!rule) {
    throw new Error('Invalid SAP Server Type selected.');
  }
  const months = Number(validityMonths);
  if (!Number.isInteger(months) || months <= 0 || months > 36) {
    throw new Error(`Invalid validity duration (${validityMonths}). Must be between 1 and 36 months.`);
  }
  if (months % rule.unitMonths !== 0) {
    throw new Error(
      `${rule.label} validity must be in multiples of ${rule.unitMonths} month${rule.unitMonths > 1 ? 's' : ''}.`
    );
  }
  return months;
}

export function calculateServerFeeAmount(
  serverType: SapServerTypeCode,
  validityMonths: number
): number {
  const months = validateServerValidityMonths(serverType, validityMonths);
  const rule = SAP_SERVER_PRICING[serverType];
  return (months / rule.unitMonths) * rule.pricePerUnit;
}

export function addCalendarMonthsYmd(startYmd: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startYmd || '').trim());
  if (!match) {
    throw new Error('Invalid Server Start Date format. Expected YYYY-MM-DD.');
  }
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const target = new Date(Date.UTC(year, monthIdx + months, 1));
  const lastDayOfTargetMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDayOfTargetMonth));
  return target.toISOString().slice(0, 10);
}

export function normalizePaymentCategory(value?: string | null): PaymentCategoryCode {
  const raw = String(value || '').trim().toUpperCase();
  if (raw === 'SERVER_FEE' || raw === 'SERVER FEE') {
    return 'SERVER_FEE';
  }
  if (raw === 'REJOINING_FEE' || raw === 'REJOINING FEE') {
    return 'REJOINING_FEE';
  }
  return 'COURSE_FEE';
}

export function getPaymentCategoryLabel(
  category?: string | null,
  fallbackFeeCategory?: string | null
): string {
  const code = normalizePaymentCategory(category || fallbackFeeCategory);
  if (code === 'SERVER_FEE') return 'Server Fee';
  if (code === 'REJOINING_FEE') return 'Rejoining Fee';
  return fallbackFeeCategory?.trim() || 'Course Admission Fee';
}

/**
 * Returns true for standalone fee categories (Server Fee, Rejoining Fee)
 * that count toward verified collections/revenue but must NOT reduce
 * the student's outstanding course admission fee balance.
 */
export function isNonCourseAddonPayment(record?: {
  payment_category?: string | null;
  fee_category?: string | null;
} | null): boolean {
  if (!record) return false;
  const code = normalizePaymentCategory(record.payment_category || record.fee_category);
  return code === 'SERVER_FEE' || code === 'REJOINING_FEE';
}
