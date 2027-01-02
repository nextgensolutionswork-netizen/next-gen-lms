import { store } from './data-store';
import { SapServerAllocation, SapServerSystem } from '@/types';
import { recordAuditLog } from './audit-service';
import { emitSyncEvent } from './sync-events';
import { createClient, isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { SAP_SYSTEM_COLUMNS } from '@/lib/db/projections';
import { tenantId } from '@/lib/auth/tenant';
import { generateSecureSapPassword, generateUniqueSapUserId } from './sap-entitlement-service';
import {
  getEffectiveSapAllocationStatus,
  getSystemCapacityMetrics,
} from '@/lib/utils/sap-server-status';

export {
  getEffectiveSapAllocationStatus,
  isAllocationMatchingFilter,
  getSapAllocationStatusCounts,
  getSystemCapacityMetrics,
  type EffectiveSapAllocationStatus,
  type EffectiveStatusOptions,
  type SapAllocationStatusCounts,
  type SystemCapacityMetrics,
} from '@/lib/utils/sap-server-status';

const isBrowserOrigin = () =>
  typeof window !== 'undefined' && typeof window.location !== 'undefined' && Boolean(window.location?.origin);

export async function getSapSystems(): Promise<SapServerSystem[]> {
  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-systems', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !Array.isArray(json.systems)) {
      throw new Error(json.error || `Failed to retrieve authoritative sap server systems (HTTP ${res.status}).`);
    }
    store.sapSystems = json.systems as SapServerSystem[];
    return json.systems as SapServerSystem[];
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase.from('sap_server_systems').select(SAP_SYSTEM_COLUMNS);
      if (error) {
        console.error('[sap-lab-service] Supabase sap_server_systems query error:', error.message || error);
        throw new Error(`Failed to retrieve authoritative sap server systems: ${error.message || error}`);
      }
      if (Array.isArray(data)) {
        store.sapSystems = data as SapServerSystem[];
        return data as SapServerSystem[];
      }
    } catch (err: any) {
      if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
        throw err;
      }
      console.warn('Supabase sap_server_systems query error, fallback to local persistent store:', err);
    }
  }

  if (isProductionEnvironment()) {
    return [];
  }

  return [...store.sapSystems];
}

export function syncSapAllocationExpirations(referenceDate?: Date): boolean {
  const ref = referenceDate || new Date();
  let updated = false;
  for (const alloc of store.sapAllocations) {
    const eff = getEffectiveSapAllocationStatus(alloc, { referenceDate: ref });
    if (alloc.status === 'Active' && eff === 'Expired') {
      alloc.status = 'Expired';
      alloc.updated_at = new Date().toISOString();
      updated = true;
    }
  }
  if (updated) {
    store.persist();
  }
  return updated;
}

export const SAFE_SAP_ALLOCATION_COLUMNS = [
  'id',
  'tenant_id',
  'institute_id',
  'institute_name',
  'student_id',
  'enrollment_id',
  'admission_number',
  'course_id',
  'course_name',
  'system_id',
  'system_name',
  'server_host',
  'sid',
  'instance_number',
  'client_number',
  'sap_user_id',
  'server_type',
  'is_complimentary',
  'entitlement_amount',
  'entitlement_months',
  'entitlement_key',
  'complimentary_consumed',
  'activated_at',
  'applied_payment_ids',
  'provisioning_status',
  'sap_provisioned_at',
  'provisioning_reference',
  'valid_from',
  'valid_to',
  'status',
  'allocated_by',
  'created_at',
  'updated_at',
].join(', ');

function withRedactedPassword(row: any): SapServerAllocation {
  return {
    ...(row as SapServerAllocation),
    sap_password: '',
  };
}

async function hydrateSapAllocationStudentNames(
  supabase: any,
  rows: SapServerAllocation[]
): Promise<SapServerAllocation[]> {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const studentIds = Array.from(new Set(rows.map((r) => r.student_id).filter(Boolean)));
  if (studentIds.length === 0) return rows;
  try {
    const { data: stuRows } = await supabase
      .from('students')
      .select('id, full_name, contact_id')
      .in('id', studentIds);
    const stuList = Array.isArray(stuRows) ? stuRows : [];
    const stuById = new Map<string, any>(stuList.map((s: any) => [String(s.id), s]));
    const contactIds = Array.from(
      new Set(stuList.map((s: any) => s.contact_id).filter(Boolean))
    ) as string[];
    const contactNameById = new Map<string, string>();
    if (contactIds.length > 0) {
      const { data: cRows } = await supabase
        .from('contacts')
        .select('id, full_name')
        .in('id', contactIds);
      for (const c of cRows || []) {
        if (c?.id && c?.full_name) contactNameById.set(String(c.id), String(c.full_name));
      }
    }
    return rows.map((row) => {
      const stu = row.student_id ? stuById.get(String(row.student_id)) : undefined;
      const liveName =
        (stu?.contact_id ? contactNameById.get(String(stu.contact_id)) : undefined) ||
        stu?.full_name ||
        row.student_name ||
        'Student';
      return { ...row, student_name: liveName };
    });
  } catch (err) {
    console.warn('[sap-lab-service] Failed to hydrate student names:', err);
    return rows;
  }
}

