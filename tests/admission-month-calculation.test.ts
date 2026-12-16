import { describe, it, expect } from 'vitest';
import {
  resolveConfirmedAdmissions,
  filterConfirmedAdmissionsForPeriod,
  getMonthlyAdmissionsBreakdown,
  getCounsellorAdmissionsBreakdown,
} from '@/lib/services/admission-calculation-service';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import { DEFAULT_INSTITUTES } from '@/lib/constants/institutes';
import { unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import type { Admission, Course, Student } from '@/types';

const NOW_DEC = new Date('2026-12-07T05:30:00.000Z'); // 2026-12-07 11:00 IST

const COURSES: Course[] = [
  {
    id: 'crs-fico',
    course_name: 'SAP S/4HANA FICO',
    course_code: 'FICO-01',
    description: 'FICO',
    duration_weeks: 12,
    category: 'SAP Functional',
    price: 45000,
    status: 'Published',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as Course,
];

const STUDENTS = [
  { id: 'stu-1', tenant_id: 'default', institute_id: 'inst-myerp-hub', course_id: 'crs-fico', status: 'Active' },
  { id: 'stu-2', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-fico', status: 'Active' },
  { id: 'stu-3', tenant_id: 'default', institute_id: 'inst-myerp-hub', course_id: 'crs-fico', status: 'Active' },
  { id: 'stu-4', tenant_id: 'default', institute_id: 'inst-tecopad', course_id: 'crs-fico', status: 'Active' },
  { id: 'stu-5', tenant_id: 'default', institute_id: 'inst-myerp-hub', course_id: 'crs-fico', status: 'Active' },
] as unknown as Student[];

const ADMISSIONS = [
  // adm-1: created in Dec, first verified payment in Nov (previous month) + 2nd installment in Dec
  {
    id: 'adm-1',
    admission_number: 'ADM-001',
    student_id: 'stu-1',
    institute_id: 'inst-myerp-hub',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-a',
    admission_date: '2026-12-05',
    created_at: '2026-12-05T10:00:00Z',
    status: 'Confirmed',
  },
  // Duplicate admission row for stu-1 (must be counted only once)
  {
    id: 'adm-1-dup',
    admission_number: 'ADM-001',
    student_id: 'stu-1',
    institute_id: 'inst-myerp-hub',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-a',
    admission_date: '2026-12-05',
    created_at: '2026-12-05T10:00:00Z',
    status: 'Confirmed',
  },
  // adm-2: created in Nov, only pending & rejected payments -> excluded from confirmed admission counts
  {
    id: 'adm-2',
    admission_number: 'ADM-002',
    student_id: 'stu-2',
    institute_id: 'inst-nextgen',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-b',
    admission_date: '2026-11-20',
    created_at: '2026-11-20T10:00:00Z',
    status: 'Pending',
  },
  // adm-3: only standalone SERVER_FEE payment -> excluded from admission month determination
  {
    id: 'adm-3',
    admission_number: 'ADM-003',
    student_id: 'stu-3',
    institute_id: 'inst-myerp-hub',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-a',
    admission_date: '2026-12-01',
    created_at: '2026-12-01T10:00:00Z',
    status: 'Confirmed',
  },
  // adm-4: first verified payment at 2026-11-30T18:30:00.000Z === 2026-12-01 00:00:00 IST (Dec in Asia/Kolkata)
  {
    id: 'adm-4',
    admission_number: 'ADM-004',
    student_id: 'stu-4',
    institute_id: 'inst-tecopad',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-b',
    admission_date: '2026-11-30',
    created_at: '2026-11-30T18:30:00Z',
    status: 'Confirmed',
  },
  // adm-5: verified_at in Dec, actual payment_date in Nov -> must be counted in Nov
  {
    id: 'adm-5',
    admission_number: 'ADM-005',
    student_id: 'stu-5',
    institute_id: 'inst-myerp-hub',
    course_id: 'crs-fico',
    counsellor_id: 'counsellor-a',
    admission_date: '2026-12-02',
    created_at: '2026-12-02T10:00:00Z',
    status: 'Confirmed',
  },
] as unknown as Admission[];

const PAYMENTS = [
  // adm-1 first payment in Nov (₹15,000)
  {
    id: 'pay-adm1-inst1',
    student_id: 'stu-1',
    admission_id: 'adm-1',
    institute_id: 'inst-myerp-hub',
    amount: 15000,
    payment_date: '2026-11-25',
    verified_at: '2026-12-02T10:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    payment_category: 'COURSE_FEE',
    receipt_number: 'REC-1',
  },
  // adm-1 2nd installment in Dec (₹10,000) -> must NOT move adm-1 to Dec or double count
  {
    id: 'pay-adm1-inst2',
    student_id: 'stu-1',
    admission_id: 'adm-1',
    institute_id: 'inst-myerp-hub',
    amount: 10000,
    payment_date: '2026-12-04',
    status: 'Success',
    verification_status: 'Verified',
    payment_category: 'COURSE_FEE',
    receipt_number: 'REC-2',
  },
  // adm-2 pending + rejected payments (must be excluded)
  {
    id: 'pay-adm2-pending',
    student_id: 'stu-2',
    admission_id: 'adm-2',
    institute_id: 'inst-nextgen',
    amount: 20000,
    payment_date: '2026-12-03',
    status: 'Pending',
    verification_status: 'Pending Verification',
    payment_category: 'COURSE_FEE',
    receipt_number: 'PENDING-3',
  },
  {
    id: 'pay-adm2-rejected',
    student_id: 'stu-2',
    admission_id: 'adm-2',
    institute_id: 'inst-nextgen',
    amount: 20000,
    payment_date: '2026-12-03',
    status: 'Rejected',
    verification_status: 'Rejected',
    payment_category: 'COURSE_FEE',
    receipt_number: 'REC-4',
  },
  // adm-3 standalone server fee (counts in collections, excluded from admission month)
  {
    id: 'pay-adm3-server',
    student_id: 'stu-3',
    admission_id: 'adm-3',
    institute_id: 'inst-myerp-hub',
    amount: 3000,
    payment_date: '2026-12-03',
    status: 'Success',
    verification_status: 'Verified',
    payment_category: 'SERVER_FEE',
    fee_category: 'Server Fee',
    receipt_number: 'REC-5',
  },
  // adm-4 boundary payment: 2026-12-01 00:00:00 IST
  {
    id: 'pay-adm4-boundary',
    student_id: 'stu-4',
    admission_id: 'adm-4',
    institute_id: 'inst-tecopad',
    amount: 25000,
    payment_date: '2026-11-30T18:30:00.000Z',
    status: 'Success',
    verification_status: 'Verified',
    payment_category: 'COURSE_FEE',
    receipt_number: 'REC-6',
  },
  // adm-5 actual payment_date in Nov, verified_at in Dec
  {
    id: 'pay-adm5-nov',
    student_id: 'stu-5',
    admission_id: 'adm-5',
    institute_id: 'inst-myerp-hub',
    amount: 18000,
    payment_date: '2026-11-29',
    verified_at: '2026-12-02T09:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    payment_category: 'COURSE_FEE',
    receipt_number: 'REC-7',
  },
];

describe('Centralized Admissions Month-Wise Calculation', () => {
  it('counts admissions by first verified admission-related payment date in Asia/Kolkata', () => {
    const unified = unifyDualLedgerPayments(PAYMENTS, [], { students: STUDENTS });
    const resolved = resolveConfirmedAdmissions(ADMISSIONS, unified, {
      students: STUDENTS,
      timeZone: 'Asia/Kolkata',
    });

    // December (This Month): only adm-4 (boundary 2026-12-01 IST)
    const decAdmissions = filterConfirmedAdmissionsForPeriod(
      resolved,
      'month',
      null,
      NOW_DEC,
      'Asia/Kolkata'
    );
    expect(decAdmissions.map((r) => r.admission.id)).toEqual(['adm-4']);

    // November (Last Month): adm-1 (first payment Nov 25, 2nd installment Dec 4) and adm-5 (payment_date Nov 29, verified Dec 2)
    const novAdmissions = filterConfirmedAdmissionsForPeriod(
      resolved,
      'last_month',
      null,
      NOW_DEC,
      'Asia/Kolkata'
    );
    expect(novAdmissions.map((r) => r.admission.id)).toEqual(['adm-1', 'adm-5']);

    // Monthly breakdown
    const monthly = getMonthlyAdmissionsBreakdown(resolved);
    expect(monthly).toEqual([
      { month: '2026-12', admissionsCount: 1, admissionIds: ['adm-4'] },
      { month: '2026-11', admissionsCount: 2, admissionIds: ['adm-1', 'adm-5'] },
    ]);

    // Counsellor-wise admissions for Nov vs Dec
    expect(
      getCounsellorAdmissionsBreakdown(resolved, 'last_month', null, NOW_DEC, 'Asia/Kolkata')
    ).toEqual([{ counsellorId: 'counsellor-a', admissionsCount: 2, admissionIds: ['adm-1', 'adm-5'] }]);

    expect(
      getCounsellorAdmissionsBreakdown(resolved, 'month', null, NOW_DEC, 'Asia/Kolkata')
    ).toEqual([{ counsellorId: 'counsellor-b', admissionsCount: 1, admissionIds: ['adm-4'] }]);
  });

  it('recalculates admission month when first payment is reversed/refunded', () => {
    // Reverse adm-1's Nov payment -> earliest remaining eligible verified payment is Dec 4 installment!
    const updatedPayments = PAYMENTS.map((p) =>
      p.id === 'pay-adm1-inst1'
        ? { ...p, status: 'Refunded', verification_status: 'Refunded' }
        : p
    );
    const unified = unifyDualLedgerPayments(updatedPayments, [], { students: STUDENTS });
    const resolved = resolveConfirmedAdmissions(ADMISSIONS, unified, {
      students: STUDENTS,
      timeZone: 'Asia/Kolkata',
    });

    const decIds = filterConfirmedAdmissionsForPeriod(
      resolved,
      'month',
      null,
      NOW_DEC,
      'Asia/Kolkata'
    ).map((r) => r.admission.id);
    expect(decIds).toEqual(['adm-1', 'adm-4']);

    const novIds = filterConfirmedAdmissionsForPeriod(
      resolved,
      'last_month',
      null,
      NOW_DEC,
      'Asia/Kolkata'
    ).map((r) => r.admission.id);
    expect(novIds).toEqual(['adm-5']);
  });

  it('reconciles Institute-wise Performance: admissions by first verified payment vs collections by all verified payments in period', () => {
    const res = computeExecutiveDashboardMetrics({
      period: 'month',
      instituteId: 'All',
      timeZone: 'Asia/Kolkata',
      now: NOW_DEC,
      institutes: DEFAULT_INSTITUTES,
      courses: COURSES,
      students: STUDENTS,
      admissions: ADMISSIONS,
      feeAccounts: [],
      payments: PAYMENTS,
      studentPayments: [],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      jobOpenings: [],
    });

    // In Dec:
    // - MyERP Hub: 0 new admissions (adm-1 was Nov, adm-3 is SERVER_FEE only, adm-5 was Nov),
    //   but ₹13,000 collections (₹10,000 installment + ₹3,000 server fee)!
    // - NextGen: 0 admissions, ₹0 collections (pending/rejected excluded)
    // - Tecopad: 1 admission (adm-4), ₹25,000 collections
    expect(res.enrollmentMetrics.newEnrollmentsCount).toBe(1);
    expect(res.instituteTotalAdmissions).toBe(1);
    expect(res.instituteTotalCollections).toBe(38000);
    expect(res.periodCollections).toBe(38000);
    expect(res.instituteBreakdown).toEqual([
      { id: 'inst-myerp-hub', name: 'MyERP Hub', amount: 13000, transactions: 2, admissions: 0 },
      { id: 'inst-nextgen', name: 'NextGen', amount: 0, transactions: 0, admissions: 0 },
      { id: 'inst-tecopad', name: 'Techno Pad', amount: 25000, transactions: 1, admissions: 1 },
      { id: 'unassigned', name: 'Not Assigned', amount: 0, transactions: 0, admissions: 0 },
    ]);
  });
});
