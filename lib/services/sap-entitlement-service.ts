import { store } from './data-store';
import { recordAuditLog } from './audit-service';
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

export function generateSecureSapPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@$%^&*-_';
  const all = upper + lower + digits + symbols;
  const randomBytes = new Uint32Array(length);
  globalThis.crypto.getRandomValues(randomBytes);

  const chars: string[] = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    symbols[randomBytes[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[randomBytes[i] % all.length]);
  }
  // Fisher-Yates shuffle using crypto randomness
  const shuffleBytes = new Uint32Array(chars.length);
  globalThis.crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function generateUniqueSapUserId(
  fullName: string | undefined,
  sid: string | undefined,
  existingAllocations: Array<Pick<SapServerAllocation, 'sap_user_id'>> = store.sapAllocations || []
): string {
  const cleanFirstName =
    (fullName || 'STU')
      .split(' ')[0]
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 8) || 'STU';
  const cleanSid = (sid || 'SAP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'SAP';
  const used = new Set(
    existingAllocations
      .map((a) => a.sap_user_id?.trim().toUpperCase())
      .filter((u): u is string => Boolean(u && u !== 'PENDING'))
  );

  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = new Uint32Array(5);
    globalThis.crypto.getRandomValues(bytes);
    let suffix = '';
    for (let i = 0; i < bytes.length; i++) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
    const candidate = `SAP_${cleanFirstName}_${cleanSid}_${suffix}`;
    if (!used.has(candidate.toUpperCase())) {
      return candidate;
    }
  }
  throw new Error('Unable to generate a unique SAP username.');
}

export interface SapProvisioningConfirmationOptions {
  sapProvisionedConfirmed?: boolean;
  provisioningReference?: string;
  sapUserId?: string;
  sapPassword?: string;
}

function hasConfirmedSapProvisioning(
  alloc?: Pick<SapServerAllocation, 'status' | 'sap_user_id' | 'provisioning_status' | 'sap_provisioned_at'>,
  options?: SapProvisioningConfirmationOptions
): boolean {
  if (options?.sapProvisionedConfirmed === true) return true;
  if (!alloc) return false;
  if (alloc.provisioning_status === 'provisioned' && Boolean(alloc.sap_provisioned_at)) return true;
  // Already-provisioned active/expired accounts with real SAP user IDs do not require re-provisioning on renewal
  return alloc.status !== 'Pending Allocation' && Boolean(alloc.sap_user_id && alloc.sap_user_id !== 'PENDING');
}

export function canActorAccessSapAllocation(
  actor:
    | {
        id?: string;
        role?: string;
        tenant_id?: string;
        institute_id?: string;
        allowed_institutes?: string[];
        tenant_wide_access?: boolean;
      }
    | null
    | undefined,
  alloc: Pick<SapServerAllocation, 'tenant_id' | 'institute_id' | 'student_id'>,
  studentRecord?: Pick<Student, 'id' | 'user_id' | 'tenant_id' | 'institute_id'> | null
): boolean {
  if (!actor || !actor.role) return false;
  if (actor.role === 'super_admin') return true;

  const actorTenant = tenantId(actor as any);
  const allocTenant = tenantId(alloc as any);
  if (actorTenant !== allocTenant) return false;

  if (actor.role === 'student') {
    if (!studentRecord) return false;
    if (studentRecord.id !== alloc.student_id || studentRecord.user_id !== actor.id) return false;
    if (alloc.institute_id || studentRecord.institute_id) {
      return Boolean(alloc.institute_id && studentRecord.institute_id && alloc.institute_id === studentRecord.institute_id);
    }
    return true;
  }

  if (!['admin', 'trainer', 'support', 'onboarding_team', 'accountant'].includes(actor.role)) {
    return false;
  }

  // Explicitly authorized tenant-wide admin & onboarding access within the same tenant
  if (actor.role === 'onboarding_team' || (actor.role === 'admin' && actor.tenant_wide_access === true)) {
    return true;
  }

  // Strict institute-level isolation: missing institute references never grant unrestricted access
  const actorInstitutes = new Set(
    [actor.institute_id, ...(actor.allowed_institutes || [])].filter(
      (v): v is string => Boolean(v && v.trim())
    )
  );
  if (actorInstitutes.size === 0 || !alloc.institute_id) {
    return false;
  }
  return actorInstitutes.has(alloc.institute_id);
}

