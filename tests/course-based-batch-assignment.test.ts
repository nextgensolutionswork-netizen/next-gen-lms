import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import {
  NORMAL_BATCH_TIMING_OPTIONS,
  PERSONAL_TRAINING_DEFAULT_SENTINEL,
  isPersonalTrainingBatch,
  isPersonalTrainingCourse,
} from '@/lib/utils/batch-slots';
import type { Admission, Batch, Course, Student, UserProfile } from '@/types';

describe('Course-Based Automatic Batch Assignment', () => {
  let initialAdmissions: Admission[];
  let initialStudents: Student[];
  let initialBatches: Batch[];
  let initialCourses: Course[];
  let initialUsers: UserProfile[];

  const adminActor: UserProfile = {
    id: '00000000-0000-4000-a000-000000000301',
    tenant_id: 'default',
    email: 'pt.admin@test.local',
    full_name: 'PT Admin',
    role: 'admin',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  const ptMmCourse: Course = {
    id: 'crs-mm-pt-103',
    course_code: 'SAP MM 103',
    course_name: 'SAP MM PERSONAL TRAINING',
    description: '1:1 SAP MM Personal Training',
    duration_weeks: 12,
    category: 'SAP Functional',
    price: 50000,
    modules_count: 6,
    status: 'Published',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  const ptFicoCourse: Course = {
    id: 'crs-fico-pt-101',
    course_code: 'SAP FICO 101',
    course_name: 'SAP FICO PERSONAL TRAINING',
    description: '1:1 SAP FICO Personal Training',
    duration_weeks: 12,
    category: 'SAP Functional',
    price: 50000,
    modules_count: 6,
    status: 'Published',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  beforeEach(() => {
    initialAdmissions = JSON.parse(JSON.stringify(store.admissions || []));
    initialStudents = JSON.parse(JSON.stringify(store.students || []));
    initialBatches = JSON.parse(JSON.stringify(store.batches || []));
    initialCourses = JSON.parse(JSON.stringify(store.courses || []));
    initialUsers = JSON.parse(JSON.stringify(store.users || []));
    store.courses = [...initialCourses, ptMmCourse, ptFicoCourse];
    store.users = [...initialUsers, adminActor];
  });

  afterEach(() => {
    store.admissions = initialAdmissions;
    store.students = initialStudents;
    store.batches = initialBatches;
    store.courses = initialCourses;
    store.users = initialUsers;
  });

  it('classifies Personal Training vs Normal Training courses and includes approved Normal timings with 2 PM', () => {
    expect(isPersonalTrainingCourse(ptMmCourse)).toBe(true);
    expect(isPersonalTrainingCourse(ptFicoCourse)).toBe(true);
    expect(isPersonalTrainingCourse({ course_name: 'SAP S/4HANA Finance (FICO)' })).toBe(false);

    expect(NORMAL_BATCH_TIMING_OPTIONS.map((o) => o.value)).toEqual([
      '9 AM',
      '10 AM',
      '11 AM',
      '12 PM',
      '2 PM',
      '3 PM',
      '4 PM',
    ]);
  });

  it('auto-assigns Personal Training batch without duplicates and rejects mismatched regular/PT batches', async () => {
    // 1. Create admission for SAP MM PERSONAL TRAINING using sentinel -> auto-creates canonical PT batch
    const res1 = await createAdmissionWorkflow(
      {
        student_name: 'PT Student One',
        phone: '9876522201',
        email: 'pt1@example.com',
        dob: '1997-05-10',
        gender: 'Male',
        address: 'Madhapur, Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        education: 'B.Tech',
        experience_years: 2,
        current_employment_status: 'Employed',
        course_id: ptMmCourse.id,
        training_mode: 'Online',
        batch_id: PERSONAL_TRAINING_DEFAULT_SENTINEL,
        admission_date: '2026-12-08',
        course_fee: 50000,
        discount: 0,
        payment_plan: 'Full Payment',
        counsellor_id: store.users.find((u) => u.role === 'counsellor' && u.is_active)?.id,
      },
      adminActor.id
    );

    expect(res1.admission.batch_id).toBeTruthy();
    expect(res1.student.batch_id).toBe(res1.admission.batch_id);
    expect(res1.student.batch_name).toBe('Personal Training');
    expect(res1.student.dob).toBe('1997-05-10');

    // 2. Second student in same PT course reuses the SAME canonical PT batch (no duplicate batch created)
    const ptBatchCountBefore = store.batches.filter((b) => b.course_id === ptMmCourse.id).length;
    const res2 = await createAdmissionWorkflow(
      {
        student_name: 'PT Student Two',
        phone: '9876522202',
        email: 'pt2@example.com',
        dob: '1998-06-12',
        gender: 'Female',
        address: 'Gachibowli, Hyderabad',
        city: 'Hyderabad',
        state: 'Telangana',
        education: 'MBA',
        experience_years: 1,
        current_employment_status: 'Employed',
        course_id: ptMmCourse.id,
        training_mode: 'Online',
        batch_id: PERSONAL_TRAINING_DEFAULT_SENTINEL,
        admission_date: '2026-12-08',
        course_fee: 50000,
        discount: 0,
        payment_plan: 'Full Payment',
        counsellor_id: store.users.find((u) => u.role === 'counsellor' && u.is_active)?.id,
      },
      adminActor.id
    );
    const ptBatchCountAfter = store.batches.filter((b) => b.course_id === ptMmCourse.id).length;
    expect(ptBatchCountAfter).toBe(ptBatchCountBefore);
    expect(res2.admission.batch_id).toBe(res1.admission.batch_id);

    // 3. Reject assigning a Normal Training course to a Personal Training batch
    const normalCourse = store.courses.find((c) => !isPersonalTrainingCourse(c));
    expect(normalCourse).toBeTruthy();
    const ptBatch = store.batches.find((b) => b.id === res1.admission.batch_id);
    expect(isPersonalTrainingBatch(ptBatch)).toBe(true);

    await expect(
      createAdmissionWorkflow(
        {
          student_name: 'Mismatched Student',
          phone: '9876522203',
          email: 'mismatch@example.com',
          dob: '1999-01-01',
          gender: 'Male',
          address: 'Pune',
          city: 'Pune',
          state: 'Maharashtra',
          education: 'B.Com',
          experience_years: 0,
          current_employment_status: 'Student',
          course_id: normalCourse!.id,
          training_mode: 'Online',
          batch_id: ptBatch!.id,
          admission_date: '2026-12-08',
          course_fee: 30000,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: store.users.find((u) => u.role === 'counsellor' && u.is_active)?.id,
        },
        adminActor.id
      )
    ).rejects.toThrow(/Course-Batch Mismatch/i);
  });
});
