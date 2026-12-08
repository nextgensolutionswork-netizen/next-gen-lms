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

export const SAP_SERVER_VALIDITY_OPTIONS = [1, 3, 6, 12] as const;
export type SapServerValidityMonths = (typeof SAP_SERVER_VALIDITY_OPTIONS)[number];

export const SAP_SERVER_PRICING: Record<
  SapServerTypeCode,
  {
    code: SapServerTypeCode;
    label: string;
    defaultValidityMonths: SapServerValidityMonths;
    validityOptions: readonly SapServerValidityMonths[];
    pricingByMonths: Record<SapServerValidityMonths, number>;
    currency: 'INR';
    sidHints: string[];
  }
> = {
  SAP_ECC: {
    code: 'SAP_ECC',
    label: 'SAP ECC',
    defaultValidityMonths: 1,
    validityOptions: SAP_SERVER_VALIDITY_OPTIONS,
    pricingByMonths: {
      1: 500,
      3: 1000,
      6: 1800,
      12: 3500,
    },
    currency: 'INR',
    sidHints: ['DEV', 'ECC'],
  },
  SAP_S4HANA: {
    code: 'SAP_S4HANA',
    label: 'SAP S/4HANA',
    defaultValidityMonths: 1,
    validityOptions: SAP_SERVER_VALIDITY_OPTIONS,
    pricingByMonths: {
      1: 1000,
      3: 2500,
      6: 4500,
      12: 8000,
    },
    currency: 'INR',
    sidHints: ['S4H', 'S4HANA'],
  },
};

export function getSapServerTypeLabel(serverType?: string | null): string {
  if (serverType === 'SAP_ECC') return 'SAP ECC';
  if (serverType === 'SAP_S4HANA') return 'SAP S/4HANA';
  return String(serverType || '');
}

export function getServerValidityLabel(validityMonths: number): string {
  if (validityMonths === 1) return '1 Month';
  if (validityMonths === 12) return '12 Months (1 Year)';
  return `${validityMonths} Months`;
}

export function validateServerValidityMonths(
  serverType: SapServerTypeCode,
  validityMonths: number
): SapServerValidityMonths {
  const rule = SAP_SERVER_PRICING[serverType];
  if (!rule) {
    throw new Error('Invalid SAP Server Type selected.');
  }
  const months = Number(validityMonths);
  if (!Number.isInteger(months) || !rule.validityOptions.includes(months as SapServerValidityMonths)) {
    throw new Error(
      `Invalid validity duration (${validityMonths}) for ${rule.label}. Allowed options: ${rule.validityOptions.join(', ')} months.`
    );
  }
  return months as SapServerValidityMonths;
}

export function calculateServerFeeAmount(
  serverType: SapServerTypeCode,
  validityMonths: number
): number {
  const months = validateServerValidityMonths(serverType, validityMonths);
  const rule = SAP_SERVER_PRICING[serverType];
  return rule.pricingByMonths[months];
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
