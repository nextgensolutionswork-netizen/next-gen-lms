import { Payment } from '@/types';
import { getTodayInInstituteTimezone, isValidYMD, getInstituteTimezone } from '@/lib/utils/schedule-date';
import { getPaymentCategoryLabel, isNonCourseAddonPayment, normalizePaymentCategory } from '@/lib/utils/payment-categories';
import {
  type CanonicalPaymentState,
  normalizeCanonicalPaymentState,
  toStudentPaymentStatuses,
  toLegacyPaymentStatus,
  isPaymentApproved,
  isPaymentPending,
} from '@/lib/utils/payment-status';
export {
  type CanonicalPaymentState,
  normalizeCanonicalPaymentState,
  toStudentPaymentStatuses,
  toLegacyPaymentStatus,
  isPaymentApproved,
  isPaymentPending,
};

export const UNASSIGNED_COURSE = '__unassigned__';

const missingKeyMap = new WeakMap<object, string>();
let missingKeyCounter = 0;

/**
 * Returns a canonical deduplication key for a payment record across legacy
 * (`store.payments`) and dual-ledger (`store.studentPayments`) models.
 *
 * Rules:
 * 1. For verified payments with an official receipt number, the receipt number is canonical.
 * 2. For unverified/pending records without a final receipt (which may have synthetic
 *    receipt_number like 'PENDING-spr-...'), strips known prefixes ('pay-spr-', 'spr-pay-',
 *    'pay-', 'spr-') so that both sides of the dual ledger map to the exact same canonical identifier.
 * 3. Separate legitimate installments (with distinct IDs or receipts) remain distinct.
 * 4. Missing identifiers do not collapse unrelated payments together: distinct unidentifiable
 *    payment objects receive distinct unique keys.
 */
export function getCanonicalPaymentKey(record: { id?: string; receipt_number?: string; [key: string]: any }): string {
  if (record.receipt_number && !record.receipt_number.startsWith('PENDING-')) {
    return `receipt:${record.receipt_number.trim()}`;
  }
  let id = record.id ? record.id.trim() : '';
  if (record.receipt_number && record.receipt_number.startsWith('PENDING-')) {
    id = record.receipt_number.replace('PENDING-', '').trim();
  }
  id = id.replace(/^(pay-spr-|spr-pay-|pay-|spr-)/, '');
  if (id) {
    return `id:${id}`;
  }

  // Fallback for records with missing id and receipt: ensure unrelated payments never collapse
  if (typeof record === 'object' && record !== null) {
    let fallback = missingKeyMap.get(record);
    if (!fallback) {
      fallback = `unidentified:${++missingKeyCounter}`;
      missingKeyMap.set(record, fallback);
    }
    return fallback;
  }
  return `unidentified:${++missingKeyCounter}`;
}

export interface UnifiedPaymentRecord extends Omit<Payment, 'status'> {
  status?: string;
  verification_status?: string;
  receipt_status?: string;
  amount_paid?: number;
  fee_id?: string;
  payment_category?: 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';
  fee_category?: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  server_validity_months?: number;
  server_start_date?: string;
  server_expiry_date?: string;
  sap_allocation_id?: string;
  enrollment_id?: string;
  raw_id?: string;
  student_payment_id?: string;
  bank_upi_reference?: string;
  payment_proof_url?: string;
  recorded_by?: string;
  recorded_by_name?: string;
  recorded_by_role?: string;
  verified_by?: string;
  verified_by_name?: string;
  verified_at?: string;
  updated_at?: string;
  updated_by?: string;
  updated_by_name?: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
  verified_our_bank_name?: string;
  verified_our_bank_account_name?: string;
  verified_our_bank_account_id?: string;
  verified_bank_profile_id?: string;
  verified_our_upi_details?: string;
  bank_account_discrepancy_reason?: string;
}

/**
 * Unifies and reconciles dual-ledger payments (`store.payments` and `store.studentPayments`).
 * Conflicting mirrored records resolve deterministically using `store.studentPayments`
 * (StudentPaymentRecord) as the authoritative source of truth.
 *
 * Explicit Identity Linkage:
 * - A stale pending legacy mirror (e.g. id 'pay-spr-404', receipt 'PENDING-spr-404')
 *   pairs and unifies with its verified modern record ('spr-404', 'REC-2026-0042')
 *   into a single authoritative entry.
 * - Unrelated installments (distinct installment_id or payment IDs) remain separate.
 * - Voided receipts (status 'Void') deterministically mark associated payments as Voided/Rejected.
 */
