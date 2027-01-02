import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { SapServerAllocation } from '@/types';

const mockState = vi.hoisted(() => ({
  liveSupabase: false,
  dbRow: null as Record<string, any> | null,
  siblingRows: [] as Record<string, any>[],
  updateError: null as { code?: string; message: string; details?: string; hint?: string } | null,
  auditError: null as { code?: string; message: string; details?: string; hint?: string } | null,
  insertedAuditRows: [] as Record<string, any>[],
  rollbackSnapshots: [] as Record<string, any>[],
}));

vi.mock('@/lib/supabase/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase/db')>('@/lib/supabase/db');
  return {
    ...actual,
    isLiveSupabaseEnabled: () => mockState.liveSupabase,
  };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from(table: string) {
      if (table === 'revoked_auth_sessions') {
        return { select: () => ({ in: () => ({ gt: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) };
      }
      if (table === 'sap_server_allocations') {
        const filters: Record<string, unknown> = {};
        let neqId: string | null = null;
        let pendingUpdate: Record<string, unknown> | null = null;

        const builder: any = {
          select() {
            return builder;
          },
          eq(col: string, val: unknown) {
            filters[col] = val;
            return builder;
          },
          neq(col: string, val: unknown) {
            if (col === 'id') neqId = String(val);
            return builder;
          },
          limit() {
            const matches = mockState.siblingRows.filter(
              (r) => (!neqId || r.id !== neqId) && r.complimentary_consumed === true
            );
            return Promise.resolve({ data: matches, error: null });
          },
          maybeSingle() {
            if (pendingUpdate) {
              if (mockState.updateError) {
                return Promise.resolve({ data: null, error: mockState.updateError });
              }
              if (
                mockState.dbRow &&
                mockState.dbRow.id === filters.id &&
                mockState.dbRow.status === 'Pending Allocation' &&
                mockState.dbRow.complimentary_consumed === false
              ) {
                mockState.dbRow = { ...mockState.dbRow, ...pendingUpdate };
                return Promise.resolve({ data: mockState.dbRow, error: null });
              }
              return Promise.resolve({ data: null, error: null });
            }
            if (mockState.dbRow && mockState.dbRow.id === filters.id) {
              return Promise.resolve({ data: { ...mockState.dbRow }, error: null });
            }
            return Promise.resolve({ data: null, error: null });
          },
          update(patch: Record<string, unknown>) {
            pendingUpdate = patch;
            // Support direct await on `.update(prevSnapshot).eq('id', ...)` for rollback
            return {
              eq(col: string, val: unknown) {
                filters[col] = val;
                if (patch.status === 'Pending Allocation' && patch.complimentary_consumed === false) {
                  mockState.rollbackSnapshots.push(patch);
                  if (mockState.dbRow && mockState.dbRow.id === val) {
                    mockState.dbRow = { ...mockState.dbRow, ...patch };
                  }
                  return Promise.resolve({ data: mockState.dbRow, error: null });
                }
                return builder;
              },
            };
          },
        };
        return builder;
      }

      if (table === 'profiles') {
        const profileRow = {
          id: '00000000-0000-4000-a000-000000000088',
          email: 'sap.admin@test.local',
          full_name: 'SAP Test Admin',
          role: 'super_admin',
          is_active: true,
          tenant_id: 'default',
        };
        const pBuilder: any = {
          select() { return pBuilder; },
          eq() { return pBuilder; },
          maybeSingle() { return Promise.resolve({ data: profileRow, error: null }); },
        };
        return pBuilder;
      }

      if (table === 'audit_logs') {
        return {
          insert(row: Record<string, any>) {
            if (mockState.auditError) {
              return Promise.resolve({ data: null, error: mockState.auditError });
            }
            mockState.insertedAuditRows.push(row);
            return Promise.resolve({ data: [row], error: null });
          },
        };
      }

      throw new Error(`Unexpected table mock access: ${table}`);
    },
  }),
}));

import { POST as sapAllocationsPost } from '@/app/api/academics/sap-allocations/route';

