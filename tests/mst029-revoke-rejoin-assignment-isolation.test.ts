import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  addRejoinFollowup,
  confirmStudentRejoin,
  listRejoinCases,
  removeActiveChecklistForRevoke,
  revokeStudentAccess,
} from '@/lib/services/student-revoke-rejoin-service';
import type { Admission, Student, UserProfile } from '@/types';

describe('MST-029 — Revoke & Rejoin Assignment Isolation (STU-006, REJ-001)', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedAdmissions: Admission[];
  let savedCases: any[];
  let savedFollowups: any[];

  const assignedCounsellor: UserProfile = {
    id: 'mst029-couns-assigned',
    email: 'assigned@mst029.local',
    full_name: 'Assigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedCounsellor: UserProfile = {
    id: 'mst029-couns-unassigned',
    email: 'unassigned@mst029.local',
    full_name: 'Unassigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const crossTenantCounsellor: UserProfile = {
    id: 'mst029-couns-beta',
    email: 'beta@mst029.local',
    full_name: 'Beta Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedTrainer: UserProfile = {
    id: 'mst029-trainer-unassigned',
    email: 't-u@mst029.local',
    full_name: 'Unassigned Trainer',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    assigned_course_ids: ['other-course'],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const onboardingA: UserProfile = {
    id: 'mst029-onb-a',
    email: 'onb@mst029.local',
    full_name: 'Onboarding A',
    role: 'onboarding_team',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentA: Student = {
    id: 'mst029-stu-a',
    tenant_id: 'tenant-alpha',
    user_id: 'mst029-stu-user-a',
    email: 'stu-a@mst029.local',
    full_name: 'Student A',
    counsellor_id: assignedCounsellor.id,
    course_id: 'mst029-course-a',
    admission_id: 'mst029-adm-a',
    portal_access_status: 'Active',
    status: 'Active',
    created_at: now,
    updated_at: now,
  } as Student;

  const admissionA: Admission = {
    id: 'mst029-adm-a',
    tenant_id: 'tenant-alpha',
    counsellor_id: assignedCounsellor.id,
    course_id: 'mst029-course-a',
  } as Admission;

  beforeEach(() => {
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedAdmissions = [...store.admissions];
    savedCases = [...(store.studentAccessRejoinCases || [])];
    savedFollowups = [...(store.studentRejoinFollowups || [])];

    store.users = [
      assignedCounsellor,
      unassignedCounsellor,
      crossTenantCounsellor,
      unassignedTrainer,
      onboardingA,
    ];
    store.students = [{ ...studentA }];
    store.admissions = [{ ...admissionA }];
    store.studentAccessRejoinCases = [];
    store.studentRejoinFollowups = [];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
    store.admissions = savedAdmissions;
    store.studentAccessRejoinCases = savedCases;
    store.studentRejoinFollowups = savedFollowups;
  });

  it('denies unassigned same-tenant counsellor and cross-tenant counsellor on revokeStudentAccess', async () => {
    await expect(
      revokeStudentAccess({ studentId: studentA.id, actor: unassignedCounsellor })
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_UNASSIGNED_STUDENT' });

    await expect(
      revokeStudentAccess({ studentId: studentA.id, actor: crossTenantCounsellor })
    ).rejects.toMatchObject({ statusCode: 404 });

    const created = await revokeStudentAccess({ studentId: studentA.id, actor: assignedCounsellor });
    expect(created.access_status).toBe('Revoked');
    expect(created.student_id).toBe(studentA.id);
  });

  it('denies unassigned counsellor and unassigned trainer on listRejoinCases', async () => {
    const created = await revokeStudentAccess({ studentId: studentA.id, actor: assignedCounsellor });

    const assignedView = await listRejoinCases(assignedCounsellor, { view: 'all' });
    expect(assignedView.some((c) => c.id === created.id)).toBe(true);

    const unassignedView = await listRejoinCases(unassignedCounsellor, { view: 'all' });
    expect(unassignedView).toHaveLength(0);

    const trainerView = await listRejoinCases(unassignedTrainer, {
      view: 'student',
      studentId: studentA.id,
    });
    expect(trainerView).toHaveLength(0);

    const betaView = await listRejoinCases(crossTenantCounsellor, { view: 'all' });
    expect(betaView).toHaveLength(0);
  });

  it('denies unassigned counsellor on addRejoinFollowup and confirmStudentRejoin', async () => {
    const created = await revokeStudentAccess({ studentId: studentA.id, actor: assignedCounsellor });
    await removeActiveChecklistForRevoke({ caseId: created.id, actor: onboardingA });

    await expect(
      addRejoinFollowup({
        caseId: created.id,
        followupStatus: 'Contacted',
        notes: 'Unauthorized attempt',
        actor: unassignedCounsellor,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_UNASSIGNED_CASE' });

    await expect(
      confirmStudentRejoin({
        caseId: created.id,
        note: 'Unauthorized rejoin',
        actor: unassignedCounsellor,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN_UNASSIGNED_CASE' });

    // Assigned counsellor succeeds
    const fu = await addRejoinFollowup({
      caseId: created.id,
      followupStatus: 'Rejoin Scheduled',
      notes: 'Legitimate follow-up',
      actor: assignedCounsellor,
    });
    expect(fu.followup.notes).toBe('Legitimate follow-up');

    const rejoined = await confirmStudentRejoin({
      caseId: created.id,
      note: 'Legitimate rejoin',
      actor: assignedCounsellor,
    });
    expect(rejoined.rejoin_case_status).toBe('Rejoined');
  });
});
