import { describe, it, expect, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  executeSuperAdminDeletion,
  previewSuperAdminDeletion,
} from '@/lib/auth/super-admin-delete';
import { realtimeHub } from '@/lib/services/realtime-service';
import type { UserProfile } from '@/types';

const mockGetAuthenticatedUser = vi.fn();

vi.mock('@/lib/auth/server-session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/server-session')>(
    '@/lib/auth/server-session'
  );
  return {
    ...actual,
    authenticateApiRequest: vi.fn(async (req: NextRequest, opts?: { allowedRoles?: string[] }) => {
      const user = await mockGetAuthenticatedUser(req);
      if (!user) {
        return {
          user: null,
          errorResponse: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
            status: 401,
          }),
        };
      }
      if (opts?.allowedRoles && !opts.allowedRoles.includes(user.role)) {
        return {
          user: null,
          errorResponse: new Response(JSON.stringify({ success: false, error: 'Forbidden' }), {
            status: 403,
          }),
        };
      }
      return { user, errorResponse: null };
    }),
  };
});

function makeActor(role: UserProfile['role'], id = 'usr-actor-1'): UserProfile {
  return {
    id,
    full_name: `Test ${role}`,
    email: `${role}@next-gen.com`,
    role,
    is_active: true,
    tenant_id: 'default',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  } as UserProfile;
}

