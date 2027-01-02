import { describe, it, expect, beforeEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  addRejoinFollowup,
  confirmStudentRejoin,
  isStudentPortalAccessRevoked,
  listRejoinCases,
  removeActiveChecklistForRevoke,
  revokeStudentAccess,
  RevokeRejoinError,
} from '@/lib/services/student-revoke-rejoin-service';
import { getOnboardingCases } from '@/lib/services/onboarding-service';
import type { UserProfile } from '@/types';

const salesUser: UserProfile = {
  id: 'usr-sales-test',
  email: 'sales.test@next-gen.com',
  full_name: 'Vineethaa Addala',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const onboardingUser: UserProfile = {
  id: 'usr-onb-test',
  email: 'onb.test@next-gen.com',
  full_name: 'Sneha Patel',
  role: 'onboarding_team',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const accountantUser: UserProfile = {
  id: 'usr-acc-test',
  email: 'acc.test@next-gen.com',
  full_name: 'Accounts Lead',
  role: 'accountant',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Student Revoke Access & Rejoining Workflow', () => {
  beforeEach(() => {
    store.studentAccessRejoinCases = [];
    store.studentRejoinFollowups = [];
    // Assign seeded students to salesUser so legacy workflow test exercises an authorized counsellor
    for (const s of store.students) {
      if (s.id === 'stu-01' || s.id === store.students[1]?.id) {
        s.counsellor_id = salesUser.id;
        const adm = store.admissions.find(
          (a) => a.id === s.admission_id || a.admission_number === s.admission_number
        );
        if (adm) adm.counsellor_id = salesUser.id;
      }
    }
    const stu = store.students.find((s) => s.id === 'stu-01');
    if (stu) {
      stu.portal_access_status = 'Active';
      stu.status = 'Active';
    }
    for (const c of store.onboardingCases) {
      if (c.student_id === 'stu-01') {
        c.checklist_removed_for_revoke = false;
      }
    }
  });

  it('enforces full end-to-end workflow: Sales Revoke -> Onboarding Checklist Removal -> Sales Follow-up -> Sales Rejoin', async () => {
    const targetStudent = store.students.find((s) => s.id === 'stu-01')!;
    const initialFee = targetStudent.outstanding_amount;
    const initialStatus = targetStudent.status;

    // 1. Unauthorized roles cannot revoke
    await expect(
      revokeStudentAccess({ studentId: 'stu-01', actor: onboardingUser })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      revokeStudentAccess({ studentId: 'stu-01', actor: accountantUser })
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. Sales revokes with empty Rejoin Date & empty Note
    const revokedCase = await revokeStudentAccess({
      studentId: 'stu-01',
      plannedRejoinDate: null,
      note: null,
      actor: salesUser,
    });
    expect(revokedCase.access_status).toBe('Revoked');
    expect(revokedCase.checklist_removal_status).toBe('Pending');
    expect(revokedCase.rejoin_case_status).toBe('Pending Checklist Removal');
    const updatedAfterRevoke = store.students.find((s) => s.id === 'stu-01')!;
    expect(updatedAfterRevoke.portal_access_status).toBe('Revoked');
    // Academic status and fees remain unchanged
    expect(updatedAfterRevoke.status).toBe(initialStatus);
    expect(updatedAfterRevoke.outstanding_amount).toBe(initialFee);

    // 3. Portal access is blocked immediately for revoked student
    const isBlocked = await isStudentPortalAccessRevoked({
      id: targetStudent.user_id || 'usr-stu-01',
      email: targetStudent.email,
      role: 'student',
    });
    expect(isBlocked).toBe(true);

    // 4. Duplicate active revoke prevented
    await expect(
      revokeStudentAccess({ studentId: 'stu-01', actor: salesUser })
    ).rejects.toMatchObject({ statusCode: 409 });

    // 5. Appears in Onboarding Pending Checklist Removal, NOT in Sales Wants to Rejoin
    const pendingOnb = await listRejoinCases(onboardingUser, { view: 'pending_checklist_removal' });
    expect(pendingOnb.some((c) => c.id === revokedCase.id)).toBe(true);

    const wantsBeforeRemoval = await listRejoinCases(salesUser, { view: 'wants_to_rejoin' });
    expect(wantsBeforeRemoval.some((c) => c.id === revokedCase.id)).toBe(false);

    // 6. Sales cannot confirm rejoin before checklist removal
    await expect(
      confirmStudentRejoin({ caseId: revokedCase.id, actor: salesUser })
    ).rejects.toMatchObject({ statusCode: 409 });

    // 7. Onboarding removes active checklist (and preserves historical checklist record)
    const afterRemoval = await removeActiveChecklistForRevoke({
      caseId: revokedCase.id,
      actor: onboardingUser,
    });
    expect(afterRemoval.checklist_removal_status).toBe('Completed');
    expect(afterRemoval.rejoin_case_status).toBe('Wants to Rejoin');
    expect(afterRemoval.access_status).toBe('Revoked');

    // Removed from active onboarding display, but preserved in store
    const activeOnbCases = await getOnboardingCases(onboardingUser);
    expect(activeOnbCases.some((c) => c.student_id === 'stu-01')).toBe(false);
    expect(store.onboardingCases.some((c) => c.student_id === 'stu-01')).toBe(true);

    // Duplicate checklist removal prevented
    await expect(
      removeActiveChecklistForRevoke({ caseId: revokedCase.id, actor: onboardingUser })
    ).rejects.toMatchObject({ statusCode: 409 });

    // 8. Now appears in Sales Wants to Rejoin
    const wantsAfterRemoval = await listRejoinCases(salesUser, { view: 'wants_to_rejoin' });
    expect(wantsAfterRemoval.some((c) => c.id === revokedCase.id)).toBe(true);

    // 9. Sales logs follow-up & sets planned rejoin date; access MUST stay Revoked
    const followupRes = await addRejoinFollowup({
      caseId: revokedCase.id,
      followupStatus: 'Rejoin Scheduled',
      plannedRejoinDate: '2026-12-25',
      nextFollowupDate: '2026-12-20',
      notes: 'Student confirmed returning next week',
      idempotencyKey: 'fu-key-1',
      actor: salesUser,
    });
    expect(followupRes.caseRecord.followup_status).toBe('Rejoin Scheduled');
    expect(followupRes.caseRecord.planned_rejoin_date).toBe('2026-12-25');
    expect(store.students.find((s) => s.id === 'stu-01')!.portal_access_status).toBe('Revoked');

    // 10. Onboarding CANNOT perform final rejoining
    await expect(
      confirmStudentRejoin({ caseId: revokedCase.id, actor: onboardingUser })
    ).rejects.toMatchObject({ statusCode: 403 });

    // 11. Sales confirms rejoining & restores portal access
    const rejoined = await confirmStudentRejoin({
      caseId: revokedCase.id,
      actualRejoinDate: '2026-12-18',
      note: 'Rejoined batch',
      actor: salesUser,
    });
    expect(rejoined.access_status).toBe('Active');
    expect(rejoined.rejoin_case_status).toBe('Rejoined');
    expect(store.students.find((s) => s.id === 'stu-01')!.portal_access_status).toBe('Active');

    const isStillBlocked = await isStudentPortalAccessRevoked({
      id: targetStudent.user_id || 'usr-stu-01',
      email: targetStudent.email,
      role: 'student',
    });
    expect(isStillBlocked).toBe(false);

    // Removed from active Wants to Rejoin, kept in Rejoined History
    const wantsAfterRejoin = await listRejoinCases(salesUser, { view: 'wants_to_rejoin' });
    expect(wantsAfterRejoin.some((c) => c.id === revokedCase.id)).toBe(false);
    const historyAfterRejoin = await listRejoinCases(salesUser, { view: 'history' });
    expect(historyAfterRejoin.some((c) => c.id === revokedCase.id)).toBe(true);

    // Duplicate rejoining prevented
    await expect(
      confirmStudentRejoin({ caseId: revokedCase.id, actor: salesUser })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it('handles explicit Mark Checklist Cleared when student has no active onboarding checklist', async () => {
    // Remove onboarding case for stu-02 in test store to simulate student without active checklist
    const stu2 = store.students[1];
    store.onboardingCases = store.onboardingCases.filter((c) => c.student_id !== stu2.id);

    const revoked = await revokeStudentAccess({ studentId: stu2.id, actor: salesUser });
    const pending = await listRejoinCases(onboardingUser, { view: 'pending_checklist_removal' });
    const found = pending.find((c) => c.id === revoked.id);
    expect(found?.has_active_checklist).toBe(false);
    expect(found?.checklist_status_label).toBe('No Active Checklist');

    const cleared = await removeActiveChecklistForRevoke({
      caseId: revoked.id,
      actor: onboardingUser,
    });
    expect(cleared.checklist_removal_mode).toBe('marked_cleared');
    expect(cleared.rejoin_case_status).toBe('Wants to Rejoin');
  });
});
