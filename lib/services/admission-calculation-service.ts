import {
  DashboardPeriod,
  DateRange,
  isDateInPeriod,
  isPaymentApproved,
  UnifiedPaymentRecord,
} from '@/lib/utils/dashboard-metrics';
import { isNonCourseAddonPayment } from '@/lib/utils/payment-categories';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import type { Admission, Student } from '@/types';

export interface ResolvedAdmissionRecord<A extends Admission = Admission> {
  admission: A;
  enrollmentKey: string;
  firstVerifiedPaymentDate: string | null;
  firstVerifiedPaymentYmd: string | null;
  firstVerifiedPaymentMonth: string | null;
}

export interface MonthlyAdmissionSummaryRow {
  month: string; // YYYY-MM in Asia/Kolkata
  admissionsCount: number;
  admissionIds: string[];
}

export interface CounsellorAdmissionSummaryRow {
  counsellorId: string;
  admissionsCount: number;
  admissionIds: string[];
}

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Formats a date string or Date into YYYY-MM-DD in the configured timezone (Asia/Kolkata).
 */
export function formatYmdInTimeZone(
  value: string | Date | null | undefined,
  timeZone: string = getInstituteTimezone()
): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Checks whether a unified payment record is an eligible verified admission-related payment.
 * - Excludes pending, rejected, failed, refunded, void, and voided payments.
 * - Excludes standalone server fees and rejoining fees (non-course addon payments).
 * - Requires an actual payment_date (never uses verification date or created_at).
 */
export function isEligibleAdmissionPayment(
  payment: {
    amount?: number;
    status?: string;
    verification_status?: string;
    receipt_status?: string;
    payment_category?: string | null;
    fee_category?: string | null;
    payment_date?: string | null;
  } | null | undefined
): boolean {
  if (!payment) return false;
  if (!isPaymentApproved(payment)) return false;
  if (isNonCourseAddonPayment(payment)) return false;
  if (safeAmount(payment.amount) <= 0) return false;
  if (!payment.payment_date || !String(payment.payment_date).trim()) return false;
  return true;
}

/**
 * Resolves all eligible verified admission-related payments linked to an admission
 * and returns the earliest actual payment_date (Asia/Kolkata).
 * Automatically recalculates if a payment date is corrected or the first payment is reversed.
 */
export function getAdmissionFirstVerifiedPaymentDate(
  admission: Pick<Admission, 'id' | 'student_id'>,
  unifiedPayments: readonly UnifiedPaymentRecord[],
  context: {
    students?: readonly Pick<Student, 'id' | 'admission_id'>[];
    feeAccounts?: readonly { id?: string; admission_id?: string; student_id?: string }[];
    timeZone?: string;
  } = {}
): { paymentDate: string | null; ymd: string | null; month: string | null } {
  const timeZone = context.timeZone || getInstituteTimezone();

  const linkedStudentIds = new Set<string>();
  if (admission.student_id) linkedStudentIds.add(admission.student_id);
  for (const s of context.students || []) {
    if (s.admission_id === admission.id && s.id) {
      linkedStudentIds.add(s.id);
    }
  }

  const linkedFeeAccountIds = new Set<string>();
  for (const fa of context.feeAccounts || []) {
    if (
      fa.admission_id === admission.id ||
      (fa.student_id && linkedStudentIds.has(fa.student_id))
    ) {
      if (fa.id) linkedFeeAccountIds.add(fa.id);
      if (fa.student_id) linkedStudentIds.add(fa.student_id);
    }
  }

  let earliest: { paymentDate: string; ymd: string; timestamp: number } | null = null;

  for (const p of unifiedPayments) {
    if (!isEligibleAdmissionPayment(p)) continue;

    const pAny = p as any;
    const matchesAdmission =
      (pAny.admission_id && pAny.admission_id === admission.id) ||
      (p.student_id && linkedStudentIds.has(p.student_id)) ||
      (pAny.fee_account_id && linkedFeeAccountIds.has(pAny.fee_account_id)) ||
      (p.fee_id && linkedFeeAccountIds.has(p.fee_id));

    if (!matchesAdmission) continue;

    const rawPaymentDate = String(p.payment_date).trim();
    const ymd = formatYmdInTimeZone(rawPaymentDate, timeZone);
    if (!ymd) continue;

    const parsedTime = /^\d{4}-\d{2}-\d{2}$/.test(rawPaymentDate)
      ? new Date(`${rawPaymentDate}T00:00:00+05:30`).getTime()
      : new Date(rawPaymentDate).getTime();

    if (
      !earliest ||
      ymd < earliest.ymd ||
      (ymd === earliest.ymd && parsedTime < earliest.timestamp)
    ) {
      earliest = {
        paymentDate: rawPaymentDate,
        ymd,
        timestamp: Number.isNaN(parsedTime) ? 0 : parsedTime,
      };
    }
  }

  if (!earliest) {
    return { paymentDate: null, ymd: null, month: null };
  }

  return {
    paymentDate: earliest.paymentDate,
    ymd: earliest.ymd,
    month: earliest.ymd.slice(0, 7),
  };
}