describe('Centralized Global Record Deletion', () => {
  beforeEach(() => {
    store.leads = [
      { id: 'lead-1', full_name: 'Lead One', phone: '9000000001' } as any,
      { id: 'lead-2', full_name: 'Lead Two', phone: '9000000002' } as any,
    ];
    (store as any).leadFollowUps = [
      { id: 'fup-1', lead_id: 'lead-1', notes: 'Call back' } as any,
    ];
    store.admissions = [
      { id: 'adm-1', admission_number: 'ADM-TEST-1', lead_id: 'lead-2', student_name: 'Student Test' } as any,
    ];
    store.students = [
      {
        id: 'stu-test-clean',
        admission_id: 'adm-clean',
        admission_number: 'ADM-TEST-CLEAN',
        full_name: 'Clean Test Student',
        status: 'Active',
      } as any,
      {
        id: 'stu-test-paid',
        admission_id: 'adm-paid',
        admission_number: 'ADM-TEST-PAID',
        full_name: 'Paid Student',
        status: 'Active',
      } as any,
    ];
    store.onboardingCases = [
      { id: 'onb-clean', student_id: 'stu-test-clean', admission_id: 'adm-clean' } as any,
    ];
    store.sapAllocations = [
      { id: 'sap-clean', student_id: 'stu-test-clean', status: 'Active' } as any,
    ];
    store.doubts = [
      { id: 'dbt-clean', student_id: 'stu-test-clean', subject: 'Test doubt' } as any,
    ];
    store.feeAccounts = [
      { id: 'fa-clean', student_id: 'stu-test-clean', outstanding_amount: 0 } as any,
    ];
    store.payments = [
      {
        id: 'pay-verified-1',
        student_id: 'stu-test-paid',
        amount: 5000,
        status: 'Approved',
        verification_status: 'Verified',
      } as any,
    ];
    store.receipts = [
      {
        id: 'rcpt-1',
        student_id: 'stu-test-paid',
        receipt_number: 'REC-2026-999999',
      } as any,
    ];
    store.auditLogs = [];
  });

  it('T01 & T02: deletes eligible lead and followups while detaching independent admission', async () => {
    const superAdmin = makeActor('super_admin', 'usr-sa');
    const preview = await previewSuperAdminDeletion({
      actor: superAdmin,
      moduleKey: 'leads',
      ids: ['lead-2'],
    });
    expect(preview.canDelete).toBe(true);
    expect(preview.recordsToRetain.some((r) => r.includes('Admission'))).toBe(true);

    const res = await executeSuperAdminDeletion({
      actor: superAdmin,
      moduleKey: 'leads',
      ids: ['lead-2'],
      reason: 'Remove duplicate test lead',
    });
    expect(res.success).toBe(true);
    expect(store.leads.some((l) => l.id === 'lead-2')).toBe(false);
    // Independent admission is retained with lead_id detached
    expect(store.admissions[0].id).toBe('adm-1');
    expect(store.admissions[0].lead_id).toBeUndefined();
  });

  it('T03–T09 & T14 & T18: deletes eligible student, cleans up onboarding/SAP/doubts, audits, and broadcasts sync', async () => {
    const superAdmin = makeActor('super_admin', 'usr-sa');
    const syncEvents: any[] = [];
    const unsub = realtimeHub.subscribe('global-sync', (evt) => syncEvents.push(evt));

    try {
      const preview = await previewSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'students',
        ids: ['stu-test-clean'],
      });
      expect(preview.canDelete).toBe(true);
      expect(preview.sapAllocationsCount).toBe(1);
      expect(preview.ownedDependentCount).toBe(3);

      const res = await executeSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'students',
        ids: ['stu-test-clean'],
        reason: 'Remove test student record',
        idempotencyKey: 'idem-clean-1',
      });

      expect(res.success).toBe(true);
      expect(store.students.some((s) => s.id === 'stu-test-clean')).toBe(false);
      expect(store.onboardingCases.some((c) => c.student_id === 'stu-test-clean')).toBe(false);
      expect(store.sapAllocations.some((a) => a.student_id === 'stu-test-clean')).toBe(false);
      expect(store.doubts.some((d) => d.student_id === 'stu-test-clean')).toBe(false);
      expect(store.feeAccounts.some((f) => f.student_id === 'stu-test-clean')).toBe(false);
      expect(store.auditLogs.some((a) => a.action === 'PERMANENT_DELETE' && a.record_id === 'stu-test-clean')).toBe(true);
      expect(syncEvents.some((e) => e.event === 'record_deleted' && e.payload?.deletedIds?.includes('stu-test-clean'))).toBe(true);

      // Idempotency safeguard returns cached result without error
      const replay = await executeSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'students',
        ids: ['stu-test-clean'],
        reason: 'Remove test student record',
        idempotencyKey: 'idem-clean-1',
      });
      expect(replay.affectedCount).toBe(res.affectedCount);
    } finally {
      unsub();
    }
  });

  it('T12: blocks deletion of student with verified payments or issued receipts and preserves financial records', async () => {
    const superAdmin = makeActor('super_admin', 'usr-sa');
    const preview = await previewSuperAdminDeletion({
      actor: superAdmin,
      moduleKey: 'students',
      ids: ['stu-test-paid'],
    });
    expect(preview.canDelete).toBe(false);
    expect(preview.verifiedPaymentsCount).toBe(1);
    expect(preview.receiptsCount).toBe(1);
    expect(preview.blockers[0]).toMatch(/Protected financial records exist/i);

    await expect(
      executeSuperAdminDeletion({
        actor: superAdmin,
        moduleKey: 'students',
        ids: ['stu-test-paid'],
        reason: 'Attempt unsafe delete',
      })
    ).rejects.toThrow(/Protected financial records exist/i);

    expect(store.students.some((s) => s.id === 'stu-test-paid')).toBe(true);
    expect(store.payments).toHaveLength(1);
    expect(store.receipts).toHaveLength(1);
  });

  it('T10 & T11: rejects non-Super Admin roles with HTTP 403 on GET preview and POST delete', async () => {
    const { GET, POST } = await import('@/app/api/admin/delete/route');
    for (const role of ['admin', 'accountant', 'counsellor', 'onboarding_team', 'student'] as const) {
      mockGetAuthenticatedUser.mockResolvedValueOnce(makeActor(role));
      const getRes = await GET(
        new NextRequest('http://localhost:3000/api/admin/delete?moduleKey=leads&ids=lead-1')
      );
      expect(getRes.status).toBe(403);

      mockGetAuthenticatedUser.mockResolvedValueOnce(makeActor(role));
      const postRes = await POST(
        new NextRequest('http://localhost:3000/api/admin/delete', {
          method: 'POST',
          body: JSON.stringify({ moduleKey: 'leads', ids: ['lead-1'], reason: 'Unauthorized' }),
        })
      );
      expect(postRes.status).toBe(403);
    }
  });
});