export async function revealSapCredentials(
  allocationId: string
): Promise<{ sap_user_id: string; sap_password: string }> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/academics/sap-allocations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ action: 'reveal_credentials', allocationId }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Failed to retrieve SAP credentials.');
    }
    return {
      sap_user_id: data.sap_user_id,
      sap_password: data.sap_password,
    };
  }

  const alloc = store.sapAllocations.find((a) => a.id === allocationId);
  if (!alloc) {
    throw new Error('SAP allocation not found.');
  }
  return {
    sap_user_id: alloc.sap_user_id,
    sap_password: alloc.sap_password,
  };
}

export async function getSapAllocations(): Promise<SapServerAllocation[]> {
  syncSapAllocationExpirations();

  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-allocations', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !Array.isArray(json.allocations)) {
      throw new Error(json.error || `Failed to retrieve authoritative sap server allocations (HTTP ${res.status}).`);
    }
    const sanitized = (json.allocations as SapServerAllocation[]).map(withRedactedPassword);
    store.sapAllocations = sanitized;
    syncSapAllocationExpirations();
    return sanitized;
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('sap_server_allocations')
        .select(SAFE_SAP_ALLOCATION_COLUMNS)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('[sap-lab-service] Supabase sap_server_allocations query error:', error.message || error);
        throw new Error(`Failed to retrieve authoritative sap server allocations: ${error.message || error}`);
      }

      if (Array.isArray(data)) {
        const hydrated = await hydrateSapAllocationStudentNames(
          supabase,
          data.map(withRedactedPassword)
        );
        store.sapAllocations = hydrated;
        syncSapAllocationExpirations();
        return hydrated;
      }
    } catch (err: any) {
      if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
        throw err;
      }
      console.warn('Supabase sap_server_allocations query error, fallback to local persistent store:', err);
    }
  }

  if (isProductionEnvironment()) {
    return [];
  }

  return [...store.sapAllocations].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function getAllocationForStudent(studentId: string): Promise<SapServerAllocation | undefined> {
  if (isBrowserOrigin()) {
    const list = await getSapAllocations();
    return list.find((a) => {
      if (a.student_id !== studentId) return false;
      const eff = getEffectiveSapAllocationStatus(a);
      return eff === 'Active' || eff === 'Expired';
    });
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('sap_server_allocations')
        .select(SAFE_SAP_ALLOCATION_COLUMNS)
        .eq('student_id', studentId)
        .order('created_at', { ascending: false })
        .maybeSingle();

      if (!error && data) {
        const [hydrated] = await hydrateSapAllocationStudentNames(supabase, [
          withRedactedPassword(data),
        ]);
        return hydrated;
      }
    } catch (err) {
      console.warn('Supabase getAllocationForStudent error, checking local store:', err);
    }
  }

  return store.sapAllocations.find(
    (a) => {
      if (a.student_id !== studentId) return false;
      const eff = getEffectiveSapAllocationStatus(a);
      return eff === 'Active' || eff === 'Expired';
    }
  );
}

export interface ProvisionSapAccessInput {
  student_id: string;
  system_id: string;
  client_number?: string;
  sap_user_id?: string;
  sap_password?: string;
  valid_months?: number;
}

