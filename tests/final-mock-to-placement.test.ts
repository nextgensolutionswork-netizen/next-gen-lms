import { NextRequest } from 'next/server';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignatureSync,
} from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import { evaluateFinalMockPlacementEligibility } from '@/lib/utils/placement-eligibility';
import {
  GET as getMoveEligibility,
  POST as postMoveToPlacement,
} from '@/app/api/students/[id]/move-to-placement/route';
import { GET as getConsultantPlacement } from '@/app/api/consultant/placement/route';

function makeAuthRequest(
  url: string,
  user: { id: string; email: string; full_name: string; role: string; tenant_id?: string },
  method: 'GET' | 'POST' = 'GET'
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
  const req = new NextRequest(url, { method });
  req.cookies.set(AUTH_COOKIE_NAME, payload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

describe('Final Mock to Placement Workflow', () => {
  const prevUsers = store.users;
  const prevCourses = store.courses;
  const prevModules = store.modules;
  const prevStudents = store.students;
  const prevOnboarding = store.onboardingCases;
  const prevProfiles = store.studentDashboardProfiles;
  const prevInterviews = store.moduleMockInterviews;
  const prevEnrollments = store.placementEnrollments;
  const prevPlacementProfiles = store.placementProfiles;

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
    email: 'stu1@test.com',
    full_name: 'Student One',
    role: 'student' as const,
    is_active: true,
    tenant_id: 'tenant-a',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    store.users = [...prevUsers, consultantA, consultantB, studentUser];
    store.courses = [
      { id: 'c-fico', course_name: 'FICO Training To Placement', tenant_id: 'tenant-a' } as any,
    ];
    store.modules = [
      { id: 'mod-gl', course_id: 'c-fico', title: 'General Ledger', order_index: 1 } as any,
      { id: 'mod-final', course_id: 'c-fico', title: 'Final Mock', order_index: 2 } as any,
    ];
    store.students = [
      {
        id: 'stu-1',
        full_name: 'Student One',
        student_code: 'STU-001',
        email: 'stu1@test.com',
        course_id: 'c-fico',
        course_name: 'FICO Training To Placement',
        training_mode: 'Online',
        status: 'Active',
        placement_status: 'Not Started',
        tenant_id: 'tenant-a',
        created_at: '2026-02-01T00:00:00Z',
      } as any,
      {
        id: 'stu-no-mock',
        full_name: 'No Mock Student',
        student_code: 'STU-002',
        email: 'stu2@test.com',
        course_id: 'c-fico',
        course_name: 'FICO Training To Placement',
        training_mode: 'Online',
        status: 'Active',
        placement_status: 'Not Started',
        tenant_id: 'tenant-a',
        created_at: '2026-02-02T00:00:00Z',
      } as any,
    ];
    store.onboardingCases = [
      { id: 'oc-1', student_id: 'stu-1', status: 'completed' } as any,
      { id: 'oc-2', student_id: 'stu-no-mock', status: 'completed' } as any,
    ];
    store.studentDashboardProfiles = [
      { id: 'p-1', student_id: 'stu-1', consultant_id: 'cons-a', consultant_student_status: 'Active' } as any,
      { id: 'p-2', student_id: 'stu-no-mock', consultant_id: 'cons-a', consultant_student_status: 'Active' } as any,
    ];
    store.moduleMockInterviews = [];
    store.placementEnrollments = [];
    store.placementProfiles = [];
  });

  afterEach(() => {
    store.users = prevUsers;
    store.courses = prevCourses;
    store.modules = prevModules;
    store.students = prevStudents;
    store.onboardingCases = prevOnboarding;
    store.studentDashboardProfiles = prevProfiles;
    store.moduleMockInterviews = prevInterviews;
    store.placementEnrollments = prevEnrollments;
    store.placementProfiles = prevPlacementProfiles;
  });

  it('evaluates eligibility rules accurately (missing, scheduled, pending, absent, completed)', () => {
    const modules = [{ id: 'mod-final', title: 'Final Mock' }];

    expect(
      evaluateFinalMockPlacementEligibility({ modules, interviews: [] }).eligible
    ).toBe(false);

    expect(
      evaluateFinalMockPlacementEligibility({
        modules,
        interviews: [{ id: '1', module_id: 'mod-final', status: 'Scheduled' } as any],
      }).eligible
    ).toBe(false);

    expect(
      evaluateFinalMockPlacementEligibility({
        modules,
        interviews: [{ id: '2', module_id: 'mod-final', status: 'Pending' } as any],
      }).eligible
    ).toBe(false);

    expect(
      evaluateFinalMockPlacementEligibility({
        modules,
        interviews: [{ id: '3', module_id: 'mod-final', status: 'Absent' } as any],
      }).eligible
    ).toBe(false);

    const cleared = evaluateFinalMockPlacementEligibility({
      modules,
      interviews: [{ id: '4', module_id: 'mod-final', status: 'Cleared', interview_date: '2026-03-01' } as any],
    });
    expect(cleared.eligible).toBe(true);
    expect(cleared.transferStatus).toBe('Eligible');
  });

  it('blocks transfer when Final Mock is missing or Scheduled', async () => {
    // Missing Final Mock
    const noMockRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-no-mock/move-to-placement', consultantA, 'POST'),
      { params: Promise.resolve({ id: 'stu-no-mock' }) }
    );
    expect(noMockRes.status).toBe(400);

    // Scheduled Final Mock
    store.moduleMockInterviews = [
      {
        id: 'mi-sched',
        tenant_id: 'tenant-a',
        student_id: 'stu-1',
        course_id: 'c-fico',
        module_id: 'mod-final',
        attempt_number: 1,
        status: 'Scheduled',
        interview_date: '2026-03-10',
        remarks: 'Scheduled for review',
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      } as any,
    ];
    const schedRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', consultantA, 'POST'),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(schedRes.status).toBe(400);
    expect(store.placementEnrollments.length).toBe(0);
  });

  it('transfers eligible student, preserves training records, blocks duplicates, and updates consultant placement dashboard', async () => {
    store.moduleMockInterviews = [
      {
        id: 'mi-done',
        tenant_id: 'tenant-a',
        student_id: 'stu-1',
        course_id: 'c-fico',
        module_id: 'mod-final',
        attempt_number: 1,
        status: 'Cleared',
        score: 85,
        interview_date: '2026-03-12',
        evaluated_by: 'cons-a',
        evaluated_by_name: 'Consultant A',
        remarks: 'Ready for placement',
        created_at: '2026-03-12T00:00:00Z',
        updated_at: '2026-03-12T00:00:00Z',
      } as any,
    ];

    // GET eligibility confirms eligible
    const eligRes = await getMoveEligibility(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', consultantA),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(eligRes.status).toBe(200);
    const eligJson = await eligRes.json();
    expect(eligJson.eligibility.eligible).toBe(true);

    // POST transfers student
    const moveRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', consultantA, 'POST'),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(moveRes.status).toBe(201);
    expect(store.placementEnrollments.length).toBe(1);
    expect(store.placementEnrollments[0].student_id).toBe('stu-1');
    expect(store.placementEnrollments[0].is_placement_eligible).toBe(true);

    // Original student record stays intact and NOT marked Placed
    const stu = store.students.find((s) => s.id === 'stu-1');
    expect(stu).toBeDefined();
    expect(stu?.placement_status).toBe('Not Started');
    expect(store.moduleMockInterviews.length).toBe(1);

    // Consultant dashboard profile status updated to Moved to Placements
    const dash = store.studentDashboardProfiles.find((p) => p.student_id === 'stu-1');
    expect(dash?.consultant_student_status).toBe('Moved to Placements');

    // Duplicate transfer is blocked with 409
    const dupRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', consultantA, 'POST'),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(dupRes.status).toBe(409);

    // Consultant Placement API reflects transferred student & Final Mock info
    const cpRes = await getConsultantPlacement(
      makeAuthRequest('http://localhost:3000/api/consultant/placement', consultantA)
    );
    const cpJson = await cpRes.json();
    const row = cpJson.students.find((r: any) => r.id === 'stu-1');
    expect(row.final_mock_status).toBe('Cleared');
    expect(row.transfer_status).toBe('Transferred');
  });

  it('blocks unauthorized users and cross-consultant transfers with 403', async () => {
    store.moduleMockInterviews = [
      {
        id: 'mi-auth',
        tenant_id: 'tenant-a',
        student_id: 'stu-1',
        course_id: 'c-fico',
        module_id: 'mod-final',
        attempt_number: 1,
        status: 'Cleared',
        interview_date: '2026-03-12',
        remarks: 'Good',
        created_at: '2026-03-12T00:00:00Z',
        updated_at: '2026-03-12T00:00:00Z',
      } as any,
    ];

    const stuRoleRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', studentUser, 'POST'),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(stuRoleRes.status).toBe(403);

    const otherConsRes = await postMoveToPlacement(
      makeAuthRequest('http://localhost:3000/api/students/stu-1/move-to-placement', consultantB, 'POST'),
      { params: Promise.resolve({ id: 'stu-1' }) }
    );
    expect(otherConsRes.status).toBe(403);
  });
});
