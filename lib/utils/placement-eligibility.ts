import { isFinalMockModule } from '@/lib/utils/module-labels';
import type { CourseModule, ModuleMockInterview, PlacementEnrollment } from '@/types';

/**
 * Statuses that indicate a Final Mock interview was actually conducted and evaluated.
 * Scheduled, Pending, and Absent NEVER qualify as completed.
 */
export const COMPLETED_FINAL_MOCK_STATUSES = new Set([
  'Cleared',
  'Not Cleared',
  'Reattempt',
]);

export interface FinalMockPlacementEligibility {
  eligible: boolean;
  alreadyTransferred: boolean;
  finalMockModuleId: string | null;
  finalMockStatus: string;
  finalMockDate: string | null;
  finalMockScore: number | null;
  finalMockRemarks: string | null;
  evaluatedBy: string | null;
  evaluatedByName: string | null;
  transferStatus: 'Transferred' | 'Eligible' | 'Not Eligible';
  reason: string;
}

export function evaluateFinalMockPlacementEligibility(params: {
  modules: Pick<CourseModule, 'id' | 'title'>[];
  interviews: ModuleMockInterview[];
  existingEnrollment?: PlacementEnrollment | null;
  consultantStudentStatus?: string | null;
}): FinalMockPlacementEligibility {
  const { modules, interviews, existingEnrollment, consultantStudentStatus } = params;

  const finalMockModuleIds = new Set(
    (modules || [])
      .filter((m) => isFinalMockModule(m?.title))
      .map((m) => String(m.id))
  );

  // Match interviews linked to a Final Mock module (or if no module metadata exists, check none)
  const finalMockInterviews = (interviews || [])
    .filter((iv) => finalMockModuleIds.has(String(iv.module_id)))
    .sort((a, b) => {
      const tA = new Date(a.interview_date || a.created_at || 0).getTime();
      const tB = new Date(b.interview_date || b.created_at || 0).getTime();
      if (tB !== tA) return tB - tA;
      return (b.attempt_number || 1) - (a.attempt_number || 1);
    });

  // Prefer the latest completed evaluation if one exists; otherwise take the latest attempt
  const latestCompleted = finalMockInterviews.find((iv) =>
    COMPLETED_FINAL_MOCK_STATUSES.has(iv.status)
  );
  const effectiveMock = latestCompleted || finalMockInterviews[0] || null;

  const alreadyTransferred = Boolean(
    existingEnrollment ||
      consultantStudentStatus === 'Moved to Placements' ||
      consultantStudentStatus === 'Placements' ||
      consultantStudentStatus === 'Placed'
  );

  const firstFinalModuleId =
    effectiveMock?.module_id || Array.from(finalMockModuleIds)[0] || null;

  const baseInfo = {
    finalMockModuleId: firstFinalModuleId,
    finalMockStatus: effectiveMock?.status || 'Not Started',
    finalMockDate: effectiveMock?.interview_date || null,
    finalMockScore:
      effectiveMock?.total_score ?? effectiveMock?.score ?? null,
    finalMockRemarks: effectiveMock?.remarks || null,
    evaluatedBy: effectiveMock?.evaluated_by || null,
    evaluatedByName: effectiveMock?.evaluated_by_name || null,
  };

  if (alreadyTransferred) {
    return {
      ...baseInfo,
      eligible: false,
      alreadyTransferred: true,
      transferStatus: 'Transferred',
      reason: 'Student has already been transferred to Placement.',
    };
  }

  if (finalMockModuleIds.size === 0) {
    return {
      ...baseInfo,
      eligible: false,
      alreadyTransferred: false,
      transferStatus: 'Not Eligible',
      reason: 'Final Mock module is not configured for this student\'s course.',
    };
  }

  if (!effectiveMock) {
    return {
      ...baseInfo,
      eligible: false,
      alreadyTransferred: false,
      transferStatus: 'Not Eligible',
      reason: 'Final Mock interview has not been conducted yet.',
    };
  }

  if (effectiveMock.status === 'Scheduled' || effectiveMock.status === 'Pending') {
    return {
      ...baseInfo,
      eligible: false,
      alreadyTransferred: false,
      transferStatus: 'Not Eligible',
      reason: `Final Mock interview is currently ${effectiveMock.status}. Complete and evaluate the Final Mock before moving to Placement.`,
    };
  }

  if (effectiveMock.status === 'Absent') {
    return {
      ...baseInfo,
      eligible: false,
      alreadyTransferred: false,
      transferStatus: 'Not Eligible',
      reason: 'Student was marked Absent for the Final Mock. Conduct and evaluate the Final Mock before moving to Placement.',
    };
  }

  if (COMPLETED_FINAL_MOCK_STATUSES.has(effectiveMock.status)) {
    return {
      ...baseInfo,
      eligible: true,
      alreadyTransferred: false,
      transferStatus: 'Eligible',
      reason: `Final Mock interview completed (${effectiveMock.status}). Student is eligible to move to Placement.`,
    };
  }

  return {
    ...baseInfo,
    eligible: false,
    alreadyTransferred: false,
    transferStatus: 'Not Eligible',
    reason: 'Final Mock interview completion is required before moving to Placement.',
  };
}