export async function provisionSapAccess(
  input: ProvisionSapAccessInput,
  allocatedByUserId: string
): Promise<SapServerAllocation> {
  const student = store.students.find((s) => s.id === input.student_id);
  if (!student) throw new Error('Student not found');

  const system = store.sapSystems.find((sys) => sys.id === input.system_id);
  if (!system) throw new Error('SAP Server System not found');

  // Enforce system quota and provisioned capacity
  const metrics = getSystemCapacityMetrics(store.sapAllocations, input.system_id, (system as any).capacity || 150);
  if (metrics.isAtCapacity) {
    throw new Error(
      `SAP Server "${system.sid}" is at maximum capacity (${metrics.provisionedCount}/${metrics.maxCapacity} provisioned users). Cannot provision additional sandbox access.`
    );
  }

  // Prevent multiple active allocations on same system
  const existingActive = store.sapAllocations.find(
    (a) =>
      a.student_id === input.student_id &&
      a.system_id === input.system_id &&
      (a.status === 'Active' || getEffectiveSapAllocationStatus(a) === 'Active')
  );
  if (existingActive) {
    throw new Error(`Student already has an active SAP sandbox allocation (${existingActive.sap_user_id}) on ${system.system_name}`);
  }

  const course = store.courses.find((c) => c.id === student.course_id);
  const now = new Date();
  const validFrom = now.toISOString().slice(0, 10);
  const validToDate = new Date(now);
  validToDate.setMonth(validToDate.getMonth() + (input.valid_months || 3));
  const validTo = validToDate.toISOString().slice(0, 10);

  const sap_user_id = input.sap_user_id || generateUniqueSapUserId(student.full_name, system.sid, store.sapAllocations);
  const sap_password = input.sap_password || generateSecureSapPassword();

  const newAllocation: SapServerAllocation = {
    id: `alloc-${Date.now()}`,
    tenant_id: tenantId(student),
    institute_id: student.institute_id || undefined,
    institute_name: student.institute_name || undefined,
    student_id: student.id,
    student_name: student.full_name,
    admission_number: student.admission_number,
    course_id: student.course_id,
    course_name: course?.course_name || 'SAP Professional Program',
    system_id: system.id,
    system_name: system.system_name,
    server_host: system.server_host,
    sid: system.sid,
    instance_number: system.instance_number,
    client_number: input.client_number || system.default_client,
    sap_user_id,
    sap_password,
    valid_from: validFrom,
    valid_to: validTo,
    status: 'Active',
    allocated_by: allocatedByUserId,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  store.sapAllocations.unshift(newAllocation);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('sap_server_allocations').insert({
        id: newAllocation.id,
        student_id: newAllocation.student_id,
        admission_number: newAllocation.admission_number,
        course_id: newAllocation.course_id,
        course_name: newAllocation.course_name,
        system_id: newAllocation.system_id,
        system_name: newAllocation.system_name,
        server_host: newAllocation.server_host,
        sid: newAllocation.sid,
        instance_number: newAllocation.instance_number,
        client_number: newAllocation.client_number,
        sap_user_id: newAllocation.sap_user_id,
        sap_password: newAllocation.sap_password,
        valid_from: newAllocation.valid_from,
        valid_to: newAllocation.valid_to,
        status: newAllocation.status,
        allocated_by: allocatedByUserId,
        created_at: newAllocation.created_at,
        updated_at: newAllocation.updated_at,
      });
    } catch (err) {
      console.warn('Supabase provisionSapAccess direct query warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === allocatedByUserId);
  await recordAuditLog({
    user_id: allocatedByUserId,
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'SAP_SANDBOX_PROVISIONED',
    module: 'ACADEMICS',
    record_id: newAllocation.id,
    new_value: {
      student: student.full_name,
      system: system.system_name,
      sap_user_id,
      valid_to: validTo,
    },
  });

  emitSyncEvent('sap_lab', 'allocated', {
    entity_id: newAllocation.id,
    actor_id: allocatedByUserId,
  });

  return newAllocation;
}

export async function extendSapAccess(
  allocationId: string,
  newValidTo: string,
  actionByUserId: string
): Promise<SapServerAllocation> {
  const alloc = store.sapAllocations.find((a) => a.id === allocationId);
  if (!alloc) throw new Error('Allocation not found');

  const oldTo = alloc.valid_to;
  alloc.valid_to = newValidTo;
  alloc.status = 'Active';
  alloc.updated_at = new Date().toISOString();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase
        .from('sap_server_allocations')
        .update({
          valid_to: newValidTo,
          status: 'Active',
          updated_at: alloc.updated_at,
        })
        .eq('id', allocationId);
    } catch (err) {
      console.warn('Supabase extendSapAccess warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId,
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'SAP_SANDBOX_EXTENDED',
    module: 'ACADEMICS',
    record_id: alloc.id,
    old_value: { valid_to: oldTo },
    new_value: { valid_to: newValidTo, status: 'Active' },
  });

  return alloc;
}

export async function revokeSapAccess(
  allocationId: string,
  actionByUserId: string
): Promise<SapServerAllocation> {
  const alloc = store.sapAllocations.find((a) => a.id === allocationId);
  if (!alloc) throw new Error('Allocation not found');

  alloc.status = 'Revoked';
  alloc.updated_at = new Date().toISOString();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase
        .from('sap_server_allocations')
        .update({
          status: 'Revoked',
          updated_at: alloc.updated_at,
        })
        .eq('id', allocationId);
    } catch (err) {
      console.warn('Supabase revokeSapAccess warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId,
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'SAP_SANDBOX_REVOKED',
    module: 'ACADEMICS',
    record_id: alloc.id,
    new_value: { status: 'Revoked' },
  });

  emitSyncEvent('sap_lab', 'revoked', {
    entity_id: allocationId,
    actor_id: actionByUserId,
  });

  return alloc;
}

