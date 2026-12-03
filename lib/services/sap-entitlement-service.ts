import { store } from './data-store';
import { addCalendarMonthsYmd, getSapServerTypeLabel, normalizePaymentCategory, type SapServerTypeCode } from '@/lib/utils/payment-categories';
import { getEffectiveSapAllocationStatus, isEffectiveActiveSapStatus } from '@/lib/utils/sap-server-status';
import { isPaymentApproved } from '@/lib/utils/dashboard-metrics';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import { tenantId } from '@/lib/auth/tenant';
import type { Admission, SapServerAllocation, SapServerSystem, Student, StudentFee, StudentPaymentRecord } from '@/types';

const COMPLIMENTARY_PLANS: Array<{
  server_type: SapServerTypeCode;
  months: number;
  amount: number;
}> = [
  { server_type: 'SAP_ECC', months: 3, amount: 0 },
  { server_type: 'SAP_S4HANA', months: 1, amount: 0 },
];

function resolveSystemForServerType(serverType: SapServerTypeCode): SapServerSystem {
  if (!store.sapSystems) store.sapSystems = [];
  const matched = store.sapSystems.find((sys) =>
    serverType === 'SAP_ECC'
      ? sys.sid?.toUpperCase() === 'DEV' || sys.system_name?.toUpperCase().includes('ECC')
      : sys.sid?.toUpperCase() === 'S4H' || sys.system_name?.toUpperCase().includes('S/4HANA') || sys.system_name?.toUpperCase().includes('S4H')
  );
  if (matched) return matched;
  return {
    id: serverType === 'SAP_ECC' ? 'sap-sys-02' : 'sap-sys-01',
    system_name:
      serverType === 'SAP_ECC'
        ? 'SAP ECC 6.0 EHP8 Production Simulation'
        : 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
    sid: serverType === 'SAP_ECC' ? 'DEV' : 'S4H',
    instance_number: serverType === 'SAP_ECC' ? '01' : '00',
    server_host:
      serverType === 'SAP_ECC'
        ? 'ecc.lab.next-generpsolutions.com'
        : 's4h.lab.next-generpsolutions.com',
    default_client: serverType === 'SAP_ECC' ? '100' : '800',
    description: getSapServerTypeLabel(serverType),
    status: 'Online',
  };
}

/**
 * Automatically grants two complimentary server entitlements (SAP ECC 3m ₹0, SAP S/4HANA 1m ₹0)
 * for every confirmed student enrollment. Idempotent per (enrollment_id, server_type).
 * Validity starts only upon actual activation, not at enrollment date.
 */