async function makeAuthedPost(body: Record<string, unknown>) {
  const actor = {
    id: '00000000-0000-4000-a000-000000000088',
    email: 'sap.admin@test.local',
    full_name: 'SAP Test Admin',
    role: 'super_admin',
    is_active: true,
    tenant_id: 'default',
  };
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
    method: 'POST',
    headers: {
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('SAP Provisioning Audit Atomicity & Schema Alignment', () => {
  let initialAllocations: SapServerAllocation[];

  beforeEach(() => {
    initialAllocations = JSON.parse(JSON.stringify(store.sapAllocations || []));
    mockState.liveSupabase = true;
    mockState.siblingRows = [];
    mockState.updateError = null;
    mockState.auditError = null;
    mockState.insertedAuditRows = [];
    mockState.rollbackSnapshots = [];

    const testAlloc: SapServerAllocation = {
      id: 'sap-alloc-test-isolated-1',
      student_id: 'stu-test-isolated-1',
      student_name: 'Isolated Test Student',
      admission_number: 'ADM-TEST-ISO-001',
      enrollment_id: 'adm-test-isolated-1',
      course_id: 'crs-test-1',
      course_name: 'SAP FICO',
      system_id: 'sys-ecc-dev-01',
      system_name: 'SAP ECC DEV',
      server_host: 'sap-dev.internal',
      sid: 'DEV',
      instance_number: '01',
      client_number: '100',
      server_type: 'SAP_ECC',
      sap_user_id: 'PENDING',
      sap_password: '',
      valid_from: '',
      valid_to: '',
      status: 'Pending Allocation',
      provisioning_status: 'pending',
      is_complimentary: true,
      complimentary_consumed: false,
      entitlement_months: 3,
      allocated_by: 'system',
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      created_at: '2026-12-08T10:00:00.000Z',
      updated_at: '2026-12-08T10:00:00.000Z',
    };

    mockState.dbRow = { ...testAlloc };
    store.sapAllocations = [testAlloc];
  });

  afterEach(() => {
    mockState.liveSupabase = false;
    store.sapAllocations = initialAllocations;
    vi.restoreAllMocks();
  });

  it('writes authoritative audit_logs schema (user_email + payload) and never leaks sap_password', async () => {
    const req = await makeAuthedPost({
      action: 'confirm_provisioning',
      allocationId: 'sap-alloc-test-isolated-1',
      sap_provisioned_confirmed: true,
      provisioning_reference: 'DEV-01-TEST-REF',
      activation_date: '2026-12-08',
      sap_user_id: 'ISOTEST01',
      sap_password: 'SuperSecretSapPassword#99',
    });

    const res = await sapAllocationsPost(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.allocation.status).toBe('Active – Complimentary');
    expect(json.allocation.complimentary_consumed).toBe(true);
    expect(json.allocation.sap_password).toBe('');

    expect(mockState.insertedAuditRows).toHaveLength(1);
    const auditRow = mockState.insertedAuditRows[0];
    // Authoritative public.audit_logs columns only
    expect(auditRow.user_email).toBe('sap.admin@test.local');
    expect(auditRow.module).toBe('ACADEMICS');
    expect(auditRow.action).toBe('SAP_PROVISIONING_CONFIRMED');
    expect(auditRow.record_id).toBe('sap-alloc-test-isolated-1');
    expect(auditRow.payload).toBeTruthy();
    expect(auditRow.payload.tenant_id).toBe('default');
    expect(auditRow.payload.institute_id).toBe('inst-myerp-hub');
    expect(auditRow.payload.user_name).toBe('SAP Test Admin');
    expect(auditRow.payload.user_role).toBe('super_admin');
    expect(auditRow.payload.correlation_id).toBeTruthy();
    // Legacy top-level columns must NOT be sent
    expect('user_name' in auditRow).toBe(false);
    expect('user_role' in auditRow).toBe(false);
    expect('tenant_id' in auditRow).toBe(false);
    expect('new_value' in auditRow).toBe(false);
    // Password must never appear in audit payload
    expect(JSON.stringify(auditRow)).not.toContain('SuperSecretSapPassword#99');
  });

  it('rolls back DB and local store on forced audit failure without consuming entitlement or logging passwords', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockState.auditError = {
      code: 'PGRST204',
      message: "Could not find the 'new_value' column of 'audit_logs' in the schema cache",
    };

    const req = await makeAuthedPost({
      action: 'confirm_provisioning',
      allocationId: 'sap-alloc-test-isolated-1',
      sap_provisioned_confirmed: true,
      provisioning_reference: 'DEV-01-FAIL-REF',
      activation_date: '2026-12-08',
      sap_user_id: 'ISOTEST02',
      sap_password: 'NeverLogThisPassword#123',
    });

    const res = await sapAllocationsPost(req);
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(json.success).toBe(false);
    expect(json.error).toBe('Audit logging failed; SAP provisioning confirmation rolled back.');
    expect(json.correlationId).toBeTruthy();

    // DB row rolled back completely
    expect(mockState.rollbackSnapshots).toHaveLength(1);
    expect(mockState.dbRow?.status).toBe('Pending Allocation');
    expect(mockState.dbRow?.provisioning_status).toBe('pending');
    expect(mockState.dbRow?.complimentary_consumed).toBe(false);
    expect(mockState.dbRow?.sap_user_id).toBe('PENDING');
    expect(mockState.dbRow?.sap_password).toBe('');

    // Local store also rolled back
    const localAfter = store.sapAllocations.find((a) => a.id === 'sap-alloc-test-isolated-1');
    expect(localAfter?.status).toBe('Pending Allocation');
    expect(localAfter?.complimentary_consumed).toBe(false);
    expect(localAfter?.sap_user_id).toBe('PENDING');

    // Sanitized server-side log includes correlationId & SQLSTATE/code, never password
    expect(errSpy).toHaveBeenCalled();
    const loggedText = JSON.stringify(errSpy.mock.calls);
    expect(loggedText).toContain(json.correlationId);
    expect(loggedText).toContain('PGRST204');
    expect(loggedText).not.toContain('NeverLogThisPassword#123');
  });

  it('returns 409 Conflict on duplicate SAP user / entitlement (23505) and restores local store', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockState.updateError = {
      code: '23505',
      message: 'duplicate key value violates unique constraint "sap_server_allocations_system_sap_user_uidx"',
    };

    const req = await makeAuthedPost({
      action: 'confirm_provisioning',
      allocationId: 'sap-alloc-test-isolated-1',
      sap_provisioned_confirmed: true,
      provisioning_reference: 'DEV-01-DUP-REF',
      activation_date: '2026-12-08',
      sap_user_id: 'DUPLICATE01',
      sap_password: 'SecretPassword#88',
    });

    const res = await sapAllocationsPost(req);
    const json = await res.json();

    expect(res.status).toBe(409);
    expect(json.success).toBe(false);
    expect(json.error).toContain('Duplicate SAP User ID');
    expect(mockState.insertedAuditRows).toHaveLength(0);

    const localAfter = store.sapAllocations.find((a) => a.id === 'sap-alloc-test-isolated-1');
    expect(localAfter?.status).toBe('Pending Allocation');
    expect(localAfter?.complimentary_consumed).toBe(false);
  });
});
