import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listOwnLeavesRoute, POST as applyLeaveRoute } from '@/app/api/staff/leaves/route';
import { GET as getLeaveByIdRoute } from '@/app/api/staff/leaves/[id]/route';
import { PATCH as cancelLeaveRoute } from '@/app/api/staff/leaves/[id]/cancel/route';
import { GET as leaveCalendarRoute } from '@/app/api/staff/leaves/calendar/route';
import { GET as listTeamLeavesRoute } from '@/app/api/admin/leaves/route';
import { POST as approveLeaveRoute } from '@/app/api/admin/leaves/[id]/approve/route';
import { POST as rejectLeaveRoute } from '@/app/api/admin/leaves/[id]/reject/route';
import { GET as leaveSummaryRoute } from '@/app/api/admin/leaves/summary/route';
import type { UserProfile, UserRole } from '@/types';

function makeUser(
  id: string,
  role: UserRole,
  options?: { tenant_id?: string; institute_id?: string; is_active?: boolean }
): UserProfile {
  return {
    id,
    tenant_id: options?.tenant_id || 'default',
    institute_id: options?.institute_id ?? undefined,
    email: `${id}@next-generpsolutions.com`,
    full_name: `Test ${role} (${id})`,
    role,
    is_active: options?.is_active ?? true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function createAuthRequest(
  url: string,
  user: UserProfile | null,
  options?: { method?: string; body?: any }
): NextRequest {
  const method = options?.method || 'GET';
  const urlObj = new URL(url);
  const headers = new Headers();
  headers.set('origin', urlObj.origin);
  if (options?.body) headers.set('Content-Type', 'application/json');

  if (!user) {
    return new NextRequest(url, {
      method,
      headers,
      body: options?.body ? JSON.stringify(options.body) : undefined,
    });
  }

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

const staffTrainer = makeUser('lv-trainer-1', 'trainer');
const staffConsultant = makeUser('lv-consultant-1', 'consultant', { institute_id: 'inst-next-gen' });
const adminUser = makeUser('lv-admin-1', 'admin');
const adminInstB = makeUser('lv-admin-instB', 'admin', { institute_id: 'inst-tecopad' });
const superAdminUser = makeUser('lv-super-1', 'super_admin');
const studentUser = makeUser('lv-student-1', 'student');
const tenant2Admin = makeUser('lv-admin-t2', 'admin', { tenant_id: 'tenant-2' });

describe('Phase 2 — Staff Leave Management Backend', () => {
  beforeEach(() => {
    store.staffLeaveRequests = [];
    store.holidays = [];
    store.notifications = [];
    store.auditLogs = [];
  });

  it('1-5 & 20. Staff applies, Admin/Super Admin approve or reject (remarks mandatory), and audit logs are recorded', async () => {
    // 1. Staff applies for leave
    const applyRes = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-07-10',
          to_date: '2026-07-12',
          reason: 'Family function',
        },
      })
    );
    expect(applyRes.status).toBe(201);
    const leave1 = (await applyRes.json()).leave;
    expect(leave1.status).toBe('PENDING');
    expect(leave1.total_days).toBe(2); // Excludes Sunday 2026-07-12
    expect(store.auditLogs.some((a) => a.action === 'LEAVE_APPLIED' && a.record_id === leave1.id)).toBe(true);

    // 2. Admin approves leave
    const appRes = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave1.id}/approve`, adminUser, {
        method: 'POST',
        body: { remarks: 'Approved' },
      }),
      { params: Promise.resolve({ id: leave1.id }) }
    );
    expect(appRes.status).toBe(200);
    expect((await appRes.json()).leave.status).toBe('APPROVED');
    expect(store.auditLogs.some((a) => a.action === 'LEAVE_APPROVED' && a.record_id === leave1.id)).toBe(true);

    // 3. Super Admin approves another leave
    const apply2 = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffConsultant, {
        method: 'POST',
        body: {
          leave_type: 'SICK',
          from_date: '2026-07-15',
          to_date: '2026-07-15',
          reason: 'Medical checkup',
        },
      })
    );
    const leave2 = (await apply2.json()).leave;
    const saApp = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave2.id}/approve`, superAdminUser, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave2.id }) }
    );
    expect(saApp.status).toBe(200);

    // 4-5. Admin rejects leave; rejection without remarks is blocked
    const apply3 = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'EARNED',
          from_date: '2026-07-20',
          to_date: '2026-07-21',
          reason: 'Personal travel',
        },
      })
    );
    const leave3 = (await apply3.json()).leave;

    const badReject = await rejectLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave3.id}/reject`, adminUser, {
        method: 'POST',
        body: { remarks: '   ' },
      }),
      { params: Promise.resolve({ id: leave3.id }) }
    );
    expect(badReject.status).toBe(400);

    const okReject = await rejectLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave3.id}/reject`, adminUser, {
        method: 'POST',
        body: { remarks: 'Batch exam scheduled' },
      }),
      { params: Promise.resolve({ id: leave3.id }) }
    );
    expect(okReject.status).toBe(200);
    expect((await okReject.json()).leave.status).toBe('REJECTED');
    expect(store.auditLogs.some((a) => a.action === 'LEAVE_REJECTED' && a.record_id === leave3.id)).toBe(true);

    // Summary & Calendar only reflect APPROVED leaves
    const sumRes = await leaveSummaryRoute(
      createAuthRequest('http://localhost/api/admin/leaves/summary', adminUser)
    );
    expect(sumRes.status).toBe(200);
    const sumJson = await sumRes.json();
    expect(sumJson.summary.approvedCount).toBe(2);
    expect(sumJson.summary.rejectedCount).toBe(1);

    const calRes = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', staffTrainer)
    );
    expect(calRes.status).toBe(200);
    expect((await calRes.json()).entries).toHaveLength(1);

    const adminCalRes = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', adminUser)
    );
    expect(adminCalRes.status).toBe(200);
    expect((await adminCalRes.json()).entries).toHaveLength(2);
  });

  it('6-8. Blocks staff approval attempts, self-approval, and all student API access', async () => {
    const applyRes = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', adminUser, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-09-01',
          to_date: '2026-09-01',
          reason: 'Personal',
        },
      })
    );
    const leave = (await applyRes.json()).leave;

    // 6. Staff approval attempt blocked
    const staffApprove = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, staffTrainer, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(staffApprove.status).toBe(403);

    // 7. Self-approval blocked
    const selfApprove = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, adminUser, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(selfApprove.status).toBe(403);

    // 8. Student API access blocked
    expect(
      (await listOwnLeavesRoute(createAuthRequest('http://localhost/api/staff/leaves', studentUser))).status
    ).toBe(403);
    expect(
      (
        await applyLeaveRoute(
          createAuthRequest('http://localhost/api/staff/leaves', studentUser, {
            method: 'POST',
            body: { leave_type: 'CASUAL', from_date: '2026-09-02', to_date: '2026-09-02', reason: 'Test' },
          })
        )
      ).status
    ).toBe(403);
    expect(
      (await listTeamLeavesRoute(createAuthRequest('http://localhost/api/admin/leaves', studentUser))).status
    ).toBe(403);
  });

  it('9-13. Enforces duplicate/overlap prevention, date validation, holiday exclusion, and half-day calculations', async () => {
    // Seed holiday on 2026-08-15
    store.holidays.push({
      id: 'hol-aug-15',
      tenant_id: 'default',
      institute_id: null,
      institute_name: 'All Institutes',
      name: 'Independence Day',
      holiday_date: '2026-08-15',
      description: null,
      created_by: superAdminUser.id,
      created_by_name: superAdminUser.full_name,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });

    // 11. Invalid date range
    const badDates = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-08-16',
          to_date: '2026-08-14',
          reason: 'Invalid range',
        },
      })
    );
    expect(badDates.status).toBe(400);

    // 12. Holiday exclusion: 2026-08-14 to 2026-08-16 = 2 days (excludes Aug 15)
    const holExcl = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-08-14',
          to_date: '2026-08-16',
          reason: 'Long weekend',
        },
      })
    );
    expect(holExcl.status).toBe(201);
    expect((await holExcl.json()).leave.total_days).toBe(1); // Excludes Aug 15 holiday & Aug 16 Sunday

    // 9. Duplicate blocked
    const dup = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-08-14',
          to_date: '2026-08-16',
          reason: 'Duplicate',
        },
      })
    );
    expect(dup.status).toBe(409);

    // 10. Overlap blocked
    const overlap = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'SICK',
          from_date: '2026-08-16',
          to_date: '2026-08-17',
          reason: 'Overlapping',
        },
      })
    );
    expect(overlap.status).toBe(409);

    // 13. Half-day calculation (0.5) & complementary session support
    const half1 = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-08-20',
          to_date: '2026-08-20',
          is_half_day: true,
          half_day_session: 'FIRST_HALF',
          reason: 'Morning errand',
        },
      })
    );
    expect(half1.status).toBe(201);
    expect((await half1.json()).leave.total_days).toBe(0.5);
  });

  it('14-15. Allows pending cancellation and blocks cancelling approved leave', async () => {
    const r = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-10-05',
          to_date: '2026-10-05',
          reason: 'Plan changed',
        },
      })
    );
    const leave = (await r.json()).leave;

    const cancelOk = await cancelLeaveRoute(
      createAuthRequest(`http://localhost/api/staff/leaves/${leave.id}/cancel`, staffTrainer, {
        method: 'PATCH',
        body: { cancellation_reason: 'No longer needed' },
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(cancelOk.status).toBe(200);
    expect((await cancelOk.json()).leave.status).toBe('CANCELLED');
    expect(store.auditLogs.some((a) => a.action === 'LEAVE_CANCELLED' && a.record_id === leave.id)).toBe(true);

    // Apply and approve, then attempt cancel -> 409
    const r2 = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffTrainer, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-10-06',
          to_date: '2026-10-06',
          reason: 'Confirmed leave',
        },
      })
    );
    const leave2 = (await r2.json()).leave;
    await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave2.id}/approve`, adminUser, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave2.id }) }
    );

    const cancelBlocked = await cancelLeaveRoute(
      createAuthRequest(`http://localhost/api/staff/leaves/${leave2.id}/cancel`, staffTrainer, {
        method: 'PATCH',
      }),
      { params: Promise.resolve({ id: leave2.id }) }
    );
    expect(cancelBlocked.status).toBe(409);
  });

  it('16-19. Enforces cross-tenant isolation, institute isolation, concurrent approval lock, and duplicate notification prevention', async () => {
    const r = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staffConsultant, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2026-11-10',
          to_date: '2026-11-10',
          reason: 'Personal',
        },
      })
    );
    const leave = (await r.json()).leave;

    // 16. Cross-tenant blocked
    const t2Get = await getLeaveByIdRoute(
      createAuthRequest(`http://localhost/api/staff/leaves/${leave.id}`, tenant2Admin),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(t2Get.status).toBe(404);

    // 17. Cross-institute admin blocked
    const crossInstApprove = await approveLeaveRoute(
      createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, adminInstB, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: leave.id }) }
    );
    expect(crossInstApprove.status).toBe(403);

    // 18. Concurrent approvals cannot both succeed
    const [res1, res2] = await Promise.all([
      approveLeaveRoute(
        createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, adminUser, {
          method: 'POST',
        }),
        { params: Promise.resolve({ id: leave.id }) }
      ),
      approveLeaveRoute(
        createAuthRequest(`http://localhost/api/admin/leaves/${leave.id}/approve`, superAdminUser, {
          method: 'POST',
        }),
        { params: Promise.resolve({ id: leave.id }) }
      ),
    ]);
    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // 19. Duplicate notifications prevented (applicant gets 1 approval notification)
    const approvalNotifs = store.notifications.filter(
      (n) => n.user_id === staffConsultant.id && n.action_url === `/staff/leaves?id=${leave.id}`
    );
    expect(approvalNotifs).toHaveLength(1);
  });
});
