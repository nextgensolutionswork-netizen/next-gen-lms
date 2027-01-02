import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  GET as convGet,
  POST as convPost,
} from '@/app/api/students/[id]/conversations/route';
import {
  GET as followUpGet,
  POST as followUpPost,
} from '@/app/api/students/[id]/follow-ups/route';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { Admission, Student, UserProfile } from '@/types';

function makeRequest(
  url: string,
  method: 'GET' | 'POST',
  user?: UserProfile,
  body?: unknown
): NextRequest {
  const headers: Record<string, string> = {};
  if (user) {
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
        jti: `mst026-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
      })
    );
    headers.cookie = `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
  }
  const init: any = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new NextRequest(url, init);
}

describe('MST-026 — Student Conversations & Follow-Ups Scope (STU-001, STU-002)', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedAdmissions: Admission[];
  let savedAuditLogs: any[];

  const adminA: UserProfile = {
    id: 'mst026-admin-a',
    email: 'admin-a@mst026.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const adminB: UserProfile = {
    id: 'mst026-admin-b',
    email: 'admin-b@mst026.local',
    full_name: 'Admin B',
    role: 'admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const superAdminB: UserProfile = {
    id: 'mst026-super-b',
    email: 'super-b@mst026.local',
    full_name: 'Super B',
    role: 'super_admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedCounsellorA: UserProfile = {
    id: 'mst026-counsellor-assigned',
    email: 'c-assigned@mst026.local',
    full_name: 'Assigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedCounsellorA: UserProfile = {
    id: 'mst026-counsellor-unassigned',
    email: 'c-unassigned@mst026.local',
    full_name: 'Unassigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedTrainerA: UserProfile = {
    id: 'mst026-trainer-assigned',
    email: 't-assigned@mst026.local',
    full_name: 'Assigned Trainer',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['mst026-course-a'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedTrainerA: UserProfile = {
    id: 'mst026-trainer-unassigned',
    email: 't-unassigned@mst026.local',
    full_name: 'Unassigned Trainer',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['other-course'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentAUser: UserProfile = {
    id: 'mst026-student-user-a',
    email: 'shared-collision@mst026.local',
    full_name: 'Student A',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentImpostor: UserProfile = {
    id: 'mst026-student-impostor',
    email: 'shared-collision@mst026.local',
    full_name: 'Impostor',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const inactiveAdminA: UserProfile = {
    ...adminA,
    id: 'mst026-admin-inactive',
    email: 'inactive@mst026.local',
    is_active: false,
  };

  const studentA: Student = {
    id: 'mst026-stu-a',
    tenant_id: 'tenant-alpha',
    user_id: studentAUser.id,
    email: studentAUser.email,
    full_name: 'Student A',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst026-course-a',
    admission_id: 'mst026-adm-a',
    created_at: now,
    updated_at: now,
  } as Student;

  const admissionA: Admission = {
    id: 'mst026-adm-a',
    tenant_id: 'tenant-alpha',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst026-course-a',
  } as Admission;

  beforeEach(() => {
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedAdmissions = [...store.admissions];
    savedAuditLogs = [...store.auditLogs];

    store.users = [
      adminA,
      adminB,
      superAdminB,
      assignedCounsellorA,
      unassignedCounsellorA,
      assignedTrainerA,
      unassignedTrainerA,
      studentAUser,
      studentImpostor,
      inactiveAdminA,
    ];
    store.students = [studentA];
    store.admissions = [admissionA];
    store.auditLogs = [
      {
        id: 'conv-alpha-1',
        user_id: assignedCounsellorA.id,
        user_name: 'Assigned Counsellor',
        user_role: 'counsellor',
        action: 'CONVERSATION_MESSAGE_ADDED',
        module: 'STUDENT_CONVERSATION',
        record_id: studentA.id,
        new_value: { id: 'conv-alpha-1', tenant_id: 'tenant-alpha', message: 'Alpha msg' },
        created_at: now,
      },
      {
        id: 'conv-beta-spoof',
        user_id: adminB.id,
        user_name: 'Admin B',
        user_role: 'admin',
        action: 'CONVERSATION_MESSAGE_ADDED',
        module: 'STUDENT_CONVERSATION',
        record_id: studentA.id,
        new_value: { id: 'conv-beta-spoof', tenant_id: 'tenant-beta', message: 'Beta leak' },
        created_at: now,
      },
      {
        id: 'fu-alpha-1',
        user_id: assignedCounsellorA.id,
        user_name: 'Assigned Counsellor',
        user_role: 'counsellor',
        action: 'FOLLOW_UP_NOTE_ADDED',
        module: 'STUDENT_FOLLOW_UP',
        record_id: studentA.id,
        new_value: { id: 'fu-alpha-1', tenant_id: 'tenant-alpha', channel: 'Call', note: 'Alpha note' },
        created_at: now,
      },
      {
        id: 'fu-beta-spoof',
        user_id: adminB.id,
        user_name: 'Admin B',
        user_role: 'admin',
        action: 'FOLLOW_UP_NOTE_ADDED',
        module: 'STUDENT_FOLLOW_UP',
        record_id: studentA.id,
        new_value: { id: 'fu-beta-spoof', tenant_id: 'tenant-beta', channel: 'Call', note: 'Beta leak' },
        created_at: now,
      },
    ];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
    store.admissions = savedAdmissions;
    store.auditLogs = savedAuditLogs;
  });

  it('rejects unauthenticated GET and POST requests with 401', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET'), p)).status).toBe(401);
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', undefined, { message: 'hi' }), p)).status).toBe(401);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET'), p)).status).toBe(401);
    expect((await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', undefined, { note: 'hi' }), p)).status).toBe(401);
  });

  it('rejects inactive accounts on both routes', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect([401, 403]).toContain((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', inactiveAdminA), p)).status);
    expect([401, 403]).toContain((await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', inactiveAdminA, { note: 'hi' }), p)).status);
  });

  it('denies cross-tenant admin and cross-tenant super_admin on GET and POST', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    for (const actor of [adminB, superAdminB]) {
      expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', actor), p)).status).toBe(403);
      expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', actor, { message: 'x' }), p)).status).toBe(403);
      expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', actor), p)).status).toBe(403);
      expect((await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', actor, { note: 'x' }), p)).status).toBe(403);
    }
    expect(store.auditLogs.length).toBe(4);
  });

  it('denies unassigned same-tenant counsellor and allows assigned counsellor', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', unassignedCounsellorA), p)).status).toBe(403);
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', unassignedCounsellorA, { message: 'nope' }), p)).status).toBe(403);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', unassignedCounsellorA), p)).status).toBe(403);
    expect((await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', unassignedCounsellorA, { note: 'nope' }), p)).status).toBe(403);

    const gConv = await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', assignedCounsellorA), p);
    expect(gConv.status).toBe(200);
    expect(gConv.headers.get('cache-control')).toContain('no-store');
    const gConvBody = await gConv.json();
    expect(gConvBody.messages).toHaveLength(1);
    expect(gConvBody.messages[0].message).toBe('Alpha msg');

    const pConv = await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', assignedCounsellorA, { message: 'Allowed reply' }), p);
    expect(pConv.status).toBe(200);
    const pConvBody = await pConv.json();
    expect(pConvBody.message.tenant_id).toBe('tenant-alpha');

    const gFu = await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', assignedCounsellorA), p);
    expect(gFu.status).toBe(200);
    const gFuBody = await gFu.json();
    expect(gFuBody.notes).toHaveLength(1);
    expect(gFuBody.notes[0].note).toBe('Alpha note');

    const pFu = await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', assignedCounsellorA, { channel: 'Email', note: 'Follow up ok' }), p);
    expect(pFu.status).toBe(200);
  });

  it('enforces trainer course scope (unassigned denied, assigned allowed)', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', unassignedTrainerA), p)).status).toBe(403);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', unassignedTrainerA), p)).status).toBe(403);
    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', assignedTrainerA), p)).status).toBe(200);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', assignedTrainerA), p)).status).toBe(200);
  });

  it('prevents student email-collision impersonation and allows rightful student', async () => {
    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', studentImpostor), p)).status).toBe(403);
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', studentImpostor, { message: 'spoof' }), p)).status).toBe(403);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', studentImpostor), p)).status).toBe(403);

    expect((await convGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'GET', studentAUser), p)).status).toBe(200);
    expect((await followUpGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'GET', studentAUser), p)).status).toBe(200);
  });

  it('rejects malformed IDs (400), unknown students (404), malformed/array JSON (400), and oversized payloads (400)', async () => {
    expect((await convGet(makeRequest('http://localhost:3000/api/students/bad%2Fid/conversations', 'GET', adminA), { params: Promise.resolve({ id: 'bad/id' }) })).status).toBe(400);
    expect((await followUpGet(makeRequest('http://localhost:3000/api/students/missing-stu/follow-ups', 'GET', adminA), { params: Promise.resolve({ id: 'missing-stu' }) })).status).toBe(404);

    const p = { params: Promise.resolve({ id: studentA.id }) };
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', adminA, '{invalid'), p)).status).toBe(400);
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', adminA, ['arr']), p)).status).toBe(400);
    expect((await convPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/conversations`, 'POST', adminA, { message: 'a'.repeat(5001) }), p)).status).toBe(400);
    expect((await followUpPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/follow-ups`, 'POST', adminA, { note: 'b'.repeat(5001) }), p)).status).toBe(400);
    expect(store.auditLogs.length).toBe(4);
  });
});
