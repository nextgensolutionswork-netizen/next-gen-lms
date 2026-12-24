import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listOwnLeavesRoute, POST as applyLeaveRoute } from '@/app/api/staff/leaves/route';
import { PATCH as cancelLeaveRoute } from '@/app/api/staff/leaves/[id]/cancel/route';
import { GET as leaveCalendarRoute } from '@/app/api/staff/leaves/calendar/route';
import { GET as listTeamLeavesRoute } from '@/app/api/admin/leaves/route';
import { POST as approveLeaveRoute } from '@/app/api/admin/leaves/[id]/approve/route';
import { POST as rejectLeaveRoute } from '@/app/api/admin/leaves/[id]/reject/route';
import { GET as summaryRoute } from '@/app/api/admin/leaves/summary/route';
import { GET as listHolidaysRoute, POST as createHolidayRoute } from '@/app/api/holidays/route';
import { buildCsvString } from '@/lib/utils/timesheet-utils';
import type { UserProfile, UserRole } from '@/types';

function makeUser(id: string, role: UserRole, instituteId?: string): UserProfile {
  return {
    id,
    tenant_id: 'default',
    institute_id: instituteId,
    email: `${id}@next-generpsolutions.com`,
    full_name: `UAT ${role}`,
    role,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function createAuthRequest(
  url: string,
  user: UserProfile,
  options?: { method?: string; body?: any }
): NextRequest {
  const method = options?.method || 'GET';
  const urlObj = new URL(url);
  const headers = new Headers();
  headers.set('origin', urlObj.origin);
  if (options?.body) headers.set('Content-Type', 'application/json');

  const existing = store.users.find((u) => u.id === user.id);
  if (!existing) store.users.push(user);
  else Object.assign(existing, user);

  const cookiePayload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      is_active: user.is_active !== false,
      tenant_id: user.tenant_id || 'default',
      institute_id: user.institute_id ?? null,
    })
  );
  const sig = generateAuthCookieSignatureSync(cookiePayload);
  headers.set('cookie', `${AUTH_COOKIE_NAME}=${cookiePayload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`);

  const req = new NextRequest(url, {
    method,
    headers,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
  req.cookies.set(AUTH_COOKIE_NAME, cookiePayload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

const ALL_STAFF_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'counsellor',
  'accountant',
  'trainer',
  'placement_coordinator',
  'support',
  'onboarding_team',
  'consultant',
];

const NON_APPROVER_STAFF: UserRole[] = [
  'counsellor',
  'accountant',
  'trainer',
  'placement_coordinator',
  'support',
  'onboarding_team',
  'consultant',
];

describe('Phase 6 — Complete Role-wise UAT & CSV Export Regression', () => {
  beforeEach(() => {
    store.staffLeaveRequests = [];
    store.holidays = [];
    store.notifications = [];
    store.auditLogs = [];
  });

  it('verifies every eligible staff role can apply, view own, cancel pending, view holidays, and non-approvers are blocked from admin routes', async () => {
    const sa = makeUser('uat-sa', 'super_admin');
    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', sa, {
        method: 'POST',
        body: { name: 'UAT Holiday', holiday_date: '2026-03-10', category: 'COMPANY' },
      })
    );

    for (let i = 0; i < ALL_STAFF_ROLES.length; i++) {
      const r = ALL_STAFF_ROLES[i];
      const u = makeUser(`uat-${r}`, r);

      // Apply leave on Monday..Saturday (skip Sundays)
      const dayNum = 16 + i; // 2026-03-16 (Mon) .. 2026-03-24 (Tue), skipping Mar 22 (Sun)
      const adjDay = dayNum >= 22 ? dayNum + 1 : dayNum;
      const day = String(adjDay).padStart(2, '0');
      const applyRes = await applyLeaveRoute(
        createAuthRequest('http://localhost/api/staff/leaves', u, {
          method: 'POST',
          body: {
            leave_type: 'CASUAL',
            from_date: `2026-03-${day}`,
            to_date: `2026-03-${day}`,
            reason: `UAT for ${r}`,
          },
        })
      );
      expect(applyRes.status).toBe(201);
      const leave = (await applyRes.json()).leave;

      // View own leaves & holidays
      expect((await listOwnLeavesRoute(createAuthRequest('http://localhost/api/staff/leaves', u))).status).toBe(200);
      expect((await listHolidaysRoute(createAuthRequest('http://localhost/api/holidays', u))).status).toBe(200);
      expect((await leaveCalendarRoute(createAuthRequest('http://localhost/api/staff/leaves/calendar', u))).status).toBe(200);

      // Non-approver staff cannot access team approvals, reports, or modify holidays
      if (NON_APPROVER_STAFF.includes(r)) {
        expect((await listTeamLeavesRoute(createAuthRequest('http://localhost/api/admin/leaves', u))).status).toBe(403);
        expect((await summaryRoute(createAuthRequest('http://localhost/api/admin/leaves/summary', u))).status).toBe(403);
        expect(
          (
            await createHolidayRoute(
              createAuthRequest('http://localhost/api/holidays', u, {
                method: 'POST',
                body: { name: 'Blocked', holiday_date: '2026-03-25' },
              })
            )
          ).status
        ).toBe(403);
      }

      // Cancel own pending
      const cancelRes = await cancelLeaveRoute(
        createAuthRequest(`http://localhost/api/staff/leaves/${leave.id}/cancel`, u, {
          method: 'PATCH',
        }),
        { params: Promise.resolve({ id: leave.id }) }
      );
      expect(cancelRes.status).toBe(200);
    }
  });

  it('validates complete E2E workflow: Consultant apply -> Admin approve -> Calendar & Reports -> Super Admin duplicate approve blocked', async () => {
    const consultant = makeUser('uat-e2e-con', 'consultant');
    const admin = makeUser('uat-e2e-adm', 'admin');
    const superAdmin = makeUser('uat-e2e-sa', 'super_admin');

    const applyRes = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', consultant, {
        method: 'POST',
        body: {
          leave_type: 'EARNED',
          from_date: '2026-09-14',
          to_date: '2026-09-15',
          reason: 'E2E UAT',
        },
      })
    );
    expect(applyRes.status).toBe(201);
    const leave = (await applyRes.json()).leave;
    expect(leave.status).toBe('PENDING');

    const appRes = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, admin, {
        method: 'POST',
        body: { remarks: 'Approved in UAT' },
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(appRes.status).toBe(200);

    // Calendar & Reports reflect APPROVED leave
    const calRes = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', consultant)
    );
    expect((await calRes.json()).entries).toHaveLength(1);

    const repRes = await summaryRoute(
      createAuthRequest('http://localhost/api/admin/leaves/summary?reports=true', superAdmin)
    );
    expect((await repRes.json()).summary.totalApprovedDays).toBe(2);

    // Duplicate approval by Super Admin is blocked (409)
    const dupApp = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, superAdmin, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(dupApp.status).toBe(409);

    // Rejection workflow
    const rejAppRes = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', consultant, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-09-21',
          to_date: '2026-09-21',
          reason: 'E2E Reject',
        },
      })
    );
    const rejLeave = (await rejAppRes.json()).leave;
    const rejRes = await rejectLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${rejLeave.id}/reject`, superAdmin, {
        method: 'POST',
        body: { remarks: 'Training scheduled' },
      }),
      { params: Promise.resolve({ id: rejLeave.id }) }
    );
    expect(rejRes.status).toBe(200);
    expect((await rejRes.json()).leave.status).toBe('REJECTED');
  });

  it('preserves numeric values, negative numbers, leading zeros, multiline text, and neutralizes formula injection in buildCsvString', () => {
    const csv = buildCsvString(
      ['Numeric', 'Negative', 'LeadingZero', 'Multiline', 'Formula'],
      [[42, -15.5, '00123', 'Line 1\nLine 2', '=SUM(A1:A2)']]
    );
    expect(csv).toContain('42,-15.5,00123,"Line 1\nLine 2",\'=SUM(A1:A2)');
  });
});
