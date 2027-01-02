import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash, randomUUID } from 'crypto';
import { rm } from 'fs/promises';
import path from 'path';
import os from 'os';
import { POST as photoPost, GET as photoGet } from '@/app/api/students/photo/route';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { Admission, Student, UserProfile } from '@/types';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const photoRoot =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), 'data', 'student-photos')
    : path.resolve(process.cwd(), 'data', 'student-photos');

function makeCookie(user: UserProfile): string {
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
      jti: `mst027-${user.id}-${randomUUID().slice(0, 8)}`,
    })
  );
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
}

function makeUploadRequest(
  user?: UserProfile,
  file?: File,
  extraFields?: Record<string, string>
): NextRequest {
  const form = new FormData();
  if (file) form.append('file', file);
  if (extraFields) {
    for (const [k, v] of Object.entries(extraFields)) {
      form.append(k, v);
    }
  }
  const headers: Record<string, string> = {};
  if (user) headers.cookie = makeCookie(user);
  return new NextRequest('http://localhost:3000/api/students/photo', {
    method: 'POST',
    headers,
    body: form,
  });
}

function makeGetRequest(objectPath: string, user?: UserProfile): NextRequest {
  const headers: Record<string, string> = {};
  if (user) headers.cookie = makeCookie(user);
  return new NextRequest(
    `http://localhost:3000/api/students/photo?path=${encodeURIComponent(objectPath)}`,
    { method: 'GET', headers }
  );
}

