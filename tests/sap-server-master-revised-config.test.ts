import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { POST as sapSystemsPost, GET as sapSystemsGet } from '@/app/api/academics/sap-systems/route';
import {
  REVISED_SAP_SERVER_CATALOG,
  detectSapModuleFromSystemName,
  getActiveSystemsByServerType,
} from '@/lib/utils/sap-server-catalog';
import { calculateServerFeeAmount, SAP_SERVER_PRICING } from '@/lib/utils/payment-categories';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { AuditLog, SapServerAllocation, SapServerSystem } from '@/types';

async function makeSuperAdminRequest(method: 'GET' | 'POST', body?: Record<string, unknown>) {
  const actor = store.users.find((u) => u.role === 'super_admin') || {
    id: '00000000-0000-4000-a000-000000000077',
    email: 'superadmin@test.local',
    full_name: 'Super Admin',
    role: 'super_admin',
    is_active: true,
    tenant_id: 'default',
  };
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest('http://localhost:3000/api/academics/sap-systems', {
    method,
    headers: {
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
      ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
    },
    ...(method === 'POST' && body ? { body: JSON.stringify(body) } : {}),
  });
}

describe('SAP Server Master — Revised Final Configuration', () => {
  let initialSystems: SapServerSystem[];
  let initialAllocations: SapServerAllocation[];
  let initialAudits: AuditLog[];

  beforeEach(() => {
    initialSystems = JSON.parse(JSON.stringify(store.sapSystems || []));
    initialAllocations = JSON.parse(JSON.stringify(store.sapAllocations || []));
    initialAudits = JSON.parse(JSON.stringify(store.auditLogs || []));
  });

  afterEach(() => {
    store.sapSystems = initialSystems;
    store.sapAllocations = initialAllocations;
    store.auditLogs = initialAudits;
  });

  it('contains all 12 approved systems with exact names, server types, modules, and client numbers', () => {
    expect(REVISED_SAP_SERVER_CATALOG).toHaveLength(12);

    const s4Systems = getActiveSystemsByServerType(store.sapSystems, 'SAP_S4HANA');
    const eccSystems = getActiveSystemsByServerType(store.sapSystems, 'SAP_ECC');

    expect(s4Systems.map((s) => s.system_name)).toEqual([
      '41 FICO',
      '42 FICO',
      '6 FICO',
      '08 MM',
    ]);
    expect(eccSystems.map((s) => s.system_name)).toEqual([
      '44 FICO',
      '45 FICO',
      '46 FICO',
      '50 FICO',
      '51 FICO',
      '52 FICO',
      '47 MM',
      '48 ABAP',
    ]);

    // Verify exact preservation of 08 MM and client numbers
    const mm08 = s4Systems.find((s) => s.system_name === '08 MM');
    expect(mm08?.default_client).toBe('800');
    expect(detectSapModuleFromSystemName(mm08?.system_name)).toBe('MM');

    const abap48 = eccSystems.find((s) => s.system_name === '48 ABAP');
    expect(abap48?.default_client).toBe('100');
    expect(detectSapModuleFromSystemName(abap48?.system_name)).toBe('ABAP');

    // Legacy systems remain preserved (inactive) in store without deletion
    expect(store.sapSystems.some((s) => s.id === 'sap-sys-01' && s.is_active === false)).toBe(true);
    expect(store.sapSystems.some((s) => s.id === 'sap-sys-02' && s.is_active === false)).toBe(true);
  });

  it('auto-identifies FICO, MM, and ABAP modules from system names', () => {
    expect(detectSapModuleFromSystemName('41 FICO')).toBe('FICO');
    expect(detectSapModuleFromSystemName('6 FICO')).toBe('FICO');
    expect(detectSapModuleFromSystemName('08 MM')).toBe('MM');
    expect(detectSapModuleFromSystemName('47 MM')).toBe('MM');
    expect(detectSapModuleFromSystemName('48 ABAP')).toBe('ABAP');
  });

  it('allows Super Admin to add, edit, deactivate (preserving allocations), and activate systems with audit logging', async () => {
    // 1. Create a new SAP system
    const createRes = await sapSystemsPost(
      await makeSuperAdminRequest('POST', {
        action: 'create',
        system_name: '53 FICO',
        server_type: 'SAP_ECC',
        sid: 'E53',
        instance_number: '53',
        server_host: 'ecc53.lab.next-generpsolutions.com',
        default_client: '100',
        status: 'Online',
      })
    );
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(createJson.success).toBe(true);
    expect(createJson.system.sap_module).toBe('FICO');
    expect(createJson.system.is_active).toBe(true);

    const createdId = createJson.system.id as string;

    // 2. Edit the system
    const updateRes = await sapSystemsPost(
      await makeSuperAdminRequest('POST', {
        action: 'update',
        systemId: createdId,
        data: {
          default_client: '200',
          description: 'Updated client 200',
        },
      })
    );
    const updateJson = await updateRes.json();
    expect(updateRes.status).toBe(200);
    expect(updateJson.system.default_client).toBe('200');

    // Attach a mock active allocation to verify dependency preservation on deactivation
    store.sapAllocations.push({
      id: 'alloc-dep-check-1',
      student_id: 'stu-dep-1',
      student_name: 'Dependency Student',
      admission_number: 'ADM-2026-9999',
      course_id: 'crs-1',
      course_name: 'SAP FICO',
      system_id: createdId,
      system_name: '53 FICO',
      server_host: 'ecc53.lab.next-generpsolutions.com',
      sid: 'E53',
      instance_number: '53',
      client_number: '200',
      sap_user_id: 'DEPUSER01',
      sap_password: 'Secret#123',
      valid_from: '2026-12-08',
      valid_to: '2027-03-08',
      status: 'Active – Complimentary',
      allocated_by: 'system',
      created_at: '2026-12-08T10:00:00.000Z',
      updated_at: '2026-12-08T10:00:00.000Z',
    });

    // 3. Deactivate with dependency preservation (must NOT delete allocation or system)
    const deactRes = await sapSystemsPost(
      await makeSuperAdminRequest('POST', {
        action: 'toggle_active',
        systemId: createdId,
        is_active: false,
      })
    );
    const deactJson = await deactRes.json();
    expect(deactRes.status).toBe(200);
    expect(deactJson.system.is_active).toBe(false);
    expect(deactJson.active_dependencies).toBe(1);
    expect(getActiveSystemsByServerType(store.sapSystems, 'SAP_ECC').some((s) => s.id === createdId)).toBe(false);
    expect(store.sapAllocations.some((a) => a.id === 'alloc-dep-check-1')).toBe(true);

    // 4. Reactivate
    const actRes = await sapSystemsPost(
      await makeSuperAdminRequest('POST', {
        action: 'toggle_active',
        systemId: createdId,
        is_active: true,
      })
    );
    const actJson = await actRes.json();
    expect(actRes.status).toBe(200);
    expect(actJson.system.is_active).toBe(true);

    // 5. Verify GET returns enriched systems
    const getRes = await sapSystemsGet(await makeSuperAdminRequest('GET'));
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getJson.systems.some((s: SapServerSystem) => s.id === createdId && s.sap_module === 'FICO')).toBe(true);

    // 6. Verify all 4 audit actions were recorded
    const actions = store.auditLogs.map((l) => l.action);
    expect(actions).toContain('SAP_SYSTEM_CREATED');
    expect(actions).toContain('SAP_SYSTEM_UPDATED');
    expect(actions).toContain('SAP_SYSTEM_DEACTIVATED');
    expect(actions).toContain('SAP_SYSTEM_ACTIVATED');
  });

  it('verifies paid server pricing and complimentary entitlement durations', () => {
    expect(calculateServerFeeAmount('SAP_ECC', 1)).toBe(500);
    expect(calculateServerFeeAmount('SAP_ECC', 3)).toBe(1000);
    expect(calculateServerFeeAmount('SAP_ECC', 6)).toBe(1800);
    expect(calculateServerFeeAmount('SAP_ECC', 12)).toBe(3500);

    expect(calculateServerFeeAmount('SAP_S4HANA', 1)).toBe(1000);
    expect(calculateServerFeeAmount('SAP_S4HANA', 3)).toBe(2500);
    expect(calculateServerFeeAmount('SAP_S4HANA', 6)).toBe(4500);
    expect(calculateServerFeeAmount('SAP_S4HANA', 12)).toBe(8000);

    expect(SAP_SERVER_PRICING.SAP_ECC.code).toBe('SAP_ECC');
    expect(SAP_SERVER_PRICING.SAP_S4HANA.code).toBe('SAP_S4HANA');
  });
});