export function grantComplimentaryServerEntitlements(
  admission: Admission,
  student: Student,
  allocatedByUserId = 'system'
): SapServerAllocation[] {
  if (!admission || admission.status !== 'Confirmed' || !student?.id) {
    return [];
  }
  if (!store.sapAllocations) store.sapAllocations = [];

  const created: SapServerAllocation[] = [];
  const nowIso = new Date().toISOString();
  const cleanFirstName =
    (student.full_name || admission.student_name || 'STU')
      .split(' ')[0]
      .toUpperCase()
      .replace(/[^A-Z]/g, '') || 'STU';

  for (const plan of COMPLIMENTARY_PLANS) {
    const entitlementKey = `${admission.id}::${plan.server_type}`;
    const existing = store.sapAllocations.find(
      (a) =>
        a.entitlement_key === entitlementKey ||
        (a.student_id === student.id &&
          (a.enrollment_id === admission.id || a.admission_number === admission.admission_number) &&
          a.server_type === plan.server_type)
    );
    if (existing) continue;

    const sys = resolveSystemForServerType(plan.server_type);
    const seq = store.sapAllocations.length + 10;
    const alloc: SapServerAllocation = {
      id: `alloc-comp-${admission.id.slice(-8)}-${plan.server_type.toLowerCase()}`,
      student_id: student.id,
      enrollment_id: admission.id,
      student_name: student.full_name || admission.student_name,
      admission_number: admission.admission_number,
      course_id: student.course_id || admission.course_id,
      course_name: student.course_name || 'SAP Professional Program',
      system_id: sys.id,
      system_name: sys.system_name,
      server_host: sys.server_host,
      sid: sys.sid,
      instance_number: sys.instance_number,
      client_number: sys.default_client,
      sap_user_id: `SAP_${cleanFirstName}${seq}`,
      sap_password: `Welcome#${Math.floor(1000 + Math.random() * 9000)}`,
      server_type: plan.server_type,
      is_complimentary: true,
      entitlement_amount: 0,
      entitlement_months: plan.months,
      entitlement_key: entitlementKey,
      complimentary_consumed: false,
      valid_from: '',
      valid_to: '',
      status: 'Pending Allocation',
      allocated_by: allocatedByUserId,
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.sapAllocations.push(alloc);
    created.push(alloc);
  }

  return created;
}

/**
 * Activates a Pending Allocation complimentary entitlement from the actual activation date.
 */
export function activateComplimentaryServerEntitlement(
  allocationId: string,
  activationDateYmd: string,
  actorUserId: string
): SapServerAllocation {
  const alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
  if (!alloc) {
    throw new Error(`SAP allocation ${allocationId} not found.`);
  }
  if (alloc.status !== 'Pending Allocation') {
    throw new Error(`Allocation is already in status "${alloc.status}".`);
  }
  const months = alloc.entitlement_months || (alloc.server_type === 'SAP_ECC' ? 3 : 1);
  const validTo = addCalendarMonthsYmd(activationDateYmd, months);
  const nowIso = new Date().toISOString();

  alloc.valid_from = activationDateYmd;
  alloc.valid_to = validTo;
  alloc.activated_at = nowIso;
  alloc.status = 'Active – Complimentary';
  alloc.complimentary_consumed = true;
  alloc.allocated_by = actorUserId;
  alloc.updated_at = nowIso;
  return alloc;
}

/**
 * Applies a verified SERVER_FEE payment to the student's SAP Server Allocation:
 * - Active server: extends valid_to from existing valid_to (never losing remaining validity).
 * - Expired / Pending Allocation / Revoked: starts new validity from renewal activation date.
 * - Idempotent per payment.id (extends validity at most once).
 * - Complimentary entitlement is never reset during paid renewals.
 */
export function applyVerifiedServerFeePayment(
  payment: StudentPaymentRecord,
  fee: StudentFee,
  verifierUserId: string
): SapServerAllocation | undefined {
  const serverType = payment.server_type;
  const validMonths = payment.server_validity_months;
  if (!serverType || !validMonths) return undefined;

  if (!store.sapAllocations) store.sapAllocations = [];
  const today = getTodayInInstituteTimezone();
  const nowIso = new Date().toISOString();
  const sys = resolveSystemForServerType(serverType);

  // Idempotency guard: if this payment was already applied, return existing allocation
  const alreadyApplied = store.sapAllocations.find((a) =>
    a.applied_payment_ids?.includes(payment.id)
  );
  if (alreadyApplied) {
    payment.server_expiry_date = alreadyApplied.valid_to;
    payment.sap_allocation_id = alreadyApplied.id;
    return alreadyApplied;
  }

  // Match existing allocation for this student & server type
  const existing = store.sapAllocations.find(
    (a) =>
      a.student_id === payment.student_id &&
      (a.server_type === serverType || a.system_id === sys.id || a.sid === sys.sid)
  );

  if (existing) {
    const eff = getEffectiveSapAllocationStatus(existing);
    const isCurrentlyActive = isEffectiveActiveSapStatus(eff) && Boolean(existing.valid_to) && existing.valid_to >= today;
    const baseStart = payment.server_start_date || today;
    const newValidTo = isCurrentlyActive
      ? addCalendarMonthsYmd(existing.valid_to, validMonths)
      : addCalendarMonthsYmd(baseStart, validMonths);

    if (!isCurrentlyActive) {
      existing.valid_from = baseStart;
    }
    existing.valid_to = newValidTo;
    existing.status = 'Active – Paid';
    existing.is_complimentary = false;
    existing.complimentary_consumed = true;
    existing.activated_at = existing.activated_at || nowIso;
    existing.updated_at = nowIso;
    existing.applied_payment_ids = [...(existing.applied_payment_ids || []), payment.id];

    payment.server_expiry_date = newValidTo;
    payment.sap_allocation_id = existing.id;
    return existing;
  }

  const student = store.students.find((s) => s.id === payment.student_id);
  const startDate = payment.server_start_date || today;
  const expiryDate = addCalendarMonthsYmd(startDate, validMonths);
  const cleanFirstName =
    (student?.full_name || fee.student_name || 'STU')
      .split(' ')[0]
      .toUpperCase()
      .replace(/[^A-Z]/g, '') || 'STU';
  const seq = store.sapAllocations.length + 10;

  const newAllocation: SapServerAllocation = {
    id: `alloc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    student_id: payment.student_id,
    enrollment_id: payment.enrollment_id || student?.admission_id,
    student_name: student?.full_name || fee.student_name,
    admission_number: student?.admission_number || fee.admission_number,
    course_id: student?.course_id || fee.course_id || '',
    course_name: fee.course_name || student?.course_name || 'SAP Professional Program',
    system_id: sys.id,
    system_name: sys.system_name,
    server_host: sys.server_host,
    sid: sys.sid,
    instance_number: sys.instance_number,
    client_number: sys.default_client,
    sap_user_id: `SAP_${cleanFirstName}${seq}`,
    sap_password: `Welcome#${Math.floor(1000 + Math.random() * 9000)}`,
    server_type: serverType,
    is_complimentary: false,
    complimentary_consumed: true,
    activated_at: nowIso,
    applied_payment_ids: [payment.id],
    valid_from: startDate,
    valid_to: expiryDate,
    status: 'Active – Paid',
    allocated_by: verifierUserId,
    created_at: nowIso,
    updated_at: nowIso,
  };

  store.sapAllocations.unshift(newAllocation);
  payment.server_start_date = startDate;
  payment.server_expiry_date = expiryDate;
  payment.sap_allocation_id = newAllocation.id;
  return newAllocation;
}

/**
 * Sends deduplicated server expiry reminder notifications at 7, 3, and 1 day(s) before valid_to.
 */
export function dispatchServerExpiryReminders(referenceDate: Date = new Date()): number {
  if (!store.notifications) store.notifications = [];
  const todayYmd = getTodayInInstituteTimezone(referenceDate);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
  let sentCount = 0;

  for (const alloc of store.sapAllocations || []) {
    const eff = getEffectiveSapAllocationStatus(alloc, { referenceDate });
    if (!isEffectiveActiveSapStatus(eff) || !alloc.valid_to) continue;
    const expiryMs = Date.parse(`${alloc.valid_to.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(expiryMs)) continue;

    const daysRemaining = Math.round((expiryMs - todayMs) / (24 * 60 * 60 * 1000));
    if (daysRemaining !== 7 && daysRemaining !== 3 && daysRemaining !== 1) continue;

    const dedupKey = `sap-expiry:${alloc.id}:${daysRemaining}d:${alloc.valid_to}`;
    const student = (store.students || []).find((s) => s.id === alloc.student_id);
    const targetUserId = student?.user_id || alloc.student_id;

    if (store.notifications.some((n: any) => n.dedup_key === dedupKey && n.user_id === targetUserId)) {
      continue;
    }

    store.notifications.unshift({
      id: `notif-sap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tenant_id: student ? tenantId(student) : 'default',
      user_id: targetUserId,
      title: `SAP Server Expiry Reminder (${daysRemaining} day${daysRemaining > 1 ? 's' : ''} left)`,
      message: `Your ${alloc.system_name} (${alloc.sid}) access expires on ${alloc.valid_to}. Renew early to extend from your current expiry date.`,
      type: 'warning',
      is_read: false,
      action_url: '/academics/sap-servers',
      dedup_key: dedupKey,
      created_at: new Date().toISOString(),
    } as any);
    sentCount++;
  }

  return sentCount;
}

