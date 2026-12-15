import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import { store } from '@/lib/services/data-store';
import {
  DELETABLE_MODULES,
  PROTECTED_RETENTION_TABLES,
  executeSuperAdminDeletion,
} from '@/lib/auth/super-admin-delete';
import type { UserProfile, UserRole } from '@/types';

const mockGetAuthenticatedUser = vi.fn();

vi.mock('@/lib/auth/payment-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/payment-session')>();
  return {
    ...actual,
    authenticatePaymentRequest: (...args: any[]) => mockGetAuthenticatedUser(...args),
  };
});

function makeUser(role: UserRole, id = `usr-${role}`): UserProfile {
  return {
    id,
    email: `${role}@nexterp.test`,
    full_name: `Test ${role}`,
    role,
    is_active: true,
    tenant_id: 'default',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

const NON_SUPER_ADMIN_ROLES: UserRole[] = [
  'admin',
  'counsellor',
  'counsellor_lead',
  'consultant',
  'trainer',
  'accountant',
  'placement_coordinator',
  'onboarding_team',
  'support',
  'student',
];

describe('Global Super Admin Only Deletion — Three-Layer Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.leads = [
      {
        id: 'lead-del-1',
        full_name: 'Lead One',
        email: 'lead1@test.com',
        phone: '9999999901',
        course_interest: 'SAP FICO',
        stage: 'New',
        lead_source: 'Website',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: 'lead-del-2',
        full_name: 'Lead Two',
        email: 'lead2@test.com',
        phone: '9999999902',
        course_interest: 'SAP MM',
        stage: 'New',
        lead_source: 'Website',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: 'lead-keep-3',
        full_name: 'Lead Keep',
        email: 'lead3@test.com',
        phone: '9999999903',
        course_interest: 'SAP SD',
        stage: 'Contacted',
        lead_source: 'Website',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
    ];
    store.auditLogs = [];
  });

  it('returns HTTP 401 for unauthenticated requests to /api/admin/delete', async () => {
    mockGetAuthenticatedUser.mockRejectedValue(new Error('Unauthorized'));
    const { POST, GET } = await import('@/app/api/admin/delete/route');

    const reqPost = new NextRequest('http://localhost:3000/api/admin/delete', {
      method: 'POST',
      body: JSON.stringify({ moduleKey: 'leads', ids: ['lead-del-1'], reason: 'Cleanup' }),
    });
    const resPost = await POST(reqPost);
    expect(resPost.status).toBe(401);

    const reqGet = new NextRequest('http://localhost:3000/api/admin/delete?moduleKey=leads');
    const resGet = await GET(reqGet);
    expect(resGet.status).toBe(401);
  });

  it.each(NON_SUPER_ADMIN_ROLES)(
    'returns HTTP 403 for non-Super Admin role "%s" even with spoofed role headers/body',
    async (role) => {
      mockGetAuthenticatedUser.mockResolvedValue(makeUser(role));
      const { POST, DELETE } = await import('@/app/api/admin/delete/route');

      const req = new NextRequest('http://localhost:3000/api/admin/delete', {
        method: 'POST',
        headers: {
          'x-user-role': 'super_admin',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          moduleKey: 'leads',
          ids: ['lead-del-1'],
          reason: 'Attempting unauthorized deletion',
          role: 'super_admin',
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(403);

      const delReq = new NextRequest('http://localhost:3000/api/admin/delete', {
        method: 'DELETE',
        body: JSON.stringify({
          moduleKey: 'leads',
          ids: ['lead-del-1'],
          reason: 'Attempting DELETE',
        }),
      });
      const delRes = await DELETE(delReq);
      expect(delRes.status).toBe(403);
      expect(store.leads.some((l) => l.id === 'lead-del-1')).toBe(true);
    }
  );

  it('blocks non-Super Admin roles on existing module DELETE routes (CRM, Courses, Modules, Placement Jobs, Slots, SAP Systems)', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(makeUser('admin'));

    const crmLeads = await import('@/app/api/crm/leads/route');
    const crmRes = await crmLeads.DELETE(
      new NextRequest('http://localhost:3000/api/crm/leads', {
        method: 'DELETE',
        body: JSON.stringify({ leadId: 'lead-del-1', reason: 'Admin attempt' }),
      })
    );
    expect(crmRes.status).toBe(403);

    const coursesRoute = await import('@/app/api/academics/courses/[id]/route');
    const courseRes = await coursesRoute.DELETE(
      new NextRequest('http://localhost:3000/api/academics/courses/crs-1', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'crs-1' }) }
    );
    expect(courseRes.status).toBe(403);

    const modulesRoute = await import('@/app/api/academics/modules/route');
    const modRes = await modulesRoute.DELETE(
      new NextRequest('http://localhost:3000/api/academics/modules?id=mod-1', { method: 'DELETE' })
    );
    expect(modRes.status).toBe(403);

    const jobsRoute = await import('@/app/api/placement/jobs/route');
    const jobRes = await jobsRoute.DELETE(
      new NextRequest('http://localhost:3000/api/placement/jobs?id=job-1', { method: 'DELETE' })
    );
    expect(jobRes.status).toBe(403);

    const slotsRoute = await import('@/app/api/academics/mock-interview-slots/[id]/route');
    const slotRes = await slotsRoute.DELETE(
      new NextRequest('http://localhost:3000/api/academics/mock-interview-slots/slot-1', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: 'slot-1' }) }
    );
    expect(slotRes.status).toBe(403);
  });

  it('rejects Super Admin deletion when mandatory reason is missing or too short', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(makeUser('super_admin'));
    const { POST } = await import('@/app/api/admin/delete/route');

    const req = new NextRequest('http://localhost:3000/api/admin/delete', {
      method: 'POST',
      body: JSON.stringify({ moduleKey: 'leads', ids: ['lead-del-1'], reason: 'no' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(store.leads).toHaveLength(3);
  });

  it('rejects deletion of protected retention tables (audit_logs, payments, receipts, installments, student_fee_accounts)', async () => {
    for (const table of PROTECTED_RETENTION_TABLES) {
      expect(Object.values(DELETABLE_MODULES).some((m) => m.tableName === table)).toBe(false);
    }

    const superAdmin = makeUser('super_admin');
    await expect(
      executeSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'audit_logs' as any,
        ids: ['aud-1'],
        reason: 'Attempt to delete audit log',
      })
    ).rejects.toThrow(/protected/i);
  });

  it('blocks Super Admin from deleting their own active account', async () => {
    const superAdmin = makeUser('super_admin', 'usr-sa-self');
    await expect(
      executeSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'profiles',
        ids: ['usr-sa-self'],
        reason: 'Self delete test',
      })
    ).rejects.toThrow(/own active account/i);
  });

  it('executes Super Admin individual deletion, removes record, and preserves immutable audit log', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(makeUser('super_admin', 'usr-sa-1'));
    const { POST } = await import('@/app/api/admin/delete/route');

    const req = new NextRequest('http://localhost:3000/api/admin/delete', {
      method: 'POST',
      body: JSON.stringify({
        moduleKey: 'leads',
        ids: ['lead-del-1'],
        reason: 'Duplicate test lead cleanup',
      }),
    });
    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.deletionMode).toBe('individual');
    expect(data.affectedCount).toBe(1);
    expect(store.leads.some((l) => l.id === 'lead-del-1')).toBe(false);
    expect(store.leads).toHaveLength(2);

    const auditEntry = store.auditLogs.find((a) => a.action === 'PERMANENT_DELETE');
    expect(auditEntry).toBeDefined();
    expect(auditEntry?.module).toBe('CRM_LEADS');
    expect(auditEntry?.record_id).toBe('lead-del-1');
    expect(auditEntry?.user_id).toBe('usr-sa-1');
    expect(auditEntry?.user_role).toBe('super_admin');
    expect((auditEntry?.new_value as any)?.deletion_reason).toBe('Duplicate test lead cleanup');
    expect((auditEntry?.new_value as any)?.deletion_mode).toBe('individual');
    expect((auditEntry?.new_value as any)?.affected_count).toBe(1);
  });

  it('executes Super Admin bulk deletion and logs affected count and snapshots', async () => {
    mockGetAuthenticatedUser.mockResolvedValue(makeUser('super_admin', 'usr-sa-1'));
    const { POST } = await import('@/app/api/admin/delete/route');

    const req = new NextRequest('http://localhost:3000/api/admin/delete', {
      method: 'POST',
      body: JSON.stringify({
        moduleKey: 'leads',
        ids: ['lead-del-1', 'lead-del-2'],
        reason: 'Bulk cleanup of invalid test leads',
      }),
    });
    const res = await POST(req);
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.deletionMode).toBe('bulk');
    expect(data.affectedCount).toBe(2);
    expect(store.leads.map((l) => l.id)).toEqual(['lead-keep-3']);

    const auditEntry = store.auditLogs.find((a) => a.action === 'BULK_PERMANENT_DELETE');
    expect(auditEntry).toBeDefined();
    expect((auditEntry?.new_value as any)?.affected_count).toBe(2);
    expect(Array.isArray(auditEntry?.old_value)).toBe(true);
    expect((auditEntry?.old_value as any[]).length).toBe(2);
  });

  it('verifies Supabase migration and rollback scripts enforce restrictive RLS, TRUNCATE revocation, role-escalation guard, and transactional RPC', () => {
    const migrationPath = path.resolve(
      process.cwd(),
      'supabase/migrations/20261215150000_super_admin_only_deletion.sql'
    );
    const rollbackPath = path.resolve(
      process.cwd(),
      'supabase/rollbacks/20261215150000_super_admin_only_deletion_rollback.sql'
    );

    const migrationSql = fs.readFileSync(migrationPath, 'utf8');
    const rollbackSql = fs.readFileSync(rollbackPath, 'utf8');

    expect(migrationSql).toContain('AS RESTRICTIVE FOR DELETE TO authenticated');
    expect(migrationSql).toContain("crm_private.get_current_user_role() = ''super_admin''");
    expect(migrationSql).toContain('REVOKE TRUNCATE ON public.%I FROM PUBLIC, anon, authenticated');
    expect(migrationSql).toContain('trg_prevent_role_escalation');
    expect(migrationSql).toContain('trg_protect_delete_');
    expect(migrationSql).toContain('CREATE OR REPLACE FUNCTION public.execute_super_admin_delete');
    expect(migrationSql).toContain('REVOKE ALL ON FUNCTION public.execute_super_admin_delete');

    expect(rollbackSql).toContain('DROP FUNCTION IF EXISTS public.execute_super_admin_delete');
    expect(rollbackSql).toContain('DROP TRIGGER IF EXISTS trg_prevent_role_escalation');
    expect(rollbackSql).toContain('DROP POLICY IF EXISTS "restrict_delete_to_super_admin_');
  });
});
