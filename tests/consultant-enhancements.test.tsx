import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

let mockPathname = '/dashboard';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => mockPathname,
}));

vi.mock('@/components/providers/auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'cons-1', full_name: 'Priya Consultant', email: 'priya@test.com', role: 'consultant' },
    role: 'consultant',
    isLoading: false,
    logout: vi.fn(),
    hydrateServerUser: vi.fn(),
  }),
}));

import { Sidebar } from '@/components/layout/sidebar';
import {
  CourseMultiSelectDropdown,
  formatCourseSelectionSummary,
} from '@/components/ui/course-multi-select-dropdown';
import { getSafeRedirectUrl, hasPermission } from '@/lib/auth/rbac';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignatureSync,
} from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import { GET as getConsultantDashboard } from '@/app/api/dashboard/consultant/route';
import { GET as getConsultantPlacement } from '@/app/api/consultant/placement/route';
import { GET as getStudents } from '@/app/api/students/route';
import {
  GET as getPlacementEnrollments,
  POST as postPlacementEnrollment,
} from '@/app/api/placement/enrollments/route';
import {
  GET as getPlacementApplications,
  POST as postPlacementApplication,
  PATCH as patchPlacementApplication,
  DELETE as deletePlacementApplication,
} from '@/app/api/placement/applications/route';