export interface SapServerDashboardMetrics {
  totalComplimentaryEntitlements: number;
  pendingServerAllocations: number;
  activeComplimentaryServers: number;
  activePaidServers: number;
  expiringServers: number;
  expiredServers: number;
  eccRenewalCollections: number;
  s4hanaRenewalCollections: number;
  rejoiningFeeCollections: number;
}

export function computeSapServerMetrics(
  allocations: readonly SapServerAllocation[] = [],
  unifiedPayments: readonly any[] = [],
  referenceDate: Date = new Date()
): SapServerDashboardMetrics {
  const todayYmd = getTodayInInstituteTimezone(referenceDate);
  const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);

  let totalComplimentaryEntitlements = 0;
  let pendingServerAllocations = 0;
  let activeComplimentaryServers = 0;
  let activePaidServers = 0;
  let expiringServers = 0;
  let expiredServers = 0;

  for (const alloc of allocations) {
    if (alloc.is_complimentary || alloc.entitlement_amount === 0) {
      totalComplimentaryEntitlements++;
    }
    const eff = getEffectiveSapAllocationStatus(alloc, { referenceDate });
    if (eff === 'Pending Allocation') {
      pendingServerAllocations++;
    } else if (eff === 'Active – Complimentary' || (eff === 'Active' && alloc.is_complimentary)) {
      activeComplimentaryServers++;
    } else if (eff === 'Active – Paid' || (eff === 'Active' && !alloc.is_complimentary)) {
      activePaidServers++;
    } else if (eff === 'Expired') {
      expiredServers++;
    }

    if (isEffectiveActiveSapStatus(eff) && alloc.valid_to) {
      const expiryMs = Date.parse(`${alloc.valid_to.slice(0, 10)}T00:00:00Z`);
      if (!Number.isNaN(expiryMs)) {
        const daysRemaining = Math.round((expiryMs - todayMs) / (24 * 60 * 60 * 1000));
        if (daysRemaining >= 0 && daysRemaining <= 7) {
          expiringServers++;
        }
      }
    }
  }

  let eccRenewalCollections = 0;
  let s4hanaRenewalCollections = 0;
  let rejoiningFeeCollections = 0;

  for (const p of unifiedPayments) {
    if (!isPaymentApproved(p)) continue;
    const cat = normalizePaymentCategory(p.payment_category || p.fee_category);
    const amt = Number(p.amount ?? p.amount_paid ?? 0) || 0;
    if (cat === 'SERVER_FEE') {
      if (p.server_type === 'SAP_ECC') eccRenewalCollections += amt;
      else if (p.server_type === 'SAP_S4HANA') s4hanaRenewalCollections += amt;
    } else if (cat === 'REJOINING_FEE') {
      rejoiningFeeCollections += amt;
    }
  }

  return {
    totalComplimentaryEntitlements,
    pendingServerAllocations,
    activeComplimentaryServers,
    activePaidServers,
    expiringServers,
    expiredServers,
    eccRenewalCollections,
    s4hanaRenewalCollections,
    rejoiningFeeCollections,
  };
}