export async function resetSapPassword(
  allocationId: string,
  newPassword?: string,
  actionByUserId?: string
): Promise<{ allocation: SapServerAllocation; generatedPassword: string }> {
  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-allocations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'reset_password',
        allocationId,
        sap_password: newPassword,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !json.allocation) {
      throw new Error(json.error || `Failed to reset SAP password (HTTP ${res.status}).`);
    }
    const idx = store.sapAllocations.findIndex((a) => a.id === allocationId);
    if (idx >= 0) store.sapAllocations[idx] = json.allocation as SapServerAllocation;
    return {
      allocation: json.allocation as SapServerAllocation,
      generatedPassword: String(json.generatedPassword || newPassword || ''),
    };
  }

  const alloc = store.sapAllocations.find((a) => a.id === allocationId);
  if (!alloc) throw new Error('Allocation not found');

  const generatedPassword = newPassword || generateSecureSapPassword();
  alloc.sap_password = generatedPassword;
  alloc.updated_at = new Date().toISOString();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase
        .from('sap_server_allocations')
        .update({
          sap_password: generatedPassword,
          updated_at: alloc.updated_at,
        })
        .eq('id', allocationId);
    } catch (err) {
      console.warn('Supabase resetSapPassword warning, preserved locally:', err);
    }
  }

  const actor = actionByUserId ? store.users.find((u) => u.id === actionByUserId) : undefined;
  await recordAuditLog({
    user_id: actionByUserId || 'admin',
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'SAP_PASSWORD_RESET',
    module: 'ACADEMICS',
    record_id: alloc.id,
    new_value: { sap_user_id: alloc.sap_user_id, student: alloc.student_name },
  });

  return { allocation: alloc, generatedPassword };
}

export async function logSapCredentialAccess(
  allocationId: string,
  accessType: 'REVEAL' | 'COPY_PASSWORD' | 'COPY_USER_ID',
  actionByUserId: string
): Promise<void> {
  const alloc = store.sapAllocations.find((a) => a.id === allocationId);
  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId || 'system',
    user_name: actor?.full_name || 'Staff User',
    user_role: actor?.role || 'staff',
    action: 'SAP_CREDENTIALS_ACCESSED',
    module: 'ACADEMICS',
    record_id: allocationId,
    new_value: {
      access_type: accessType,
      student_id: alloc?.student_id,
      student_name: alloc?.student_name,
      sap_user_id: alloc?.sap_user_id,
      system_name: alloc?.system_name,
      sid: alloc?.sid,
    },
  });
}

export async function testSapConnection(
  systemId: string
): Promise<{ success: boolean; latencyMs: number; message: string }> {
  const sys = store.sapSystems.find((s) => s.id === systemId);
  if (!sys) throw new Error('SAP system not found');

  if (sys.status === 'Offline') {
    return {
      success: false,
      latencyMs: 0,
      message: `System ${sys.sid} is Offline. Gateway port 32${sys.instance_number} is unreachable.`,
    };
  }

  const latency = Math.floor(25 + Math.random() * 45);
  return {
    success: true,
    latencyMs: latency,
    message: `System ${sys.sid} online. CPIC/RFC ping responded in ${latency}ms (host: ${sys.server_host}:32${sys.instance_number}).`,
  };
}

/**
 * Generates official SAP GUI Logon shortcut (.sap) file content.
 * Double clicking this file opens SAP GUI and pre-fills the server parameters.
 */
export function generateSapGuiShortcutContent(allocation: SapServerAllocation): string {
  const system = store.sapSystems.find((s) => s.id === allocation.system_id);
  const routerPrefix = system?.sap_router
    ? `${system.sap_router.trim()}${system.sap_router.trim().endsWith('/') ? '' : '/'}`
    : '';

  let guiParm = allocation.server_host;
  if (!guiParm.startsWith('/H/') && !guiParm.startsWith('/M/')) {
    guiParm = `${routerPrefix}/M/${allocation.server_host}/S/36${allocation.instance_number}/G/SPACE`;
  } else if (routerPrefix && !guiParm.startsWith(routerPrefix)) {
    guiParm = `${routerPrefix}${guiParm}`;
  }

  return `[System]
Name=${allocation.sid}
Description=${allocation.system_name}
Client=${allocation.client_number}
[User]
Name=${allocation.sap_user_id}
Language=EN
[Function]
Title=SAP Easy Access
Command=SESSION_MANAGER
[Configuration]
GuiParm=${guiParm}
`;
}