export function canActorRevealSapCredentials(
  actor:
    | {
        id?: string;
        role?: string;
        tenant_id?: string;
        institute_id?: string;
        allowed_institutes?: string[];
        tenant_wide_access?: boolean;
      }
    | null
    | undefined,
  alloc: Pick<SapServerAllocation, 'tenant_id' | 'institute_id' | 'student_id' | 'status' | 'provisioning_status' | 'valid_from' | 'valid_to'>,
  studentRecord?: Pick<Student, 'id' | 'user_id' | 'tenant_id' | 'institute_id'> | null
): boolean {
  if (!actor?.role || !['super_admin', 'admin', 'support', 'onboarding_team', 'student'].includes(actor.role)) {
    return false;
  }
  if (
    alloc.status === 'Pending Allocation' ||
    alloc.status === 'Revoked' ||
    alloc.status === 'Cancelled' ||
    alloc.status === 'Suspended'
  ) {
    return false;
  }
  if (alloc.provisioning_status !== 'provisioned') {
    return false;
  }
  const effectiveStatus = getEffectiveSapAllocationStatus(alloc);
  if (!isEffectiveActiveSapStatus(effectiveStatus)) {
    return false;
  }
  return canActorAccessSapAllocation(actor, alloc, studentRecord);
}

function hasUsableSapCredentials(
  alloc: Pick<SapServerAllocation, 'sap_user_id' | 'sap_password'>
): boolean {
  return Boolean(
    alloc.sap_user_id &&
      alloc.sap_user_id !== 'PENDING' &&
      alloc.sap_password &&
      !alloc.sap_password.startsWith('Welcome#')
  );
}