export function unifyDualLedgerPayments(
  legacyPayments: readonly any[] = [],
  studentPayments: readonly any[] = [],
  context: {
    students?: readonly any[];
    courses?: readonly any[];
    studentFees?: readonly any[];
    feeAccounts?: readonly any[];
    receipts?: readonly any[];
    refunds?: readonly any[];
  } = {}
): UnifiedPaymentRecord[] {
  const map = new Map<string, UnifiedPaymentRecord>();

  // Helper to detect if a receipt associated with an identifier is Voided (exact stored status 'Void')
  const isReceiptVoid = (id?: string, receiptNumber?: string): boolean => {
    if (!context.receipts || context.receipts.length === 0) return false;
    return context.receipts.some((r) => {
      const numberMatches = receiptNumber && r.receipt_number && r.receipt_number === receiptNumber;
      const idMatches = id && r.payment_id && (r.payment_id === id || `pay-${r.payment_id}` === id || r.payment_id === `pay-${id}`);
      return (numberMatches || idMatches) && r.status === 'Void';
    });
  };

  // 1. Process legacy payments
  for (const p of legacyPayments) {
    const key = getCanonicalPaymentKey(p);
    const receiptVoided = isReceiptVoid(p.id, p.receipt_number) || p.status === 'Voided' || p.status === 'Void' || p.status === 'Refunded';

    map.set(key, {
      ...p,
      amount: typeof p.amount === 'number' && Number.isFinite(p.amount) ? p.amount : 0,
      amount_paid: typeof p.amount === 'number' && Number.isFinite(p.amount) ? p.amount : 0,
      receipt_number: p.receipt_number || `REC-${(p.id || '').slice(-6)}`,
      status: receiptVoided ? (p.status === 'Refunded' ? 'Refunded' : 'Voided') : p.status,
      receipt_status: receiptVoided ? 'Void' : p.receipt_status,
      verification_status: receiptVoided
        ? 'Rejected'
        : p.verification_status ||
          (p.status === 'Success'
            ? 'Verified'
            : p.status === 'Failed'
            ? 'Rejected'
            : 'Pending Verification'),
      recorded_by: p.collected_by,
      recorded_by_name: p.collected_by_name,
      recorded_by_role: 'accountant',
      payment_category: p.payment_category || normalizePaymentCategory(p.fee_category),
      fee_category: p.fee_category || (p.payment_category ? getPaymentCategoryLabel(p.payment_category) : p.course_name || 'Course Fee'),
      fee_id: p.fee_account_id,
      our_bank_profile_id: p.our_bank_profile_id,
      our_bank_name: p.our_bank_name,
      our_bank_account_name: p.our_bank_account_name,
      our_bank_account_id: p.our_bank_account_id,
      our_upi_details: p.our_upi_details,
      raw_id: p.id,
    });
  }

  // 2. Authoritative overlay from studentPayments (StudentPaymentRecord)
  for (const sp of studentPayments) {
    const key = getCanonicalPaymentKey(sp);
    const unPrefixedId = (sp.id || '').replace(/^(pay-spr-|spr-pay-|pay-|spr-)/, '').trim();
    const idKey = unPrefixedId ? `id:${unPrefixedId}` : '';
    const receiptKey = sp.receipt_number && !sp.receipt_number.startsWith('PENDING-')
      ? `receipt:${sp.receipt_number.trim()}`
      : '';

    let existing: UnifiedPaymentRecord | undefined = undefined;
    let matchedKey: string | undefined = undefined;

    // Direct key match
    if (map.has(key)) {
      existing = map.get(key);
      matchedKey = key;
    }

    // Secondary canonical key match (idKey or receiptKey)
    if (!existing && idKey && map.has(idKey)) {
      existing = map.get(idKey);
      matchedKey = idKey;
    } else if (!existing && receiptKey && map.has(receiptKey)) {
      existing = map.get(receiptKey);
      matchedKey = receiptKey;
    }

    // Explicit identity linkage across the map if still not matched
    if (!existing) {
      for (const [mapKey, entry] of map.entries()) {
        const idMatches =
          entry.id === sp.id ||
          entry.id === `pay-${sp.id}` ||
          `spr-${entry.id}` === sp.id ||
          (unPrefixedId && (entry.id || '').replace(/^(pay-spr-|spr-pay-|pay-|spr-)/, '') === unPrefixedId);

        const receiptMatches =
          (sp.receipt_number && entry.receipt_number === sp.receipt_number) ||
          entry.receipt_number === `PENDING-${sp.id}` ||
          (unPrefixedId && entry.receipt_number === `PENDING-spr-${unPrefixedId}`);

        if (idMatches || receiptMatches) {
          // If installment_id is explicitly specified on both and differs, they are separate installments: keep separate!
          if (entry.installment_id && sp.installment_id && entry.installment_id !== sp.installment_id) {
            continue;
          }
          existing = entry;
          matchedKey = mapKey;
          break;
        }
      }
    }

    if (matchedKey && matchedKey !== key) {
      map.delete(matchedKey);
    }

    const student = (context.students || []).find((s) => s.id === sp.student_id);
    const fee = (context.studentFees || []).find((f) => f.id === sp.fee_id);
    const courseId = sp.course_id || fee?.course_id || student?.course_id || existing?.course_id || 'crs-general';
    const course = (context.courses || []).find((c) => c.id === courseId);

    const receiptVoided =
      isReceiptVoid(sp.id, sp.receipt_number) ||
      isReceiptVoid(existing?.id, existing?.receipt_number) ||
      sp.status === 'Voided' ||
      sp.status === 'Void' ||
      existing?.status === 'Voided' ||
      existing?.status === 'Void';

    const finalStatus = receiptVoided
      ? 'Voided'
      : sp.status || (sp.verification_status === 'Verified' ? 'Success' : sp.verification_status === 'Rejected' ? 'Failed' : 'Pending');

    const finalVerificationStatus = receiptVoided
      ? 'Rejected'
      : sp.verification_status || existing?.verification_status;

    const unifiedRecord: UnifiedPaymentRecord = {
      tenant_id: sp.tenant_id || existing?.tenant_id,
      id: sp.id ? (sp.id.startsWith('pay-') ? sp.id : `pay-${sp.id}`) : existing?.id || `pay-${Math.random()}`,
      receipt_number: sp.receipt_number || existing?.receipt_number || (sp.verification_status === 'Verified' ? `REC-${sp.id.slice(-6)}` : `PENDING-${sp.id.slice(-6)}`),
      student_id: sp.student_id || existing?.student_id || '',
      student_name: sp.student_name || existing?.student_name || student?.full_name || '',
      admission_number: sp.admission_number || existing?.admission_number || student?.admission_number || '',
      fee_id: sp.fee_id || existing?.fee_account_id || `fa-${sp.fee_id}`,
      fee_account_id: fee?.fee_account_id || existing?.fee_account_id || `fa-${sp.fee_id}`,
      payment_category: sp.payment_category || existing?.payment_category || normalizePaymentCategory(sp.fee_category),
      fee_category: sp.fee_category || (sp.payment_category ? getPaymentCategoryLabel(sp.payment_category) : course?.course_name || existing?.fee_category || 'Course Fee'),
      server_type: sp.server_type ?? existing?.server_type,
      server_validity_months: sp.server_validity_months ?? existing?.server_validity_months,
      server_start_date: sp.server_start_date ?? existing?.server_start_date,
      server_expiry_date: sp.server_expiry_date ?? existing?.server_expiry_date,
      sap_allocation_id: sp.sap_allocation_id ?? existing?.sap_allocation_id,
      installment_id: sp.installment_id || existing?.installment_id,
      enrollment_id: sp.enrollment_id || existing?.enrollment_id,
      course_id: courseId,
      course_name: course?.course_name || student?.course_name || existing?.course_name || sp.fee_category || 'General Tuition',
      student_payment_id: sp.id,
      raw_id: sp.id || existing?.id,
      amount:
        typeof sp.amount_paid === 'number' && Number.isFinite(sp.amount_paid)
          ? sp.amount_paid
          : typeof sp.amount === 'number' && Number.isFinite(sp.amount)
          ? sp.amount
          : existing?.amount ?? 0,
      amount_paid:
        typeof sp.amount_paid === 'number' && Number.isFinite(sp.amount_paid)
          ? sp.amount_paid
          : typeof sp.amount === 'number' && Number.isFinite(sp.amount)
          ? sp.amount
          : existing?.amount ?? 0,
      payment_date: sp.payment_date || existing?.payment_date || new Date().toISOString(),
      payment_mode: sp.payment_mode || existing?.payment_mode || 'Cash',
      transaction_reference: sp.transaction_reference || sp.bank_upi_reference || existing?.transaction_reference,
      bank_upi_reference: sp.bank_upi_reference || existing?.bank_upi_reference,
      payment_proof_url: sp.payment_proof_url || existing?.payment_proof_url,
      status: finalStatus,
      receipt_status: receiptVoided ? 'Void' : existing?.receipt_status,
      verification_status: finalVerificationStatus,
      collected_by: sp.recorded_by || existing?.collected_by || 'system',
      collected_by_name: sp.recorded_by_name || existing?.collected_by_name,
      recorded_by: sp.recorded_by || existing?.collected_by || 'system',
      recorded_by_name: sp.recorded_by_name || existing?.collected_by_name,
      recorded_by_role: sp.recorded_by_role || existing?.recorded_by_role || 'counsellor',
      verified_by: sp.verified_by || existing?.verified_by,
      verified_by_name: sp.verified_by_name || existing?.verified_by_name,
      verified_at: sp.verified_at || existing?.verified_at,
      updated_at: sp.updated_at || existing?.updated_at,
      updated_by: sp.updated_by || existing?.updated_by,
      updated_by_name: sp.updated_by_name || existing?.updated_by_name,
      our_bank_profile_id: sp.our_bank_profile_id || existing?.our_bank_profile_id,
      our_bank_name: sp.our_bank_name || existing?.our_bank_name,
      our_bank_account_name: sp.our_bank_account_name || existing?.our_bank_account_name,
      our_bank_account_id: sp.our_bank_account_id || existing?.our_bank_account_id,
      our_upi_details: sp.our_upi_details || existing?.our_upi_details,
      verified_our_bank_name: sp.verified_our_bank_name || existing?.verified_our_bank_name,
      verified_our_bank_account_name: sp.verified_our_bank_account_name || existing?.verified_our_bank_account_name,
      verified_our_bank_account_id: sp.verified_our_bank_account_id || existing?.verified_our_bank_account_id,
      verified_bank_profile_id: sp.verified_bank_profile_id || existing?.verified_bank_profile_id,
      verified_our_upi_details: sp.verified_our_upi_details || existing?.verified_our_upi_details,
      bank_account_discrepancy_reason: sp.bank_account_discrepancy_reason || existing?.bank_account_discrepancy_reason,
      notes: sp.notes || existing?.notes,
      created_at: sp.created_at || existing?.created_at,
    };

    map.set(key, unifiedRecord);
  }

  return Array.from(map.values()).map(payment => {
    const receipt = context.receipts?.find(r => r.receipt_number === payment.receipt_number);
    const refunded = [...new Map((context.refunds || []).filter(r => r.status === 'Processed' &&
      (r.payment_id === payment.raw_id || r.payment_id === payment.id || (r.receipt_number && r.receipt_number === payment.receipt_number)))
      .map(r => [r.id, r])).values()].reduce((sum, r) => sum + Number(r.refund_amount || 0), 0);
    if (!receipt?.reversed_amount && !refunded) return payment;
    const amount = Math.max(0, Number(((receipt?.original_amount ?? receipt?.payment_amount ?? payment.amount) - (receipt?.reversed_amount || 0) - refunded).toFixed(2)));
    return { ...payment, amount, amount_paid: amount };
  });
}

