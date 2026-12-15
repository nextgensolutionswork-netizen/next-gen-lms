import { describe, it, expect, beforeEach, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import { getOnboardingCases, getOnboardingKpis } from '@/lib/services/onboarding-service';
import type { UserProfile } from '@/types';

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return {
    ...actual,
    isLiveSupabaseEnabled: () => true,
  };
});

const superAdmin: UserProfile = {
  id: 'usr-sa-onb',
  email: 'sa@nexterp.test',
  full_name: 'Super Admin',
  role: 'super_admin',
  is_active: true,
  tenant_id: 'default',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe('Onboarding Orphaned Record Exclusion', () => {
  beforeEach(() => {
    store.students = [
      {
        id: 'stu-valid-1',
        admission_id: 'adm-valid-1',
        full_name: 'Genuine Student',
        email: 'genuine@test.com',
        phone: '9999999999',
        tenant_id: 'default',
        status: 'Active',
      } as any,
    ];
    store.admissions = [
      {
        id: 'adm-valid-1',
        admission_number: 'ADM-2026-0001',
        student_name: 'Genuine Student',
        tenant_id: 'default',
        status: 'Confirmed',
      } as any,
    ];
    store.onboardingCases = [
      {
        id: 'onb-valid-1',
        case_number: 'ONB-0001',
        admission_id: 'adm-valid-1',
        student_id: 'stu-valid-1',
        student_name: 'Genuine Student',
        status: 'pending',
        tenant_id: 'default',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: 'onb-orphan-deleted-student',
        case_number: 'ONB-0002',
        admission_id: 'adm-deleted-1',
        student_id: 'stu-deleted-1',
        student_name: 'Deleted Student',
        status: 'pending',
        tenant_id: 'default',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: 'onb-orphan-no-refs',
        case_number: 'ONB-0003',
        student_name: 'Orphan No Refs',
        status: 'in_progress',
        tenant_id: 'default',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
    ];
  });

  it('excludes orphaned onboarding cases whose student or admission was deleted while keeping genuine students', async () => {
    const cases = await getOnboardingCases(superAdmin);
    expect(cases).toHaveLength(1);
    expect(cases[0].id).toBe('onb-valid-1');
    expect(cases[0].student_name).toBe('Genuine Student');

    const kpis = await getOnboardingKpis(superAdmin);
    expect(kpis.total).toBe(1);
    expect(kpis.pending).toBe(1);
    expect(kpis.inProgress).toBe(0);
  });
});
