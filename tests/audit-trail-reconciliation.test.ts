import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { NextRequest } from 'next/server';
import { GET as getAuditLogsApi, PUT as putAuditLogsApi, PATCH as patchAuditLogsApi, DELETE as deleteAuditLogsApi } from '@/app/api/audit-logs/route';
import { GET as exportAuditLogsApi } from '@/app/api/audit-logs/export/route';
import { generateAuthCookieSignature, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import { UserProfile, UserRole } from '@/types';
import {
  normalizeAuditLogRow,
  maskSensitiveAuditData,
  computeAuditFieldDiffs,
  escapeCsvCell,
  buildAuditCsv,
} from '@/lib/services/audit-normalizer';

async function createSignedRequest(actor?: UserProfile, url: string = 'http://localhost/api/audit-logs', method: string = 'GET') {
  let cookieHeader = '';
  if (actor) {
    const value = encodeURIComponent(JSON.stringify(actor));
    const signature = await generateAuthCookieSignature(value);
    cookieHeader = `${AUTH_COOKIE_NAME}=${value}; ${AUTH_SIG_COOKIE_NAME}=${signature}`;
  }
  return new NextRequest(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
  });
}

describe('P0 System Security & Audit Trail Reconciliation', () => {
  const superAdmin: UserProfile = {
    id: 'usr-sa-audit-test',
    email: 'sa.audit@institute.edu',
    full_name: 'Super Admin Audit',
    role: 'super_admin',
    is_active: true,
    tenant_id: 'default',
    created_at: '2026-12-08T00:00:00.000Z',
    updated_at: '2026-12-08T00:00:00.000Z',
  };

  const adminUser: UserProfile = {
    id: 'usr-admin-audit-test',
    email: 'admin.audit@institute.edu',
    full_name: 'Institute Admin',
    role: 'admin',
    is_active: true,
    tenant_id: 'default',
    created_at: '2026-12-08T00:00:00.000Z',
    updated_at: '2026-12-08T00:00:00.000Z',
  };

  const mentorConsultant: UserProfile = {
    id: 'usr-amc-audit-test',
    email: 'mentor.audit@institute.edu',
    full_name: 'Academic Mentor & Consultant',
    role: 'academic_mentor_consultant' as UserRole,
    is_active: true,
    tenant_id: 'default',
    created_at: '2026-12-08T00:00:00.000Z',
    updated_at: '2026-12-08T00:00:00.000Z',
  };

  const originalNodeEnv = process.env.NODE_ENV;
  const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    store.hydrateFromDisk();
    if (!store.users) store.users = [];
    for (const u of [superAdmin, adminUser, mentorConsultant]) {
      if (!store.users.find((x) => x.id === u.id)) store.users.push(u);
    }
  });

  afterEach(() => {
    (process.env as any).NODE_ENV = originalNodeEnv;
    if (originalServiceKey === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey;
    }
  });

  it('normalizes raw PostgreSQL audit_logs snapshot payloads and masks bank/phone/secrets', () => {
    const rawRow = {
      id: '94764789-47f6-4ec7-9afa-3ff8a4b26ca3',
      user_id: '5014623e-dfc0-4375-aee4-b273b7baed61',
      user_email: 'Padmaja',
      module: 'Payment Approvals',
      action: 'PAYMENT_APPROVED',
      record_id: 'spr-1796725473546-yunl',
      ip_address: null,
      created_at: '2026-12-08T10:35:45.460761+00:00',
      payload: {
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        updated_by_name: 'Padmaja',
        updated_by_role: 'accountant',
        student_name: 'Sahana',
        student_phone: '+91 96205 02818',
        our_bank_account_id: '110270 183 210',
        api_token: 'super-secret-token-123',
        amount_paid: 14000,
      },
    };

    const normalized = normalizeAuditLogRow(rawRow);
    expect(normalized.user_name).toBe('Padmaja');
    expect(normalized.user_role).toBe('accountant');
    expect(normalized.institute_id).toBe('inst-myerp-hub');
    expect(normalized.institute_name).toBe('MyERP Hub');
    expect((normalized.new_value as any).our_bank_account_id).toBe('•••• •••• 3210');
    expect((normalized.new_value as any).student_phone).toBe('•••• •••• 2818');
    expect((normalized.new_value as any).api_token).toBe('[REDACTED]');
    expect((normalized.new_value as any).amount_paid).toBe(14000);
  });

  it('masks nested sensitive keys via maskSensitiveAuditData', () => {
    const masked = maskSensitiveAuditData({
      sap_password: 'MySecretPassword',
      nested: { bank_account_number: '50100767761140', safe_field: 'ok' },
    });
    expect(masked.sap_password).toBe('[REDACTED]');
    expect(masked.nested.bank_account_number).toBe('•••• •••• 1140');
    expect(masked.nested.safe_field).toBe('ok');
  });

  it('computes field-wise Before/After diffs with changed fields first', () => {
    const diffs = computeAuditFieldDiffs(
      { status: 'Pending Approval', transaction_reference: '40396', amount_paid: 14000 },
      { status: 'Approved', transaction_reference: '50396', amount_paid: 14000 }
    );
    expect(diffs[0].changed).toBe(true);
    expect(diffs.filter((d) => d.changed).map((d) => d.field)).toEqual(['status', 'transaction_reference']);
    expect(diffs.find((d) => d.field === 'amount_paid')?.changed).toBe(false);
  });

  it('never falls back to demo records in production when DB credentials are unavailable', async () => {
    (process.env as any).NODE_ENV = 'production';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const req = await createSignedRequest(superAdmin, 'http://localhost/api/audit-logs?page=1&page_size=25');
    const res = await getAuditLogsApi(req);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.logs).toBeUndefined();
  });

  it('verifies audit-logs UI does not seed initial state from store.auditLogs demo array', () => {
    const pageSrc = fs.readFileSync(path.resolve(process.cwd(), 'app/(dashboard)/audit-logs/page.tsx'), 'utf-8');
    expect(pageSrc).not.toContain('store.auditLogs');
    expect(pageSrc).toContain('Retry');
    expect(pageSrc).toContain('computeAuditFieldDiffs');
  });

  it('blocks academic_mentor_consultant from reading or exporting security/financial audit logs', async () => {
    const reqRead = await createSignedRequest(mentorConsultant, 'http://localhost/api/audit-logs?page=1&page_size=25');
    const resRead = await getAuditLogsApi(reqRead);
    expect(resRead.status).toBe(403);

    const reqExport = await createSignedRequest(mentorConsultant, 'http://localhost/api/audit-logs/export?mode=all');
    const resExport = await exportAuditLogsApi(reqExport);
    expect(resExport.status).toBe(403);
  });

  it('enforces append-only immutability on /api/audit-logs (PUT/PATCH/DELETE return 405)', async () => {
    expect((await putAuditLogsApi()).status).toBe(405);
    expect((await patchAuditLogsApi()).status).toBe(405);
    expect((await deleteAuditLogsApi()).status).toBe(405);
  });

  it('supports server-side pagination, filtering, and facets for admin and super_admin', async () => {
    const req = await createSignedRequest(
      adminUser,
      'http://localhost/api/audit-logs?page=1&page_size=25&include_facets=true&sort=newest'
    );
    const res = await getAuditLogsApi(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.pagination.pageSize).toBe(25);
    expect(body.facets).toBeDefined();
    expect(Array.isArray(body.facets.modules)).toBe(true);
  });

  it('protects CSV export cells against formula injection and exports masked IST rows', async () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");

    const csv = buildAuditCsv([
      normalizeAuditLogRow({
        id: 'test-1',
        user_id: 'u1',
        user_email: 'admin@test.edu',
        module: 'FINANCE',
        action: '=EVIL_FORMULA',
        record_id: 'rec-1',
        created_at: '2026-12-08T10:35:45.000Z',
        payload: { our_bank_account_id: '110270183210', user_name: 'Padmaja', user_role: 'accountant' },
      }),
    ]);
    expect(csv).toContain("'=EVIL_FORMULA");
    expect(csv).toContain('•••• •••• 3210');
    expect(csv).toContain('IST');

    const reqExport = await createSignedRequest(superAdmin, 'http://localhost/api/audit-logs/export?mode=all');
    const resExport = await exportAuditLogsApi(reqExport);
    expect(resExport.status).toBe(200);
    expect(resExport.headers.get('content-type')).toContain('text/csv');
  });
});
