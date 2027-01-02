import { describe, it, expect, beforeEach } from 'vitest';
import {
  evaluateDiscountPolicy,
  getDiscountPolicyForCourse,
} from '@/lib/services/fee-config-service';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { store } from '@/lib/services/data-store';
import type { Course, UserProfile } from '@/types';

const COUNSELLOR: UserProfile = {
  id: 'cns-final-1',
  full_name: 'Mohan Reddy',
  email: 'mohan@test.local',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
} as UserProfile;

const SUPER_ADMIN: UserProfile = {
  id: 'sa-final-1',
  full_name: 'Dilip Super Admin',
  email: 'sa@test.local',
  role: 'super_admin',
  tenant_id: 'default',
  is_active: true,
} as UserProfile;

const TWELVE_COURSES: Array<{
  course: Course;
  standardFee: number;
  maxSalesDiscount: number;
  minSalesFee: number;
}> = [
  {
    course: {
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
    },
    standardFee: 28000,
    maxSalesDiscount: 8000,
    minSalesFee: 20000,
  },
  {
    course: {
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
    },
    standardFee: 35000,
    maxSalesDiscount: 5000,
    minSalesFee: 30000,
  },
  {
    course: {
      id: 'c1000000-0000-4000-a000-000000000103',
      course_code: 'SAP MM 103',
      course_name: 'SAP MM PERSONAL TRAINING',
      description: 'MM Personal',
      duration_weeks: 16,
      category: 'SAP Functional',
      price: 35000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 35000,
    maxSalesDiscount: 7000,
    minSalesFee: 28000,
  },
  {
    course: {
      id: 'c-sd-pt-1',
      course_code: 'SAP SD PT',
      course_name: 'SAP SD Personal Training',
      description: 'SD Personal',
      duration_weeks: 16,
      category: 'SAP Functional',
      price: 35000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 35000,
    maxSalesDiscount: 7000,
    minSalesFee: 28000,
  },
  {
    course: {
      id: 'b7a8d9ac-270b-4452-a169-655f817ff2b4',
      course_code: 'SAP-FICO-Recordings-107',
      course_name: 'SAP FICO Recordings',
      description: 'FICO Rec',
      duration_weeks: 12,
      category: 'SAP Functional',
      price: 20000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 20000,
    maxSalesDiscount: 6000,
    minSalesFee: 14000,
  },
  {
    course: {
      id: 'c-abap-rec-1',
      course_code: 'SAP-ABAP-Recordings',
      course_name: 'SAP ABAP Recordings',
      description: 'ABAP Rec',
      duration_weeks: 12,
      category: 'SAP Technical',
      price: 20000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 20000,
    maxSalesDiscount: 6000,
    minSalesFee: 14000,
  },
  {
    course: {
      id: '25692951-640f-4d00-aa11-a6e28c61f8fd',
      course_code: 'SAP-MM-Recordings-108',
      course_name: 'SAP MM Recordings',
      description: 'MM Rec',
      duration_weeks: 12,
      category: 'SAP Functional',
      price: 20000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 20000,
    maxSalesDiscount: 6000,
    minSalesFee: 14000,
  },
  {
    course: {
      id: 'bfe66de4-bff8-404c-8c1f-0e19f964953f',
      course_code: 'SAP-PLACEMENT-105',
      course_name: 'SAP FICO Direct Placement',
      description: 'FICO Placement',
      duration_weeks: 20,
      category: 'Enterprise Other',
      price: 35000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 35000,
    maxSalesDiscount: 5000,
    minSalesFee: 30000,
  },
  {
    course: {
      id: '0e8a4d3d-9062-41ce-bcfa-146d3e8a746c',
      course_code: 'SAP-MM-Direct-Placements-110',
      course_name: 'SAP MM Direct Placements',
      description: 'MM Placement',
      duration_weeks: 20,
      category: 'SAP Functional',
      price: 35000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 35000,
    maxSalesDiscount: 5000,
    minSalesFee: 30000,
  },
  {
    course: {
      id: 'c-sd-place-1',
      course_code: 'SAP-SD-Direct-Placements',
      course_name: 'SAP SD Direct Placements',
      description: 'SD Placement',
      duration_weeks: 20,
      category: 'SAP Functional',
      price: 35000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 35000,
    maxSalesDiscount: 5000,
    minSalesFee: 30000,
  },
  {
    course: {
      id: 'ffd5a71e-8493-44cb-81b9-142cf61bbde5',
      course_code: 'SAP-FICO-PLACEMENT-106',
      course_name: 'SAP FICO Training To Placement',
      description: 'T2P',
      duration_weeks: 20,
      category: 'Enterprise Other',
      price: 25000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 25000,
    maxSalesDiscount: 5000,
    minSalesFee: 20000,
  },
  {
    course: {
      id: 'd681d4ea-9e5f-470c-8079-405315605ad3',
      course_code: 'SAP-FICO-RealTime-111',
      course_name: 'SAP FICO Real Time',
      description: 'Real-Time L1/L2/L3',
      duration_weeks: 24,
      category: 'SAP Functional',
      price: 100000,
      status: 'Published',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    standardFee: 100000,
    maxSalesDiscount: 10000,
    minSalesFee: 90000,
  },
];

describe('Final 12-Course Discount Policy (Sales & Super Admin)', () => {
  beforeEach(() => {
    store.users = [COUNSELLOR, SUPER_ADMIN];
    store.courses = TWELVE_COURSES.map((c) => c.course);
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

  it('enforces exact limits across all 12 courses: 0, half, full, above-limit, and Super Admin 100%', () => {
    for (const item of TWELVE_COURSES) {
      const policy = getDiscountPolicyForCourse({ course: item.course, courseFee: item.standardFee });
      expect(policy.maxSalesDiscount).toBe(item.maxSalesDiscount);
      expect(policy.minNetFee).toBe(item.minSalesFee);

      // Zero discount
      const zeroEval = evaluateDiscountPolicy({ course: item.course, courseFee: item.standardFee, discount: 0, actorRole: 'counsellor' });
      expect(zeroEval.requiresSuperAdminApproval).toBe(false);
      expect(zeroEval.netPayable).toBe(item.standardFee);

      // Half Sales limit
      const half = Math.floor(item.maxSalesDiscount / 2);
      const halfEval = evaluateDiscountPolicy({ course: item.course, courseFee: item.standardFee, discount: half, actorRole: 'counsellor' });
      expect(halfEval.requiresSuperAdminApproval).toBe(false);
      expect(halfEval.netPayable).toBe(item.standardFee - half);

      // Full Sales limit
      const fullEval = evaluateDiscountPolicy({ course: item.course, courseFee: item.standardFee, discount: item.maxSalesDiscount, actorRole: 'counsellor' });
      expect(fullEval.requiresSuperAdminApproval).toBe(false);
      expect(fullEval.netPayable).toBe(item.minSalesFee);

      // Above Sales limit -> hard-blocked for Sales (no Super Admin approval workflow)
      const aboveEval = evaluateDiscountPolicy({ course: item.course, courseFee: item.standardFee, discount: item.maxSalesDiscount + 1000, actorRole: 'counsellor' });
      expect(aboveEval.exceedsCourseLimit).toBe(true);
      expect(aboveEval.requiresSuperAdminApproval).toBe(false);

      // Admin & Super Admin 100% discount -> allowed without approval, ₹0 final fee
      for (const adminRole of ['admin', 'super_admin'] as const) {
        const admEval = evaluateDiscountPolicy({ course: item.course, courseFee: item.standardFee, discount: item.standardFee, actorRole: adminRole });
        expect(admEval.requiresSuperAdminApproval).toBe(false);
        expect(admEval.isSuperAdminOverride).toBe(true);
        expect(admEval.netPayable).toBe(0);
      }
    }
  });

  it('approves Sales admission at full ₹6,000 recording discount and blocks ₹7,000 for Sales', async () => {
    const rec = TWELVE_COURSES[4].course; // SAP FICO Recordings (20000, max 6000)
    await createAdmissionWorkflow(
      {
        student_name: 'Rec Max Sales',
        phone: '+91 98765 11111',
        email: 'rec-max@example.test',
        dob: '2000-01-01',
        gender: 'Male',
        address: 'Hyderabad',
        city: 'Hyderabad',
        education: 'B.Tech',
        experience_years: 0,
        current_employment_status: 'Student',
        course_id: rec.id,
        training_mode: 'Online',
        admission_date: '2026-12-22',
        course_fee: 20000,
        discount: 6000,
        discount_reason: 'Max Sales discount',
        payment_plan: 'Full Payment',
        collect_initial_payment: false,
        counsellor_id: COUNSELLOR.id,
      },
      COUNSELLOR.id
    );
    expect(store.studentFees[0].final_payable).toBe(14000);
    expect(store.studentFees[0].approval_status).toBe('Approved');

    await expect(
      createAdmissionWorkflow(
        {
          student_name: 'Rec Above Sales',
          phone: '+91 98765 11112',
          email: 'rec-above@example.test',
          dob: '2000-01-01',
          gender: 'Male',
          address: 'Hyderabad',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 0,
          current_employment_status: 'Student',
          course_id: rec.id,
          training_mode: 'Online',
          admission_date: '2026-12-22',
          course_fee: 20000,
          discount: 7000,
          discount_reason: 'Exceeds limit',
          payment_plan: 'Full Payment',
          collect_initial_payment: false,
          counsellor_id: COUNSELLOR.id,
        },
        COUNSELLOR.id
      )
    ).rejects.toThrow(/Discount exceeds the Sales limit/i);
  });
});