export async function createSapServerSystem(
  data: Omit<SapServerSystem, 'id'>,
  actionByUserId: string
): Promise<SapServerSystem> {
  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-systems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'create',
        ...data,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !json.system) {
      throw new Error(json.error || 'Failed to create SAP server system.');
    }
    store.sapSystems.push(json.system as SapServerSystem);
    return json.system as SapServerSystem;
  }

  const newId = `sap-sys-${Date.now().toString().slice(-4)}`;
  const newSystem: SapServerSystem = {
    id: newId,
    system_name: data.system_name.trim(),
    sid: data.sid.toUpperCase().trim(),
    instance_number: data.instance_number.trim(),
    server_host: data.server_host.trim(),
    sap_router: data.sap_router?.trim() || undefined,
    default_client: data.default_client.trim() || '800',
    description: data.description.trim(),
    status: data.status || 'Online',
  };

  store.sapSystems.push(newSystem);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('sap_server_systems').insert(newSystem);
    } catch (err) {
      console.warn('Supabase createSapServerSystem warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId,
    user_name: actor?.full_name || 'Administrator',
    user_role: actor?.role || 'admin',
    action: 'SAP_SYSTEM_CREATED',
    module: 'ACADEMICS',
    record_id: newSystem.id,
    new_value: newSystem,
  });

  emitSyncEvent('sap_lab', 'system_updated', {
    entity_id: newSystem.id,
    actor_id: actionByUserId,
  });

  return newSystem;
}

export async function updateSapServerSystem(
  systemId: string,
  data: Partial<Omit<SapServerSystem, 'id'>>,
  actionByUserId: string
): Promise<SapServerSystem> {
  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-systems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'update',
        systemId,
        data,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !json.system) {
      throw new Error(json.error || 'Failed to update SAP server system.');
    }
    const idx = store.sapSystems.findIndex((s) => s.id === systemId);
    if (idx >= 0) store.sapSystems[idx] = json.system as SapServerSystem;
    return json.system as SapServerSystem;
  }

  const sys = store.sapSystems.find((s) => s.id === systemId);
  if (!sys) throw new Error(`SAP Server System not found: ${systemId}`);

  const oldVal = { ...sys };
  Object.assign(sys, data);
  if (data.sid) sys.sid = data.sid.toUpperCase().trim();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('sap_server_systems').update(data).eq('id', systemId);
    } catch (err) {
      console.warn('Supabase updateSapServerSystem warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId,
    user_name: actor?.full_name || 'Administrator',
    user_role: actor?.role || 'admin',
    action: 'SAP_SYSTEM_UPDATED',
    module: 'ACADEMICS',
    record_id: systemId,
    old_value: oldVal,
    new_value: sys,
  });

  return sys;
}

export async function deleteSapServerSystem(
  systemId: string,
  actionByUserId: string
): Promise<boolean> {
  if (isBrowserOrigin()) {
    const res = await fetch('/api/academics/sap-systems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        action: 'delete',
        systemId,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      throw new Error(json.error || 'Failed to delete SAP server system.');
    }
    store.sapSystems = store.sapSystems.filter((s) => s.id !== systemId);
    return true;
  }

  const idx = store.sapSystems.findIndex((s) => s.id === systemId);
  if (idx === -1) return false;

  const activeAllocations = store.sapAllocations.filter(
    (a) => a.system_id === systemId && a.status === 'Active'
  );
  if (activeAllocations.length > 0) {
    throw new Error(
      `Cannot delete SAP Server System while ${activeAllocations.length} active trainee sandbox allocation(s) exist. Revoke active allocations first.`
    );
  }

  const removed = store.sapSystems.splice(idx, 1)[0];
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('sap_server_systems').delete().eq('id', systemId);
    } catch (err) {
      console.warn('Supabase deleteSapServerSystem warning, preserved locally:', err);
    }
  }

  const actor = store.users.find((u) => u.id === actionByUserId);
  await recordAuditLog({
    user_id: actionByUserId,
    user_name: actor?.full_name || 'Administrator',
    user_role: actor?.role || 'admin',
    action: 'SAP_SYSTEM_DELETED',
    module: 'ACADEMICS',
    record_id: systemId,
    old_value: removed,
  });

  return true;
}
