import { describe, expect, it } from 'vitest';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';

describe('Executive Dashboard Data Accuracy & Reconciliation', () => {
  const baseCourses = [
    { id: 'crs-fico', course_name: 'SAP FICO' },
    { id: 'crs-mm', course_name: 'SAP MM' },
  ] as any[];

  const baseInstitutes = [
    { id: 'inst-myerp-hub', name: 'MyERP Hub', code: 'MYERP', is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    { id: 'inst-nextgen', name: 'NextGen', code: 'NEXTGEN', is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    { id: 'inst-tecopad', name: 'Tecopad', code: 'TECOPAD', is_active: true, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
  ] as any[];

  it('preserves Not Assigned admissions, reconciles institute totals, excludes direct admissions from lead conversion, and separates student enrollment statuses', () => {
    const result = computeExecutiveDashboardMetrics({
      period: 'all',
      now: new Date('2026-12-07T08:00:00Z'),
      timeZone: 'Asia/Kolkata',
      institutes: baseInstitutes,
      courses: baseCourses,
      students: [
        { id: 's1', full_name: 'Student 1', course_id: 'crs-fico', status: 'Active', institute_id: 'inst-myerp-hub', institute_name: 'MyERP Hub', batch_id: 'b1' },
        // Notice s2 has inst-myerp-hub on student row, but its admission adm-2 has NO institute (null) -> must stay Not Assigned!
        { id: 's2', full_name: 'Student 2', course_id: 'crs-mm', status: 'Inactive', institute_id: 'inst-myerp-hub', institute_name: 'MyERP Hub' },
        { id: 's3', full_name: 'Student 3', course_id: 'crs-fico', status: 'Completed', institute_id: 'inst-nextgen', institute_name: 'NextGen' },
      ] as any[],
      admissions: [
        { id: 'adm-1', student_id: 's1', course_id: 'crs-fico', lead_id: 'lead-1', institute_id: 'inst-myerp-hub', institute_name: 'MyERP Hub', admission_date: '2026-12-01', batch_id: 'b1' },
        { id: 'adm-2', student_id: 's2', course_id: 'crs-mm', lead_id: null, institute_id: null, institute_name: null, admission_date: '2026-12-02' },
        { id: 'adm-3', student_id: 's3', course_id: 'crs-fico', lead_id: 'lead-2', institute_id: 'inst-nextgen', institute_name: 'NextGen', admission_date: '2026-12-03' },
      ] as any[],
      feeAccounts: [
        { id: 'fa-1', student_id: 's1', admission_id: 'adm-1', course_id: 'crs-fico', net_payable: 50000, institute_id: 'inst-myerp-hub' },
        { id: 'fa-2', student_id: 's2', admission_id: 'adm-2', course_id: 'crs-mm', net_payable: 40000 },
        { id: 'fa-3', student_id: 's3', admission_id: 'adm-3', course_id: 'crs-fico', net_payable: 45000, institute_id: 'inst-nextgen' },
      ],
      payments: [],
      studentPayments: [
        {
          id: 'p1',
          student_id: 's1',
          fee_id: 'fa-1',
          amount_paid: 20000,
          payment_date: '2026-11-20',
          verification_status: 'Verified',
          status: 'Approved',
          payment_category: 'COURSE_FEE',
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
        },
        {
          id: 'p2',
          student_id: 's1',
          fee_id: 'fa-1',
          amount_paid: 10000,
          payment_date: '2026-12-04',
          verification_status: 'Pending Verification',
          status: 'Pending Approval',
          payment_category: 'COURSE_FEE',
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
        },
        {
          id: 'p3',
          student_id: 's2',
          fee_id: 'fa-2',
          amount_paid: 15000,
          payment_date: '2026-12-05',
          verification_status: 'Verified',
          status: 'Approved',
          payment_category: 'COURSE_FEE',
          institute_id: null,
          institute_name: null,
        },
        // Standalone server fee must NOT count as admission and must NOT reduce course outstanding balance
        {
          id: 'p4',
          student_id: 's3',
          fee_id: 'fa-3',
          amount_paid: 5000,
          payment_date: '2026-12-05',
          verification_status: 'Verified',
          status: 'Approved',
          payment_category: 'SERVER_FEE',
          institute_id: 'inst-nextgen',
          institute_name: 'NextGen',
        },
      ],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [
        { id: 'lead-1', full_name: 'L1', stage: 'Converted', interested_course_id: 'crs-fico', institute_id: 'inst-myerp-hub', created_at: '2026-11-10T00:00:00Z' },
        { id: 'lead-2', full_name: 'L2', stage: 'Converted', interested_course_id: 'crs-fico', institute_id: 'inst-nextgen', created_at: '2026-11-12T00:00:00Z' },
        { id: 'lead-3', full_name: 'L3', stage: 'New', interested_course_id: 'crs-fico', institute_id: 'inst-myerp-hub', created_at: '2026-12-01T00:00:00Z' },
      ] as any[],
      batches: [
        { id: 'b1', course_id: 'crs-fico', status: 'Active', start_date: '2026-11-01', end_date: '2027-02-01' },
        { id: 'b2', course_id: 'crs-fico', status: 'Active', start_date: '2026-01-01', end_date: '2026-06-01' }, // expired end_date -> excluded
      ],
      batchStudents: [],
      jobOpenings: [],
    });

    // Admissions: adm-1 (Nov) and adm-2 (Dec) are confirmed; adm-3 only has SERVER_FEE so not confirmed
    expect(result.instituteTotalAdmissions).toBe(2);
    expect(result.enrollmentMetrics.newEnrollmentsCount).toBe(2);

    // Institute reconciliation: adm-1 -> MyERP Hub (₹20,000, 1 adm); adm-2 -> Not Assigned (₹15,000, 1 adm); p4 -> NextGen (₹5,000, 0 adm)
    const myerp = result.instituteBreakdown.find((r) => r.id === 'inst-myerp-hub')!;
    const nextgen = result.instituteBreakdown.find((r) => r.id === 'inst-nextgen')!;
    const unassigned = result.instituteBreakdown.find((r) => r.id === 'unassigned')!;
    expect(myerp.admissions).toBe(1);
    expect(myerp.amount).toBe(20000);
    expect(nextgen.admissions).toBe(0);
    expect(nextgen.amount).toBe(5000);
    expect(unassigned.admissions).toBe(1);
    expect(unassigned.amount).toBe(15000);
    expect(result.instituteTotalCollections).toBe(result.periodCollections);
    expect(result.periodCollections).toBe(40000);

    // Student Enrollment breakdown
    expect(result.totalStudents).toBe(3);
    expect(result.activeStudents).toBe(1);
    expect(result.inactiveStudents).toBe(1);
    expect(result.completedStudents).toBe(1);

    // Lead conversion uses actual lead-to-admission relationships (2 of 3 leads linked to admissions; direct admission adm-2 excluded)
    expect(result.totalLeads).toBe(3);
    expect(result.convertedLeads).toBe(2);
    expect(result.conversionRate).toBe('66.7%');

    // Active Batches checks status + date bounds
    expect(result.activeBatches).toBe(1);

    // Financial reconciliation: pending p2 (₹10,000) and server fee p4 (₹5,000) must NOT reduce course outstanding
    // Outstanding = (50000 - 20000) + (40000 - 15000) + 45000 = 30000 + 25000 + 45000 = 100000
    expect(result.totalOutstanding).toBe(100000);
    expect(result.paymentApprovalMetrics.pendingAmount).toBe(10000);
    expect(result.paymentApprovalMetrics.pendingCount).toBe(1);
  });

  it('classifies all supported StudentStatus values (Active, Completed, On Hold, Suspended, Dropped) accurately', () => {
    const result = computeExecutiveDashboardMetrics({
      period: 'all',
      now: new Date('2026-12-07T08:00:00Z'),
      timeZone: 'Asia/Kolkata',
      institutes: baseInstitutes,
      courses: baseCourses,
      students: [
        { id: 'st-active', full_name: 'S1', course_id: 'crs-fico', status: 'Active' },
        { id: 'st-completed', full_name: 'S2', course_id: 'crs-fico', status: 'Completed' },
        { id: 'st-hold', full_name: 'S3', course_id: 'crs-fico', status: 'On Hold' },
        { id: 'st-suspended', full_name: 'S4', course_id: 'crs-fico', status: 'Suspended' },
        { id: 'st-dropped', full_name: 'S5', course_id: 'crs-fico', status: 'Dropped' },
      ] as any[],
      admissions: [],
      feeAccounts: [],
      payments: [],
      studentPayments: [],
      studentFees: [],
      receipts: [],
      expenses: [],
      leads: [],
      batches: [],
      batchStudents: [],
      jobOpenings: [],
    });

    expect(result.totalStudents).toBe(5);
    expect(result.activeStudents).toBe(1);
    expect(result.completedStudents).toBe(1);
    expect(result.inactiveStudents).toBe(3);
    expect(result.activeStudents + result.completedStudents + result.inactiveStudents).toBe(result.totalStudents);
  });
});