function resolveSystemForServerType(serverType: SapServerTypeCode): SapServerSystem {
  if (!store.sapSystems) store.sapSystems = [];
  const targetSid = serverType === 'SAP_ECC' ? 'DEV' : 'S4H';
  const bySid = store.sapSystems.find((sys) => sys.sid?.toUpperCase() === targetSid);
  if (bySid) return bySid;

  const matched = store.sapSystems.find((sys) =>
    serverType === 'SAP_ECC'
      ? sys.system_name?.toUpperCase().includes('ECC')
      : sys.system_name?.toUpperCase().includes('S/4HANA') || sys.system_name?.toUpperCase().includes('S4H')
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
    default_client: '800',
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
  const resolvedTenantId = tenantId(admission) || tenantId(student);
  const resolvedInstituteId = admission.institute_id || student.institute_id || undefined;
  const resolvedInstituteName = admission.institute_name || student.institute_name || undefined;

  for (const plan of COMPLIMENTARY_PLANS) {
    const sys = resolveSystemForServerType(plan.server_type);
    const entitlementKey = `${admission.id}::${plan.server_type}`;
    const existing = store.sapAllocations.find(
      (a) =>
        a.entitlement_key === entitlementKey ||
        (a.enrollment_id === admission.id && a.server_type === plan.server_type) ||
        (a.student_id === student.id &&
          !a.enrollment_id &&
          (a.server_type === plan.server_type ||
            a.sid?.toUpperCase() === sys.sid?.toUpperCase() ||
            a.system_id === sys.id))
    );
    if (existing) {
      // Reconcile missing linkage metadata on legacy allocations without altering status, dates, or credentials
      if (!existing.enrollment_id) existing.enrollment_id = admission.id;
      if (!existing.server_type) existing.server_type = plan.server_type;
      if (!existing.tenant_id) existing.tenant_id = resolvedTenantId;
      if (!existing.institute_id && resolvedInstituteId) existing.institute_id = resolvedInstituteId;
      if (!existing.institute_name && resolvedInstituteName) {
        existing.institute_name = resolvedInstituteName;
      }
      continue;
    }

    const alloc: SapServerAllocation = {
      id: `alloc-comp-${admission.id.slice(-8)}-${plan.server_type.toLowerCase()}`,
      tenant_id: resolvedTenantId,
      institute_id: resolvedInstituteId,
      institute_name: resolvedInstituteName,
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
      sap_user_id: 'PENDING',
      sap_password: '',
      server_type: plan.server_type,
      is_complimentary: true,
      entitlement_amount: 0,
      entitlement_months: plan.months,
      entitlement_key: entitlementKey,
      complimentary_consumed: false,
      provisioning_status: 'pending',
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Persists complimentary SAP ECC (3m) and SAP S/4HANA (1m) allocations directly to
 * public.sap_server_allocations in Supabase (idempotent per entitlement_key / student+system).
 * Uses only live normalized columns (never writes dropped student_name).
 */
export async function persistComplimentaryServerEntitlementsToSupabase(
  db: any,
  admission: Admission,
  student: Student,
  allocatedByUserId?: string
): Promise<void> {
  if (!db || !admission || admission.status !== 'Confirmed' || !student?.id) {
    return;
  }

  try {
    // Resolve authoritative live UUIDs for student & admission (in case store holds non-UUID ids)
    let liveAdmissionId: string | null = UUID_RE.test(admission.id) ? admission.id : null;
    if (!liveAdmissionId && admission.admission_number) {
      const { data: dbAdm } = await db
        .from('admissions')
        .select('id')
        .eq('admission_number', admission.admission_number)
        .maybeSingle();
      if (dbAdm?.id) liveAdmissionId = String(dbAdm.id);
    }

    let liveStudentId: string | null = UUID_RE.test(student.id) ? student.id : null;
    if (!liveStudentId && liveAdmissionId) {
      const { data: dbStu } = await db
        .from('students')
        .select('id')
        .eq('admission_id', liveAdmissionId)
        .maybeSingle();
      if (dbStu?.id) liveStudentId = String(dbStu.id);
    }
    if (!liveStudentId && admission.admission_number) {
      const { data: dbStu } = await db
        .from('students')
        .select('id')
        .eq('admission_number', admission.admission_number)
        .maybeSingle();
      if (dbStu?.id) liveStudentId = String(dbStu.id);
    }

    if (!liveStudentId || !liveAdmissionId) {
      console.warn('[sap-entitlement-service] Skipping Supabase SAP allocation insert: missing live UUIDs', {
        admissionNumber: admission.admission_number,
        liveAdmissionId,
        liveStudentId,
      });
      return;
    }

    const [{ data: systems, error: sysErr }, { data: existingAllocs, error: existErr }] = await Promise.all([
      db
        .from('sap_server_systems')
        .select('id, system_name, sid, instance_number, server_host, default_client'),
      db
        .from('sap_server_allocations')
        .select('id, student_id, enrollment_id, server_type, sid, system_id, entitlement_key')
        .or(`student_id.eq.${liveStudentId},enrollment_id.eq.${liveAdmissionId}`),
    ]);

    if (sysErr) {
      console.warn('[sap-entitlement-service] Could not load sap_server_systems:', sysErr.message || sysErr);
      return;
    }
    if (existErr) {
      console.warn('[sap-entitlement-service] Could not check existing sap_server_allocations:', existErr.message || existErr);
      return;
    }

    const sysList = Array.isArray(systems) ? systems : [];
    const existingList = Array.isArray(existingAllocs) ? existingAllocs : [];
    if (sysList.length === 0) {
      console.warn('[sap-entitlement-service] No rows found in sap_server_systems; skipping complimentary insert.');
      return;
    }

    const nowIso = new Date().toISOString();
    const resolvedTenantId = tenantId(admission) || tenantId(student) || 'default';
    const rawCourseId = student.course_id || admission.course_id || null;
    const courseId = rawCourseId && UUID_RE.test(String(rawCourseId)) ? String(rawCourseId) : null;
    const courseName =
      student.course_name ||
      admission.course_name ||
      store.courses.find((c) => c.id === rawCourseId)?.course_name ||
      'SAP Professional Program';
    const allocatedBy =
      allocatedByUserId && UUID_RE.test(String(allocatedByUserId)) ? String(allocatedByUserId) : null;

    const rowsToInsert: any[] = [];
    for (const plan of COMPLIMENTARY_PLANS) {
      const targetSid = plan.server_type === 'SAP_ECC' ? 'DEV' : 'S4H';
      const sys =
        sysList.find((s: any) => String(s.sid || '').toUpperCase() === targetSid) ||
        sysList.find((s: any) =>
          plan.server_type === 'SAP_ECC'
            ? String(s.system_name || '').toUpperCase().includes('ECC')
            : String(s.system_name || '').toUpperCase().includes('S/4HANA') ||
              String(s.system_name || '').toUpperCase().includes('S4H')
        );
      if (!sys?.id) continue;

      const entitlementKey = `${liveAdmissionId}::${plan.server_type}`;
      const alreadyExists = existingList.some(
        (a: any) =>
          a.entitlement_key === entitlementKey ||
          (a.enrollment_id === liveAdmissionId && a.server_type === plan.server_type) ||
          (a.student_id === liveStudentId &&
            (a.server_type === plan.server_type ||
              String(a.sid || '').toUpperCase() === String(sys.sid || '').toUpperCase() ||
              a.system_id === sys.id))
      );
      if (alreadyExists) continue;

      rowsToInsert.push({
        tenant_id: resolvedTenantId,
        institute_id: admission.institute_id || student.institute_id || null,
        institute_name: admission.institute_name || student.institute_name || null,
        student_id: liveStudentId,
        enrollment_id: liveAdmissionId,
        admission_number: admission.admission_number,
        course_id: courseId,
        course_name: courseName,
        system_id: sys.id,
        system_name: sys.system_name,
        server_host: sys.server_host,
        sid: sys.sid,
        instance_number: sys.instance_number,
        client_number: sys.default_client || '800',
        sap_user_id: 'PENDING',
        sap_password: '',
        server_type: plan.server_type,
        is_complimentary: true,
        entitlement_amount: 0,
        entitlement_months: plan.months,
        entitlement_key: entitlementKey,
        complimentary_consumed: false,
        provisioning_status: 'pending',
        valid_from: null,
        valid_to: null,
        status: 'Pending Allocation',
        allocated_by: allocatedBy,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    if (rowsToInsert.length === 0) return;

    const { error: insertErr } = await db
      .from('sap_server_allocations')
      .upsert(rowsToInsert, { onConflict: 'entitlement_key', ignoreDuplicates: true });
    if (insertErr) {
      // Fallback: plain insert if partial unique index isn't accepted by onConflict
      const { error: fallbackErr } = await db.from('sap_server_allocations').insert(rowsToInsert);
      if (fallbackErr && fallbackErr.code !== '23505') {
        console.warn('[sap-entitlement-service] Failed to persist complimentary SAP allocations:', fallbackErr.message || fallbackErr);
      }
    }
  } catch (err: any) {
    console.warn('[sap-entitlement-service] Unexpected error persisting complimentary SAP allocations:', err?.message || err);
  }
}

/**
 * Activates a Pending Allocation complimentary entitlement from the actual activation date.
 * Requires confirmed SAP system provisioning so credentials are never marked active in the LMS DB alone.
 */
export function activateComplimentaryServerEntitlement(
  allocationId: string,
  activationDateYmd: string,
  actorUserId: string,
  options?: SapProvisioningConfirmationOptions
): SapServerAllocation {
  const alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
  if (!alloc) {
    throw new Error(`SAP allocation ${allocationId} not found.`);
  }
  if (alloc.status !== 'Pending Allocation' || alloc.provisioning_status === 'provisioned') {
    throw new Error(`Allocation is already in status "${alloc.status}" and cannot be re-activated.`);
  }
  if (alloc.complimentary_consumed === true) {
    throw new Error('Complimentary entitlement for this allocation has already been consumed.');
  }
  const siblingConsumed = (store.sapAllocations || []).some(
    (other) =>
      other.id !== alloc.id &&
      other.student_id === alloc.student_id &&
      other.server_type === alloc.server_type &&
      (!alloc.enrollment_id || !other.enrollment_id || other.enrollment_id === alloc.enrollment_id) &&
      other.complimentary_consumed === true
  );
  if (siblingConsumed) {
    throw new Error(`Complimentary ${alloc.server_type || 'SAP'} entitlement has already been consumed for this student.`);
  }
  if (!hasConfirmedSapProvisioning(alloc, options)) {
    throw new Error(
      'Cannot activate SAP allocation: credentials must be provisioned and confirmed on the target SAP system first.'
    );
  }
  const months = alloc.entitlement_months || (alloc.server_type === 'SAP_ECC' ? 3 : 1);
  const validTo = addCalendarMonthsYmd(activationDateYmd, months);
  const nowIso = new Date().toISOString();

  const requestedUserId = options?.sapUserId?.trim();
  if (requestedUserId) {
    if (requestedUserId.toUpperCase() === 'PENDING') {
      throw new Error('SAP User ID cannot be PENDING.');
    }
    const collision = (store.sapAllocations || []).some(
      (other) =>
        other.id !== alloc.id &&
        other.student_id !== alloc.student_id &&
        other.sap_user_id &&
        other.sap_user_id.trim().toUpperCase() === requestedUserId.toUpperCase()
    );
    if (collision) {
      throw new Error(`SAP User ID "${requestedUserId}" is already assigned to another student.`);
    }
    alloc.sap_user_id = requestedUserId;
  } else if (!alloc.sap_user_id || alloc.sap_user_id === 'PENDING') {
    alloc.sap_user_id = generateUniqueSapUserId(alloc.student_name, alloc.sid, store.sapAllocations);
  }

  const requestedPassword = options?.sapPassword?.trim();
  if (requestedPassword) {
    alloc.sap_password = requestedPassword;
  } else if (!hasUsableSapCredentials(alloc)) {
    alloc.sap_password = generateSecureSapPassword();
  }

  alloc.valid_from = activationDateYmd;
  alloc.valid_to = validTo;
  alloc.activated_at = nowIso;
  alloc.provisioning_status = 'provisioned';
  alloc.sap_provisioned_at = alloc.sap_provisioned_at || nowIso;
  if (options?.provisioningReference) {
    alloc.provisioning_reference = options.provisioningReference;
  }
  alloc.status = 'Active – Complimentary';
  alloc.complimentary_consumed = true;
  alloc.allocated_by = actorUserId;
  alloc.updated_at = nowIso;
  const actor = (store.users || []).find((u) => u.id === actorUserId);
  if (!(options as { skipAuditLog?: boolean })?.skipAuditLog) {
    void recordAuditLog({
      user_id: actorUserId,
      user_name: actor?.full_name || 'Authorized Staff',
      user_role: actor?.role || 'admin',
      action: 'SAP_PROVISIONING_CONFIRMED',
      module: 'ACADEMICS',
      record_id: alloc.id,
      tenant_id: alloc.tenant_id || 'default',
      new_value: {
        sap_user_id: alloc.sap_user_id,
        provisioning_reference: alloc.provisioning_reference || null,
        institute_id: alloc.institute_id || null,
        status: alloc.status,
        provisioning_status: alloc.provisioning_status,
      },
    });
  }
  return alloc;
}

/**
 * Marks a Pending Allocation (complimentary or paid) as Active only after SAP system provisioning is confirmed.
 */
export function confirmSapSystemProvisioning(
  allocationId: string,
  actorUserId: string,
  options: SapProvisioningConfirmationOptions & { activationDateYmd?: string; skipAuditLog?: boolean } = {}
): SapServerAllocation {
  if (options.sapProvisionedConfirmed !== true) {
    throw new Error('SAP system provisioning confirmation is required.');
  }
  const alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
  if (!alloc) {
    throw new Error(`SAP allocation ${allocationId} not found.`);
  }
  if (alloc.status !== 'Pending Allocation' || alloc.provisioning_status === 'provisioned') {
    throw new Error(`Allocation is already in status "${alloc.status}" and cannot be re-activated.`);
  }
  if (alloc.is_complimentary) {
    return activateComplimentaryServerEntitlement(
      allocationId,
      options.activationDateYmd || getTodayInInstituteTimezone(),
      actorUserId,
      options
    );
  }

  const nowIso = new Date().toISOString();
  const requestedUserId = options.sapUserId?.trim();
  if (requestedUserId) {
    if (requestedUserId.toUpperCase() === 'PENDING') {
      throw new Error('SAP User ID cannot be PENDING.');
    }
    alloc.sap_user_id = requestedUserId;
  } else if (!alloc.sap_user_id || alloc.sap_user_id === 'PENDING') {
    alloc.sap_user_id = generateUniqueSapUserId(alloc.student_name, alloc.sid, store.sapAllocations);
  }
  const requestedPassword = options.sapPassword?.trim();
  if (requestedPassword) {
    alloc.sap_password = requestedPassword;
  } else if (!hasUsableSapCredentials(alloc)) {
    alloc.sap_password = generateSecureSapPassword();
  }
  alloc.provisioning_status = 'provisioned';
  alloc.sap_provisioned_at = alloc.sap_provisioned_at || nowIso;
  if (options.provisioningReference) {
    alloc.provisioning_reference = options.provisioningReference;
  }
  alloc.activated_at = alloc.activated_at || nowIso;
  alloc.status = alloc.is_complimentary ? 'Active – Complimentary' : 'Active – Paid';
  alloc.allocated_by = actorUserId;
  alloc.updated_at = nowIso;
  const actor = (store.users || []).find((u) => u.id === actorUserId);
  if (!options.skipAuditLog) {
    void recordAuditLog({
      user_id: actorUserId,
      user_name: actor?.full_name || 'Authorized Staff',
      user_role: actor?.role || 'admin',
      action: 'SAP_PROVISIONING_CONFIRMED',
      module: 'ACADEMICS',
      record_id: alloc.id,
      tenant_id: alloc.tenant_id || 'default',
      new_value: {
        sap_user_id: alloc.sap_user_id,
        provisioning_reference: alloc.provisioning_reference || null,
        institute_id: alloc.institute_id || null,
        status: alloc.status,
        provisioning_status: alloc.provisioning_status,
      },
    });
  }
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
  verifierUserId: string,
  options?: SapProvisioningConfirmationOptions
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
      tenantId(a as any) === tenantId(payment as any) &&
      (a.server_type === serverType || (sys && (a.system_id === sys.id || a.sid === sys.sid)))
  );

  if (existing) {
    if (
      existing.status === 'Revoked' ||
      existing.status === 'Suspended' ||
      existing.status === 'Cancelled'
    ) {
      return undefined;
    }
    const eff = getEffectiveSapAllocationStatus(existing);
    const isCurrentlyActive = isEffectiveActiveSapStatus(eff) && Boolean(existing.valid_to) && existing.valid_to >= today;
    const baseStart = payment.server_start_date || today;
    const newValidTo = isCurrentlyActive
      ? addCalendarMonthsYmd(existing.valid_to, validMonths)
      : addCalendarMonthsYmd(baseStart, validMonths);

    if (!isCurrentlyActive) {
      existing.valid_from = baseStart;
    }
    const provisioned = hasConfirmedSapProvisioning(existing, options);
    if (provisioned) {
      if (!existing.sap_user_id || existing.sap_user_id === 'PENDING') {
        existing.sap_user_id = generateUniqueSapUserId(
          existing.student_name || fee.student_name,
          existing.sid || sys.sid,
          store.sapAllocations
        );
      }
      if (!hasUsableSapCredentials(existing)) {
        existing.sap_password = generateSecureSapPassword();
      }
      existing.provisioning_status = 'provisioned';
      existing.sap_provisioned_at = existing.sap_provisioned_at || existing.activated_at || nowIso;
      if (options?.provisioningReference) {
        existing.provisioning_reference = options.provisioningReference;
      }
      existing.status = 'Active – Paid';
      existing.activated_at = existing.activated_at || nowIso;
    } else {
      existing.sap_user_id = 'PENDING';
      existing.sap_password = '';
      existing.provisioning_status = 'pending';
      existing.status = 'Pending Allocation';
    }
    const student = store.students.find((s) => s.id === payment.student_id);
    if (!existing.tenant_id) {
      existing.tenant_id = tenantId(payment) || (student ? tenantId(student) : 'default');
    }
    if (!existing.institute_id && (payment.institute_id || student?.institute_id)) {
      existing.institute_id = payment.institute_id || student?.institute_id || undefined;
    }
    if (!existing.institute_name && (payment.institute_name || student?.institute_name)) {
      existing.institute_name = payment.institute_name || student?.institute_name || undefined;
    }
    existing.valid_to = newValidTo;
    existing.is_complimentary = false;
    existing.complimentary_consumed = true;
    existing.updated_at = nowIso;
    existing.applied_payment_ids = [...(existing.applied_payment_ids || []), payment.id];

    payment.server_expiry_date = newValidTo;
    payment.sap_allocation_id = existing.id;
    return existing;
  }

  const student = store.students.find((s) => s.id === payment.student_id);
  const startDate = payment.server_start_date || today;
  const expiryDate = addCalendarMonthsYmd(startDate, validMonths);
  const provisioned = options?.sapProvisionedConfirmed === true;

  const newAllocation: SapServerAllocation = {
    id: `alloc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    tenant_id: tenantId(payment) || (student ? tenantId(student) : 'default'),
    institute_id: payment.institute_id || student?.institute_id || undefined,
    institute_name: payment.institute_name || student?.institute_name || undefined,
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
    sap_user_id: provisioned
      ? generateUniqueSapUserId(student?.full_name || fee.student_name, sys.sid, store.sapAllocations)
      : 'PENDING',
    sap_password: provisioned ? generateSecureSapPassword() : '',
    server_type: serverType,
    is_complimentary: false,
    complimentary_consumed: true,
    provisioning_status: provisioned ? 'provisioned' : 'pending',
    sap_provisioned_at: provisioned ? nowIso : undefined,
    provisioning_reference: options?.provisioningReference,
    activated_at: provisioned ? nowIso : undefined,
    applied_payment_ids: [payment.id],
    valid_from: startDate,
    valid_to: expiryDate,
    status: provisioned ? 'Active – Paid' : 'Pending Allocation',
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
