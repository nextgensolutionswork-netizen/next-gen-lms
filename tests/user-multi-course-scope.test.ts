import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { POST as usersPostRoute, PATCH as usersPatchRoute } from '@/app/api/users/route';
import { GET as mockInterviewsGetRoute } from '@/app/api/academics/mock-interviews/route';
import {
  canAccessCourse,
  canActorAccessInstitute,
  filterByCourseScope,
  hasPermission,
  isCourseRestrictedRole,
} from '@/lib/auth/rbac';
import {
  canAccessAdmission,
  canAccessStudent,
  resolveAdmissionScope,
  resolveStudentScope,
} from '@/lib/auth/admission-access';
import type { Admission, Student, UserProfile } from '@/types';

function makeAuthHeaders(actor: {
  id: string;
  role: string;
  email?: string;
  institute_id?: string;
  assigned_course_ids?: string[];
  is_active?: boolean;
}) {
  const payload = encodeURIComponent(
    JSON.stringify({
      is_active: true,
      ...actor,
    })
  );
  const sig = generateAuthCookieSignatureSync(payload);
  return {
    cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`,
    'Content-Type': 'application/json',
  };
}

describe('User Management — Multiple Course Scope Assignment', () => {
  const adminHeaders = makeAuthHeaders({
    id: 'usr-admin',
    role: 'admin',
    email: 'admin@nextgenlms.in',
  });

  beforeEach(() => {
    store.hydrateFromDisk();
  });

  describe('User Creation & Edit Course Scope Validation & Persistence', () => {
    it('rejects trainer and consultant creation when assigned_course_ids is empty', async () => {
      for (const role of ['trainer', 'consultant'] as const) {
        const req = new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: `Missing Scope ${role}`,
            email: `missing-${role}-${Date.now()}@example.com`,
            role,
            assigned_course_ids: [],
          }),
        });
        const res = await usersPostRoute(req);
        expect(res.status).toBe(400);
        const data = await res.json();
        expect(data.success).toBe(false);
        expect(data.error).toMatch(/at least one course/i);
      }
    });

    it('creates a trainer with single, multiple, and all courses, and allows admin/accountant without courses', async () => {
      const allCourseIds = store.courses.map((c) => c.id);
      expect(allCourseIds.length).toBeGreaterThanOrEqual(2);

      // Single course
      const singleRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'Single Scope Trainer',
            email: `single-trainer-${Date.now()}@example.com`,
            role: 'trainer',
            assigned_course_ids: [allCourseIds[0]],
          }),
        })
      );
      expect(singleRes.status).toBe(200);
      const singleData = await singleRes.json();
      expect(singleData.user.assigned_course_ids).toEqual([allCourseIds[0]]);

      // Multiple courses (deduplicated)
      const multiSelection = [allCourseIds[0], allCourseIds[1], allCourseIds[0]];
      const multiRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'Multi Scope Consultant',
            email: `multi-consultant-${Date.now()}@example.com`,
            role: 'consultant',
            assigned_course_ids: multiSelection,
          }),
        })
      );
      expect(multiRes.status).toBe(200);
      const multiData = await multiRes.json();
      expect(multiData.user.assigned_course_ids).toEqual([allCourseIds[0], allCourseIds[1]]);

      // All courses
      const allRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'All Courses Trainer',
            email: `all-trainer-${Date.now()}@example.com`,
            role: 'trainer',
            assigned_course_ids: allCourseIds,
          }),
        })
      );
      expect(allRes.status).toBe(200);
      const allData = await allRes.json();
      expect(allData.user.assigned_course_ids).toEqual(allCourseIds);

      // Accountant without courses still succeeds
      const accRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'Finance Accountant',
            email: `accountant-${Date.now()}@example.com`,
            role: 'accountant',
            assigned_course_ids: [],
          }),
        })
      );
      expect(accRes.status).toBe(200);
      const accData = await accRes.json();
      expect(accData.user.assigned_course_ids).toEqual([]);
    });

    it('edits course scopes, rejects clearing all courses for restricted roles, and writes USER_COURSE_SCOPE_UPDATED audit log', async () => {
      const courseIds = store.courses.map((c) => c.id);
      const createRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'Editable Trainer',
            email: `edit-scope-${Date.now()}@example.com`,
            role: 'trainer',
            assigned_course_ids: [courseIds[0], courseIds[1]],
          }),
        })
      );
      expect(createRes.status).toBe(200);
      const { user } = await createRes.json();

      // Reject clearing all courses for trainer
      const invalidPatch = await usersPatchRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({
            id: user.id,
            assigned_course_ids: [],
          }),
        })
      );
      expect(invalidPatch.status).toBe(400);

      // Remove one course and keep one
      const auditCountBefore = store.auditLogs.length;
      const validPatch = await usersPatchRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({
            id: user.id,
            assigned_course_ids: [courseIds[1]],
          }),
        })
      );
      expect(validPatch.status).toBe(200);
      const patched = await validPatch.json();
      expect(patched.user.assigned_course_ids).toEqual([courseIds[1]]);

      // Verify audit trail entry
      const scopeAudit = store.auditLogs.find(
        (l) => l.action === 'USER_COURSE_SCOPE_UPDATED' && l.record_id === user.id
      );
      expect(scopeAudit).toBeDefined();
      expect(JSON.stringify(scopeAudit?.new_value || '')).toContain(courseIds[1]);

      // Verify removed course is immediately revoked via RBAC helper
      expect(canAccessCourse(patched.user, courseIds[0])).toBe(false);
      expect(canAccessCourse(patched.user, courseIds[1])).toBe(true);
    });
  });

  describe('RBAC, Course Scope & Institute Isolation Enforcement', () => {
    const makeProfile = (overrides: Partial<UserProfile>): UserProfile => ({
      id: 'usr-test',
      full_name: 'Test User',
      email: 'test@example.com',
      role: 'trainer',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...overrides,
    });

    it('identifies course-restricted roles and enforces default-deny when empty', () => {
      expect(isCourseRestrictedRole('trainer')).toBe(true);
      expect(isCourseRestrictedRole('consultant')).toBe(true);
      expect(isCourseRestrictedRole('admin')).toBe(false);
      expect(isCourseRestrictedRole('super_admin')).toBe(false);
      expect(isCourseRestrictedRole('accountant')).toBe(false);

      const emptyTrainer = makeProfile({ role: 'trainer', assigned_course_ids: [] });
      const emptyConsultant = makeProfile({ role: 'consultant', assigned_course_ids: [] });
      expect(canAccessCourse(emptyTrainer, 'crs-fico-01')).toBe(false);
      expect(canAccessCourse(emptyConsultant, 'crs-fico-01')).toBe(false);

      const multiTrainer = makeProfile({
        role: 'trainer',
        assigned_course_ids: ['crs-fico-01', 'crs-mm-01'],
      });
      expect(canAccessCourse(multiTrainer, 'crs-fico-01')).toBe(true);
      expect(canAccessCourse(multiTrainer, 'crs-mm-01')).toBe(true);
      expect(canAccessCourse(multiTrainer, 'crs-abap-01')).toBe(false);

      for (const role of ['admin', 'super_admin'] as const) {
        const privileged = makeProfile({ role, assigned_course_ids: [] });
        expect(canAccessCourse(privileged, 'crs-abap-01')).toBe(true);
      }
      expect(hasPermission('accountant', 'accounts:read')).toBe(true);
    });

    it('enforces course scope and institute isolation in canAccessAdmission, canAccessStudent, and filterByCourseScope', async () => {
      const trainer = makeProfile({
        id: 'usr-trn-scope',
        role: 'trainer',
        institute_id: 'inst-hyd',
        assigned_course_ids: ['crs-fico-01', 'crs-mm-01'],
      });
      const studentScope = await resolveStudentScope(trainer);
      const admissionScope = {
        actor: trainer,
        counsellorIds: null,
        tenant: 'default',
      };

      const allowedStudent = {
        id: 'std-1',
        course_id: 'crs-mm-01',
        institute_id: 'inst-hyd',
      } as Student;
      const otherCourseStudent = {
        id: 'std-2',
        course_id: 'crs-abap-01',
        institute_id: 'inst-hyd',
      } as Student;
      const otherInstituteStudent = {
        id: 'std-3',
        course_id: 'crs-fico-01',
        institute_id: 'inst-blr',
      } as Student;

      expect(canAccessStudent(studentScope, allowedStudent)).toBe(true);
      expect(canAccessStudent(studentScope, otherCourseStudent)).toBe(false);
      expect(canAccessStudent(studentScope, otherInstituteStudent)).toBe(false);

      const allowedAdm = {
        id: 'adm-1',
        course_id: 'crs-fico-01',
        institute_id: 'inst-hyd',
        counsellor_id: 'usr-other',
      } as unknown as Admission;
      const blockedAdm = {
        id: 'adm-2',
        course_id: 'crs-abap-01',
        institute_id: 'inst-hyd',
        counsellor_id: 'usr-other',
      } as unknown as Admission;
      expect(canAccessAdmission(admissionScope, allowedAdm)).toBe(true);
      expect(canAccessAdmission(admissionScope, blockedAdm)).toBe(false);

      expect(canActorAccessInstitute(trainer, 'inst-hyd')).toBe(true);
      expect(canActorAccessInstitute(trainer, 'inst-blr')).toBe(false);

      const filtered = filterByCourseScope(
        trainer,
        [allowedStudent, otherCourseStudent, otherInstituteStudent],
        (s) => s.course_id,
        (s) => s.institute_id
      );
      expect(filtered.map((s) => s.id)).toEqual(['std-1']);
    });

    it('enforces course scope on GET /api/academics/mock-interviews', async () => {
      const createRes = await usersPostRoute(
        new NextRequest('http://localhost:3000/api/users', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            full_name: 'Mock Interview Trainer',
            email: `mi-trainer-${Date.now()}@example.com`,
            role: 'trainer',
            assigned_course_ids: ['crs-fico-01', 'crs-mm-01'],
          }),
        })
      );
      expect(createRes.status).toBe(200);
      const { user } = await createRes.json();

      const trainerHeaders = makeAuthHeaders({
        id: user.id,
        email: user.email,
        role: 'trainer',
        assigned_course_ids: ['crs-fico-01', 'crs-mm-01'],
      });

      // Querying an unassigned course returns 403
      const forbiddenRes = await mockInterviewsGetRoute(
        new NextRequest('http://localhost:3000/api/academics/mock-interviews?course_id=crs-abap-99', {
          headers: trainerHeaders,
        })
      );
      expect(forbiddenRes.status).toBe(403);

      // General query succeeds and only returns mock interviews within assigned courses
      const okRes = await mockInterviewsGetRoute(
        new NextRequest('http://localhost:3000/api/academics/mock-interviews', {
          headers: trainerHeaders,
        })
      );
      expect(okRes.status).toBe(200);
      const okData = await okRes.json();
      expect(okData.success).toBe(true);
      for (const interview of okData.interviews || []) {
        expect(['crs-fico-01', 'crs-mm-01']).toContain(interview.course_id);
      }
    });

    it('restricts consultant student scope strictly to students assigned to that consultant', async () => {
      const consultant = makeProfile({
        id: 'usr-consultant-only',
        role: 'consultant',
        assigned_course_ids: ['crs-fico-01'],
      });
      store.studentDashboardProfiles = [
        ...(store.studentDashboardProfiles || []).filter(
          (p) => p.student_id !== 'stu-assigned-01' && p.student_id !== 'stu-unassigned-02'
        ),
        {
          id: 'sdp-assigned-01',
          tenant_id: 'default',
          student_id: 'stu-assigned-01',
          consultant_id: 'usr-consultant-only',
          consultant_name: 'Test User',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as any,
        {
          id: 'sdp-other-02',
          tenant_id: 'default',
          student_id: 'stu-unassigned-02',
          consultant_id: 'usr-other-consultant',
          consultant_name: 'Other Consultant',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as any,
      ];

      store.onboardingCases = [
        ...(store.onboardingCases || []),
        {
          id: 'onb-assigned-01',
          tenant_id: 'default',
          student_id: 'stu-assigned-01',
          status: 'completed',
        } as any,
      ];

      const scope = await resolveStudentScope(consultant);
      const assignedStudent = { id: 'stu-assigned-01', course_id: 'crs-fico-01', tenant_id: 'default' } as any;
      const unassignedSameCourse = { id: 'stu-unassigned-02', course_id: 'crs-fico-01', tenant_id: 'default' } as any;

      expect(canAccessStudent(scope, assignedStudent)).toBe(true);
      expect(canAccessStudent(scope, unassignedSameCourse)).toBe(false);
    });
  });
});
