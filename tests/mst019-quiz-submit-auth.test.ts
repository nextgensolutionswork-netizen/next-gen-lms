import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as submitQuizPost } from '@/app/api/quizzes/submit/route';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import * as auditService from '@/lib/services/audit-service';
import type { Course, Quiz, QuizQuestion, Student, UserProfile } from '@/types';

function makeAuthCookie(user: {
  id: string;
  email: string;
  role: string;
  tenant_id?: string;
  is_active?: boolean;
}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = encodeURIComponent(
    JSON.stringify({
      ...user,
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
      iat: nowSec,
      exp: nowSec + 3600,
      jti: `mst019-${user.id}-${Math.random().toString(36).slice(2, 10)}`,
    })
  );
  const sig = generateAuthCookieSignatureSync(payload);
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`;
}

function makeRequest(body: Record<string, unknown>, cookie?: string) {
  return new NextRequest('http://localhost:3000/api/quizzes/submit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('MST-019 — Quiz Submit Authorization & Preview Isolation', () => {
  const now = new Date().toISOString();

  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedCourses: Course[];
  let savedQuizzes: Quiz[];
  let savedQuestions: QuizQuestion[];
  let savedAttempts: typeof store.quizAttempts;

  const tenantA = 'tenant-alpha';
  const tenantB = 'tenant-beta';

  const courseA: Course & { tenant_id?: string } = {
    id: 'mst019-course-a',
    tenant_id: tenantA,
    course_code: 'MST019-A',
    course_name: 'Tenant A SAP FICO',
    description: 'MST-019 test course',
    duration_weeks: 12,
    category: 'SAP Functional',
    price: 10000,
    status: 'Published',
    created_at: now,
    updated_at: now,
  };

  const quizA: Quiz = {
    id: 'mst019-quiz-a',
    course_id: courseA.id,
    title: 'MST-019 Assessment',
    duration_minutes: 30,
    pass_percentage: 70,
    status: 'Published',
    created_at: now,
  };

  const questionA1: QuizQuestion = {
    id: 'mst019-q-1',
    quiz_id: quizA.id,
    question_text: 'Which table stores Universal Journal?',
    question_type: 'MCQ',
    points: 10,
    order_index: 1,
    options: [
      { id: 'a', text: 'BSEG', is_correct: false },
      { id: 'b', text: 'ACDOCA', is_correct: true },
    ],
    correct_option: 'b',
  };

  const userAdminA: UserProfile = {
    id: 'mst019-admin-a',
    email: 'admin-a@mst019.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userSuperA: UserProfile = {
    id: 'mst019-super-a',
    email: 'super-a@mst019.local',
    full_name: 'Super A',
    role: 'super_admin',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userTrainerAssigned: UserProfile = {
    id: 'mst019-trainer-assigned',
    email: 'trainer-assigned@mst019.local',
    full_name: 'Trainer Assigned',
    role: 'trainer',
    tenant_id: tenantA,
    assigned_course_ids: [courseA.id],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userTrainerUnassigned: UserProfile = {
    id: 'mst019-trainer-unassigned',
    email: 'trainer-unassigned@mst019.local',
    full_name: 'Trainer Unassigned',
    role: 'trainer',
    tenant_id: tenantA,
    assigned_course_ids: [],
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userAccountantA: UserProfile = {
    id: 'mst019-acc-a',
    email: 'acc-a@mst019.local',
    full_name: 'Accountant A',
    role: 'accountant',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userAdminB: UserProfile = {
    id: 'mst019-admin-b',
    email: 'admin-b@mst019.local',
    full_name: 'Admin B',
    role: 'admin',
    tenant_id: tenantB,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userStudent1: UserProfile = {
    id: 'mst019-stu-u1',
    email: 'stu1@mst019.local',
    full_name: 'Student One',
    role: 'student',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userStudent2: UserProfile = {
    id: 'mst019-stu-u2',
    email: 'stu2@mst019.local',
    full_name: 'Student Two',
    role: 'student',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userStudentB: UserProfile = {
    id: 'mst019-stu-ub',
    email: 'stub@mst019.local',
    full_name: 'Student Beta',
    role: 'student',
    tenant_id: tenantB,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userInactive: UserProfile = {
    id: 'mst019-inactive',
    email: 'inactive@mst019.local',
    full_name: 'Inactive Student',
    role: 'student',
    tenant_id: tenantA,
    is_active: false,
    created_at: now,
    updated_at: now,
  };

  const userEmailCollision: UserProfile = {
    id: 'mst019-collision',
    email: 'collision@mst019.local',
    full_name: 'Collision User',
    role: 'student',
    tenant_id: tenantA,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  let student1: Student;
  let student2: Student;
  let studentB: Student;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedCourses = [...store.courses];
    savedQuizzes = [...store.quizzes];
    savedQuestions = [...store.quizQuestions];
    savedAttempts = [...store.quizAttempts];

    vi.spyOn(store, 'hydrateFromDisk').mockReturnValue(false);
    vi.spyOn(store, 'persistSync').mockReturnValue(true);
    vi.spyOn(store, 'persist').mockImplementation(() => {});

    student1 = {
      id: 'mst019-student-1',
      user_id: userStudent1.id,
      admission_id: 'adm-1',
      admission_number: 'MST019-ADM-1',
      student_code: 'MST019-S1',
      full_name: 'Student One',
      email: userStudent1.email,
      phone: '9000000001',
      course_id: courseA.id,
      tenant_id: tenantA,
      joining_date: now.slice(0, 10),
      status: 'Active',
      total_fee: 10000,
      paid_amount: 10000,
      outstanding_amount: 0,
      attendance_percentage: 100,
      course_progress: 20,
      placement_status: 'Not Started',
      created_at: now,
      updated_at: now,
    };

    student2 = {
      id: 'mst019-student-2',
      user_id: userStudent2.id,
      admission_id: 'adm-2',
      admission_number: 'MST019-ADM-2',
      student_code: 'MST019-S2',
      full_name: 'Student Two',
      email: userStudent2.email,
      phone: '9000000002',
      course_id: courseA.id,
      tenant_id: tenantA,
      joining_date: now.slice(0, 10),
      status: 'Active',
      total_fee: 10000,
      paid_amount: 10000,
      outstanding_amount: 0,
      attendance_percentage: 100,
      course_progress: 10,
      placement_status: 'Not Started',
      created_at: now,
      updated_at: now,
    };

    studentB = {
      id: 'mst019-student-b',
      user_id: userStudentB.id,
      admission_id: 'adm-b',
      student_code: 'MST019-SB',
      full_name: 'Student Beta',
      email: userStudentB.email,
      phone: '9000000003',
      course_id: courseA.id,
      tenant_id: tenantB,
      enrollment_status: 'Active',
      course_progress: 5,
      created_at: now,
      updated_at: now,
    } as unknown as Student;

    store.users = [
      userAdminA,
      userSuperA,
      userTrainerAssigned,
      userTrainerUnassigned,
      userAccountantA,
      userAdminB,
      userStudent1,
      userStudent2,
      userStudentB,
      userInactive,
      userEmailCollision,
    ];
    store.students = [student1, student2, studentB];
    store.courses = [courseA];
    store.quizzes = [quizA];
    store.quizQuestions = [questionA1];
    store.quizAttempts = [];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
    store.courses = savedCourses;
    store.quizzes = savedQuizzes;
    store.quizQuestions = savedQuestions;
    store.quizAttempts = savedAttempts;
  });

  it('rejects unauthenticated requests with 401 and zero side effects', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');
    const res = await submitQuizPost(makeRequest({ quiz_id: quizA.id, answers: { [questionA1.id]: 'b' } }));
    expect(res.status).toBe(401);
    expect(store.quizAttempts).toHaveLength(0);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('rejects inactive users with 403 and zero side effects', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');
    const res = await submitQuizPost(
      makeRequest({ quiz_id: quizA.id, answers: { [questionA1.id]: 'b' } }, makeAuthCookie(userInactive))
    );
    expect([401, 403]).toContain(res.status);
    expect(store.quizAttempts).toHaveLength(0);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('blocks staff without preview mode from recording attempts for body.student_id or students[0]', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');
    for (const actor of [userAdminA, userTrainerAssigned, userAccountantA]) {
      const withTarget = await submitQuizPost(
        makeRequest(
          { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' }, student_id: student2.id },
          makeAuthCookie(actor)
        )
      );
      expect(withTarget.status).toBe(403);

      const withoutTarget = await submitQuizPost(
        makeRequest(
          { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' } },
          makeAuthCookie(actor)
        )
      );
      expect(withoutTarget.status).toBe(403);
    }

    expect(store.quizAttempts).toHaveLength(0);
    expect(student1.course_progress).toBe(20);
    expect(student2.course_progress).toBe(10);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('allows authorized staff explicit preview mode without creating attempts or mutating progress', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');
    for (const actor of [userSuperA, userAdminA, userTrainerAssigned]) {
      const res = await submitQuizPost(
        makeRequest(
          { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' }, student_id: student2.id, preview: true },
          makeAuthCookie(actor)
        )
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.preview).toBe(true);
      expect(data.attempt).toBeNull();
      expect(data.evaluation.passed).toBe(true);
      expect(data.evaluation.percentage).toBe(100);
    }

    expect(store.quizAttempts).toHaveLength(0);
    expect(student1.course_progress).toBe(20);
    expect(student2.course_progress).toBe(10);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('rejects preview mode for unauthorized roles, unassigned trainers, and cross-tenant staff', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');
    for (const actor of [userTrainerUnassigned, userAccountantA, userAdminB, userStudent1]) {
      const res = await submitQuizPost(
        makeRequest(
          { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' }, preview: true },
          makeAuthCookie(actor)
        )
      );
      expect(res.status).toBe(403);
    }

    expect(store.quizAttempts).toHaveLength(0);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('blocks students from submitting for another student_id or via email collision', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog');

    const impersonateRes = await submitQuizPost(
      makeRequest(
        { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' }, student_id: student2.id },
        makeAuthCookie(userStudent1)
      )
    );
    expect(impersonateRes.status).toBe(403);

    const collisionStudent: Student = {
      id: 'mst019-student-collision',
      user_id: 'mst019-other-owner',
      admission_id: 'adm-c',
      admission_number: 'MST019-ADM-C',
      student_code: 'MST019-SC',
      full_name: 'Other Owner Student',
      email: userEmailCollision.email,
      phone: '9000000009',
      course_id: courseA.id,
      tenant_id: tenantA,
      joining_date: now.slice(0, 10),
      status: 'Active',
      total_fee: 10000,
      paid_amount: 10000,
      outstanding_amount: 0,
      attendance_percentage: 100,
      course_progress: 10,
      placement_status: 'Not Started',
      created_at: now,
      updated_at: now,
    };
    store.students.push(collisionStudent);

    const collisionRes = await submitQuizPost(
      makeRequest(
        { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' } },
        makeAuthCookie(userEmailCollision)
      )
    );
    expect(collisionRes.status).toBe(403);

    expect(store.quizAttempts).toHaveLength(0);
    expect(student2.course_progress).toBe(10);
    expect(store.persistSync).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('blocks cross-tenant student quiz submission with 403', async () => {
    const res = await submitQuizPost(
      makeRequest(
        { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' } },
        makeAuthCookie(userStudentB)
      )
    );
    expect(res.status).toBe(403);
    expect(store.quizAttempts).toHaveLength(0);
    expect(store.persistSync).not.toHaveBeenCalled();
  });

  it('rejects malformed payloads (blank quiz_id, array answers) with 400', async () => {
    const cookie = makeAuthCookie(userStudent1);
    const badQuiz = await submitQuizPost(makeRequest({ quiz_id: '   ', answers: { q: 'a' } }, cookie));
    expect(badQuiz.status).toBe(400);

    const arrayAnswers = await submitQuizPost(makeRequest({ quiz_id: quizA.id, answers: ['b'] }, cookie));
    expect(arrayAnswers.status).toBe(400);
  });

  it('records legitimate student submission for own student record and writes audit log', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    const res = await submitQuizPost(
      makeRequest(
        { quiz_id: quizA.id, answers: { [questionA1.id]: 'b' }, student_id: student1.id },
        makeAuthCookie(userStudent1)
      )
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.attempt.student_id).toBe(student1.id);
    expect(data.evaluation.passed).toBe(true);
    expect(store.quizAttempts).toHaveLength(1);
    expect(store.quizAttempts[0].student_id).toBe(student1.id);
    expect(store.persistSync).toHaveBeenCalledTimes(1);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ASSESSMENT_QUIZ_SUBMITTED',
        user_id: userStudent1.id,
        record_id: data.attempt.id,
      })
    );
  });

  it('ensures QuizRunnerModal does not fall back to local recordQuizAttempt on HTTP errors', () => {
    const modalSource = fs.readFileSync(
      path.join(process.cwd(), 'components/portal/quiz-runner-modal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain('Do not fall back to local attempt recording when the server rejects the request');
    expect(modalSource).toContain('data.preview === true');
  });
});
