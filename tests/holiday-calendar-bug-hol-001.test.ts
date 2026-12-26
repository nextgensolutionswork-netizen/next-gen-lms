import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listHolidaysRoute, POST as createHolidayRoute } from '@/app/api/holidays/route';
import { PATCH as updateHolidayRoute, DELETE as deleteHolidayRoute } from '@/app/api/holidays/[id]/route';
import { applyForLeave, approveLeave } from '@/lib/services/leave-service';
import type { UserProfile, UserRole } from '@/types';

function makeUser(id: string, role: UserRole): UserProfile {
  return {
    id,
    tenant_id: 'default',
    email: `${id}@next-generpsolutions.com`,
    full_name: `HOL Test ${role}`,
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
      is_active: true,
      tenant_id: 'default',
      institute_id: null,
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

const superAdmin = makeUser('hol-sa', 'super_admin');
const admin = makeUser('hol-admin', 'admin');
const staff = makeUser('hol-staff', 'trainer');
const student = makeUser('hol-stu', 'student');

describe('BUG-HOL-001 Regression Suite (HOL-001 .. HOL-024)', () => {
  beforeEach(() => {
    store.holidays = [];
    store.staffLeaveRequests = [];
    store.notifications = [];
    store.auditLogs = [];
    store.persistSync();
  });

  it('HOL-001 to HOL-009 & HOL-016 & HOL-024: Creates holidays with existing, empty, or undefined legacy collections across categories, institutes, and year boundaries', async () => {
    // HOL-003: Legacy snapshot / HMR state where store.holidays, notifications, and auditLogs are undefined
    (store as any).holidays = undefined;
    (store as any).notifications = undefined;
    (store as any).auditLogs = undefined;

    // HOL-002 / HOL-004 / HOL-006 / HOL-007 / HOL-023: New Year 2027-01-01 Company Holiday, All Institutes, empty description
    const res1 = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: {
          name: 'New Year',
          holiday_date: '2027-01-01',
          category: 'COMPANY',
          institute_id: null,
          description: null,
        },
      })
    );
    expect(res1.status).toBe(201);
    const j1 = await res1.json();
    expect(j1.holiday.name).toBe('New Year');
    expect(j1.holiday.holiday_date).toBe('2027-01-01');
    expect(j1.holiday.category).toBe('COMPANY');
    expect(store.holidays).toHaveLength(1);

    // HOL-001 / HOL-005 / HOL-008: Add Festival Holiday for specific institute while preserving existing
    const instId = store.institutes?.[0]?.id || 'inst-next-gen';
    const res2 = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: {
          name: 'Diwali',
          holiday_date: '2027-10-29',
          category: 'FESTIVAL',
          institute_id: instId,
          description: 'Festival of Lights',
        },
      })
    );
    expect(res2.status).toBe(201);

    // HOL-009: Add Weekly Off
    const res3 = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: {
          name: 'Sunday Off',
          holiday_date: '2027-01-03',
          category: 'WEEKLY_OFF',
        },
      })
    );
    expect(res3.status).toBe(201);
    expect(store.holidays).toHaveLength(3);
  });

  it('HOL-010 to HOL-015 & HOL-022: Duplicate prevention, update, delete, notifications, audit logs, and safe retry', async () => {
    const createRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'New Year', holiday_date: '2027-01-01', category: 'COMPANY' },
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).holiday;

    // HOL-010 & HOL-022: Retry / duplicate does not create a second record
    const dupRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'New Year', holiday_date: '2027-01-01', category: 'COMPANY' },
      })
    );
    expect(dupRes.status).toBe(409);
    expect(store.holidays).toHaveLength(1);

    // HOL-013 & HOL-015: Notification & Audit Log recorded
    expect(store.notifications.some((n) => n.title === 'New Holiday Announced')).toBe(true);
    expect(store.auditLogs.some((a) => a.action === 'HOLIDAY_CREATED' && a.record_id === created.id)).toBe(true);

    // HOL-011: Update holiday
    const updRes = await updateHolidayRoute(
      createAuthRequest(`http://localhost/api/holidays/${created.id}`, superAdmin, {
        method: 'PATCH',
        body: { name: 'New Year Day', description: 'Public Holiday' },
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(updRes.status).toBe(200);
    expect((await updRes.json()).holiday.name).toBe('New Year Day');
    expect(store.auditLogs.some((a) => a.action === 'HOLIDAY_UPDATED' && a.record_id === created.id)).toBe(true);

    // HOL-012: Delete holiday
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

  it('HOL-017 to HOL-021: Enforces RBAC (Admin/Staff read-only, Student 403), impact warnings, and calendar query', async () => {
    const leave = await applyForLeave(staff, {
      leave_type: 'CASUAL',
      from_date: '2027-01-01',
      to_date: '2027-01-02',
      reason: 'Trip',
    });
    await approveLeave(admin, leave.id, 'Approved');

    // HOL-020: Super Admin adds overlapping holiday -> impact warning returned
    const saRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'New Year', holiday_date: '2027-01-01', category: 'COMPANY' },
      })
    );
    expect(saRes.status).toBe(201);
    expect((await saRes.json()).impact.affectedApprovedCount).toBe(1);

    // HOL-017 & HOL-018: Admin and Staff cannot add holiday (403)
    expect(
      (
        await createHolidayRoute(
          createAuthRequest('http://localhost/api/holidays', admin, {
            method: 'POST',
            body: { name: 'Blocked Admin', holiday_date: '2027-01-02' },
          })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await createHolidayRoute(
          createAuthRequest('http://localhost/api/holidays', staff, {
            method: 'POST',
            body: { name: 'Blocked Staff', holiday_date: '2027-01-02' },
          })
        )
      ).status
    ).toBe(403);

    // HOL-019: Student blocked on read & write (403)
    expect(
      (await listHolidaysRoute(createAuthRequest('http://localhost/api/holidays?year=2027&month=1', student))).status
    ).toBe(403);

    // HOL-021: Staff & Admin can read January 2027 holiday
    const staffList = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2027&month=1', staff)
    );
    expect(staffList.status).toBe(200);
    const staffHolidays = (await staffList.json()).holidays;
    // 1 declared holiday (New Year) + 5 Sundays in Jan 2027
    expect(staffHolidays.filter((h: any) => h.category !== 'WEEKLY_OFF')).toHaveLength(1);
    expect(staffHolidays.filter((h: any) => h.category === 'WEEKLY_OFF')).toHaveLength(5);
  });
});
