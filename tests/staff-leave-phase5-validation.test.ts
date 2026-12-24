import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import {
  applyForLeave,
  approveLeave,
  cancelOwnLeave,
  getLeaveReports,
  getLeaveSummary,
  listTeamLeaves,
  rejectLeave,
} from '@/lib/services/leave-service';
import { createHoliday, deleteHoliday, updateHoliday } from '@/lib/services/holiday-service';
import { GET as summaryRoute } from '@/app/api/admin/leaves/summary/route';
import { buildCsvString } from '@/lib/utils/timesheet-utils';
import type { StaffLeaveRequest, UserProfile, UserRole } from '@/types';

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
    full_name: `Phase5 ${role} (${id})`,
    role,
    is_active: options?.is_active ?? true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function createAuthRequest(url: string, user: UserProfile): NextRequest {
  const urlObj = new URL(url);
  const headers = new Headers();
  headers.set('origin', urlObj.origin);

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

  const req = new NextRequest(url, { method: 'GET', headers });
  req.cookies.set(AUTH_COOKIE_NAME, cookiePayload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

const superAdmin = makeUser('p5-super', 'super_admin');
const admin = makeUser('p5-admin', 'admin', { institute_id: 'inst-next-gen' });
const staffA = makeUser('p5-staff-a', 'trainer', { institute_id: 'inst-next-gen' });
const staffB = makeUser('p5-staff-b', 'consultant', { institute_id: 'inst-tecopad' });
const student = makeUser('p5-student', 'student');

describe('Phase 5 — Notifications, Leave Reports, KPI Reconciliation & Performance', () => {
  beforeEach(() => {
    store.staffLeaveRequests = [];
    store.holidays = [];
    store.notifications = [];
    store.auditLogs = [];
    store.users = [superAdmin, admin, staffA, staffB, student];
  });

  it('validates all 7 notification events, exact titles/messages, student exclusion, and zero confidential leakage', async () => {
    // 1. Leave submitted -> New Leave Application (to Admin & Super Admin, never Student)
    const l1 = await applyForLeave(staffA, {
      leave_type: 'SICK',
      from_date: '2026-06-10',
      to_date: '2026-06-11',
      reason: 'CONFIDENTIAL_MEDICAL_DIAGNOSIS',
    });
    const submitNotifs = store.notifications.filter((n) => n.title === 'New Leave Application');
    expect(submitNotifs.length).toBeGreaterThanOrEqual(2);
    expect(submitNotifs.some((n) => n.user_id === student.id)).toBe(false);
    expect(submitNotifs[0].message).not.toContain('CONFIDENTIAL_MEDICAL_DIAGNOSIS');

    // 2. Leave approved -> Leave Approved
    await approveLeave(admin, l1.id, 'Approved');
    const appNotif = store.notifications.find(
      (n) => n.user_id === staffA.id && n.title === 'Leave Approved'
    );
    expect(appNotif).toBeDefined();
    expect(appNotif?.message).toContain(admin.full_name);

    // 3. Leave rejected -> Leave Application Rejected (no confidential remarks leaked)
    const l2 = await applyForLeave(staffA, {
      leave_type: 'CASUAL',
      from_date: '2026-06-15',
      to_date: '2026-06-15',
      is_half_day: true,
      half_day_session: 'FIRST_HALF',
      reason: 'CONFIDENTIAL_PERSONAL',
    });
    await rejectLeave(admin, l2.id, 'SENSITIVE_REJECTION_NOTE');
    const rejNotif = store.notifications.find(
      (n) => n.user_id === staffA.id && n.title === 'Leave Application Rejected'
    );
    expect(rejNotif).toBeDefined();
    expect(rejNotif?.message).not.toContain('SENSITIVE_REJECTION_NOTE');

    // 4. Pending leave cancelled -> Leave Application Cancelled
    const l3 = await applyForLeave(staffA, {
      leave_type: 'EARNED',
      from_date: '2026-06-20',
      to_date: '2026-06-20',
      reason: 'Cancelled trip',
    });
    await cancelOwnLeave(staffA, l3.id, 'No longer needed');
    expect(store.notifications.some((n) => n.title === 'Leave Application Cancelled')).toBe(true);

    // 5-7. Holiday Added / Updated / Removed (never sent to students)
    const hol = await createHoliday(superAdmin, {
      name: 'Founder Day',
      holiday_date: '2026-06-25',
    });
    expect(store.notifications.some((n) => n.title === 'New Holiday Announced')).toBe(true);
    await updateHoliday(superAdmin, hol.id, { name: 'Founder Day Updated' });
    expect(store.notifications.some((n) => n.title === 'Holiday Calendar Updated')).toBe(true);
    await deleteHoliday(superAdmin, hol.id);
    expect(
      store.notifications.some(
        (n) =>
          n.title === 'Holiday Calendar Updated' &&
          n.message.includes('has been removed from the Holiday Calendar')
      )
    ).toBe(true);
    expect(store.notifications.some((n) => n.user_id === student.id)).toBe(false);
  });

  it('reconciles KPIs, redacts confidential fields in reports, and protects CSV exports from formula injection', async () => {
    const l1 = await applyForLeave(staffA, {
      leave_type: 'CASUAL',
      from_date: '2026-05-12',
      to_date: '2026-05-12',
      is_half_day: true,
      half_day_session: 'FIRST_HALF',
      reason: '=HYPERLINK("http://evil.com","SECRET")',
    });
    await approveLeave(superAdmin, l1.id, 'OK');

    const l2 = await applyForLeave(staffB, {
      leave_type: 'SICK',
      from_date: '2026-05-11',
      to_date: '2026-05-12',
      reason: 'CONFIDENTIAL_SICK_NOTE',
    });
    await rejectLeave(superAdmin, l2.id, 'Busy week');

    const sum = await getLeaveSummary(superAdmin);
    expect(sum.approvedCount).toBe(1);
    expect(sum.rejectedCount).toBe(1);
    expect(sum.totalApprovedDays).toBe(0.5); // Half-day counted as 0.5, rejected excluded

    const repRes = await summaryRoute(
      createAuthRequest('http://localhost/api/admin/leaves/summary?reports=true&year=2026&month=5', superAdmin)
    );
    expect(repRes.status).toBe(200);
    const repJson = await repRes.json();
    expect(repJson.summary.totalApprovedDays).toBe(0.5);
    expect(repJson.rows).toHaveLength(2);
    expect(repJson.rows[0].reason).toBeUndefined();
    expect(repJson.rows[0].review_remarks).toBeUndefined();
    expect(repJson.employeeSummary.length).toBe(2);
    expect(repJson.monthlySummary[0].month).toBe('2026-05');

    // CSV formula injection protection
    const csv = buildCsvString(['Employee', 'FormulaTest'], [['=cmd|calc', '+1+1']]);
    expect(csv).not.toMatch(/^=cmd/m);
  });

  it('benchmarks report & pagination performance across 100, 1,000, and 10,000 synthetic leave records', async () => {
    const sizes = [100, 1000, 10000];
    const timings: Array<{ size: number; listMs: number; reportMs: number }> = [];

    for (const size of sizes) {
      const batch: StaffLeaveRequest[] = [];
      for (let i = 0; i < size; i++) {
        batch.push({
          id: `bench-${size}-${i}`,
          tenant_id: 'default',
          institute_id: i % 2 === 0 ? 'inst-next-gen' : 'inst-tecopad',
          employee_id: `emp-${i % 50}`,
          employee_name: `Employee ${i % 50}`,
          employee_role: i % 3 === 0 ? 'trainer' : 'consultant',
          leave_type: i % 2 === 0 ? 'CASUAL' : 'SICK',
          from_date: '2026-04-01',
          to_date: '2026-04-01',
          is_half_day: i % 5 === 0,
          half_day_session: i % 5 === 0 ? 'FIRST_HALF' : null,
          total_days: i % 5 === 0 ? 0.5 : 1,
          reason: 'Benchmark synthetic entry',
          status: i % 4 === 0 ? 'PENDING' : i % 4 === 1 ? 'APPROVED' : i % 4 === 2 ? 'REJECTED' : 'CANCELLED',
          reviewed_by: superAdmin.id,
          reviewed_by_name: superAdmin.full_name,
          reviewed_at: '2026-04-01T10:00:00Z',
          review_remarks: null,
          cancelled_at: null,
          cancellation_reason: null,
          created_at: '2026-04-01T08:00:00Z',
          updated_at: '2026-04-01T10:00:00Z',
        });
      }
      store.staffLeaveRequests = batch;

      const t0 = performance.now();
      const page1 = await listTeamLeaves(superAdmin, { page: 1, pageSize: 25 });
      const listMs = performance.now() - t0;
      expect(page1.leaves).toHaveLength(25);
      expect(page1.pagination.totalItems).toBe(size);

      const t1 = performance.now();
      const rep = await getLeaveReports(superAdmin, { year: 2026 });
      const reportMs = performance.now() - t1;
      expect(rep.summary.totalRequests).toBe(size);

      timings.push({ size, listMs: Number(listMs.toFixed(2)), reportMs: Number(reportMs.toFixed(2)) });
    }

    console.log('[Phase 5 Benchmark]', JSON.stringify(timings));
    expect(timings[2].reportMs).toBeLessThan(2000);
  });
});
