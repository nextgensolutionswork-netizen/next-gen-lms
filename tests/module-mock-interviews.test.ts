import { describe, it, expect, beforeEach } from 'vitest';
import { hasPermission } from '@/lib/auth/rbac';
import {
  listModuleMockInterviews,
  recordModuleMockInterview,
  stripInternalNotesForStudent,
  updateModuleMockInterview,
} from '@/lib/services/mock-interview-service';
import {
  getStudentDashboardProfile,
  upsertStudentDashboardProfile,
} from '@/lib/services/student-dashboard-service';
import { isMockSlotExpired } from '@/lib/utils/mock-slot-expiry';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

const consultantActor: UserProfile = {
  id: 'usr-consultant-1',
  tenant_id: 'default',
  email: 'consultant@nextgen.com',
  full_name: 'Riya Consultant',
  role: 'consultant',
  is_active: true,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe('Module-Wise Mock Interviews & Consultant Role', () => {
  beforeEach(() => {
    store.moduleMockInterviews = [];
  });

  it('grants mock interview permissions to consultant, trainer, placement_coordinator, admin, and super_admin, and read-only to student', () => {
    expect(hasPermission('consultant', 'mock_interviews:read')).toBe(true);
    expect(hasPermission('consultant', 'mock_interviews:write')).toBe(true);
    expect(hasPermission('consultant', 'students:read')).toBe(true);
    expect(hasPermission('consultant', 'accounts:write')).toBe(false);

    expect(hasPermission('trainer', 'mock_interviews:write')).toBe(true);
    expect(hasPermission('placement_coordinator', 'mock_interviews:write')).toBe(true);
    expect(hasPermission('student', 'mock_interviews:read')).toBe(true);
    expect(hasPermission('student', 'mock_interviews:write')).toBe(false);
    expect(hasPermission('accountant', 'mock_interviews:write')).toBe(false);
  });

  it('preserves full attempt history per student and module', async () => {
    const first = await recordModuleMockInterview(
      {
        student_id: 'stu-01',
        course_id: 'crs-fico-01',
        module_id: 'mod-01',
        batch_id: 'batch-fico-01',
        status: 'Not Cleared',
        score: 52,
        remarks: 'Needs stronger GL configuration practice.',
        internal_notes: 'Schedule retake next week.',
      },
      consultantActor
    );

    expect(first.attempt_number).toBe(1);
    expect(first.status).toBe('Not Cleared');

    const second = await recordModuleMockInterview(
      {
        student_id: 'stu-01',
        course_id: 'crs-fico-01',
        module_id: 'mod-01',
        batch_id: 'batch-fico-01',
        status: 'Cleared',
        score: 86,
        remarks: 'Cleared all scenario questions confidently.',
      },
      consultantActor
    );

    expect(second.attempt_number).toBe(2);
    expect(second.status).toBe('Cleared');

    const history = await listModuleMockInterviews({ student_id: 'stu-01', module_id: 'mod-01' });
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.attempt_number)).toEqual([2, 1]);

    const studentSafe = stripInternalNotesForStudent(history);
    expect((studentSafe[0] as any).internal_notes).toBeUndefined();
    expect((studentSafe[1] as any).internal_notes).toBeUndefined();
  });

  it('updates an existing mock interview record and rejects invalid scores', async () => {
    const rec = await recordModuleMockInterview(
      {
        student_id: 'stu-01',
        course_id: 'crs-fico-01',
        module_id: 'mod-02',
        status: 'Scheduled',
        remarks: 'Scheduled for Friday.',
      },
      consultantActor
    );

    const updated = await updateModuleMockInterview(
      rec.id,
      {
        status: 'Cleared',
        score: 91,
        remarks: 'Excellent FI-MM integration answers.',
      },
      consultantActor
    );

    expect(updated.status).toBe('Cleared');
    expect(updated.score).toBe(91);

    await expect(
      recordModuleMockInterview(
        {
          student_id: 'stu-01',
          course_id: 'crs-fico-01',
          module_id: 'mod-02',
          status: 'Cleared',
          score: 120,
          remarks: 'Invalid score',
        },
        consultantActor
      )
    ).rejects.toThrow('Score must be between 0 and 100.');
  });

  it('computes 8-parameter rubric total / 40, enforces max 10 mocks, and isolates student vs consultant dashboard fields', async () => {
    const rec = await recordModuleMockInterview(
      {
        student_id: 'stu-01',
        course_id: 'crs-fico-01',
        module_id: 'mod-03',
        topics: 'GL',
        status: 'Not Cleared',
        rubric_scores: {
          communication: 2,
          business_process: 2,
          configuration: 3,
          master_data: 3,
          transaction_data: 3,
          t_codes: 2,
          entries: 2,
          tables: 1,
        },
        remarks: 'Practice scenario handling and remock after 3 days.',
      },
      consultantActor
    );
    expect(rec.total_score).toBe(18);
    expect(rec.score).toBe(45);

    // Enforce max 10 mocks in total per student
    for (let i = 2; i <= 10; i++) {
      await recordModuleMockInterview(
        {
          student_id: 'stu-01',
          course_id: 'crs-fico-01',
          module_id: 'mod-03',
          status: 'Cleared',
          remarks: `Attempt ${i}`,
        },
        consultantActor
      );
    }
    await expect(
      recordModuleMockInterview(
        {
          student_id: 'stu-01',
          course_id: 'crs-fico-01',
          module_id: 'mod-03',
          status: 'Cleared',
          remarks: 'Attempt 11',
        },
        consultantActor
      )
    ).rejects.toThrow('Maximum limit of 10 mock interviews reached');

    // Field-level RBAC on Student Dashboard Profile
    store.studentDashboardProfiles = [];
    const studentActor: UserProfile = {
      id: 'usr-stu-01',
      tenant_id: 'default',
      email: 'student@nextgen.com',
      full_name: 'Student One',
      role: 'student',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const afterStudentSave = await upsertStudentDashboardProfile(
      'stu-01',
      {
        aadhar_full_name: 'Amit Kumar Gupta',
        highest_qualification: 'B.Com',
        course_duration: 'HACKED',
        support_time_slot: '6:00 AM',
      },
      studentActor
    );
    expect(afterStudentSave.aadhar_full_name).toBe('Amit Kumar Gupta');
    expect(afterStudentSave.highest_qualification).toBe('B.Com');
    expect(afterStudentSave.course_duration).toBeNull();
    expect(afterStudentSave.support_time_slot).toBeNull();

    const afterConsultantSave = await upsertStudentDashboardProfile(
      'stu-01',
      {
        course_duration: '90 days (planned)',
        consultant_name: 'Riya Consultant',
        support_time_slot: '9:00 AM',
        planned_start_date: '2026-12-07',
        actual_start_date: '2026-12-07',
      },
      consultantActor
    );
    expect(afterConsultantSave.course_duration).toBe('90 days (planned)');
    expect(afterConsultantSave.support_time_slot).toBe('9:00 AM');
    const fetched = await getStudentDashboardProfile('stu-01');
    expect(fetched.consultant_name).toBe('Riya Consultant');
  });

  it('treats mock interview slots as expired once their date and end time pass', () => {
    const now = new Date('2026-12-17T14:00:00+05:30');
    expect(
      isMockSlotExpired({ slot_date: '2026-12-13', slot_time: '09:00 AM - 01:00 PM' }, now)
    ).toBe(true);
    expect(
      isMockSlotExpired({ slot_date: '2026-12-17', slot_time: '09:00 AM - 01:00 PM' }, now)
    ).toBe(true);
    expect(
      isMockSlotExpired({ slot_date: '2026-12-17', slot_time: '01:00 PM - 05:00 PM' }, now)
    ).toBe(false);
    expect(
      isMockSlotExpired({ slot_date: '2026-12-18', slot_time: '09:00 AM - 01:00 PM' }, now)
    ).toBe(false);
  });
});

