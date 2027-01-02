import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  POST as syncPost,
  GET as syncGet,
} from '@/app/api/attendance/sync-meeting/route';
import * as meetingService from '@/lib/services/meeting-attendance-service';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { ClassSession, UserProfile } from '@/types';

function makeCookie(user: UserProfile) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      role: user.role,
      tenant_id: user.tenant_id,
      is_active: user.is_active,
      iat: nowSec,
      exp: nowSec + 3600,
      jti: `mst022-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
    })
  );
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
}

describe('MST-022 — Attendance Sync Route Authorization', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedSessions: ClassSession[];

  const adminA: UserProfile = {
    id: 'mst022-admin-a',
    email: 'admin-a@mst022.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const adminB: UserProfile = {
    id: 'mst022-admin-b',
    email: 'admin-b@mst022.local',
    full_name: 'Admin B',
    role: 'admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const trainerAssigned: UserProfile = {
    id: 'mst022-trainer-assigned',
    email: 'trainer-a@mst022.local',
    full_name: 'Trainer Assigned',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['mst022-course-a'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const trainerUnassigned: UserProfile = {
    id: 'mst022-trainer-unassigned',
    email: 'trainer-u@mst022.local',
    full_name: 'Trainer Unassigned',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: [],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentA: UserProfile = {
    id: 'mst022-student-a',
    email: 'stu-a@mst022.local',
    full_name: 'Student A',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const accountantA: UserProfile = {
    id: 'mst022-acc-a',
    email: 'acc-a@mst022.local',
    full_name: 'Accountant A',
    role: 'accountant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const inactiveAdmin: UserProfile = {
    ...adminA,
    id: 'mst022-inactive-admin',
    email: 'inactive@mst022.local',
    is_active: false,
  };

  const sessionA = {
    id: 'mst022-session-a',
    tenant_id: 'tenant-alpha',
    course_id: 'mst022-course-a',
    meeting_id: 'mtg-alpha-001',
    title: 'Alpha Session',
  } as unknown as ClassSession;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    savedSessions = [...store.classSessions];
    store.users = [adminA, adminB, trainerAssigned, trainerUnassigned, studentA, accountantA, inactiveAdmin];
    store.classSessions = [sessionA];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.classSessions = savedSessions;
  });

  it('rejects unauthenticated POST and GET with 401 and zero service calls', async () => {
    const syncSpy = vi.spyOn(meetingService, 'syncMeetingAttendance');
    const logsSpy = vi.spyOn(meetingService, 'getMeetingLogs');

    const postRes = await syncPost(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meetingId: 'mtg-alpha-001', provider: 'Zoom' }),
      })
    );
    expect(postRes.status).toBe(401);

    const getRes = await syncGet(new NextRequest('http://localhost:3000/api/attendance/sync-meeting'));
    expect(getRes.status).toBe(401);

    expect(syncSpy).not.toHaveBeenCalled();
    expect(logsSpy).not.toHaveBeenCalled();
  });

  it('rejects inactive users and unauthorized roles on POST and GET', async () => {
    const inactiveRes = await syncPost(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: makeCookie(inactiveAdmin) },
        body: JSON.stringify({ meetingId: 'mtg-alpha-001', provider: 'Zoom' }),
      })
    );
    expect([401, 403]).toContain(inactiveRes.status);

    for (const actor of [studentA, accountantA]) {
      const p = await syncPost(
        new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: makeCookie(actor) },
          body: JSON.stringify({ meetingId: 'mtg-alpha-001', provider: 'Zoom' }),
        })
      );
      expect(p.status).toBe(403);

      const g = await syncGet(
        new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
          headers: { cookie: makeCookie(actor) },
        })
      );
      expect(g.status).toBe(403);
    }
  });

  it('blocks cross-tenant admin and unassigned trainer on POST and isolates GET logs', async () => {
    const syncSpy = vi.spyOn(meetingService, 'syncMeetingAttendance').mockResolvedValue({} as any);
    vi.spyOn(meetingService, 'getMeetingLogs').mockResolvedValue([
      { id: 'l1', session_id: sessionA.id, meeting_id: sessionA.meeting_id } as any,
    ]);

    const foreignPost = await syncPost(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: makeCookie(adminB) },
        body: JSON.stringify({ meetingId: sessionA.meeting_id, sessionId: sessionA.id, provider: 'Zoom' }),
      })
    );
    expect(foreignPost.status).toBe(403);

    const unassignedPost = await syncPost(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: makeCookie(trainerUnassigned) },
        body: JSON.stringify({ meetingId: sessionA.meeting_id, sessionId: sessionA.id, provider: 'Zoom' }),
      })
    );
    expect(unassignedPost.status).toBe(403);
    expect(syncSpy).not.toHaveBeenCalled();

    const foreignLogs = await syncGet(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        headers: { cookie: makeCookie(adminB) },
      })
    );
    expect(foreignLogs.status).toBe(200);
    expect((await foreignLogs.json()).count).toBe(0);

    const unassignedLogs = await syncGet(
      new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
        headers: { cookie: makeCookie(trainerUnassigned) },
      })
    );
    expect(unassignedLogs.status).toBe(200);
    expect((await unassignedLogs.json()).count).toBe(0);
  });

  it('allows authorized admin and assigned trainer on POST and GET', async () => {
    vi.spyOn(meetingService, 'syncMeetingAttendance').mockResolvedValue({ synced_records_count: 1 } as any);
    vi.spyOn(meetingService, 'getMeetingLogs').mockResolvedValue([
      { id: 'l1', session_id: sessionA.id, meeting_id: sessionA.meeting_id } as any,
    ]);

    for (const actor of [adminA, trainerAssigned]) {
      const p = await syncPost(
        new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie: makeCookie(actor) },
          body: JSON.stringify({ meetingId: sessionA.meeting_id, sessionId: sessionA.id, provider: 'Google Meet' }),
        })
      );
      expect(p.status).toBe(200);

      const g = await syncGet(
        new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
          headers: { cookie: makeCookie(actor) },
        })
      );
      expect(g.status).toBe(200);
      expect((await g.json()).count).toBe(1);
    }
  });

  it('rejects malformed payloads with 400', async () => {
    const cookie = makeCookie(adminA);
    const badBodies = [
      { meetingId: '', provider: 'Zoom' },
      { meetingId: 'mtg-1', provider: 'InvalidProvider' },
      { meetingId: 'mtg-1', provider: 'Zoom', totalDurationMinutes: -5 },
      { meetingId: 'mtg-1', provider: 'Zoom', participants: 'not-an-array' },
      ['array-body'],
    ];
    for (const body of badBodies) {
      const res = await syncPost(
        new NextRequest('http://localhost:3000/api/attendance/sync-meeting', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', cookie },
          body: JSON.stringify(body),
        })
      );
      expect(res.status).toBe(400);
    }
  });
});
