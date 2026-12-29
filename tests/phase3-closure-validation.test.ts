import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import { listTimesheetEntries, submitDailyTimesheet } from '@/lib/services/timesheet-service';
import { canDeliverRealtimeEvent } from '@/lib/services/realtime-service';
import { GET as sseGet } from '@/app/api/realtime/stream/route';
import type { ConsultantTimesheetEntry, UserProfile } from '@/types';

vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: vi.fn(),
}));

import { authenticateApiRequest } from '@/lib/auth/server-session';

const consultant: UserProfile = {
  id: 'cons-p3-1',
  email: 'cons.p3@example.com',
  full_name: 'Phase 3 Consultant',
  role: 'consultant',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const student: UserProfile = {
  id: 'stu-p3-1',
  email: 'stu.p3@example.com',
  full_name: 'Phase 3 Student',
  role: 'student',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function seedDailyEntries(count: number, reportingDate: string) {
  const now = new Date().toISOString();
  const entries: ConsultantTimesheetEntry[] = [];
  for (let i = 0; i < count; i++) {
    entries.push({
      id: `ts-p3-${count}-${i}`,
      tenant_id: 'default',
      institute_id: 'inst-1',
      consultant_user_id: consultant.id,
      consultant_name: consultant.full_name,
      activity_date: reportingDate,
      activity_type: 'STUDENT_SUPPORT' as any,
      sub_activity: 'Ticket Review',
      student_id: null,
      student_name: null,
      course_id: null,
      course_name: null,
      enrollment_id: null,
      ticket_id: null,
      ticket_number: null,
      is_ticket_linked: false,
      mock_interview_id: null,
      onboarding_case_id: null,
      entry_method: 'MANUAL',
      started_at: null,
      ended_at: null,
      start_time_ist: null,
      end_time_ist: null,
      crosses_midnight: false,
      duration_minutes: 5,
      description: `Activity ${i + 1}`,
      work_status: 'Completed',
      remarks: null,
      status: 'SAVED',
      submission_id: null,
      submitted_at: null,
      approved_at: null,
      approved_by: null,
      approved_by_name: null,
      returned_at: null,
      returned_by: null,
      return_reason: null,
      retroactive_reason: null,
      created_at: now,
      updated_at: now,
    });
  }
  store.consultantTimesheetEntries = entries;
  store.consultantTimesheetSubmissions = [];
}

describe('Phase 3 Closure — Timesheet Submission Boundary & SSE Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.consultantTimesheetEntries = [];
    store.consultantTimesheetSubmissions = [];
  });

  it.each([25, 100, 101, 500, 1000])(
    'submitDailyTimesheet submits all %i SAVED entries with exact total minutes (no 100-row truncation)',
    async (count) => {
      const date = '2026-12-20';
      seedDailyEntries(count, date);

      const res = await submitDailyTimesheet(consultant, { reporting_date: date });
      expect(res.submission.total_entries).toBe(count);
      expect(res.submission.total_minutes).toBe(count * 5);
      expect(res.submittedEntryIds).toHaveLength(count);
      expect(store.consultantTimesheetEntries.every((e) => e.status === 'SUBMITTED')).toBe(true);
    }
  );

  it('rejects 1,001 daily activities with explicit 422 error and zero partial submissions', async () => {
    const date = '2026-12-23';
    seedDailyEntries(1001, date);

    await expect(submitDailyTimesheet(consultant, { reporting_date: date })).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining('1000'),
    });
    expect(store.consultantTimesheetSubmissions).toHaveLength(0);
    expect(store.consultantTimesheetEntries.every((e) => e.status === 'SAVED')).toBe(true);
  });

  it('fails closed on SSE events missing or mismatching ownership metadata', () => {
    const mk = (topic: string, payload: Record<string, unknown>) => ({
      id: 'evt-test',
      topic,
      event: 'test',
      payload,
      timestamp: new Date().toISOString(),
    });

    // Missing tenant_id on tenant-scoped topic is blocked for non-super_admin
    expect(canDeliverRealtimeEvent(consultant, 'doubts', mk('doubts', { assigned_to_id: consultant.id }))).toBe(false);
    // Cross-tenant blocked
    expect(
      canDeliverRealtimeEvent(consultant, 'doubts', mk('doubts', { tenant_id: 'other-tenant', assigned_to_id: consultant.id }))
    ).toBe(false);
    // Cross-institute blocked
    expect(
      canDeliverRealtimeEvent(
        consultant,
        'doubts',
        mk('doubts', { tenant_id: 'default', institute_id: 'inst-other', assigned_to_id: consultant.id })
      )
    ).toBe(false);
    // Missing assigned_to_id on consultant doubts blocked
    expect(canDeliverRealtimeEvent(consultant, 'doubts', mk('doubts', { tenant_id: 'default', institute_id: 'inst-1' }))).toBe(
      false
    );
    // Matching consultant/tenant/institute allowed
    expect(
      canDeliverRealtimeEvent(
        consultant,
        'doubts',
        mk('doubts', { tenant_id: 'default', institute_id: 'inst-1', assigned_to_id: consultant.id })
      )
    ).toBe(true);
    // Missing user_id on notifications blocked for non-admin
    expect(canDeliverRealtimeEvent(consultant, 'notifications', mk('notifications', { tenant_id: 'default' }))).toBe(false);
    // Mismatched user_id on notifications blocked
    expect(
      canDeliverRealtimeEvent(consultant, 'notifications', mk('notifications', { tenant_id: 'default', user_id: 'other-user' }))
    ).toBe(false);
    // Matching user_id + tenant_id on notifications allowed
    expect(
      canDeliverRealtimeEvent(consultant, 'notifications', mk('notifications', { tenant_id: 'default', user_id: consultant.id }))
    ).toBe(true);
  });

  it('preserves standard UI pagination cap of 100 in listTimesheetEntries', async () => {
    const date = '2026-12-21';
    seedDailyEntries(150, date);

    const res = await listTimesheetEntries(consultant, {
      consultantUserId: consultant.id,
      date,
      page: 1,
      pageSize: 500,
    });
    expect(res.pagination.pageSize).toBe(100);
    expect(res.entries).toHaveLength(100);
    expect(res.pagination.totalItems).toBe(150);
    expect(res.pagination.totalPages).toBe(2);
  });

  it('excludes other tenants and other institutes during daily submission', async () => {
    const date = '2026-12-22';
    seedDailyEntries(2, date);
    store.consultantTimesheetEntries.push({
      ...store.consultantTimesheetEntries[0],
      id: 'ts-other-tenant',
      tenant_id: 'tenant-other',
    });
    store.consultantTimesheetEntries.push({
      ...store.consultantTimesheetEntries[0],
      id: 'ts-other-inst',
      institute_id: 'inst-other',
    });

    const res = await submitDailyTimesheet(consultant, { reporting_date: date });
    expect(res.submission.total_entries).toBe(2);
    expect(res.submission.total_minutes).toBe(10);
  });

  it('blocks student SSE subscriptions to staff/other-user/wildcard topics', async () => {
    vi.mocked(authenticateApiRequest).mockResolvedValue({ user: student } as any);

    for (const topic of ['*', 'doubts', 'tickets', 'notifications', 'bulk_import', 'student:other-stu', 'user:other-user', 'doubt:d-1']) {
      const req = new NextRequest(`http://localhost/api/realtime/stream?topics=${encodeURIComponent(topic)}`);
      const resp = await sseGet(req);
      expect(resp.status, `topic=${topic} should be forbidden for student`).toBe(403);
    }
  });

  it('blocks non-admin consultant SSE subscriptions to wildcard and another user notification topic', async () => {
    vi.mocked(authenticateApiRequest).mockResolvedValue({ user: consultant } as any);

    for (const topic of ['*', 'bulk_import', 'finance:payments', 'user:someone-else']) {
      const req = new NextRequest(`http://localhost/api/realtime/stream?topics=${encodeURIComponent(topic)}`);
      const resp = await sseGet(req);
      expect(resp.status, `topic=${topic} should be forbidden for consultant`).toBe(403);
    }
  });
});
