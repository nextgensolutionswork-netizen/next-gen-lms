import { describe, it, expect, beforeEach } from 'vitest';
import { evaluateDiscountPolicy } from '@/lib/services/fee-config-service';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { store } from '@/lib/services/data-store';
import type { Course, UserProfile } from '@/types';

const SUPER_ADMIN: UserProfile = {
  id: 'sa-disc-1',
  full_name: 'Dilip Super Admin',
  email: 'sa@test.local',
  role: 'super_admin',
  tenant_id: 'default',
  is_active: true,
} as UserProfile;

const COUNSELLOR: UserProfile = {
  id: 'cns-disc-1',
  full_name: 'Mohan Counsellor',
  email: 'mohan@test.local',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
} as UserProfile;

const NORMAL_COURSE: Course = {
  id: 'c1000000-0000-4000-a000-000000000102',
  course_code: 'SAP FICO 102',
  course_name: 'SAP FICO NORMAL TRAINING',
  description: 'Normal',
  duration_weeks: 16,
  category: 'SAP Functional',
  price: 28000,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const PERSONAL_COURSE: Course = {
  id: 'c1000000-0000-4000-a000-000000000101',
  course_code: 'SAP FICO 101',
  course_name: 'SAP FICO PERSONAL TRAINING',
  description: 'Personal',
  duration_weeks: 16,
  category: 'SAP Functional',
  price: 35000,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const RECORDING_COURSE: Course = {
  id: 'b7a8d9ac-270b-4452-a169-655f817ff2b4',
  course_code: 'SAP-FICO-Recordings-107',
  course_name: 'SAP FICO Recordings',
  description: 'Recordings',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 20000,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

describe('Super Admin Unlimited Discount Permission', () => {
  beforeEach(() => {
    store.users = [SUPER_ADMIN, COUNSELLOR];
    store.courses = [NORMAL_COURSE, PERSONAL_COURSE, RECORDING_COURSE];
    store.batches = [];
    store.admissions = [];
    store.students = [];
    store.feeAccounts = [];
    store.studentFees = [];
    store.installments = [];
    store.studentPayments = [];
    store.payments = [];
    store.receipts = [];
    store.onboardingCases = [];
    store.auditLogs = [];
  });

  it('evaluates 0%, 25%, 50%, 75%, and 100% discounts for Super Admin without separate approval', () => {
    for (const course of [NORMAL_COURSE, PERSONAL_COURSE, RECORDING_COURSE]) {
      for (const pct of [0, 0.25, 0.5, 0.75, 1]) {
        const discount = Math.round(course.price * pct);
        const evalRes = evaluateDiscountPolicy({
          course,
          courseFee: course.price,
          discount,
          actorRole: 'super_admin',
        });
        expect(evalRes.requiresSuperAdminApproval).toBe(false);
        expect(evalRes.netPayable).toBe(course.price - discount);
      }
    }
  });

  it('requires an override reason when Super Admin exceeds normal course limits', async () => {
    await expect(
      createAdmissionWorkflow(
        {
          student_name: 'No Reason SA',
          phone: '+91 98765 00001',
          email: 'sa-noreason@example.test',
          dob: '2000-01-01',
          gender: 'Male',
          address: 'Hyderabad',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 0,
          current_employment_status: 'Student',
          course_id: NORMAL_COURSE.id,
          training_mode: 'Online',
          admission_date: '2026-12-22',
          course_fee: 28000,
          discount: 14000,
          payment_plan: 'Full Payment',
          collect_initial_payment: false,
          counsellor_id: COUNSELLOR.id,
        },
        SUPER_ADMIN.id
      )
    ).rejects.toThrow(/Override reason is mandatory/i);
  });

  it('allows 100% scholarship (₹0 final fee) for Super Admin with zero receipts generated and full audit trail', async () => {
    const res = await createAdmissionWorkflow(
      {
        student_name: 'Scholarship Student',
        phone: '+91 98765 00002',
        email: 'scholarship@example.test',
        dob: '2000-05-10',
        gender: 'Female',
        address: 'Hyderabad',
        city: 'Hyderabad',
        education: 'B.Com',
        experience_years: 0,
        current_employment_status: 'Student',
        course_id: RECORDING_COURSE.id,
        training_mode: 'Online',
        admission_date: '2026-12-22',
        course_fee: 20000,
        discount: 20000,
        discount_reason: '100% Merit Scholarship approved by Management',
        payment_plan: 'Full Payment',
        collect_initial_payment: false,
        counsellor_id: COUNSELLOR.id,
      },
      SUPER_ADMIN.id
    );

    expect(res.admission.net_payable).toBe(0);
    expect(res.feeAccount.net_payable).toBe(0);
    expect(res.feeAccount.status).toBe('Paid');
    expect(store.studentFees[0].approval_status).toBe('Approved');
    expect(store.payments).toHaveLength(0);
    expect(store.receipts).toHaveLength(0);

    const audit = store.auditLogs.find((a) => a.action === 'ADMISSION_DISCOUNT_APPLIED');
    expect(audit?.new_value).toMatchObject({
      admission_id: res.admission.id,
      original_fee: 20000,
      discount_amount: 20000,
      final_fee: 0,
      super_admin_override: true,
      actor_user_id: SUPER_ADMIN.id,
    });
  });

  it('rejects negative discounts or discounts exceeding 100% of course fee', async () => {
    await expect(
      createAdmissionWorkflow(
        {
          student_name: 'Over 100%',
          phone: '+91 98765 00003',
          email: 'over100@example.test',
          dob: '2000-01-01',
          gender: 'Male',
          address: 'Hyderabad',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 0,
          current_employment_status: 'Student',
          course_id: RECORDING_COURSE.id,
          training_mode: 'Online',
          admission_date: '2026-12-22',
          course_fee: 20000,
          discount: 25000,
          discount_reason: 'Invalid',
          payment_plan: 'Full Payment',
          collect_initial_payment: false,
          counsellor_id: COUNSELLOR.id,
        },
        SUPER_ADMIN.id
      )
    ).rejects.toThrow(/cannot exceed the course fee/i);
  });

  it('blocks non-Admin Sales over-limit discounts and allows Admin without approval', () => {
    const evalCns = evaluateDiscountPolicy({
      course: RECORDING_COURSE,
      courseFee: 20000,
      discount: 10000,
      actorRole: 'counsellor',
    });
    expect(evalCns.exceedsCourseLimit).toBe(true);
    expect(evalCns.isSuperAdminOverride).toBe(false);
    expect(evalCns.requiresSuperAdminApproval).toBe(false);

    const evalAdmin = evaluateDiscountPolicy({
      course: RECORDING_COURSE,
      courseFee: 20000,
      discount: 20000,
      actorRole: 'admin',
    });
    expect(evalAdmin.isSuperAdminOverride).toBe(true);
    expect(evalAdmin.requiresSuperAdminApproval).toBe(false);
    expect(evalAdmin.netPayable).toBe(0);
  });
});
