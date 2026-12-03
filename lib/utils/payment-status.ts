export type CanonicalPaymentState = 'pending' | 'approved' | 'rejected' | 'voided' | 'refunded';

/**
 * Normalizes payment status across all three representations:
 * - public.payments (status + verification_status)
 * - fee_workflow_state.snapshot.studentPayments (status + verification_status)
 * - fee_workflow_state.snapshot.payments (status only: Pending/Success/Failed/Refunded)
 * Terminal negative states and pending states take strict precedence over approval flags.
 */
export function normalizeCanonicalPaymentState(payment: {
  status?: string | null;
  verification_status?: string | null;
  receipt_status?: string | null;
}): CanonicalPaymentState {
  const rawStatus = String(payment.status || '').trim().toLowerCase();
  const verStatus = String(payment.verification_status || '').trim().toLowerCase();
  const rcptStatus = String(payment.receipt_status || '').trim().toLowerCase();

  if (
    rcptStatus === 'void' ||
    rcptStatus === 'voided' ||
    rawStatus === 'void' ||
    rawStatus === 'voided' ||
    verStatus === 'void' ||
    verStatus === 'voided'
  ) {
    return 'voided';
  }
  if (rawStatus === 'refunded' || verStatus === 'refunded') {
    return 'refunded';
  }
  if (
    rawStatus === 'rejected' ||
    rawStatus === 'failed' ||
    rawStatus === 'cancelled' ||
    verStatus === 'rejected' ||
    verStatus === 'failed'
  ) {
    return 'rejected';
  }
  if (
    rawStatus === 'pending' ||
    rawStatus === 'pending approval' ||
    verStatus === 'pending' ||
    verStatus === 'pending verification'
  ) {
    return 'pending';
  }
  if (verStatus) {
    return verStatus === 'verified' && (!rawStatus || rawStatus === 'approved' || rawStatus === 'success' || rawStatus === 'verified')
      ? 'approved'
      : 'pending';
  }
  if (rawStatus === 'success' || rawStatus === 'approved') {
    return 'approved';
  }
  return 'pending';
}

export function toStudentPaymentStatuses(state: CanonicalPaymentState): {
  status: 'Pending Approval' | 'Approved' | 'Rejected' | 'Voided';
  verification_status: 'Pending Verification' | 'Verified' | 'Rejected';
} {
  switch (state) {
    case 'approved':
      return { status: 'Approved', verification_status: 'Verified' };
    case 'rejected':
      return { status: 'Rejected', verification_status: 'Rejected' };
    case 'voided':
    case 'refunded':
      return { status: 'Voided', verification_status: 'Rejected' };
    case 'pending':
    default:
      return { status: 'Pending Approval', verification_status: 'Pending Verification' };
  }
}

export function toLegacyPaymentStatus(
  state: CanonicalPaymentState
): 'Pending' | 'Success' | 'Failed' | 'Refunded' {
  switch (state) {
    case 'approved':
      return 'Success';
    case 'rejected':
      return 'Failed';
    case 'voided':
    case 'refunded':
      return 'Refunded';
    case 'pending':
    default:
      return 'Pending';
  }
}

export function isPaymentApproved(payment: { status?: string; verification_status?: string; receipt_status?: string }): boolean {
  return normalizeCanonicalPaymentState(payment) === 'approved';
}

export function isPaymentPending(payment: { status?: string; verification_status?: string; receipt_status?: string }): boolean {
  const canonical = normalizeCanonicalPaymentState(payment);
  if (canonical !== 'pending') {
    return false;
  }

  return (
    payment.verification_status === 'Pending Verification' ||
    payment.verification_status === 'Pending' ||
    payment.status === 'Pending' ||
    payment.status === 'Pending Approval'
  );
}