function makeAuthRequest(
  url: string,
  user: { id: string; email: string; full_name: string; role: string; tenant_id?: string },
  init?: { method?: string; body?: string }
) {
  const payload = JSON.stringify({
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    role: user.role,
    is_active: true,
    tenant_id: user.tenant_id || 'tenant-a',
  });
  const sig = generateAuthCookieSignatureSync(payload);
  const req = new NextRequest(url, {
    method: init?.method || 'GET',
    body: init?.body,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
  });
  req.cookies.set(AUTH_COOKIE_NAME, payload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

describe('Consultant Dashboard Complete Enhancements', () => {
  describe('Phase 1: Enrolled Students expandable sidebar', () => {
    it('renders Enrolled Students as an expandable group with chevron for consultant', () => {
      mockPathname = '/dashboard';
      const html = renderToString(
        <Sidebar currentRole="consultant" currentUserName="Priya Consultant" />
      );
      expect(html).toContain('Enrolled Students');
      expect(html).toContain('aria-controls="enrolled-students-submenu"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('CONSULTANT');
      expect(html).toContain('Leave Management');
      // Collapsed on /dashboard
      expect(html).not.toContain('id="enrolled-students-submenu"');
    });

    it('auto-expands and highlights All Students on /students', () => {
      mockPathname = '/students';
      const html = renderToString(
        <Sidebar currentRole="consultant" currentUserName="Priya Consultant" />
      );
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('id="enrolled-students-submenu"');
      expect(html).toContain('href="/students"');
      expect(html).toContain('All Students');
      expect(html).toContain('href="/students/personal-training"');
      expect(html).toContain('Personal Training');
      expect(html).toContain('href="/consultant/placement"');
      expect(html).toContain('Placement');
    });

    it('auto-expands on /students/personal-training', () => {
      mockPathname = '/students/personal-training';
      const html = renderToString(
        <Sidebar currentRole="consultant" currentUserName="Priya Consultant" />
      );
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('id="enrolled-students-submenu"');
      expect(html).toContain('Personal Training');
    });

    it('auto-expands Enrolled Students on /consultant/placement', () => {
      mockPathname = '/consultant/placement';
      const html = renderToString(
        <Sidebar currentRole="consultant" currentUserName="Priya Consultant" />
      );
      expect(html).toContain('aria-expanded="true"');
      expect(html).toContain('id="enrolled-students-submenu"');
      expect(html).toContain('Placement');
      expect(html).toContain('href="/consultant/placement"');
    });

    it('keeps navigation unchanged for non-consultant roles (admin, student)', () => {
      mockPathname = '/dashboard';
      const adminHtml = renderToString(
        <Sidebar currentRole="admin" currentUserName="Admin User" />
      );
      expect(adminHtml).not.toContain('id="enrolled-students-submenu"');
      expect(adminHtml).not.toContain('aria-controls="enrolled-students-submenu"');

      const studentHtml = renderToString(
        <Sidebar currentRole="student" currentUserName="Student User" />
      );
      expect(studentHtml).not.toContain('Enrolled Students');
      expect(studentHtml).toContain('Student Learning Portal');
    });
  });

  describe('Phase 2: CourseMultiSelectDropdown', () => {
    const sampleCourses = [
      { id: 'c-dp', name: 'FICO Direct Placement' },
      { id: 'c-ttp', name: 'FICO Training To Placement' },
      { id: 'c-pt', name: 'SAP FICO PERSONAL TRAINING' },
    ];

    it('formats selection summary accurately', () => {
      expect(formatCourseSelectionSummary(sampleCourses, [])).toBe('All Courses');
      expect(formatCourseSelectionSummary(sampleCourses, ['c-dp'])).toBe('FICO Direct Placement');
      expect(formatCourseSelectionSummary(sampleCourses, ['c-dp', 'c-pt'])).toBe(
        'FICO Direct Placement +1 more'
      );
      expect(formatCourseSelectionSummary(sampleCourses, ['c-dp', 'c-ttp', 'c-pt'])).toBe(
        'All Courses (3)'
      );
    });

    it('renders accessible closed trigger defaulting to All Courses', () => {
      const html = renderToString(
        <CourseMultiSelectDropdown
          courses={sampleCourses}
          selectedIds={[]}
          onApply={vi.fn()}
        />
      );
      expect(html).toContain('All Courses');
      expect(html).toContain('aria-haspopup="listbox"');
      expect(html).toContain('aria-expanded="false"');
    });
  });

  describe('Phase 3 & 4: Consultant Dashboard API, Filtering, Dedup, RBAC', () => {
    const prevUsers = store.users;
    const prevCourses = store.courses;
    const prevStudents = store.students;
    const prevOnboarding = store.onboardingCases;
    const prevProfiles = store.studentDashboardProfiles;
    const prevDoubts = store.doubts;
    const prevInterviews = store.moduleMockInterviews;
    const prevSlots = store.mockInterviewSlots;
    const prevEnrollments = store.placementEnrollments;
    const prevApps = store.jobApplications;

    const consultantA = {
      id: 'cons-a',
      email: 'cons-a@test.com',
      full_name: 'Consultant A',
      role: 'consultant' as const,
      is_active: true,
      tenant_id: 'tenant-a',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const consultantB = {
      id: 'cons-b',
      email: 'cons-b@test.com',
      full_name: 'Consultant B',
      role: 'consultant' as const,
      is_active: true,
      tenant_id: 'tenant-a',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const studentUser = {
      id: 'stu-user-1',
      email: 'alice@test.com',
      full_name: 'Alice One',
      role: 'student' as const,
      is_active: true,
      tenant_id: 'tenant-a',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    beforeEach(() => {
      store.users = [...prevUsers, consultantA, consultantB, studentUser];
      store.courses = [
        {
          id: 'c-dp',
          course_name: 'FICO Direct Placement',
          course_code: 'FICO-DP',
          tenant_id: 'tenant-a',
        } as any,
        {
          id: 'c-ttp',
          course_name: 'FICO Training To Placement',
          course_code: 'FICO-TTP',
          tenant_id: 'tenant-a',
        } as any,
        {
          id: 'c-pt',
          course_name: 'SAP FICO PERSONAL TRAINING',
          course_code: 'FICO-PT',
          tenant_id: 'tenant-a',
        } as any,
        {
          id: 'c-empty',
          course_name: 'SAP MM Empty Course',
          course_code: 'SAP-MM',
          tenant_id: 'tenant-a',
        } as any,
      ];
      store.students = [
        {
          id: 'stu-1',
          full_name: 'Alice One',
          student_code: 'STU-001',
          email: 'alice@test.com',
          course_id: 'c-dp',
          course_name: 'FICO Direct Placement',
          training_mode: 'Online',
          status: 'Active',
          tenant_id: 'tenant-a',
          created_at: '2026-02-01T00:00:00Z',
        } as any,
        // Intentional duplicate ID to verify deduplication
        {
          id: 'stu-1',
          full_name: 'Alice One',
          student_code: 'STU-001',
          email: 'alice@test.com',
          course_id: 'c-dp',
          course_name: 'FICO Direct Placement',
          training_mode: 'Online',
          status: 'Active',
          tenant_id: 'tenant-a',
          created_at: '2026-02-01T00:00:00Z',
        } as any,
        {
          id: 'stu-2',
          full_name: 'Bob Two',
          student_code: 'STU-002',
          email: 'bob@test.com',
          course_id: 'c-pt',
          course_name: 'SAP FICO PERSONAL TRAINING',
          training_mode: 'Offline',
          status: 'Completed',
          tenant_id: 'tenant-a',
          created_at: '2026-02-02T00:00:00Z',
        } as any,
        {
          id: 'stu-3',
          full_name: 'Charlie Three',
          student_code: 'STU-003',
          email: 'charlie@test.com',
          course_id: 'c-ttp',
          course_name: 'FICO Training To Placement',
          training_mode: 'Online',
          status: 'Active',
          tenant_id: 'tenant-a',
          created_at: '2026-02-03T00:00:00Z',
        } as any,
        // Assigned to consultant B (must NOT leak to consultant A)
        {
          id: 'stu-b',
          full_name: 'David Other',
          student_code: 'STU-004',
          email: 'david@test.com',
          course_id: 'c-pt',
          course_name: 'SAP FICO PERSONAL TRAINING',
          training_mode: 'Online',
          status: 'Active',
          tenant_id: 'tenant-a',
          created_at: '2026-02-04T00:00:00Z',
        } as any,
        // Different tenant (must NOT leak to tenant-a)
        {
          id: 'stu-tenant-b',
          full_name: 'Eve OtherTenant',
          student_code: 'STU-005',
          email: 'eve@test.com',
          course_id: 'c-pt',
          course_name: 'SAP FICO PERSONAL TRAINING',
          training_mode: 'Online',
          status: 'Active',
          tenant_id: 'tenant-b',
          created_at: '2026-02-05T00:00:00Z',
        } as any,
      ];
      store.onboardingCases = [
        { id: 'oc-1', student_id: 'stu-1', status: 'completed' } as any,
        { id: 'oc-2', student_id: 'stu-2', status: 'completed' } as any,
        { id: 'oc-3', student_id: 'stu-3', status: 'completed' } as any,
        { id: 'oc-b', student_id: 'stu-b', status: 'completed' } as any,
        { id: 'oc-tb', student_id: 'stu-tenant-b', status: 'completed' } as any,
      ];
      store.studentDashboardProfiles = [
        { id: 'p-1', student_id: 'stu-1', consultant_id: 'cons-a', consultant_student_status: 'Active' } as any,
        { id: 'p-2', student_id: 'stu-2', consultant_id: 'cons-a', consultant_student_status: 'Completed' } as any,
        { id: 'p-3', student_id: 'stu-3', consultant_id: 'cons-a', consultant_student_status: 'Active' } as any,
        { id: 'p-b', student_id: 'stu-b', consultant_id: 'cons-b', consultant_student_status: 'Active' } as any,
        { id: 'p-tb', student_id: 'stu-tenant-b', consultant_id: 'cons-a', consultant_student_status: 'Active' } as any,
      ];
      store.doubts = [
        { id: 't-1', student_id: 'stu-1', status: 'Open', tenant_id: 'tenant-a', created_at: new Date().toISOString() } as any,
        { id: 't-2', student_id: 'stu-2', status: 'Resolved', tenant_id: 'tenant-a', created_at: new Date().toISOString(), resolved_at: new Date().toISOString() } as any,
        { id: 't-3', student_id: 'stu-3', status: 'In Progress', tenant_id: 'tenant-a', created_at: new Date().toISOString() } as any,
        { id: 't-b', student_id: 'stu-b', status: 'Open', tenant_id: 'tenant-a', created_at: new Date().toISOString() } as any,
      ];
      const todayYmd = new Date().toISOString().slice(0, 10);
      store.moduleMockInterviews = [
        { id: 'mi-1', student_id: 'stu-1', status: 'Cleared', interview_date: todayYmd, tenant_id: 'tenant-a' } as any,
        { id: 'mi-2', student_id: 'stu-2', status: 'Pending', interview_date: todayYmd, tenant_id: 'tenant-a' } as any,
        { id: 'mi-b', student_id: 'stu-b', status: 'Cleared', interview_date: todayYmd, tenant_id: 'tenant-a' } as any,
      ];
      store.mockInterviewSlots = [];
      store.placementEnrollments = [
        { id: 'pe-1', student_id: 'stu-1', student_name: 'Alice One', status: 'approved', tenant_id: 'tenant-a' } as any,
        { id: 'pe-b', student_id: 'stu-b', student_name: 'David Other', status: 'approved', tenant_id: 'tenant-a' } as any,
      ];
      store.jobApplications = [
        { id: 'ja-1', job_id: 'job-1', student_id: 'stu-1', status: 'Applied', tenant_id: 'tenant-a' } as any,
        { id: 'ja-b', job_id: 'job-1', student_id: 'stu-b', status: 'Applied', tenant_id: 'tenant-a' } as any,
      ];
    });

    afterEach(() => {
      store.users = prevUsers;
      store.courses = prevCourses;
      store.students = prevStudents;
      store.onboardingCases = prevOnboarding;
      store.studentDashboardProfiles = prevProfiles;
      store.doubts = prevDoubts;
      store.moduleMockInterviews = prevInterviews;
      store.mockInterviewSlots = prevSlots;
      store.placementEnrollments = prevEnrollments;
      store.jobApplications = prevApps;
    });

    it('deduplicates students and enforces tenant + consultant isolation by default', async () => {
      const req = makeAuthRequest('http://localhost:3000/api/dashboard/consultant', consultantA);
      const res = await getConsultantDashboard(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      // Only stu-1 (deduped), stu-2, stu-3 belong to cons-a in tenant-a
      expect(json.totalStudents).toBe(3);
      expect(json.supportTicketSummary.total).toBe(3);
    });

    it('supports backward-compatible single course_id and multi course_ids filtering', async () => {
      // Legacy single course_id
      const singleReq = makeAuthRequest(
        'http://localhost:3000/api/dashboard/consultant?course_id=c-dp',
        consultantA
      );
      const singleJson = await (await getConsultantDashboard(singleReq)).json();
      expect(singleJson.totalStudents).toBe(1);
      expect(singleJson.supportTicketSummary.open).toBe(1);
      expect(singleJson.supportTicketSummary.resolved).toBe(0);

      // Multi course_ids (comma-separated union)
      const multiReq = makeAuthRequest(
        'http://localhost:3000/api/dashboard/consultant?course_ids=c-dp,c-pt',
        consultantA
      );
      const multiJson = await (await getConsultantDashboard(multiReq)).json();
      expect(multiJson.totalStudents).toBe(2);
      expect(multiJson.supportTicketSummary.total).toBe(2);
      expect(multiJson.supportTicketSummary.open).toBe(1);
      expect(multiJson.supportTicketSummary.resolved).toBe(1);
      expect(multiJson.filters.selectedCourseIds).toEqual(['c-dp', 'c-pt']);

      // Empty result for course with no matching students
      const emptyReq = makeAuthRequest(
        'http://localhost:3000/api/dashboard/consultant?course_ids=c-empty',
        consultantA
      );
      const emptyJson = await (await getConsultantDashboard(emptyReq)).json();
      expect(emptyJson.totalStudents).toBe(0);
      expect(emptyJson.supportTicketSummary.total).toBe(0);
    });

    it('combines Training Mode and multi course_ids filters accurately', async () => {
      const req = makeAuthRequest(
        'http://localhost:3000/api/dashboard/consultant?course_ids=c-dp,c-pt&training_mode=Offline',
        consultantA
      );
      const json = await (await getConsultantDashboard(req)).json();
      expect(json.totalStudents).toBe(1);
      expect(json.statusCounts.Completed).toBe(1);
    });

    it('filters /api/students?training_type=personal to assigned Personal Training students only', async () => {
      const req = makeAuthRequest(
        'http://localhost:3000/api/students?training_type=personal',
        consultantA
      );
      const res = await getStudents(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.students.map((s: any) => s.id)).toEqual(['stu-2']);
    });

    it('redirects consultant from /placement to /consultant/placement and secures /api/consultant/placement', async () => {
      expect(hasPermission('consultant', 'placement:write')).toBe(false);
      expect(hasPermission('consultant', 'placements:write')).toBe(false);
      expect(getSafeRedirectUrl('consultant', '/placement')).toBe('/consultant/placement');
      expect(getSafeRedirectUrl('consultant', '/consultant/placement')).toBe('/consultant/placement');
      expect(getSafeRedirectUrl('admin', '/placement')).toBe('/placement');
      expect(getSafeRedirectUrl('placement_coordinator', '/placement')).toBe('/placement');

      // Consultant gets only their own assigned students in tenant-a
      const cpRes = await getConsultantPlacement(
        makeAuthRequest('http://localhost:3000/api/consultant/placement', consultantA)
      );
      expect(cpRes.status).toBe(200);
      const cpJson = await cpRes.json();
      expect(cpJson.success).toBe(true);
      const returnedIds = cpJson.students.map((s: any) => s.id).sort();
      expect(returnedIds).toEqual(['stu-1', 'stu-2', 'stu-3']);
      expect(cpJson.students.some((s: any) => s.id === 'stu-b' || s.id === 'stu-tenant-b')).toBe(false);
      expect(cpJson.summary.totalStudents).toBe(3);

      // Search + course filter works on /api/consultant/placement
      const filteredRes = await getConsultantPlacement(
        makeAuthRequest('http://localhost:3000/api/consultant/placement?course_id=c-dp', consultantA)
      );
      const filteredJson = await filteredRes.json();
      expect(filteredJson.students.map((s: any) => s.id)).toEqual(['stu-1']);
      expect(filteredJson.students[0].mock_summary.cleared).toBe(1);
      expect(filteredJson.students[0].applications_count).toBe(1);

      // Unauthorized roles are rejected with 403
      const studentRes = await getConsultantPlacement(
        makeAuthRequest('http://localhost:3000/api/consultant/placement', studentUser)
      );
      expect(studentRes.status).toBe(403);

      const enrGet = await getPlacementEnrollments(
        makeAuthRequest('http://localhost:3000/api/placement/enrollments', consultantA)
      );
      expect(enrGet.status).toBe(200);
      const enrJson = await enrGet.json();
      expect(enrJson.enrollments.every((e: any) => e.student_id === 'stu-1')).toBe(true);

      const enrPost = await postPlacementEnrollment(
        makeAuthRequest('http://localhost:3000/api/placement/enrollments', consultantA, {
          method: 'POST',
          body: JSON.stringify({ student_id: 'stu-1' }),
        })
      );
      expect(enrPost.status).toBe(403);

      const appGet = await getPlacementApplications(
        makeAuthRequest('http://localhost:3000/api/placement/applications', consultantA)
      );
      expect(appGet.status).toBe(200);
      const appJson = await appGet.json();
      expect(appJson.applications.every((a: any) => a.student_id === 'stu-1')).toBe(true);

      const appPost = await postPlacementApplication(
        makeAuthRequest('http://localhost:3000/api/placement/applications', consultantA, {
          method: 'POST',
          body: JSON.stringify({ job_id: 'job-1', student_id: 'stu-1' }),
        })
      );
      expect(appPost.status).toBe(403);

      const appPatch = await patchPlacementApplication(
        makeAuthRequest('http://localhost:3000/api/placement/applications', consultantA, {
          method: 'PATCH',
          body: JSON.stringify({ application_id: 'ja-1', status: 'Shortlisted' }),
        })
      );
      expect(appPatch.status).toBe(403);

      const appDelete = await deletePlacementApplication(
        makeAuthRequest('http://localhost:3000/api/placement/applications?id=ja-1', consultantA, {
          method: 'DELETE',
        })
      );
      expect(appDelete.status).toBe(403);
    });
  });
});
