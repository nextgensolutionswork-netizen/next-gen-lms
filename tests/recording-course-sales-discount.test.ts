import { describe, it, expect, beforeEach } from 'vitest';
import {
  getDiscountPolicyForCourse,
  updateRecordingCourseDiscountPolicy,
} from '@/lib/services/fee-config-service';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { store } from '@/lib/services/data-store';
import type { Course, UserProfile } from '@/types';

const RECORDING_COURSE: Course = {
  id: 'b7a8d9ac-270b-4452-a169-655f817ff2b4',
  course_code: 'SAP-FICO-Recordings-107',
  course_name: 'SAP FICO Recordings',
  description: 'Recorded SAP FICO program',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 20000,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const NORMAL_COURSE: Course = {
  id: 'c1000000-0000-4000-a000-000000000102',
  course_code: 'SAP FICO 102',
  course_name: 'SAP FICO NORMAL TRAINING',
  description: 'Normal training',
  duration_weeks: 16,
  category: 'SAP Functional',
  price: 28000,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const COUNSELLOR: UserProfile = {
  id: 'cns-rec-1',
  full_name: 'Mohan Reddy',
  email: 'mohan@test.local',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
} as UserProfile;

describe('Sales Discount for Recording Courses', () => {
  beforeEach(() => {
    updateRecordingCourseDiscountPolicy({
      max_sales_discount: 6000,
      min_net_fee: 14000,
      course_overrides: undefined,
    });
    store.users = [COUNSELLOR];
    store.courses = [RECORDING_COURSE, NORMAL_COURSE];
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

  it('resolves recording course discount policy without hardcoding a universal ₹5,000 across all courses', () => {
    const recPolicy = getDiscountPolicyForCourse({ course: RECORDING_COURSE, courseFee: 20000 });
    expect(recPolicy.isRecordingCourse).toBe(true);
    expect(recPolicy.maxSalesDiscount).toBe(6000);
    expect(recPolicy.minNetFee).toBe(14000);

    // Course-specific override works dynamically
    updateRecordingCourseDiscountPolicy({
      course_overrides: {
        [RECORDING_COURSE.id]: { max_sales_discount: 3000, min_net_fee: 17000 },
      },
    });
    const overridden = getDiscountPolicyForCourse({ course: RECORDING_COURSE, courseFee: 20000 });
    expect(overridden.maxSalesDiscount).toBe(3000);
    expect(overridden.minNetFee).toBe(17000);

    // Normal & Personal Training policies remain unchanged (min ₹20,000)
    const normalPolicy = getDiscountPolicyForCourse({ course: NORMAL_COURSE, courseFee: 28000 });
    expect(normalPolicy.isRecordingCourse).toBe(false);
    expect(normalPolicy.minNetFee).toBe(20000);
    expect(normalPolicy.maxSalesDiscount).toBe(8000);
  });

  it('allows Counsellor to admit SAP FICO Recordings (₹20,000) with ₹5,000 discount without Super Admin approval and logs audit', async () => {
    const result = await createAdmissionWorkflow(
      {
        student_name: 'Recording Student A',
        phone: '+91 98765 43210',
        email: 'rec-a@example.test',
        dob: '2000-01-15',
        gender: 'Male',
        address: 'Hyderabad',
        city: 'Hyderabad',
        education: 'B.Tech',
        experience_years: 1,
        current_employment_status: 'Student',
        course_id: RECORDING_COURSE.id,
        training_mode: 'Online',
        admission_date: '2026-12-22',
        course_fee: 20000,
        discount: 5000,
        discount_reason: 'Recording launch offer',
        payment_plan: 'Full Payment',
        collect_initial_payment: false,
        counsellor_id: COUNSELLOR.id,
      },
      COUNSELLOR.id
    );

    expect(result.admission.net_payable).toBe(15000);
    expect(result.feeAccount.net_payable).toBe(15000);
    expect(store.studentFees[0].approval_status).toBe('Approved');
    expect(store.studentFees[0].is_payable).toBe(true);

    const discountAudit = store.auditLogs.find((a) => a.action === 'ADMISSION_DISCOUNT_APPLIED');
    expect(discountAudit).toBeDefined();
    expect(discountAudit?.user_id).toBe(COUNSELLOR.id);
    expect(discountAudit?.new_value).toMatchObject({
      original_fee: 20000,
      discount_amount: 5000,
      final_fee: 15000,
      within_sales_limit: true,
    });
  });

  it('routes recording discount exceeding Sales limit to Super Admin / Management fee approval workflow', async () => {
    await createAdmissionWorkflow(
      {
        student_name: 'Recording Student B',
        phone: '+91 98765 43211',
        email: 'rec-b@example.test',
        dob: '2000-02-20',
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
        discount: 7000,
        discount_reason: 'Special scholarship request',
        payment_plan: 'Full Payment',
        collect_initial_payment: false,
        counsellor_id: COUNSELLOR.id,
      },
      COUNSELLOR.id
    );

    expect(store.studentFees[0].final_payable).toBe(13000);
    expect(store.studentFees[0].approval_status).toBe('Pending Accountant Approval');
    expect(store.studentFees[0].discount_approval_level).toBe('Management');
    expect(store.studentFees[0].is_payable).toBe(false);
  });
});
