import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import {
  listExternalSapServers,
  listExternalSapServersPaginated,
  sanitizeExternalSapServerForList,
  createExternalSapServer,
  approveExternalSapServerPayment,
  rejectExternalSapServerPayment,
  type ExternalSapServerRecord,
} from '@/lib/services/external-sap-server-service';
import { buildExternalSapServerBackfillPlan } from '@/lib/services/external-sap-server-backfill';
import { GET as getExternalSapServers } from '@/app/api/academics/external-sap-servers/route';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

async function makeAuthRequest(url: string, user: UserProfile): Promise<NextRequest> {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest(url, {
    headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
  });
}

function makeSampleRecord(i: number, overrides: Partial<ExternalSapServerRecord> = {}): ExternalSapServerRecord {
  const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  return {
    id,
    payment_id: `ext-pay-${id}`,
    tenant_id: 'default',
    student_name: `External User ${i}`,
    country_code: '+91',
    phone: `98000${String(10000 + i).slice(-5)}`,
    email: `ext${i}@test.local`,
    server_type: i % 2 === 0 ? 'SAP_ECC' : 'SAP_S4HANA',
    system_id: i % 2 === 0 ? 'sys-ecc-1' : 'sys-s4-1',
    system_name: i % 2 === 0 ? 'SAP ECC EHP8' : 'SAP S4HANA 2023',
    server_host: '183.82.125.202',
    instance_number: '47',
    sid: i % 2 === 0 ? 'NSP' : 'A4H',
    client_number: '800',
    sap_user_id: `TP47${String(i).padStart(5, '0')}`,
    sap_password: 'sap123_secret_password',
    activation_date: '2026-12-01',
    validity_months: 3,
    valid_to: '2027-03-01',
    provisioning_reference: '',
    course_fee: 1000,
    discount: 0,
    charges: 0,
    net_payable: 1000,
    amount_paid: 1000,
    payment_mode: 'UPI',
    transaction_reference: `UTR${String(10000 + i)}`,
    payment_date: '2026-12-01',
    verification_status: i % 3 === 0 ? 'Verified' : 'Pending Verification',
    status: i % 3 === 0 ? 'Active' : 'Pending Finance Approval',
    recorded_by: 'usr-admin',
    recorded_by_name: 'Admin',
    recorded_by_role: 'admin',
    created_at: `2026-12-01T10:${String(i % 60).padStart(2, '0')}:00Z`,
    updated_at: `2026-12-01T10:${String(i % 60).padStart(2, '0')}:00Z`,
    ...overrides,
  };
}

function makeMockDb(
  tables: Record<string, any[]>,
  queryLog: Array<{ table: string; selectCols: string }>
) {
  return {
    from: (table: string) => {
      const state: {
        filters: Array<{ type: string; col?: string; val?: any }>;
        rangeFrom?: number;
        rangeTo?: number;
      } = { filters: [] };

      const builder: any = {
        select: (cols: string) => {
          queryLog.push({ table, selectCols: cols });
          return builder;
        },
        eq: (col: string, val: any) => {
          state.filters.push({ type: 'eq', col, val });
          return builder;
        },
        or: () => builder,
        order: () => builder,
        range: (from: number, to: number) => {
          state.rangeFrom = from;
          state.rangeTo = to;
          return builder;
        },
        maybeSingle: async () => {
          const rows = (tables[table] || []).filter((r) =>
            state.filters.every((f) => (f.col ? r[f.col] === f.val : true))
          );
          return { data: rows[0] || null, error: null };
        },
        single: async () => {
          const rows = (tables[table] || []).filter((r) =>
            state.filters.every((f) => (f.col ? r[f.col] === f.val : true))
          );
          return { data: rows[0] || null, error: null };
        },
        then: (resolve: (val: any) => void) => {
          let rows = (tables[table] || []).filter((r) =>
            state.filters.every((f) => (f.col ? r[f.col] === f.val : true))
          );
          const count = rows.length;
          if (typeof state.rangeFrom === 'number' && typeof state.rangeTo === 'number') {
            rows = rows.slice(state.rangeFrom, Math.min(state.rangeTo + 1, state.rangeFrom + 1000));
          } else {
            rows = rows.slice(0, 1000);
          }
          resolve({ data: rows, count, error: null });
        },
      };
      return builder;
    },
  };
}

