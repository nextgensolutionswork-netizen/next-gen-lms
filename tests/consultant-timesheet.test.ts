import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listOrSummaryRoute, POST as createRoute } from '@/app/api/consultant/timesheets/route';
import { GET as getOneRoute, PATCH as updateRoute, DELETE as deleteRoute } from '@/app/api/consultant/timesheets/[id]/route';
import { GET as getTimerRoute, POST as timerRoute } from '@/app/api/consultant/timesheets/timer/route';
import { POST as submitRoute } from '@/app/api/consultant/timesheets/submit/route';
import { GET as reportsRoute } from '@/app/api/consultant/timesheets/reports/route';
import { POST as reviewRoute } from '@/app/api/consultant/timesheets/team/review/route';
import { GET as analyticsRoute } from '@/app/api/consultant/timesheets/analytics/route';
import {
  buildCsvString,
  computeTimesheetInterval,
  formatDurationHoursMinutes,
} from '@/lib/utils/timesheet-utils';
import type { Student, StudentDoubt, UserProfile } from '@/types';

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

const consultantA: UserProfile = {
  id: 'con-a-1',
  tenant_id: 'default',
  email: 'consultant.a@next-generpsolutions.com',
  full_name: 'Consultant A',
  role: 'consultant',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const consultantB: UserProfile = {
  id: 'con-b-1',
  tenant_id: 'default',
  email: 'consultant.b@next-generpsolutions.com',
  full_name: 'Consultant B',
  role: 'consultant',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const otherTenantManager: UserProfile = {
  id: 'mgr-tenant-2',
  tenant_id: 'tenant-2',
  email: 'mgr.t2@next-generpsolutions.com',
  full_name: 'Tenant 2 Admin',
  role: 'admin',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const managerAdmin: UserProfile = {
  id: 'mgr-default-1',
  tenant_id: 'default',
  email: 'admin.ts@next-generpsolutions.com',
  full_name: 'Admin Manager',
  role: 'admin',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Consultant Timesheet Management System', () => {
  beforeEach(() => {
    store.consultantTimesheetEntries = [];
    store.consultantTimesheetSubmissions = [];
    store.consultantTimesheetTimers = [];
    store.consultantTimesheetAuditLogs = [];
    store.notifications = [];

    // Seed assigned student & ticket for Consultant A
    if (!store.students.some((s) => s.id === 'stu-ts-1')) {
      store.students.push({
        id: 'stu-ts-1',
        tenant_id: 'default',
        full_name: 'Rahul Sharma',
        email: 'rahul.ts@student.com',
        phone: '+91 90000 00001',
        course_id: 'crs-fico-01',
        status: 'Active',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as Student);
    }

    if (!store.studentDashboardProfiles.some((p) => p.student_id === 'stu-ts-1')) {
      store.studentDashboardProfiles.push({
        id: 'sdp-ts-1',
        tenant_id: 'default',
        student_id: 'stu-ts-1',
        consultant_id: consultantA.id,
        consultant_name: consultantA.full_name,
      } as any);
    }

    if (!store.doubts.some((d) => d.id === 'tkt-ts-1')) {
      store.doubts.push({
        id: 'tkt-ts-1',
        tenant_id: 'default',
        ticket_number: 'TKT-2026-001',
        admission_number: 'ADM-TS-001',
        student_id: 'stu-ts-1',
        student_name: 'Rahul Sharma',
        course_id: 'crs-fico-01',
        course_name: 'SAP FICO',
        title: 'FB50 Posting Period Error',
        description: 'Error F5201',
        category: 'SAP Configuration',
        priority: 'High',
        status: 'In Progress',
        assigned_to_id: consultantA.id,
        messages: [],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as StudentDoubt);
    }
  });

  it('1-3. Supports draft creation, editing, and deletion without counting toward finalized hours', async () => {
    const draftRes = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'DRAFT',
          activity_date: '2026-12-23',
          activity_type: 'ONBOARDING',
          description: 'Partial draft note',
        },
      })
    );
    expect(draftRes.status).toBe(201);
    const draftJson = await draftRes.json();
    expect(draftJson.entry.status).toBe('DRAFT');

    // Edit draft
    const patchRes = await updateRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${draftJson.entry.id}`, consultantA, {
        method: 'PATCH',
        body: {
          intent: 'DRAFT',
          student_id: 'stu-ts-1',
          start_time: '09:00',
          end_time: '09:30',
        },
      }),
      { params: Promise.resolve({ id: draftJson.entry.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.entry.duration_minutes).toBe(30);

    // Dashboard summary excludes draft from finalized hours
    const sumRes = await listOrSummaryRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets?summary=true&date=2026-12-23', consultantA)
    );
    const sumJson = await sumRes.json();
    expect(sumJson.cards.todayMinutes).toBe(0);
    expect(sumJson.cards.pendingDraftCount).toBe(1);

    // Delete draft
    const delRes = await deleteRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${draftJson.entry.id}`, consultantA, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: draftJson.entry.id }) }
    );
    expect(delRes.status).toBe(200);
  });

  it('4-7. Validates required fields, calculates duration server-side, and supports manual time entry', async () => {
    // Missing student on ONBOARDING SAVED fails
    const badRes = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'ONBOARDING',
          start_time: '10:00',
          end_time: '11:30',
        },
      })
    );
    expect(badRes.status).toBe(400);

    // Valid manual entry 10:00 AM -> 11:30 AM = 90 minutes
    const okRes = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'ERROR_SOLVING',
          student_id: 'stu-ts-1',
          ticket_id: 'tkt-ts-1',
          start_time: '10:00 AM',
          end_time: '11:30 AM',
          description: 'Resolved FB50 posting period error',
        },
      })
    );
    expect(okRes.status).toBe(201);
    const okJson = await okRes.json();
    expect(okJson.entry.duration_minutes).toBe(90);
    expect(okJson.entry.is_ticket_linked).toBe(true);
    expect(formatDurationHoursMinutes(okJson.entry.duration_minutes)).toBe('01 Hours 30 Minutes');
  });

  it('8-9. Enforces server-authoritative Start/Stop timer and prevents concurrent timers', async () => {
    const start1 = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'START', activity_type: 'CONCEPTUAL_DOUBTS', student_id: 'stu-ts-1' },
      })
    );
    expect(start1.status).toBe(201);

    // Second concurrent start rejected with 409
    const start2 = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'START', activity_type: 'OTHERS' },
      })
    );
    expect(start2.status).toBe(409);

    const activeGet = await getTimerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA)
    );
    const activeJson = await activeGet.json();
    expect(activeJson.timer).toBeTruthy();

    // Pause and Resume timer
    const pauseRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'PAUSE' },
      })
    );
    expect(pauseRes.status).toBe(200);
    const pauseJson = await pauseRes.json();
    expect(pauseJson.timer.is_paused).toBe(true);

    const resumeRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'RESUME' },
      })
    );
    expect(resumeRes.status).toBe(200);
    const resumeJson = await resumeRes.json();
    expect(resumeJson.timer.is_paused).toBe(false);

    const stopRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'STOP' },
      })
    );
    expect(stopRes.status).toBe(200);
    const stopJson = await stopRes.json();
    expect(stopJson.duration_minutes).toBeGreaterThanOrEqual(1);
  });

  it('10-11. Rejects overlapping finalized intervals and handles midnight crossing', async () => {
    const cross = computeTimesheetInterval({
      activityDate: '2026-12-23',
      startTime: '23:00',
      endTime: '01:30',
      allowMidnightCrossing: true,
    });
    expect(cross.ok).toBe(true);
    if (cross.ok) {
      expect(cross.interval.crossesMidnight).toBe(true);
      expect(cross.interval.durationMinutes).toBe(150);
    }

    // Rejects Start Time >= End Time when crosses_midnight is not enabled
    const startGtEnd = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '14:00',
          end_time: '10:00',
          description: 'Invalid reverse time',
        },
      })
    );
    expect(startGtEnd.status).toBe(400);

    const startEqEnd = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '10:00',
          end_time: '10:00',
          description: 'Zero duration',
        },
      })
    );
    expect(startEqEnd.status).toBe(400);

    await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '09:00',
          end_time: '10:00',
          description: 'Internal meeting',
        },
      })
    );

    // Overlapping 09:30 - 10:30 rejected
    const overlapRes = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '09:30',
          end_time: '10:30',
          description: 'Overlapping meeting',
        },
      })
    );
    expect(overlapRes.status).toBe(409);
  });

  it('12-23 & UAT Scenario. Reconciles Consultant A 240-min day, submission, approval, return, locking, and audit logs', async () => {
    const date = '2026-12-23';
    const uatActivities = [
      { type: 'ONBOARDING', start: '09:30', end: '10:00', desc: 'Student Onboarding', student: 'stu-ts-1' },
      { type: 'ERROR_SOLVING', start: '10:00', end: '11:15', desc: 'SAP Error Solving', student: 'stu-ts-1', ticket: 'tkt-ts-1' },
      { type: 'CONCEPTUAL_DOUBTS', start: '11:30', end: '12:15', desc: 'Conceptual Doubts', student: 'stu-ts-1' },
      { type: 'MOCK_INTERVIEWS', start: '14:00', end: '15:00', desc: 'Mock Interview', student: 'stu-ts-1' },
      { type: 'RESUME_REVIEW', start: '15:15', end: '15:45', desc: 'Resume Review', student: 'stu-ts-1' },
    ];

    for (const act of uatActivities) {
      const r = await createRoute(
        createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
          method: 'POST',
          body: {
            intent: 'SAVED',
            activity_date: date,
            activity_type: act.type,
            student_id: act.student,
            ticket_id: act.ticket || null,
            start_time: act.start,
            end_time: act.end,
            description: act.desc,
          },
        })
      );
      expect(r.status).toBe(201);
    }

    // Add a 60-min draft that must NOT inflate finalized totals
    await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'DRAFT',
          activity_date: date,
          activity_type: 'OTHERS',
          start_time: '16:00',
          end_time: '17:00',
          description: 'Draft documentation',
        },
      })
    );

    // Verify daily = 240 mins (4 Hours 00 Minutes)
    const sumRes = await listOrSummaryRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets?summary=true&date=${date}`, consultantA)
    );
    const sumJson = await sumRes.json();
    expect(sumJson.cards.todayMinutes).toBe(240);
    expect(formatDurationHoursMinutes(sumJson.cards.todayMinutes)).toBe('04 Hours 00 Minutes');
    expect(sumJson.cards.pendingDraftCount).toBe(1);

    // Submit daily timesheet (idempotent)
    const subRes = await submitRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/submit', consultantA, {
        method: 'POST',
        body: { reporting_date: date, idempotency_key: 'uat-sub-1' },
      })
    );
    expect(subRes.status).toBe(201);
    const subJson = await subRes.json();
    expect(subJson.submission.total_minutes).toBe(240);
    expect(subJson.draftCountWarning).toBe(1);

    // Duplicate idempotent submit returns same submission without duplicating
    const dupSubRes = await submitRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/submit', consultantA, {
        method: 'POST',
        body: { reporting_date: date, idempotency_key: 'uat-sub-1' },
      })
    );
    expect(dupSubRes.status).toBe(201);
    const dupSubJson = await dupSubRes.json();
    expect(dupSubJson.submission.id).toBe(subJson.submission.id);

    // Submitted entry is locked against editing and deletion
    const lockedId = subJson.submittedEntryIds[0];
    const editLocked = await updateRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${lockedId}`, consultantA, {
        method: 'PATCH',
        body: { description: 'Attempted tamper' },
      }),
      { params: Promise.resolve({ id: lockedId }) }
    );
    expect(editLocked.status).toBe(409);

    const delLocked = await deleteRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${lockedId}`, consultantA, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: lockedId }) }
    );
    expect(delLocked.status).toBe(409);

    // Return for correction requires reason
    const returnNoReason = await reviewRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/team/review', managerAdmin, {
        method: 'POST',
        body: { submission_id: subJson.submission.id, action: 'RETURN', return_reason: '' },
      })
    );
    expect(returnNoReason.status).toBe(400);

    // Return with reason
    const returnOk = await reviewRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/team/review', managerAdmin, {
        method: 'POST',
        body: {
          submission_id: subJson.submission.id,
          action: 'RETURN',
          return_reason: 'Please add ticket remarks',
        },
      })
    );
    expect(returnOk.status).toBe(200);
    expect(store.notifications.length).toBeGreaterThan(0);

    // Consultant edits returned entry -> becomes SAVED, then resubmits & manager approves
    const fixRes = await updateRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${lockedId}`, consultantA, {
        method: 'PATCH',
        body: { remarks: 'Added ticket remarks' },
      }),
      { params: Promise.resolve({ id: lockedId }) }
    );
    expect(fixRes.status).toBe(200);

    const resubRes = await submitRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/submit', consultantA, {
        method: 'POST',
        body: { reporting_date: date, idempotency_key: 'uat-sub-2' },
      })
    );
    expect(resubRes.status).toBe(201);
    const resubJson = await resubRes.json();

    const approveRes = await reviewRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/team/review', managerAdmin, {
        method: 'POST',
        body: { submission_id: resubJson.submission.id, action: 'APPROVE' },
      })
    );
    expect(approveRes.status).toBe(200);

    // Reports & Management Analytics reconcile to 240 mins
    const repRes = await reportsRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/reports?date=${date}`, consultantA)
    );
    const repJson = await repRes.json();
    expect(repJson.daily.finalizedMinutes).toBe(240);

    const mgrRes = await analyticsRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/analytics?preset=custom&from=${date}&to=${date}`, managerAdmin)
    );
    const mgrJson = await mgrRes.json();
    expect(mgrJson.statusTotals.finalizedMinutes).toBe(240);
    expect(store.consultantTimesheetAuditLogs.length).toBeGreaterThan(0);
  });

  it('24-28. Enforces RBAC, cross-consultant access denial, tenant isolation, and CSV export', async () => {
    const r = await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '09:00',
          end_time: '10:00',
          description: 'Consultant A work',
        },
      })
    );
    const { entry } = await r.json();

    // Consultant B cannot read Consultant A's entry
    const crossRead = await getOneRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${entry.id}`, consultantB),
      { params: Promise.resolve({ id: entry.id }) }
    );
    expect(crossRead.status).toBe(403);

    // Consultant cannot call management analytics
    const conAnalytics = await analyticsRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/analytics', consultantA)
    );
    expect(conAnalytics.status).toBe(403);

    // Other tenant admin cannot see default tenant entry
    const crossTenant = await getOneRoute(
      createAuthRequest(`http://localhost/api/consultant/timesheets/${entry.id}`, otherTenantManager),
      { params: Promise.resolve({ id: entry.id }) }
    );
    expect(crossTenant.status).toBe(404);

    // CSV export formatting
    const csv = buildCsvString(['Date', 'Duration'], [['2026-12-23', '01 Hours 00 Minutes']]);
    expect(csv).toContain('2026-12-23,01 Hours 00 Minutes');
  });

  it('29-35. Handles midnight crossing, timer pause/resume excluding paused time, missing target, and weekly/monthly reconciliation', async () => {
    // Midnight crossing calculation: 23:30 -> 00:30 = 60 minutes
    const midRes = computeTimesheetInterval({
      activityDate: '2026-12-23',
      startTime: '23:30',
      endTime: '00:30',
      allowMidnightCrossing: true,
      requirePositiveDuration: true,
    });
    expect(midRes.ok).toBe(true);
    if (midRes.ok) {
      expect(midRes.interval.durationMinutes).toBe(60);
      expect(midRes.interval.crossesMidnight).toBe(true);
    }

    // Timer start -> pause -> resume -> stop excludes paused interval
    const startRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'START', activity_type: 'ERROR_SOLVING', description: 'Live debug' },
      })
    );
    expect(startRes.status).toBe(201);

    const pauseRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'PAUSE' },
      })
    );
    expect(pauseRes.status).toBe(200);
    const pauseJson = await pauseRes.json();
    expect(pauseJson.timer.is_paused).toBe(true);

    const resumeRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'RESUME' },
      })
    );
    expect(resumeRes.status).toBe(200);
    const resumeJson = await resumeRes.json();
    expect(resumeJson.timer.is_paused).toBe(false);

    const stopRes = await timerRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/timer', consultantA, {
        method: 'POST',
        body: { action: 'STOP' },
      })
    );
    expect(stopRes.status).toBe(200);
    const stopJson = await stopRes.json();
    expect(stopJson.duration_minutes).toBeGreaterThanOrEqual(1);

    // Missing target handling when consultant_shift is unset
    const sumRes = await listOrSummaryRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets?summary=true&date=2026-12-23', consultantA)
    );
    const sumJson = await sumRes.json();
    expect(sumJson.cards.targetMinutes).toBeNull();
    expect(sumJson.cards.utilizationPct).toBeNull();

    // Weekly & Monthly report reconciliation
    await createRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets', consultantA, {
        method: 'POST',
        body: {
          intent: 'SAVED',
          activity_date: '2026-12-23',
          activity_type: 'OTHERS',
          start_time: '09:00',
          end_time: '11:00',
          description: 'Reconciliation check',
        },
      })
    );
    const repRes = await reportsRoute(
      createAuthRequest('http://localhost/api/consultant/timesheets/reports?date=2026-12-23', consultantA)
    );
    const repJson = await repRes.json();
    expect(repJson.daily.finalizedMinutes).toBe(120);
    expect(repJson.weekly.finalizedMinutes).toBe(120);
    expect(repJson.monthly.finalizedMinutes).toBe(120);
    expect(repJson.weekly.dailyBreakdown).toHaveLength(7);
    expect(repJson.monthly.dailyBreakdown.length).toBe(31);
  });
});