/**
 * Deduplicates admissions (each enrollment counted once) and resolves each enrollment's
 * authoritative first verified admission-related payment date.
 */
export function resolveConfirmedAdmissions<A extends Admission>(
  admissions: readonly A[],
  unifiedPayments: readonly UnifiedPaymentRecord[],
  context: {
    students?: readonly Pick<Student, 'id' | 'admission_id'>[];
    feeAccounts?: readonly { id?: string; admission_id?: string; student_id?: string }[];
    timeZone?: string;
  } = {}
): ResolvedAdmissionRecord<A>[] {
  const timeZone = context.timeZone || getInstituteTimezone();
  const seenKeys = new Set<string>();
  const resolved: ResolvedAdmissionRecord<A>[] = [];

  for (const a of admissions) {
    if (!a) continue;
    const status = a.status as string;
    if (status === 'Cancelled' || status === 'Draft' || status === 'On Hold') {
      continue;
    }

    const enrollmentKey = a.student_id || a.admission_number || a.id;
    if (enrollmentKey) {
      if (seenKeys.has(enrollmentKey)) continue;
      seenKeys.add(enrollmentKey);
    }

    const first = getAdmissionFirstVerifiedPaymentDate(a, unifiedPayments, {
      ...context,
      timeZone,
    });

    resolved.push({
      admission: a,
      enrollmentKey,
      firstVerifiedPaymentDate: first.paymentDate,
      firstVerifiedPaymentYmd: first.ymd,
      firstVerifiedPaymentMonth: first.month,
    });
  }

  return resolved;
}

/**
 * Filters resolved admissions for a reporting period using ONLY the first verified
 * admission-related payment date in Asia/Kolkata timezone.
 * Admissions with no verified admission-related payment are excluded.
 */
export function filterConfirmedAdmissionsForPeriod<A extends Admission>(
  resolvedAdmissions: readonly ResolvedAdmissionRecord<A>[],
  period: DashboardPeriod,
  customRange?: DateRange | null,
  now: Date = new Date(),
  timeZone: string = getInstituteTimezone()
): ResolvedAdmissionRecord<A>[] {
  return resolvedAdmissions.filter((rec) => {
    if (!rec.firstVerifiedPaymentDate) return false;
    if (period === 'all') return true;
    return isDateInPeriod(rec.firstVerifiedPaymentDate, period, customRange, now, timeZone);
  });
}

/**
 * Groups confirmed admissions by YYYY-MM (Asia/Kolkata) based on their first verified payment date.
 */
export function getMonthlyAdmissionsBreakdown<A extends Admission>(
  resolvedAdmissions: readonly ResolvedAdmissionRecord<A>[]
): MonthlyAdmissionSummaryRow[] {
  const byMonth = new Map<string, string[]>();

  for (const rec of resolvedAdmissions) {
    if (!rec.firstVerifiedPaymentMonth) continue;
    const list = byMonth.get(rec.firstVerifiedPaymentMonth) || [];
    list.push(rec.admission.id);
    byMonth.set(rec.firstVerifiedPaymentMonth, list);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, admissionIds]) => ({
      month,
      admissionsCount: admissionIds.length,
      admissionIds,
    }));
}

/**
 * Groups confirmed admissions by counsellor_id for a given reporting period.
 */
export function getCounsellorAdmissionsBreakdown<A extends Admission>(
  resolvedAdmissions: readonly ResolvedAdmissionRecord<A>[],
  period: DashboardPeriod,
  customRange?: DateRange | null,
  now: Date = new Date(),
  timeZone: string = getInstituteTimezone()
): CounsellorAdmissionSummaryRow[] {
  const inPeriod = filterConfirmedAdmissionsForPeriod(
    resolvedAdmissions,
    period,
    customRange,
    now,
    timeZone
  );

  const byCounsellor = new Map<string, string[]>();
  for (const rec of inPeriod) {
    const cId = (rec.admission.counsellor_id || '').trim() || 'unassigned';
    const list = byCounsellor.get(cId) || [];
    list.push(rec.admission.id);
    byCounsellor.set(cId, list);
  }

  return Array.from(byCounsellor.entries()).map(([counsellorId, admissionIds]) => ({
    counsellorId,
    admissionsCount: admissionIds.length,
    admissionIds,
  }));
}
