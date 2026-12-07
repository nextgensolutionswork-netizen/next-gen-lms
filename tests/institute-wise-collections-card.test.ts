import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import { DEFAULT_INSTITUTES } from '@/lib/constants/institutes';
import type { Course, Student, Admission, InstituteBrand } from '@/types';

const NOW_IST_DEC = new Date('2026-12-07T05:30:00.000Z'); // 2026-12-07 11:00:00 IST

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
  {
    id: 'crs-mm',
    course_name: 'SAP S/4HANA MM',
    course_code: 'MM-01',
    description: 'MM',
    duration_weeks: 12,
    category: 'SAP Functional',
    price: 40000,
    status: 'Published',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as Course,
];

const STUDENTS = [
  {
    id: 'stu-myerp',
    tenant_id: 'default',
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    student_id: 'LMS-1',
    full_name: 'Student MyERP',
    email: 'myerp@test.edu',
    phone: '9000000001',
    course_id: 'crs-fico',
    status: 'Active',
    enrollment_date: '2026-12-01',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'stu-nextgen',
    tenant_id: 'default',
    institute_id: 'inst-nextgen',
    institute_name: 'NextGen',
    student_id: 'LMS-2',
    full_name: 'Student NextGen',
    email: 'nextgen@test.edu',
    phone: '9000000002',
    course_id: 'crs-mm',
    status: 'Active',
    enrollment_date: '2026-12-01',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'stu-tecopad',
    tenant_id: 'default',
    institute_id: 'inst-tecopad',
    institute_name: 'Tecopad',
    student_id: 'LMS-3',
    full_name: 'Student Tecopad',
    email: 'tecopad@test.edu',
    phone: '9000000003',
    course_id: 'crs-fico',
    status: 'Active',
    enrollment_date: '2026-12-01',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  {
    id: 'stu-unassigned',
    tenant_id: 'default',
    student_id: 'LMS-4',
    full_name: 'Student Unassigned',
    email: 'unassigned@test.edu',
    phone: '9000000004',
    course_id: 'crs-mm',
    status: 'Active',
    enrollment_date: '2026-12-01',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
] as unknown as Student[];

const ADMISSIONS: Admission[] = [];

const SAMPLE_PAYMENTS = [
  // Approved MyERP Hub (₹25,000)
  {
    id: 'pay-1',
    student_id: 'stu-myerp',
    course_id: 'crs-fico',
    amount: 25000,
    payment_date: '2026-12-02',
    created_at: '2026-12-05T00:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1001',
  },
  // Approved NextGen (₹15,000)
  {
    id: 'pay-2',
    student_id: 'stu-nextgen',
    course_id: 'crs-mm',
    amount: 15000,
    payment_date: '2026-12-03',
    created_at: '2026-12-03T00:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1002',
  },
  // Approved Tecopad (₹10,000)
  {
    id: 'pay-3',
    student_id: 'stu-tecopad',
    course_id: 'crs-fico',
    amount: 10000,
    payment_date: '2026-12-04',
    created_at: '2026-12-04T00:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1003',
  },
  // Approved Not Assigned (₹5,000)
  {
    id: 'pay-4',
    student_id: 'stu-unassigned',
    course_id: 'crs-mm',
    amount: 5000,
    payment_date: '2026-12-05',
    created_at: '2026-12-05T00:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1004',
  },
  // Pending payment (must be excluded)
  {
    id: 'pay-pending',
    student_id: 'stu-myerp',
    course_id: 'crs-fico',
    amount: 9999,
    payment_date: '2026-12-05',
    status: 'Pending',
    verification_status: 'Pending Verification',
    receipt_number: 'PENDING-1005',
  },
  // Rejected payment (must be excluded)
  {
    id: 'pay-rejected',
    student_id: 'stu-nextgen',
    course_id: 'crs-mm',
    amount: 8888,
    payment_date: '2026-12-05',
    status: 'Rejected',
    verification_status: 'Rejected',
    receipt_number: 'REC-1006',
  },
  // Refunded / Voided payment (must be excluded)
  {
    id: 'pay-refunded',
    student_id: 'stu-tecopad',
    course_id: 'crs-fico',
    amount: 7777,
    payment_date: '2026-12-05',
    status: 'Refunded',
    verification_status: 'Refunded',
    receipt_number: 'REC-1007',
  },
  // Previous month payment (payment_date in Nov, even though created_at is Dec -> excluded from Dec 'month')
  {
    id: 'pay-prev-month',
    student_id: 'stu-myerp',
    course_id: 'crs-fico',
    amount: 12000,
    payment_date: '2026-11-28',
    created_at: '2026-12-01T10:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1008',
  },
];

// Duplicate of pay-1 in studentPayments ledger (must not be double-counted)
const DUPLICATE_STUDENT_PAYMENTS = [
  {
    id: 'pay-1',
    student_id: 'stu-myerp',
    course_id: 'crs-fico',
    amount: 25000,
    payment_date: '2026-12-02',
    created_at: '2026-12-05T00:00:00Z',
    status: 'Success',
    verification_status: 'Verified',
    receipt_number: 'REC-1001',
  },
];

describe('Executive Dashboard — Institute-Wise Collections Card', () => {
  it('computes All Institutes consolidated breakdown and reconciles across all 3 components', () => {
    const res = computeExecutiveDashboardMetrics({
      period: 'month',
      instituteId: 'All',
      timeZone: 'Asia/Kolkata',
      now: NOW_IST_DEC,
      institutes: DEFAULT_INSTITUTES,
      courses: COURSES,
      students: STUDENTS,
      admissions: ADMISSIONS,
      feeAccounts: [],
      payments: SAMPLE_PAYMENTS,
      studentPayments: DUPLICATE_STUDENT_PAYMENTS,
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      jobOpenings: [],
    });

    expect(res.instituteBreakdown).toEqual([
      { id: 'inst-myerp-hub', name: 'MyERP Hub', amount: 25000, transactions: 1, admissions: 0 },
      { id: 'inst-nextgen', name: 'NextGen', amount: 15000, transactions: 1, admissions: 0 },
      { id: 'inst-tecopad', name: 'Tecopad', amount: 10000, transactions: 1, admissions: 0 },
      { id: 'unassigned', name: 'Not Assigned', amount: 5000, transactions: 1, admissions: 0 },
    ]);

    // Financial Reconciliation: Institute Total === Period Collections === Course Reconciliation Total
    const courseTotal = res.courseBreakdown.reduce((sum, c) => sum + c.amount, 0);
    expect(res.instituteTotalCollections).toBe(55000);
    expect(res.periodCollections).toBe(55000);
    expect(courseTotal).toBe(55000);
  });

  it('filters correctly for individual institutes and Not Assigned', () => {
    const cases: Array<{ filter: string; expectedId: string; expectedName: string; expectedAmount: number }> = [
      { filter: 'inst-myerp-hub', expectedId: 'inst-myerp-hub', expectedName: 'MyERP Hub', expectedAmount: 25000 },
      { filter: 'inst-nextgen', expectedId: 'inst-nextgen', expectedName: 'NextGen', expectedAmount: 15000 },
      { filter: 'inst-tecopad', expectedId: 'inst-tecopad', expectedName: 'Tecopad', expectedAmount: 10000 },
      { filter: 'unassigned', expectedId: 'unassigned', expectedName: 'Not Assigned', expectedAmount: 5000 },
    ];

    for (const c of cases) {
      const res = computeExecutiveDashboardMetrics({
        period: 'month',
        instituteId: c.filter,
        timeZone: 'Asia/Kolkata',
        now: NOW_IST_DEC,
        institutes: DEFAULT_INSTITUTES,
        courses: COURSES,
        students: STUDENTS,
        admissions: ADMISSIONS,
        feeAccounts: [],
        payments: SAMPLE_PAYMENTS,
        studentPayments: DUPLICATE_STUDENT_PAYMENTS,
        studentFees: [],
        receipts: [],
        expenses: [],
        leads: [],
        batches: [],
        jobOpenings: [],
      });

      expect(res.instituteBreakdown).toHaveLength(1);
      expect(res.instituteBreakdown[0]).toMatchObject({
        id: c.expectedId,
        name: c.expectedName,
        amount: c.expectedAmount,
      });
      expect(res.instituteTotalCollections).toBe(c.expectedAmount);
      expect(res.periodCollections).toBe(c.expectedAmount);
      expect(res.courseBreakdown.reduce((s, r) => s + r.amount, 0)).toBe(c.expectedAmount);
    }
  });

  it('respects Asia/Kolkata month-end timezone boundaries and last_month filter', () => {
    // 2026-11-30T18:30:00.000Z === 2026-12-01 00:00:00 IST (belongs to December, NOT November)
    // 2026-11-30T18:29:59.000Z === 2026-11-30 23:59:59 IST (belongs to November)
    const boundaryPayments = [
      {
        id: 'pay-dec-midnight-ist',
        student_id: 'stu-myerp',
        course_id: 'crs-fico',
        amount: 20000,
        payment_date: '2026-11-30T18:30:00.000Z',
        status: 'Success',
        verification_status: 'Verified',
      },
      {
        id: 'pay-nov-last-sec-ist',
        student_id: 'stu-nextgen',
        course_id: 'crs-mm',
        amount: 12000,
        payment_date: '2026-11-30T18:29:59.000Z',
        status: 'Success',
        verification_status: 'Verified',
      },
    ];

    const decRes = computeExecutiveDashboardMetrics({
      period: 'month',
      instituteId: 'All',
      timeZone: 'Asia/Kolkata',
      now: NOW_IST_DEC,
      institutes: DEFAULT_INSTITUTES,
      courses: COURSES,
      students: STUDENTS,
      admissions: [],
      feeAccounts: [],
      payments: boundaryPayments,
      studentPayments: [],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      jobOpenings: [],
    });
    expect(decRes.instituteTotalCollections).toBe(20000);
    expect(decRes.instituteBreakdown.find((r) => r.id === 'inst-myerp-hub')?.amount).toBe(20000);
    expect(decRes.instituteBreakdown.find((r) => r.id === 'inst-nextgen')?.amount).toBe(0);

    const novRes = computeExecutiveDashboardMetrics({
      period: 'last_month',
      instituteId: 'All',
      timeZone: 'Asia/Kolkata',
      now: NOW_IST_DEC,
      institutes: DEFAULT_INSTITUTES,
      courses: COURSES,
      students: STUDENTS,
      admissions: [],
      feeAccounts: [],
      payments: boundaryPayments,
      studentPayments: [],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      jobOpenings: [],
    });
    expect(novRes.instituteTotalCollections).toBe(12000);
    expect(novRes.instituteBreakdown.find((r) => r.id === 'inst-nextgen')?.amount).toBe(12000);
    expect(novRes.instituteBreakdown.find((r) => r.id === 'inst-myerp-hub')?.amount).toBe(0);
  });

  it('handles zero collections and dynamic institute master names cleanly', () => {
    const customInstitutes: InstituteBrand[] = [
      {
        id: 'inst-custom-1',
        name: 'Enterprise Academy',
        code: 'EA',
        is_active: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];

    const res = computeExecutiveDashboardMetrics({
      period: 'month',
      instituteId: 'All',
      timeZone: 'Asia/Kolkata',
      now: NOW_IST_DEC,
      institutes: customInstitutes,
      courses: COURSES,
      students: [],
      admissions: [],
      feeAccounts: [],
      payments: [],
      studentPayments: [],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      jobOpenings: [],
    });

    expect(res.instituteBreakdown).toEqual([
      { id: 'inst-custom-1', name: 'Enterprise Academy', amount: 0, transactions: 0, admissions: 0 },
      { id: 'unassigned', name: 'Not Assigned', amount: 0, transactions: 0, admissions: 0 },
    ]);
    expect(res.instituteTotalCollections).toBe(0);
  });

  it('removes Net Operating Balance card and renders Institute-Wise Collections card without ₹0 fallback on error', () => {
    const dashboardSource = fs.readFileSync(
      path.join(process.cwd(), 'app/(dashboard)/dashboard/page.tsx'),
      'utf8'
    );

    expect(dashboardSource).not.toContain('Net Operating Balance');
    expect(dashboardSource).not.toContain('Expenses This Month');
    expect(dashboardSource).not.toContain('Lifetime Net Balance');
    expect(dashboardSource).toContain('Institute-Wise Collections');
    expect(dashboardSource).toContain('Total Collections');
    expect(dashboardSource).toContain('Unable to load institute collections.');
  });
});
