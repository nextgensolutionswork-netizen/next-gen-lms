import { describe, it, expect, beforeEach } from 'vitest';
import { hasPermission } from '@/lib/auth/rbac';
import {
  listModuleMockInterviews,
  recordModuleMockInterview,
  stripInternalNotesForStudent,
  updateModuleMockInterview,
} from '@/lib/services/mock-interview-service';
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
});

