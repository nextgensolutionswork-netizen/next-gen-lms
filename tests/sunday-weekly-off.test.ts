import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listHolidaysRoute, POST as createHolidayRoute } from '@/app/api/holidays/route';
import { DELETE as deleteHolidayRoute } from '@/app/api/holidays/[id]/route';
import { POST as applyLeaveRoute } from '@/app/api/staff/leaves/route';
import { calculateLeaveDuration } from '@/lib/services/leave-service';
import type { UserProfile, UserRole } from '@/types';

function makeUser(id: string, role: UserRole): UserProfile {
  return {
    id,
    tenant_id: 'default',
    email: `${id}@next-generpsolutions.com`,
    full_name: `WeeklyOff ${role}`,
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

const superAdmin = makeUser('swo-sa', 'super_admin');
const staff = makeUser('swo-staff', 'trainer');
const student = makeUser('swo-stu', 'student');

describe('Automatic Sunday Weekly Off (15 Mandatory Cases + Jan 2027 Verification)', () => {
  beforeEach(() => {
    store.holidays = [];
    store.staffLeaveRequests = [];
    store.notifications = [];
    store.auditLogs = [];
  });

  it('1, 8, 9, 10, 14. Displays all 5 Sundays of January 2027 as Weekly Off dynamically without DB inserts and blocks students', async () => {
    const res = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2027&month=1', staff)
    );
    expect(res.status).toBe(200);
    const holidays = (await res.json()).holidays;
    const sundayDates = holidays
      .filter((h: any) => h.category === 'WEEKLY_OFF')
      .map((h: any) => h.holiday_date);

    expect(sundayDates).toEqual([
      '2027-01-03',
      '2027-01-10',
      '2027-01-17',
      '2027-01-24',
      '2027-01-31',
    ]);
    expect(store.holidays).toHaveLength(0); // Zero Sunday rows inserted into DB

    // Leap year Feb 2024 check (2024-02-04, 11, 18, 25)
    const leapRes = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2024&month=2', staff)
    );
    const leapSundays = (await leapRes.json()).holidays
      .filter((h: any) => h.category === 'WEEKLY_OFF')
      .map((h: any) => h.holiday_date);
    expect(leapSundays).toEqual(['2024-02-04', '2024-02-11', '2024-02-18', '2024-02-25']);

    // Student blocked (403)
    const stuRes = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2027&month=1', student)
    );
    expect(stuRes.status).toBe(403);
  });

  it('2-7, 12. Excludes Sundays from leave duration, keeps Saturdays as working days, rejects Sunday-only/half-day Sunday leaves, and avoids double-counting', async () => {
    // 2. Saturday (2027-01-02) remains a working day
    const satDur = calculateLeaveDuration({
      tenantId: 'default',
      fromDate: '2027-01-02',
      toDate: '2027-01-02',
      isHalfDay: false,
    });
    expect(satDur.totalDays).toBe(1);

    // 3. Sunday-only leave rejected
    const sunOnly = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staff, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2027-01-03',
          to_date: '2027-01-03',
          reason: 'Sunday test',
        },
      })
    );
    expect(sunOnly.status).toBe(400);

    // 4. Half-day Sunday leave rejected
    const halfSun = await applyLeaveRoute(
      createAuthRequest('http://localhost/api/staff/leaves', staff, {
        method: 'POST',
        body: {
          leave_type: 'CASUAL',
          from_date: '2027-01-03',
          to_date: '2027-01-03',
          is_half_day: true,
          half_day_session: 'FIRST_HALF',
          reason: 'Half Sunday test',
        },
      })
    );
    expect(halfSun.status).toBe(400);

    // 5. Saturday (Jan 2) to Monday (Jan 4) = 2 working days (excludes Jan 3 Sunday)
    const satToMon = calculateLeaveDuration({
      tenantId: 'default',
      fromDate: '2027-01-02',
      toDate: '2027-01-04',
      isHalfDay: false,
    });
    expect(satToMon.totalDays).toBe(2);

    // 6. Monday (Jan 4) to Sunday (Jan 10) = 6 working days (Mon..Sat)
    const monToSun = calculateLeaveDuration({
      tenantId: 'default',
      fromDate: '2027-01-04',
      toDate: '2027-01-10',
      isHalfDay: false,
    });
    expect(monToSun.totalDays).toBe(6);

    // 7. Declared holiday falling on Sunday (2027-01-10) is excluded only once & no duplicate calendar event
    await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'Sunday Festival', holiday_date: '2027-01-10', category: 'FESTIVAL' },
      })
    );
    const overlapDur = calculateLeaveDuration({
      tenantId: 'default',
      fromDate: '2027-01-09',
      toDate: '2027-01-11',
      isHalfDay: false,
    });
    expect(overlapDur.totalDays).toBe(2); // Sat Jan 9 + Mon Jan 11

    const calRes = await listHolidaysRoute(
      createAuthRequest('http://localhost/api/holidays?year=2027&month=1', staff)
    );
    const jan10Events = (await calRes.json()).holidays.filter(
      (h: any) => h.holiday_date === '2027-01-10'
    );
    expect(jan10Events).toHaveLength(1);
    expect(jan10Events[0].name).toBe('Sunday Festival');
  });

  it('11, 13, 15. Automatic Sunday Weekly Off cannot be deleted via API while declared holidays work normally', async () => {
    const delWeekly = await deleteHolidayRoute(
      createAuthRequest('http://localhost/api/holidays/weekly-off-2027-01-03', superAdmin, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: 'weekly-off-2027-01-03' }) }
    );
    expect(delWeekly.status).toBe(400);

    // Declared holiday still creates and deletes cleanly
    const cRes = await createHolidayRoute(
      createAuthRequest('http://localhost/api/holidays', superAdmin, {
        method: 'POST',
        body: { name: 'New Year', holiday_date: '2027-01-01', category: 'COMPANY' },
      })
    );
    expect(cRes.status).toBe(201);
    const cId = (await cRes.json()).holiday.id;

    const dRes = await deleteHolidayRoute(
      createAuthRequest(`http://localhost/api/holidays/${cId}`, superAdmin, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: cId }) }
    );
    expect(dRes.status).toBe(200);
  });
});