describe('Phase 1F — External SAP Server Optimization', () => {
  const prevFlag = process.env.USE_EXTERNAL_SAP_SERVERS_TABLE;

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.USE_EXTERNAL_SAP_SERVERS_TABLE;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevFlag === undefined) {
      delete process.env.USE_EXTERNAL_SAP_SERVERS_TABLE;
    } else {
      process.env.USE_EXTERNAL_SAP_SERVERS_TABLE = prevFlag;
    }
  });

  it('reconstructs idempotent backfill dry-run plan, collapses duplicates, handles malformed events, and strips sap_password', () => {
    const rec1Created = makeSampleRecord(1);
    const rec1Approved = makeSampleRecord(1, {
      verification_status: 'Verified',
      status: 'Active',
      receipt_number: 'EXT-RCPT-2026-0001',
      updated_at: '2026-12-02T10:00:00Z',
    });
    const rec2OtherTenant = makeSampleRecord(2, { tenant_id: 'other-tenant' });

    const plan = buildExternalSapServerBackfillPlan(
      [
        { id: 'aud-1', module: 'EXTERNAL_SAP_SERVER', action: 'EXTERNAL_SERVER_RECORD_CREATED', payload: rec1Created, created_at: '2026-12-01T10:00:00Z' },
        { id: 'aud-bad', module: 'EXTERNAL_SAP_SERVER', action: 'EXTERNAL_SERVER_RECORD_CREATED', payload: { broken: true }, created_at: '2026-12-01T11:00:00Z' },
        { id: 'aud-2', module: 'EXTERNAL_SAP_SERVER', action: 'EXTERNAL_SERVER_PAYMENT_APPROVED', payload: rec1Approved, created_at: '2026-12-02T10:00:00Z' },
        { id: 'aud-3', module: 'EXTERNAL_SAP_SERVER', action: 'EXTERNAL_SERVER_RECORD_CREATED', payload: rec2OtherTenant, created_at: '2026-12-02T12:00:00Z' },
      ],
      { dryRun: true, targetTenant: 'default' }
    );

    expect(plan.dryRun).toBe(true);
    expect(plan.validEvents).toBe(2);
    expect(plan.invalidEvents).toBe(1);
    expect(plan.duplicateEventsCollapsed).toBe(1);
    expect(plan.uniqueServerRecords).toBe(1);
    expect(plan.reconstructedRecords[0].status).toBe('Active');
    expect((plan.reconstructedRecords[0] as any).sap_password).toBeUndefined();
  });

  it('paginates legacy audit_logs past 1,000-row PostgREST cap without silent truncation', async () => {
    const auditLogs = Array.from({ length: 1050 }, (_, i) => {
      const rec = makeSampleRecord(i + 1);
      return {
        id: `aud-${i + 1}`,
        module: 'EXTERNAL_SAP_SERVER',
        record_id: rec.id,
        payload: rec,
        created_at: rec.created_at,
      };
    });

    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockDb({ audit_logs: auditLogs }, queryLog);
    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const list = await listExternalSapServers('default');
    expect(list).toHaveLength(1050);
  });

  it('uses relational external_sap_servers table with zero audit_logs scans and strips sap_password when enabled', async () => {
    process.env.USE_EXTERNAL_SAP_SERVERS_TABLE = 'true';
    const rows = Array.from({ length: 60 }, (_, i) => makeSampleRecord(i + 1));
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockDb(
      {
        profiles: [
          { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
        ],
        external_sap_servers: rows,
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const start = performance.now();
    const result = await listExternalSapServersPaginated('default', { page: 1, limit: 100 });
    const elapsedMs = performance.now() - start;

    expect(result.records).toHaveLength(50);
    expect(result.pagination.limit).toBe(50);
    expect(result.pagination.total).toBe(60);
    expect(result.pagination.hasNext).toBe(true);
    expect(result.records.every((r) => r.sap_password === '')).toBe(true);
    expect(queryLog.some((q) => q.table === 'audit_logs')).toBe(false);
    expect(queryLog.some((q) => q.table === 'external_sap_servers')).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('enforces RBAC and pagination bounds on GET /api/academics/external-sap-servers', async () => {
    const studentActor = store.users.find((u) => u.role === 'student') || ({
      id: 'stu-1',
      email: 'student@test.local',
      full_name: 'Student',
      role: 'student',
      tenant_id: 'default',
      is_active: true,
    } as UserProfile);

    const forbiddenRes = await getExternalSapServers(
      await makeAuthRequest('http://localhost:3000/api/academics/external-sap-servers?page=1&limit=25', studentActor)
    );
    expect(forbiddenRes.status).toBe(403);

    const sanitized = sanitizeExternalSapServerForList(makeSampleRecord(1));
    expect(sanitized.sap_password).toBe('');
  });

  it('routes relational writes atomically via RPC with audit_logs when enabled, strips sap_password, and preserves lossless rollback', async () => {
    const tables: { external_sap_servers: any[]; audit_logs: any[] } = {
      external_sap_servers: [],
      audit_logs: [],
    };
    let failNextRpc = false;

    const mockDb: any = {
      rpc: async (fn: string, args: any) => {
        if (fn !== 'upsert_external_sap_server_with_audit') {
          return { error: { message: `Unexpected RPC: ${fn}` } };
        }
        if (failNextRpc) {
          failNextRpc = false;
          return { error: { message: 'Simulated atomic transaction failure' } };
        }
        const row = { ...args.p_row };
        const idx = tables.external_sap_servers.findIndex((r) => r.id === row.id);
        if (idx >= 0) tables.external_sap_servers[idx] = row;
        else tables.external_sap_servers.push(row);

        const { sap_password: _stripped, ...cleanPayload } = args.p_payload || {};
        tables.audit_logs.push({
          id: args.p_audit_id,
          user_id: args.p_actor_id,
          user_email: args.p_actor_email,
          module: 'EXTERNAL_SAP_SERVER',
          action: args.p_action,
          record_id: row.id,
          payload: cleanPayload,
          created_at: row.updated_at,
        });
        return { error: null };
      },
      from: (table: 'external_sap_servers' | 'audit_logs') => {
        const filters: Array<{ col: string; val: any }> = [];
        const builder: any = {
          select: () => builder,
          eq: (col: string, val: any) => {
            filters.push({ col, val });
            return builder;
          },
          order: () => builder,
          range: async (from: number, to: number) => {
            const rows = (tables[table] || []).filter((r) =>
              filters.every((f) => r[f.col] === f.val)
            );
            return { data: rows.slice(from, to + 1), error: null };
          },
        };
        return builder;
      },
    };

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb);

    const creator: UserProfile = {
      id: 'onb-1',
      email: 'onb@test.local',
      full_name: 'Onboarding User',
      role: 'onboarding_team',
      tenant_id: 'default',
      is_active: true,
    } as any;
    const approver: UserProfile = {
      id: 'acc-1',
      email: 'acc@test.local',
      full_name: 'Accountant User',
      role: 'accountant',
      tenant_id: 'default',
      is_active: true,
    } as any;

    // 1. Enable relational flag -> create & approve -> both relational & audit_logs updated, no plaintext password
    process.env.USE_EXTERNAL_SAP_SERVERS_TABLE = 'true';
    const created = await createExternalSapServer(
      {
        student_name: 'Cutover Student',
        country_code: '+91',
        phone: '9876543210',
        email: 'cutover@test.local',
        server_type: 'SAP_S4HANA',
        system_id: 'sys-1',
        system_name: 'S4HANA',
        client_number: '800',
        sap_user_id: 'TP4700999',
        sap_password: 'sap123secret',
        activation_date: '2026-12-14',
        validity_months: 3,
        provisioning_reference: 'REF-1',
        course_fee: 2500,
        discount: 0,
        charges: 0,
        amount_paid: 2500,
        payment_mode: 'UPI',
        transaction_reference: 'UTR123456',
        payment_date: '2026-12-14',
      },
      creator
    );
    expect(tables.external_sap_servers).toHaveLength(1);
    expect(tables.audit_logs).toHaveLength(1);
    expect(tables.external_sap_servers[0].sap_password).toBeUndefined();
    expect(tables.audit_logs[0].payload.sap_password).toBeUndefined();

    const approved = await approveExternalSapServerPayment(created.payment_id, approver, 'Verified');
    expect(approved.verification_status).toBe('Verified');
    expect(tables.external_sap_servers[0].status).toBe('Active');
    expect(tables.audit_logs).toHaveLength(2);

    // 2. Disable relational flag (rollback) -> post-cutover records remain visible & recoverable from audit_logs
    process.env.USE_EXTERNAL_SAP_SERVERS_TABLE = 'false';
    const legacyListAfterRollback = await listExternalSapServers('default');
    expect(legacyListAfterRollback).toHaveLength(1);
    expect(legacyListAfterRollback[0].id).toBe(created.id);
    expect(legacyListAfterRollback[0].status).toBe('Active');

    // 3. Re-enable flag -> atomic RPC failure on update leaves existing Active state & audit count untouched
    process.env.USE_EXTERNAL_SAP_SERVERS_TABLE = 'true';
    failNextRpc = true;
    await expect(
      rejectExternalSapServerPayment(created.payment_id, approver, 'Should rollback')
    ).rejects.toThrow(/Simulated atomic transaction failure/);
    expect(tables.external_sap_servers[0].status).toBe('Active');
    expect(tables.audit_logs).toHaveLength(2);

    // 4. Atomic RPC failure on create leaves 0 orphan relational or audit rows
    failNextRpc = true;
    await expect(
      createExternalSapServer(
        {
          student_name: 'Rollback Student',
          country_code: '+91',
          phone: '9876543211',
          email: 'rb@test.local',
          server_type: 'SAP_ECC',
          system_id: 'sys-2',
          system_name: 'ECC',
          client_number: '800',
          sap_user_id: 'TP4700998',
          sap_password: 'sap123secret',
          activation_date: '2026-12-14',
          validity_months: 1,
          provisioning_reference: '',
          course_fee: 500,
          discount: 0,
          charges: 0,
          amount_paid: 500,
          payment_mode: 'Cash',
          payment_date: '2026-12-14',
        },
        creator
      )
    ).rejects.toThrow(/Simulated atomic transaction failure/);
    expect(tables.external_sap_servers).toHaveLength(1);
    expect(tables.audit_logs).toHaveLength(2);
  });
});
