import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { hasPermission } from '@/lib/auth/rbac';
import { GET as listHolidaysRoute, POST as createHolidayRoute } from '@/app/api/holidays/route';
import { PATCH as updateHolidayRoute, DELETE as deleteHolidayRoute } from '@/app/api/holidays/[id]/route';
import { GET as leaveCalendarRoute } from '@/app/api/staff/leaves/calendar/route';
import { applyForLeave, approveLeave } from '@/lib/services/leave-service';
import type { UserProfile, UserRole } from '@/types';

function makeUser(
  id: string,
  role: UserRole,
  options?: { tenant_id?: string; institute_id?: string | null }
): UserProfile {
  return {
    id,
    tenant_id: options?.tenant_id || 'default',
    institute_id: options?.institute_id ?? undefined,
    email: `${id}@next-generpsolutions.com`,
    full_name: `Test ${role} (${id})`,
    role,
    is_active: true,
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

const superAdmin = makeUser('hc-super-1', 'super_admin');
const adminUser = makeUser('hc-admin-1', 'admin');
const studentUser = makeUser('hc-student-1', 'student');
const tenant2SuperAdmin = makeUser('hc-super-t2', 'super_admin', { tenant_id: 'tenant-2' });

const READ_ONLY_STAFF_ROLES: UserRole[] = [
  'admin',
  'counsellor',
  'accountant',
  'trainer',
  'consultant',
  'placement_coordinator',
  'support',
  'onboarding_team',
];

describe('Holiday Calendar Role-Based Permissions', () => {
  beforeEach(() => {
    store.holidays = [];
    store.staffLeaveRequests = [];
    store.notifications = [];
    store.auditLogs = [];
  });

  it('1-5. Super Admin has full CRUD access and all changes are audit logged', async () => {
    expect(hasPermission(superAdmin, 'holidays:read')).toBe(true);
    expect(hasPermission(superAdmin, 'holidays:write')).toBe(true);

    // Create
    const createRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: {
          name: 'Republic Day',
          holiday_date: '2026-01-26',
          description: 'National Holiday',
        },
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).holiday;
    expect(created.name).toBe('Republic Day');
    expect(store.auditLogs.some((a) => a.action === 'HOLIDAY_CREATED' && a.record_id === created.id)).toBe(true);

    // Duplicate prevention
    const dupRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Republic Day', holiday_date: '2026-01-26' },
      })
    );
    expect(dupRes.status).toBe(409);

    // View
    const listRes = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2026&month=1', superAdmin)
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    // 1 declared holiday (Republic Day) + 4 Sundays in Jan 2026
    expect(listJson.holidays.filter((h: any) => h.category !== 'WEEKLY_OFF')).toHaveLength(1);

    // Update
    const patchRes = await updateHolidayRoute(
      createAuthRequest(`http://localhost/api/holidays/${created.id}`, superAdmin, {
        method: 'PATCH',
        body: { description: 'Updated National Holiday' },
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).holiday.description).toBe('Updated National Holiday');
    expect(store.auditLogs.some((a) => a.action === 'HOLIDAY_UPDATED' && a.record_id === created.id)).toBe(true);

    // Delete
    const delRes = await deleteHolidayRoute(
      createAuthRequest(`http://localhost/api/holidays/${created.id}`, superAdmin, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(delRes.status).toBe(200);
    expect(store.holidays).toHaveLength(0);
    expect(store.auditLogs.some((a) => a.action === 'HOLIDAY_DELETED' && a.record_id === created.id)).toBe(true);
  });

  it('6-14. Admin and all other internal staff roles have read-only access and receive 403 on writes', async () => {
    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Independence Day', holiday_date: '2026-08-15' },
      })
    );
    const holidayId = store.holidays[0].id;

    for (const staffRole of READ_ONLY_STAFF_ROLES) {
      const staffUser = makeUser(`hc-${staffRole}`, staffRole);
      expect(hasPermission(staffUser, 'holidays:read')).toBe(true);
      expect(hasPermission(staffUser, 'holidays:write')).toBe(false);

      const getRes = await listHolidaysRoute(
        createAuthRequest('http://localhost/api/holidays?year=2026&month=8', staffUser)
      );
      expect(getRes.status).toBe(200);
      expect((await getRes.json()).holidays.filter((h: any) => h.category !== 'WEEKLY_OFF')).toHaveLength(1);

      const postRes = await createHolidayRoute(
        createAuthRequest('http://localhost/api/holidays', staffUser, {
          method: 'POST',
          body: { name: 'Unauthorized Holiday', holiday_date: '2026-08-16' },
        })
      );
      expect(postRes.status).toBe(403);

      const patchRes = await updateHolidayRoute(
        createAuthRequest(`http://localhost/api/holidays/${holidayId}`, staffUser, {
          method: 'PATCH',
          body: { name: 'Tampered' },
        }),
        { params: Promise.resolve({ id: holidayId }) }
      );
      expect(patchRes.status).toBe(403);

      const delRes = await deleteHolidayRoute(
        createAuthRequest(`http://localhost/api/holidays/${holidayId}`, staffUser, {
          method: 'DELETE',
        }),
        { params: Promise.resolve({ id: holidayId }) }
      );
      expect(delRes.status).toBe(403);
    }

    expect(store.holidays).toHaveLength(1);
    expect(store.holidays[0].name).toBe('Independence Day');
  });

  it('15-19. Students and unauthenticated callers are completely blocked from Holiday Calendar', async () => {
    expect(hasPermission(studentUser, 'holidays:read')).toBe(false);
    expect(hasPermission(studentUser, 'holidays:write')).toBe(false);

    // Unauthenticated -> 401
    const unauthGet = await listHolidaysRoute(createAuthRequest('http://localhost/api/holidays', null));
    expect(unauthGet.status).toBe(401);

    const unauthPost = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', null, {
        method: 'POST',
        body: { name: 'Anon', holiday_date: '2026-05-01' },
      })
    );
    expect(unauthPost.status).toBe(401);

    // Student -> 403 on read and write
    const stuGet = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays', studentUser)
    );
    expect(stuGet.status).toBe(403);

    const stuPost = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', studentUser, {
        method: 'POST',
        body: { name: 'Student Holiday', holiday_date: '2026-05-01' },
      })
    );
    expect(stuPost.status).toBe(403);

    // Sidebar hides Holiday Calendar (inside Leave Management) from students and page blocks students
    const sidebarSrc = fs.readFileSync(path.join(process.cwd(), 'components/layout/sidebar.tsx'), 'utf8');
    expect(sidebarSrc).toContain("!isStudent && (hasPerm ? hasPermission('leaves:read_own') : true)");
    expect(sidebarSrc).toContain('href="/holidays"');
    const pageSrc = fs.readFileSync(path.join(process.cwd(), 'app/(dashboard)/holidays/page.tsx'), 'utf8');
    expect(pageSrc).toContain('if (isStudent)');
    expect(pageSrc).toContain('isSuperAdmin');
  });

  it('20-23. Preserves cross-tenant isolation and institute scoping', async () => {
    const instA = store.institutes?.[0]?.id || 'inst-next-gen';
    const instB = store.institutes?.[1]?.id || 'inst-tecopad';

    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Global Holiday', holiday_date: '2026-10-02' },
      })
    );
    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Inst A Holiday', holiday_date: '2026-10-03', institute_id: instA },
      })
    );
    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Inst B Holiday', holiday_date: '2026-10-04', institute_id: instB },
      })
    );

    // Tenant 2 Super Admin cannot see Tenant 1 holidays or modify them
    const t2List = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2026&month=10', tenant2SuperAdmin)
    );
    expect(t2List.status).toBe(200);
    // Tenant 2 sees 0 declared holidays from Tenant 1 (only Tenant 2's own Sunday Weekly Offs)
    expect((await t2List.json()).holidays.filter((h: any) => h.category !== 'WEEKLY_OFF')).toHaveLength(0);

    const t1HolidayId = store.holidays[0].id;
    const t2Patch = await updateHolidayRoute(
      createAuthRequest(`http://localhost/api/holidays/${t1HolidayId}`, tenant2SuperAdmin, {
        method: 'PATCH',
        body: { name: 'Cross-tenant Tamper' },
      }),
      { params: Promise.resolve({ id: t1HolidayId }) }
    );
    expect(t2Patch.status).toBe(404);

    // Institute-scoped Admin only sees All-Institutes + their own institute
    const scopedAdmin = makeUser('hc-admin-instA', 'admin', { institute_id: instA });
    const scopedRes = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2026&month=10', scopedAdmin)
    );
    expect(scopedRes.status).toBe(200);
    const names = (await scopedRes.json()).holidays.map((h: any) => h.name);
    expect(names).toContain('Global Holiday');
    expect(names).toContain('Inst A Holiday');
    expect(names).not.toContain('Inst B Holiday');
  });

  it('24-27. Protects staff leave privacy on calendar, preserves approved history on holiday change, and dispatches holiday notifications', async () => {
    const trainerA = makeUser('hc-trainer-a', 'trainer');
    const consultantB = makeUser('hc-con-b', 'consultant');

    const leaveA = await applyForLeave(trainerA, {
      leave_type: 'CASUAL',
      from_date: '2026-12-10',
      to_date: '2026-12-11',
      reason: 'Private family reason',
    });
    await approveLeave(adminUser, leaveA.id, 'Approved');

    // Consultant B cannot see Trainer A's approved leave on /api/staff/leaves/calendar
    const conCal = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', consultantB)
    );
    expect(conCal.status).toBe(200);
    expect((await conCal.json()).entries).toHaveLength(0);

    // Trainer A sees own approved leave
    const trCal = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', trainerA)
    );
    expect((await trCal.json()).entries).toHaveLength(1);

    // Admin sees Trainer A's approved leave without confidential reason
    const admCal = await leaveCalendarRoute(
      createAuthRequest('http://localhost/api/staff/leaves/calendar', adminUser)
    );
    const admEntries = (await admCal.json()).entries;
    expect(admEntries).toHaveLength(1);
    expect(admEntries[0].reason).toBeUndefined();

    // Super Admin adds holiday overlapping Dec 10 -> impact warning returned, approved leave history preserved
    const holRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Annual Day', holiday_date: '2026-12-10', category: 'FESTIVAL' },
      })
    );
    expect(holRes.status).toBe(201);
    const holJson = await holRes.json();
    expect(holJson.impact.affectedApprovedCount).toBe(1);
    expect(store.staffLeaveRequests[0].total_days).toBe(2); // Historical approved duration preserved
    expect(store.notifications.some((n) => n.title === 'New Holiday Announced')).toBe(true);
  });
});