export function courseBucket(courseId: string | undefined, courseIds: ReadonlySet<string>): string {
  return courseId && courseIds.has(courseId) ? courseId : UNASSIGNED_COURSE;
}

// Preserve historical course attribution. Only missing/general attribution may
// fall back to the linked fee account, then the student's current course.
export function paymentCourseBucket(
  payment: { course_id?: string; fee_account_id?: string; student_id: string },
  courseIds: ReadonlySet<string>,
  feeAccounts: readonly { id: string; course_id?: string }[],
  students: readonly { id: string; course_id?: string }[],
): string {
  const courseId = payment.course_id && payment.course_id !== 'crs-general'
    ? payment.course_id
    : feeAccounts.find((f) => f.id === payment.fee_account_id)?.course_id;
  return courseBucket(
    courseId && courseId !== 'crs-general'
      ? courseId
      : students.find((s) => s.id === payment.student_id)?.course_id,
    courseIds,
  );
}

export function formatDashboardPercentage(numerator: number, denominator: number): string {
  return denominator > 0 ? `${((numerator / denominator) * 100).toFixed(1)}%` : 'N/A';
}

export interface PaymentApprovalMetrics {
  approvedAmount: number;
  approvedCount: number;
  pendingAmount: number;
  pendingCount: number;
}

