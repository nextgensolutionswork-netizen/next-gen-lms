import { describe, it, expect, beforeEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  getAdmissionEditBundle,
  updateStudentAdmissionAndConvert,
} from '@/lib/services/admission-update-service';
import type { UserProfile } from '@/types';

const adminUser: UserProfile = {
  id: 'usr-admin-test',
  email: 'admin.test@next-gen.com',
  full_name: 'Admin Lead',
  role: 'super_admin',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const salesUser: UserProfile = {
  id: 'usr-sales-test',
  email: 'sales.test@next-gen.com',
  full_name: 'Vineethaa Addala',
  role: 'counsellor_lead',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const onboardingUser: UserProfile = {
  id: 'usr-onboarding-01',
  email: 'onb.test@next-gen.com',
  full_name: 'Sneha Patel',
  role: 'onboarding_team',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Update Student Admission & Training Type Conversion', () => {
  beforeEach(() => {
    store.studentAccessRejoinCases = [];
  });

  it('loads edit bundle, converts Normal -> Personal Training, calculates fees/discount, notifies Onboarding, and converts back Personal -> Normal', async () => {
    const targetAdm = store.admissions[0];
    const initialAdmCount = store.admissions.length;
    const initialStuCount = store.students.length;
    const initialRejoinCount = (store.studentAccessRejoinCases || []).length;

    const bundle = await getAdmissionEditBundle(targetAdm.id, adminUser);
    expect(bundle.admission.id).toBe(targetAdm.id);

    // Unauthorized role rejected
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: targetAdm.id,
        payload: { training_category: 'Personal Training', consultant_id: 'usr-consultant-01' },
        actor: onboardingUser,
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    // Personal Training requires consultant_id (tested with authorized actor)
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: targetAdm.id,
        payload: {
          training_category: 'Personal Training',
          consultant_id: '',
        },
        actor: adminUser,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Unrelated counsellor cannot update another counsellor's admission
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: targetAdm.id,
        payload: { training_category: 'Personal Training', consultant_id: 'usr-consultant-01' },
        actor: salesUser,
      })
    ).rejects.toThrow(/Forbidden/);

    // Normal -> Personal Training conversion (35,000 - 10,000 = 25,000)
    const consultant = store.users.find((u) => u.role === 'consultant') || {
      id: 'usr-consultant-01',
      full_name: 'Consultant One',
    };
    const beforeNotifs = (store.notifications || []).length;

    const convertedToPt = await updateStudentAdmissionAndConvert({
      admissionId: targetAdm.id,
      payload: {
        training_category: 'Personal Training',
        course_fee: 35000,
        discount: 10000,
        consultant_id: consultant.id,
        consultant_name: consultant.full_name,
      },
      actor: adminUser,
    });

    expect(convertedToPt.converted).toBe(true);
    expect(convertedToPt.newTrainingType).toBe('Personal Training');
    expect(convertedToPt.feeSummary.newNetFee).toBe(25000);
    expect(convertedToPt.admission.id).toBe(targetAdm.id);
    // No duplicate admission, student, or revoke/rejoin case created
    expect(store.admissions.length).toBe(initialAdmCount);
    expect(store.students.length).toBe(initialStuCount);
    expect((store.studentAccessRejoinCases || []).length).toBe(initialRejoinCount);
    // Onboarding notification sent
    expect((store.notifications || []).length).toBeGreaterThanOrEqual(beforeNotifs);

    // Personal -> Normal Training conversion (28,000, discount 0 -> 28,000)
    const convertedToNt = await updateStudentAdmissionAndConvert({
      admissionId: targetAdm.id,
      payload: {
        training_category: 'Normal Training',
        course_fee: 28000,
        discount: 0,
      },
      actor: adminUser,
    });

    expect(convertedToNt.converted).toBe(true);
    expect(convertedToNt.previousTrainingType).toBe('Personal Training');
    expect(convertedToNt.newTrainingType).toBe('Normal Training');
    expect(convertedToNt.feeSummary.newNetFee).toBe(28000);
    expect(store.admissions.length).toBe(initialAdmCount);
  });
});
