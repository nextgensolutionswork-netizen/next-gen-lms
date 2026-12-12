import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { ROLE_PERMISSIONS } from '@/lib/auth/rbac';
import { GET as enterpriseGet, POST as enterprisePost } from '@/app/api/onboarding/enterprise/route';
import { POST as sapSystemsPost } from '@/app/api/academics/sap-systems/route';
import { POST as usersPost } from '@/app/api/users/route';
import { getEnterpriseDashboardData } from '@/lib/services/onboarding-enterprise-service';
import type { UserProfile, UserRole } from '@/types';

function makeHeaders(actor: {
  id: string;
  role: UserRole;
  email: string;
  full_name: string;
  tenant_id?: string;
  institute_id?: string;
}) {
  const payload = encodeURIComponent(JSON.stringify({ is_active: true, tenant_id: 'default', ...actor }));
  const sig = generateAuthCookieSignatureSync(payload);
  return {
    cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`,
    'Content-Type': 'application/json',
  };
}

describe('Enterprise Onboarding Team — 9-Role RBAC & Employee Performance', () => {
  beforeEach(() => {
    store.hydrateFromDisk();
  });

  it('enforces onboarding_team operational vs restricted permission boundaries', () => {
    const perms = ROLE_PERMISSIONS.onboarding_team;
    expect(perms).toContain('onboarding:read');
    expect(perms).toContain('onboarding:write');
    expect(perms).toContain('onboarding:activate');
    expect(perms).toContain('onboarding:complete');
    // Restricted permissions must NEVER be granted to onboarding_team
    expect(perms).not.toContain('accounts:read');
    expect(perms).not.toContain('accounts:write');
    expect(perms).not.toContain('payments:create');
    expect(perms).not.toContain('receipts:create');
    expect(perms).not.toContain('expenses:approve');
    expect(perms).not.toContain('users:manage');
    expect(perms).not.toContain('roles:manage');
    expect(perms).not.toContain('batches:write');
    expect(perms).not.toContain('settings:manage');
  });

  it('verifies all 9 roles against /api/onboarding/enterprise and blocks restricted endpoints for onboarding_team', async () => {
    const allowedRoles: UserRole[] = ['super_admin', 'admin', 'onboarding_team'];
    const deniedRoles: UserRole[] = [
      'accountant',
      'counsellor',
      'trainer',
      'consultant',
      'placement_coordinator',
      'student',
    ];

    for (const role of allowedRoles) {
      const actor: UserProfile = {
        id: `usr-rbac-${role}`,
        email: `${role}@nextgenlms.in`,
        full_name: `${role} User`,
        role,
        is_active: true,
        tenant_id: 'default',
        institute_id: 'inst-hyd',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (!store.users.some((u) => u.id === actor.id)) store.users.push(actor);
      const res = await enterpriseGet(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise?summaryOnly=1', {
          headers: makeHeaders(actor),
        })
      );
      expect(res.status).toBe(200);
    }

    for (const role of deniedRoles) {
      const actor: UserProfile = {
        id: `usr-rbac-${role}`,
        email: `${role}@nextgenlms.in`,
        full_name: `${role} User`,
        role,
        is_active: true,
        tenant_id: 'default',
        institute_id: 'inst-hyd',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (!store.users.some((u) => u.id === actor.id)) store.users.push(actor);
      const res = await enterpriseGet(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise?summaryOnly=1', {
          headers: makeHeaders(actor),
        })
      );
      expect(res.status).toBe(403);
    }

    const onbHeaders = makeHeaders({
      id: 'usr-rbac-onboarding_team',
      email: 'onboarding_team@nextgenlms.in',
      full_name: 'onboarding_team User',
      role: 'onboarding_team',
      institute_id: 'inst-hyd',
    });

    // Blocked: SAP Server Master modification
    const sapMasterRes = await sapSystemsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-systems', {
        method: 'POST',
        headers: onbHeaders,
        body: JSON.stringify({ system_name: '99 TEST', sid: 'T99', server_host: 't99.example.com' }),
      })
    );
    expect(sapMasterRes.status).toBe(403);

    // Blocked: User management / role modification
    const userMgmtRes = await usersPost(
      new NextRequest('http://localhost:3000/api/users', {
        method: 'POST',
        headers: onbHeaders,
        body: JSON.stringify({ email: 'newadmin@example.com', full_name: 'New Admin', role: 'super_admin' }),
      })
    );
    expect(userMgmtRes.status).toBe(403);

    // Blocked: Cross-institute onboarding update
    const otherCase = store.onboardingCases.find((c) => c.institute_id && c.institute_id !== 'inst-hyd');
    if (otherCase) {
      const crossInstRes = await enterprisePost(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
          method: 'POST',
          headers: onbHeaders,
          body: JSON.stringify({
            action: 'update_activity',
            caseId: otherCase.id,
            activityKey: 'batch_assignment',
            status: 'in_progress',
          }),
        })
      );
      expect(crossInstRes.status).toBe(403);
    }
  });

  it('credits activity completion to historical completer without double counting reassigned cases', () => {
    const adminActor: UserProfile = {
      id: 'usr-admin',
      email: 'admin@nextgenlms.in',
      full_name: 'Operations Admin',
      role: 'admin',
      is_active: true,
      tenant_id: 'default',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const c = store.onboardingCases[0];
    c.assigned_staff_id = 'usr-onb-2';
    c.assigned_staff_name = 'New Owner';
    c.activities = [
      {
        id: 'act-1',
        case_id: c.id,
        activity_key: 'batch_assignment',
        title: 'Batch Assignment',
        status: 'completed',
        completed_by: 'usr-onb-1',
        completed_by_name: 'Original Completer',
        completed_at: new Date().toISOString(),
        last_updated_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
    ];

    const data = getEnterpriseDashboardData(adminActor);
    const original = data.employeePerformance.find((e) => e.staffId === 'usr-onb-1');
    const newOwner = data.employeePerformance.find((e) => e.staffId === 'usr-onb-2');
    expect(original?.completed).toBeGreaterThanOrEqual(1);
    expect(original?.assignedStudents).toBe(0);
    expect(newOwner?.assignedStudents).toBeGreaterThanOrEqual(1);
    expect(newOwner?.completed).toBe(0);
  });
});