/**
 * Evaluates whether a payment qualifies as verified, collected revenue.
 *
 * Enforces strict workflow precedence:
 * 1. Terminal negative / uncollected statuses take absolute precedence:
 *    Any record marked 'Failed', 'Refunded', 'Voided', or 'Rejected' (in either
 *    status or verification_status) is NOT approved, even if previously verified.
 * 2. Incomplete / pending settlement takes precedence over verification flags:
 *    If status is 'Pending'/'Pending Approval' or verification_status is
 *    'Pending Verification'/'Pending', the payment is pending and NOT approved.
 * 3. Verified collections:
 *    Only records with verification_status === 'Verified' (or in legacy models without
 *    verification_status, status === 'Success'|'Approved') qualify as approved collections.
 */
// Canonical payment status normalization & mappers live in '@/lib/utils/payment-status'
// and are re-exported at the top of this file.

export function calculatePaymentApprovalMetrics(
  payments: readonly {
    amount: number;
    status?: string;
    verification_status?: string;
    receipt_status?: string;
  }[]
): PaymentApprovalMetrics {
  let approvedAmount = 0;
  let approvedCount = 0;
  let pendingAmount = 0;
  let pendingCount = 0;

  for (const p of payments) {
    const amt = typeof p.amount === 'number' && Number.isFinite(p.amount) ? Math.max(0, p.amount) : 0;

    if (isPaymentApproved(p)) {
      approvedAmount += amt;
      approvedCount += 1;
    } else if (isPaymentPending(p)) {
      pendingAmount += amt;
      pendingCount += 1;
    }
  }

  return {
    approvedAmount,
    approvedCount,
    pendingAmount,
    pendingCount,
  };
}

