export type PaymentCategoryCode = 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';

export const PAYMENT_CATEGORY_OPTIONS: Array<{
  code: PaymentCategoryCode;
  label: string;
}> = [
  { code: 'COURSE_FEE', label: 'Course Admission Fee' },
  { code: 'SERVER_FEE', label: 'Server Fee' },
  { code: 'REJOINING_FEE', label: 'Rejoining Fee' },
];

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