describe('MST-027 — Student Photo Ownership & Tenant Isolation (STU-003)', () => {
  const now = new Date().toISOString();
  const createdFiles: string[] = [];
  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedAdmissions: Admission[];
  let savedAuditLogs: any[];

  const adminA: UserProfile = {
    id: 'mst027-admin-a',
    email: 'admin-a@mst027.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const superAdminB: UserProfile = {
    id: 'mst027-super-b',
    email: 'super-b@mst027.local',
    full_name: 'Super B',
    role: 'super_admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedCounsellorA: UserProfile = {
    id: 'mst027-counsellor-assigned',
    email: 'c-assigned@mst027.local',
    full_name: 'Assigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedCounsellorA: UserProfile = {
    id: 'mst027-counsellor-unassigned',
    email: 'c-unassigned@mst027.local',
    full_name: 'Unassigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedTrainerA: UserProfile = {
    id: 'mst027-trainer-assigned',
    email: 't-assigned@mst027.local',
    full_name: 'Assigned Trainer',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['mst027-course-a'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedTrainerA: UserProfile = {
    id: 'mst027-trainer-unassigned',
    email: 't-unassigned@mst027.local',
    full_name: 'Unassigned Trainer',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['other-course'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentAUser: UserProfile = {
    id: 'mst027-stu-user-a',
    email: 'stu-a@mst027.local',
    full_name: 'Student A',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentBUser: UserProfile = {
    id: 'mst027-stu-user-b',
    email: 'stu-b@mst027.local',
    full_name: 'Student B',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentA: Student = {
    id: 'mst027-stu-a',
    tenant_id: 'tenant-alpha',
    user_id: studentAUser.id,
    email: studentAUser.email,
    full_name: 'Student A',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst027-course-a',
    admission_id: 'mst027-adm-a',
    created_at: now,
    updated_at: now,
  } as Student;

  const studentB: Student = {
    id: 'mst027-stu-b',
    tenant_id: 'tenant-alpha',
    user_id: studentBUser.id,
    email: studentBUser.email,
    full_name: 'Student B',
    counsellor_id: unassignedCounsellorA.id,
    course_id: 'other-course',
    created_at: now,
    updated_at: now,
  } as Student;

  const admissionA: Admission = {
    id: 'mst027-adm-a',
    tenant_id: 'tenant-alpha',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst027-course-a',
  } as Admission;

  beforeEach(() => {
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedAdmissions = [...store.admissions];
    savedAuditLogs = [...store.auditLogs];

    store.users = [
      adminA,
      superAdminB,
      assignedCounsellorA,
      unassignedCounsellorA,
      assignedTrainerA,
      unassignedTrainerA,
      studentAUser,
      studentBUser,
    ];
    store.students = [{ ...studentA }, { ...studentB }];
    store.admissions = [{ ...admissionA }];
    store.auditLogs = [];
  });

  afterEach(async () => {
    for (const relPath of createdFiles.splice(0, createdFiles.length)) {
      await rm(path.join(photoRoot, relPath), { force: true }).catch(() => {});
    }
    store.users = savedUsers;
    store.students = savedStudents;
    store.admissions = savedAdmissions;
    store.auditLogs = savedAuditLogs;
  });

  it('rejects unauthenticated GET and POST with 401', async () => {
    const file = new File([Buffer.from('pngdata')], 'avatar.png', { type: 'image/png' });
    expect((await photoPost(makeUploadRequest(undefined, file))).status).toBe(401);
    const fakePath = `${hash('tenant-alpha')}/${randomUUID()}.png`;
    expect((await photoGet(makeGetRequest(fakePath))).status).toBe(401);
  });

  it('rejects invalid paths, traversal attempts, and cross-tenant super_admin reads', async () => {
    expect((await photoGet(makeGetRequest('../secret.png', adminA))).status).toBe(400);
    const alphaPath = `${hash('tenant-alpha')}/${randomUUID()}.png`;
    expect((await photoGet(makeGetRequest(alphaPath, superAdminB))).status).toBe(403);
  });

  it('rejects unauthorized upload for another student_id and allows own student upload', async () => {
    const file = new File([Buffer.from('pngbytes')], 'pic.png', { type: 'image/png' });
    const denied = await photoPost(
      makeUploadRequest(studentBUser, file, { student_id: studentA.id })
    );
    expect(denied.status).toBe(403);

    const deniedCounsellor = await photoPost(
      makeUploadRequest(unassignedCounsellorA, file, { student_id: studentA.id })
    );
    expect(deniedCounsellor.status).toBe(403);

    const ok = await photoPost(
      makeUploadRequest(studentAUser, file, { student_id: studentA.id })
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');
    const body = await ok.json();
    expect(body.success).toBe(true);
    createdFiles.push(body.path);
  });

  it('enforces student ownership and staff assignment scope on GET for linked student photos', async () => {
    const file = new File([Buffer.from('pngbytes')], 'student-a.png', { type: 'image/png' });
    const uploadRes = await photoPost(
      makeUploadRequest(assignedCounsellorA, file, { student_id: studentA.id })
    );
    expect(uploadRes.status).toBe(200);
    const { path: objPath, url } = await uploadRes.json();
    createdFiles.push(objPath);

    // Link photo to student A
    store.students[0].photo_url = url;

    // Allowed: student A, assigned counsellor, assigned trainer, same-tenant admin
    for (const actor of [studentAUser, assignedCounsellorA, assignedTrainerA, adminA]) {
      const res = await photoGet(makeGetRequest(objPath, actor));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }

    // Denied: other student B, unassigned counsellor, unassigned trainer, cross-tenant super_admin
    for (const actor of [studentBUser, unassignedCounsellorA, unassignedTrainerA, superAdminB]) {
      const res = await photoGet(makeGetRequest(objPath, actor));
      expect(res.status).toBe(403);
    }
  });

  it('restricts unlinked draft photos to the original uploader or same-tenant admin', async () => {
    const file = new File([Buffer.from('draftpng')], 'draft.png', { type: 'image/png' });
    const uploadRes = await photoPost(makeUploadRequest(assignedCounsellorA, file));
    expect(uploadRes.status).toBe(200);
    const { path: objPath } = await uploadRes.json();
    createdFiles.push(objPath);

    expect((await photoGet(makeGetRequest(objPath, assignedCounsellorA))).status).toBe(200);
    expect((await photoGet(makeGetRequest(objPath, adminA))).status).toBe(200);
    expect((await photoGet(makeGetRequest(objPath, unassignedCounsellorA))).status).toBe(403);
    expect((await photoGet(makeGetRequest(objPath, studentAUser))).status).toBe(403);
    expect((await photoGet(makeGetRequest(objPath, unassignedTrainerA))).status).toBe(403);
  });

  it('returns 404 without leaking filesystem paths when photo does not exist locally', async () => {
    const missingPath = `${hash('tenant-alpha')}/${randomUUID()}.png`;
    const res = await photoGet(makeGetRequest(missingPath, adminA));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe('Student photo not found.');
    expect(JSON.stringify(body)).not.toContain('ENOENT');
  });
});