export interface EnrollmentMetrics {
  newEnrollmentsCount: number;
  activeStudentsCount: number;
}

export function calculateEnrollmentMetrics<
  A extends {
    id?: string;
    student_id?: string;
    admission_number?: string;
    status?: string;
    course_id?: string;
  },
  S extends {
    id?: string;
    status?: string;
    course_id?: string;
  }
>(
  admissionsInPeriod: readonly A[],
  allStudents: readonly S[],
  matchesCourseFn?: (courseId?: string) => boolean
): EnrollmentMetrics {
  const seenStudentIds = new Set<string>();
  let newEnrollmentsCount = 0;

  for (const a of admissionsInPeriod) {
    // Exclude cancelled, withdrawn, or draft admissions
    if (a.status === 'Cancelled' || a.status === 'Draft' || a.status === 'On Hold') {
      continue;
    }

    if (matchesCourseFn && !matchesCourseFn(a.course_id)) {
      continue;
    }

    const identifier = a.student_id || a.admission_number || a.id;
    if (identifier) {
      if (seenStudentIds.has(identifier)) continue;
      seenStudentIds.add(identifier);
    }
    newEnrollmentsCount += 1;
  }

  const activeStudentsCount = allStudents.filter((s) => {
    if (s.status !== 'Active') return false;
    if (matchesCourseFn && !matchesCourseFn(s.course_id)) return false;
    return true;
  }).length;

  return {
    newEnrollmentsCount,
    activeStudentsCount,
  };
}

/**
 * Selects, sorts, and limits recent verified fee collections for dashboard display.
 *
 * Selection order:
 * 1. Filter eligible verified collections using isPaymentApproved
 *    (strictly excluding pending, rejected, failed, refunded, and void records).
 * 2. Sort by collection/verification timestamp in descending order (most recent first),
 *    with a deterministic fallback on payment ID.
 * 3. Apply the recent-list limit last.
 */
export function getRecentVerifiedCollections<T extends {
  id?: string;
  amount?: number;
  status?: string;
  verification_status?: string;
  receipt_status?: string;
  verified_at?: string;
  payment_date?: string;
  created_at?: string;
}>(
  payments: readonly T[],
  limit: number = 5
): T[] {
  return payments
    .filter((p) => isPaymentApproved(p))
    .sort((a, b) => {
      const timeB = new Date(b.verified_at || b.payment_date || b.created_at || '').getTime() || 0;
      const timeA = new Date(a.verified_at || a.payment_date || a.created_at || '').getTime() || 0;
      if (timeB !== timeA) return timeB - timeA;
      return (b.id || '').localeCompare(a.id || '');
    })
    .slice(0, limit);
}

export type DashboardPeriod = 'today' | 'week' | 'month' | 'last_month' | 'all' | 'custom';

export interface DateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
}

/**
 * Converts a raw date string (ISO timestamp or date-only string) into
 * a standard YYYY-MM-DD calendar date in the institute's business timezone (Asia/Kolkata).
 *
 * Rules:
 * 1. Date-only strings ('YYYY-MM-DD') are preserved as that explicit calendar date.
 * 2. ISO/UTC timestamps ('2026-11-17T19:30:00.000Z') are evaluated in Asia/Kolkata (+05:30),
 *    correctly crossing over midnight when applicable.
 * 3. Invalid date inputs return null.
 */
export function getDateInInstituteTimezone(
  dateStr?: string | null,
  timeZone: string = getInstituteTimezone()
): string | null {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  if (!trimmed) return null;

  // Pure date-only string: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isValidYMD(trimmed) ? trimmed : null;
  }

  const parsed = new Date(trimmed);
  if (isNaN(parsed.getTime())) return null;

  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

/**
 * Validates a custom date range.
 * Rules:
 * 1. Both From Date and To Date must be provided.
 * 2. Both must be valid calendar dates formatted as YYYY-MM-DD.
 * 3. From Date cannot be later than To Date.
 */
export function validateDateRange(
  startDate?: string | null,
  endDate?: string | null
): { isValid: boolean; error?: string } {
  if (!startDate && !endDate) {
    return { isValid: false, error: 'Both From Date and To Date are required.' };
  }
  if (!startDate) {
    return { isValid: false, error: 'From Date is required.' };
  }
  if (!endDate) {
    return { isValid: false, error: 'To Date is required.' };
  }
  if (!isValidYMD(startDate)) {
    return { isValid: false, error: 'From Date must be a valid calendar date in YYYY-MM-DD format.' };
  }
  if (!isValidYMD(endDate)) {
    return { isValid: false, error: 'To Date must be a valid calendar date in YYYY-MM-DD format.' };
  }
  if (startDate > endDate) {
    return { isValid: false, error: 'From Date cannot be later than To Date.' };
  }
  return { isValid: true };
}

/**
 * Derives start and end date boundaries for a given DashboardPeriod in Asia/Kolkata.
 */
export function getPeriodDateBoundaries(
  period: DashboardPeriod,
  customRange?: DateRange | null,
  referenceDate: Date = new Date(),
  timeZone: string = getInstituteTimezone()
): { startDate?: string; endDate?: string } {
  if (period === 'all') {
    return {};
  }
  if (period === 'custom') {
    if (customRange?.startDate && customRange?.endDate) {
      return { startDate: customRange.startDate, endDate: customRange.endDate };
    }
    return {};
  }

  const todayStr = getTodayInInstituteTimezone(referenceDate, timeZone);
  const [y, m, d] = todayStr.split('-').map(Number);

  if (period === 'today') {
    return { startDate: todayStr, endDate: todayStr };
  }

  if (period === 'week') {
    // Academic calendar week starts on Monday
    const todayDate = new Date(y, m - 1, d, 12, 0, 0);
    const dayOfWeek = todayDate.getDay(); // 0 is Sunday, 1 is Monday, ...
    const diffToMonday = (dayOfWeek + 6) % 7;
    const mondayDate = new Date(y, m - 1, d - diffToMonday, 12, 0, 0);
    const my = mondayDate.getFullYear();
    const mm = String(mondayDate.getMonth() + 1).padStart(2, '0');
    const md = String(mondayDate.getDate()).padStart(2, '0');
    return { startDate: `${my}-${mm}-${md}`, endDate: todayStr };
  }

  if (period === 'month') {
    const firstOfMonth = `${y}-${String(m).padStart(2, '0')}-01`;
    return { startDate: firstOfMonth, endDate: todayStr };
  }

  if (period === 'last_month') {
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const lastDay = new Date(prevY, prevM, 0).getDate();
    const mm = String(prevM).padStart(2, '0');
    return {
      startDate: `${prevY}-${mm}-01`,
      endDate: `${prevY}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  return {};
}

/**
 * Evaluates whether an event date string falls within the selected dashboard period.
 * Supports:
 * - 'all': all dates match.
 * - 'today': matches current calendar day in Asia/Kolkata.
 * - 'week': matches current calendar week starting Monday up to today.
 * - 'month': matches current calendar month (from 1st of month up to today in Asia/Kolkata).
 * - 'last_month': matches previous calendar month (1st to last day in Asia/Kolkata).
 * - 'custom': matches customRange.startDate <= dateKey <= customRange.endDate (inclusive boundaries).
 */
export function isDateInPeriod(
  dateStr?: string | null,
  period: DashboardPeriod = 'month',
  customRange?: DateRange | null,
  referenceDate: Date = new Date(),
  timeZone: string = getInstituteTimezone()
): boolean {
  if (period === 'all') return true;
  if (!dateStr) return false;

  const dateKey = getDateInInstituteTimezone(dateStr, timeZone);
  if (!dateKey) return false;

  if (period === 'custom') {
    if (!customRange?.startDate || !customRange?.endDate) return false;
    return dateKey >= customRange.startDate && dateKey <= customRange.endDate;
  }

  const boundaries = getPeriodDateBoundaries(period, customRange, referenceDate, timeZone);
  if (!boundaries.startDate || !boundaries.endDate) return true;

  return dateKey >= boundaries.startDate && dateKey <= boundaries.endDate;
}

/**
 * Formats a start and end date into a user-friendly label for display.
 * Examples:
 * - Same day: '15 Nov 2026'
 * - Multi-day (same year): '10 Nov – 16 Nov 2026'
 * - Cross-month (same year): '25 Oct – 5 Nov 2026'
 * - Cross-year: '20 Dec 2025 – 15 Jan 2026'
 */
export function formatDisplayDateRange(startDate?: string, endDate?: string): string {
  if (!startDate || !endDate) return '';
  if (!isValidYMD(startDate) || !isValidYMD(endDate)) return `${startDate} – ${endDate}`;

  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);

  if (startDate === endDate) {
    const d = new Date(sy, sm - 1, sd, 12, 0, 0);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const sObj = new Date(sy, sm - 1, sd, 12, 0, 0);
  const eObj = new Date(ey, em - 1, ed, 12, 0, 0);

  const startFormatted = sObj.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: sy === ey ? undefined : 'numeric',
  });
  const endFormatted = eObj.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return `${startFormatted} – ${endFormatted}`;
}

export interface AdmissionEffectiveDateOptions {
  excludedPaymentIds?: ReadonlySet<string>;
  refunds?: readonly any[];
  receipts?: readonly any[];
  feeAccounts?: readonly any[];
  studentFees?: readonly any[];
  timeZone?: string;
}

/**
 * Normalizes a date or timestamp into YYYY-MM-DD in the institute timezone while keeping
 * explicit calendar dates untouched (preventing UTC-midnight off-by-one shifts across Dec/Jan).
 */
export function normalizeCalendarDateYmd(
  value?: string | null,
  timeZone: string = getInstituteTimezone()
): string | null {
  return getDateInInstituteTimezone(value ?? undefined, timeZone);
}

/**
 * Collects payment IDs invalidated by processed/approved refunds or voided receipts so
 * earliest valid payment calculation excludes refunded and voided collections.
 */
export function buildExcludedPaymentIdsForAdmissionDate(
  refunds?: readonly any[],
  receipts?: readonly any[]
): Set<string> {
  const excluded = new Set<string>();
  const addId = (raw?: string | null) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    excluded.add(clean);
    excluded.add(clean.replace(/^pay-/, ''));
    excluded.add(`pay-${clean.replace(/^pay-/, '')}`);
  };

  for (const r of refunds || []) {
    const st = String(r?.status || '').trim().toLowerCase();
    if (st === 'processed' || st === 'approved' || st === 'completed') {
      addId(r?.payment_id);
    }
  }
  for (const rec of receipts || []) {
    const st = String(rec?.status || '').trim().toLowerCase();
    if (st === 'void' || st === 'voided' || st === 'cancelled' || st === 'canceled') {
      addId(rec?.payment_id);
    }
  }
  return excluded;
}

/**
 * True only for non-rejected, non-voided, non-refunded Course Fee payments.
 * Add-on payments (Server Fee, Rejoining Fee) never redefine an enrollment's admission month.
 */
export function isValidCourseFeePaymentForAdmissionDate(
  payment: Record<string, any> | null | undefined,
  excludedPaymentIds?: ReadonlySet<string>
): boolean {
  if (!payment) return false;
  if (isNonCourseAddonPayment(payment)) return false;

  const status = String(payment.status || '').trim().toLowerCase();
  const verStatus = String(payment.verification_status || '').trim().toLowerCase();
  const invalidStates = new Set([
    'rejected',
    'failed',
    'void',
    'voided',
    'cancelled',
    'canceled',
    'reversed',
    'refunded',
  ]);
  if (invalidStates.has(status) || invalidStates.has(verStatus)) {
    return false;
  }
  if (payment.is_void === true || payment.is_refunded === true) {
    return false;
  }

  const rawId = String(payment.id || payment.source_payment_id || '').trim();
  if (
    rawId &&
    excludedPaymentIds &&
    (excludedPaymentIds.has(rawId) ||
      excludedPaymentIds.has(rawId.replace(/^pay-/, '')) ||
      excludedPaymentIds.has(`pay-${rawId.replace(/^pay-/, '')}`))
  ) {
    return false;
  }

  const amount = Number(payment.amount ?? payment.amount_paid);
  if (Number.isFinite(amount) && amount <= 0) {
    return false;
  }

  return Boolean(normalizeCalendarDateYmd(payment.payment_date || payment.created_at));
}

/**
 * Derives an enrollment's authoritative admission date from its earliest valid Course Fee payment,
 * falling back to `admission_date || created_at` when no valid Course Fee payment exists.
 * Preserves the original admission `created_at` timestamp untouched.
 */
export function getEffectiveAdmissionDate(
  admission: {
    id?: string | null;
    student_id?: string | null;
    admission_number?: string | null;
    admission_date?: string | null;
    created_at?: string | null;
  },
  payments: readonly any[] = [],
  options: AdmissionEffectiveDateOptions = {}
): string | null {
  const tz = options.timeZone || getInstituteTimezone();
  const excludedIds =
    options.excludedPaymentIds ||
    buildExcludedPaymentIdsForAdmissionDate(options.refunds, options.receipts);

  const feeIdToEnrollment = new Map<string, string>();
  for (const fa of options.feeAccounts || []) {
    if (fa?.id && (fa.admission_id || fa.enrollment_id)) {
      feeIdToEnrollment.set(fa.id, fa.admission_id || fa.enrollment_id);
    }
  }
  for (const sf of options.studentFees || []) {
    if (sf?.id && (sf.enrollment_id || sf.admission_number)) {
      feeIdToEnrollment.set(sf.id, sf.enrollment_id || sf.admission_number);
    }
  }

  const matchesAdmissionEnrollment = (p: Record<string, any>): boolean => {
    const pEnroll = (p.enrollment_id ?? '').trim();
    const pAdmId = (p.admission_id ?? '').trim();
    const admId = (admission.id ?? '').trim();
    const admNo = (admission.admission_number ?? '').trim();

    if (pEnroll) {
      return Boolean((admId && pEnroll === admId) || (admNo && pEnroll === admNo));
    }
    if (pAdmId) {
      return Boolean((admId && pAdmId === admId) || (admNo && pAdmId === admNo));
    }
    const feeKey = (p.fee_id ?? p.fee_account_id ?? '').trim();
    if (feeKey && feeIdToEnrollment.has(feeKey)) {
      const mapped = feeIdToEnrollment.get(feeKey)!;
      return Boolean((admId && mapped === admId) || (admNo && mapped === admNo));
    }
    if (admission.student_id && p.student_id) {
      return p.student_id === admission.student_id;
    }
    return false;
  };

  let earliestYmd: string | null = null;
  for (const p of payments) {
    if (!matchesAdmissionEnrollment(p)) continue;
    if (!isValidCourseFeePaymentForAdmissionDate(p, excludedIds)) continue;
    const candidateYmd = normalizeCalendarDateYmd(p.payment_date || p.created_at, tz);
    if (!candidateYmd) continue;
    if (!earliestYmd || candidateYmd < earliestYmd) {
      earliestYmd = candidateYmd;
    }
  }

  if (earliestYmd) return earliestYmd;
  return normalizeCalendarDateYmd(admission.admission_date || admission.created_at, tz);
}

export function getEffectiveAdmissionMonth(
  admission: Parameters<typeof getEffectiveAdmissionDate>[0],
  payments: readonly any[] = [],
  options: AdmissionEffectiveDateOptions = {}
): string | null {
  const effectiveDate = getEffectiveAdmissionDate(admission, payments, options);
  return effectiveDate ? effectiveDate.slice(0, 7) : null;
}

export interface AdmissionCohortBucket {
  key: string;
  label: string;
  monthBreakdown: Record<string, number>;
  admissionsCount: number;
  netPayable: number;
}

/**
 * Computes consistent Counsellor Reports & Institute Reports admission groupings keyed by
 * the enrollment's earliest valid Course Fee payment month (`YYYY-MM`).
 */
export function summarizeAdmissionsByCounsellorAndInstitute(
  admissions: readonly any[],
  payments: readonly any[],
  options: AdmissionEffectiveDateOptions = {}
): {
  byCounsellor: AdmissionCohortBucket[];
  byInstitute: AdmissionCohortBucket[];
  byMonth: Record<string, number>;
} {
  const excludedPaymentIds =
    options.excludedPaymentIds ||
    buildExcludedPaymentIdsForAdmissionDate(options.refunds, options.receipts);
  const resolvedOpts = { ...options, excludedPaymentIds };

  const counsellorMap = new Map<string, AdmissionCohortBucket>();
  const instituteMap = new Map<string, AdmissionCohortBucket>();
  const byMonth: Record<string, number> = {};

  const addTo = (
    map: Map<string, AdmissionCohortBucket>,
    key: string,
    label: string,
    month: string,
    netPayable: number
  ) => {
    const bucket = map.get(key) || {
      key,
      label,
      monthBreakdown: {},
      admissionsCount: 0,
      netPayable: 0,
    };
    bucket.admissionsCount += 1;
    bucket.netPayable += netPayable;
    bucket.monthBreakdown[month] = (bucket.monthBreakdown[month] || 0) + 1;
    map.set(key, bucket);
  };

  for (const adm of admissions) {
    if (adm?.status === 'Cancelled') continue;
    const month = getEffectiveAdmissionMonth(adm, payments, resolvedOpts) || 'unknown';
    byMonth[month] = (byMonth[month] || 0) + 1;
    const netPayable = Number(adm?.net_payable ?? Math.max(0, Number(adm?.course_fee || 0) - Number(adm?.discount || 0))) || 0;

    const cKey = (adm?.counsellor_id || 'unassigned').trim();
    const cLabel = (adm?.counsellor_name || (cKey === 'unassigned' ? 'Unassigned' : cKey)).trim();
    addTo(counsellorMap, cKey, cLabel, month, netPayable);

    const iKey = (adm?.institute_id || 'unassigned').trim();
    const iLabel = (adm?.institute_name || (iKey === 'unassigned' ? 'Unassigned' : iKey)).trim();
    addTo(instituteMap, iKey, iLabel, month, netPayable);
  }

  return {
    byCounsellor: Array.from(counsellorMap.values()).sort((a, b) => b.admissionsCount - a.admissionsCount),
    byInstitute: Array.from(instituteMap.values()).sort((a, b) => b.admissionsCount - a.admissionsCount),
    byMonth,
  };
}
