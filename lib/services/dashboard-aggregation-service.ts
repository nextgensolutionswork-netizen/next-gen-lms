import {
  calculateEnrollmentMetrics,
  calculatePaymentApprovalMetrics,
  courseBucket,
  DashboardPeriod,
  DateRange,
  formatDashboardPercentage,
  getRecentVerifiedCollections,
  isDateInPeriod,
  isPaymentApproved,
  paymentCourseBucket,
  UNASSIGNED_COURSE,
  UnifiedPaymentRecord,
  unifyDualLedgerPayments,
} from '@/lib/utils/dashboard-metrics';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { isNonCourseAddonPayment } from '@/lib/utils/payment-categories';
import { computeSapServerMetrics, type SapServerDashboardMetrics } from '@/lib/services/sap-entitlement-service';
import {
  filterConfirmedAdmissionsForPeriod,
  getCounsellorAdmissionsBreakdown,
  getMonthlyAdmissionsBreakdown,
  resolveConfirmedAdmissions,
  type CounsellorAdmissionSummaryRow,
  type MonthlyAdmissionSummaryRow,
} from '@/lib/services/admission-calculation-service';
import { DEFAULT_INSTITUTES, UNASSIGNED_INSTITUTE_LABEL } from '@/lib/constants/institutes';
import type { Admission, Course, InstituteBrand, Lead, SapServerAllocation, Student } from '@/types';

export interface DashboardAggregationInput {
  period: DashboardPeriod;
  customRange?: DateRange | null;
  courseId?: string;
  instituteId?: string;
  tenantId?: string;
  timeZone?: string;
  now?: Date;
  institutes?: readonly InstituteBrand[];
  courses: readonly Course[];
  students: readonly Student[];
  admissions: readonly Admission[];
  feeAccounts: readonly any[];
  payments: readonly any[];
  studentPayments: readonly any[];
  studentFees: readonly any[];
  receipts: readonly any[];
  expenses: readonly any[];
  leads: readonly Lead[];
  batches: readonly any[];
  batchStudents?: readonly any[];
  sapAllocations?: readonly SapServerAllocation[];
  jobOpenings: readonly any[];
}

export interface CourseBreakdownRow {
  id: string;
  name: string;
  transactions: number;
  amount: number;
  students: number;
  outstanding: number;
}

export interface InstituteBreakdownRow {
  id: string;
  name: string;
  amount: number;
  transactions: number;
  admissions: number;
}

export interface DashboardAggregationResult {
  allUnifiedPayments: UnifiedPaymentRecord[];
  periodPayments: UnifiedPaymentRecord[];
  periodApprovedPayments: UnifiedPaymentRecord[];
  recentVerifiedCollections: UnifiedPaymentRecord[];
  periodCollections: number;
  instituteBreakdown: InstituteBreakdownRow[];
  instituteTotalCollections: number;
  instituteTotalAdmissions: number;
  monthlyAdmissionsBreakdown: MonthlyAdmissionSummaryRow[];
  counsellorAdmissionsBreakdown: CounsellorAdmissionSummaryRow[];
  periodExpensesList: any[];
  periodExpenses: number;
  netOperatingBalance: number;
  periodAdmissions: Admission[];
  paymentApprovalMetrics: ReturnType<typeof calculatePaymentApprovalMetrics>;
  enrollmentMetrics: ReturnType<typeof calculateEnrollmentMetrics>;
  courseBreakdown: CourseBreakdownRow[];
  totalOutstanding: number;
  pendingAccounts: any[];
  pendingAmountInPeriod: number;
  totalLeads: number;
  convertedLeads: number;
  conversionRate: string;
  totalStudents: number;
  activeStudents: number;
  inactiveStudents: number;
  completedStudents: number;
  totalCourses: number;
  activeBatches: number;
  upcomingDemos: number;
  activeJobOpenings: number;
  sapServerMetrics: SapServerDashboardMetrics;
}

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

function canonicalInstituteKey(value?: string | null): string {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'inst-myerp-hub' || raw.includes('myerp')) return 'inst-myerp-hub';
  if (raw === 'inst-nextgen' || raw === 'nextgen' || raw === 'next-gen') return 'inst-nextgen';
  if (raw === 'inst-tecopad' || raw === 'tecopad' || raw === 'technopad' || raw === 'techno pad') return 'inst-tecopad';
  return raw;
}

export function matchesDashboardInstitute(
  rec: { institute_id?: string | null; institute_name?: string | null } | null | undefined,
  instituteId?: string
): boolean {
  if (!instituteId || instituteId === 'All') return true;
  const rId = (rec?.institute_id ?? '').trim();
  const rName = (rec?.institute_name ?? '').trim();
  if (instituteId === 'unassigned') return !rId && !rName;
  const targetKey = canonicalInstituteKey(instituteId);
  const recIdKey = canonicalInstituteKey(rId);
  const recNameKey = canonicalInstituteKey(rName);
  return (
    rId === instituteId ||
    rName === instituteId ||
    (Boolean(targetKey) && (recIdKey === targetKey || recNameKey === targetKey))
  );
}

/**
 * Single authoritative aggregation service shared by both GET /api/dashboard/metrics
 * and the Executive Dashboard UI so frontend and API calculations never drift.
 */
export function computeExecutiveDashboardMetrics(
  input: DashboardAggregationInput
): DashboardAggregationResult {
  const period = input.period;
  const customRange = input.customRange || null;
  const courseId = input.courseId || 'All';
  const instituteId = input.instituteId || 'All';
  const timeZone = input.timeZone || getInstituteTimezone();
  const now = input.now || new Date();

  const allStudents = input.students || [];
  const allAdmissions = input.admissions || [];
  const courses = input.courses || [];
  const courseIds = new Set(courses.map((c) => c.id));
  const matchesCourse = (cId?: string) => courseId === 'All' || courseBucket(cId, courseIds) === courseId;
  const matchesInst = (rec: { institute_id?: string | null; institute_name?: string | null } | null | undefined) =>
    matchesDashboardInstitute(rec, instituteId);

  const students = allStudents.filter(matchesInst);
  const admissions = allAdmissions.filter(matchesInst);

  const feeAccounts = (input.feeAccounts || []).filter((fa: any) => {
    if (fa.institute_id || fa.institute_name) return matchesInst(fa);
    const stu = allStudents.find((s) => s.id === fa.student_id);
    if (stu) return matchesInst(stu);
    const adm = allAdmissions.find((a) => a.id === fa.admission_id || a.student_id === fa.student_id);
    return matchesInst(adm);
  });

  const filterPaymentByInstitute = (p: any) => {
    if (instituteId === 'All') return true;
    if (p?.institute_id || p?.institute_name) return matchesInst(p);
    const stu = allStudents.find((s) => s.id === p?.student_id);
    if (stu) return matchesInst(stu);
    const adm = allAdmissions.find((a) => a.student_id === p?.student_id);
    return matchesInst(adm);
  };

  const allUnifiedPayments = unifyDualLedgerPayments(
    (input.payments || []).filter(filterPaymentByInstitute),
    (input.studentPayments || []).filter(filterPaymentByInstitute),
    {
      students,
      courses,
      studentFees: (input.studentFees || []).filter(filterPaymentByInstitute),
      feeAccounts,
      receipts: (input.receipts || []).filter(matchesInst),
    }
  );

  const periodPayments = allUnifiedPayments.filter((p) => {
    const inPeriod = isDateInPeriod(p.payment_date || p.created_at, period, customRange, now, timeZone);
    if (!inPeriod) return false;
    if (courseId === 'All') return true;
    return paymentCourseBucket(p, courseIds, feeAccounts, students) === courseId;
  });

  const periodApprovedPayments = periodPayments.filter((p) => isPaymentApproved(p));
  const recentVerifiedCollections = getRecentVerifiedCollections(periodPayments, 5);
  const periodCollections = periodApprovedPayments.reduce((sum, p) => sum + safeAmount(p.amount), 0);

  // Authoritative Institute-wise Collections derived from the exact same periodApprovedPayments population
  const configuredInstitutes: InstituteBrand[] =
    Array.isArray(input.institutes) && input.institutes.length > 0
      ? [...input.institutes]
      : DEFAULT_INSTITUTES.map((inst) => ({ ...inst }));

  const resolvePaymentInstituteBucket = (p: any): string => {
    const stu = allStudents.find((s) => s.id === p?.student_id);
    const adm = allAdmissions.find(
      (a) => a.student_id === p?.student_id || (p?.admission_id && a.id === p.admission_id)
    );
    const fa = (input.feeAccounts || []).find(
      (f: any) =>
        (p?.fee_account_id && f.id === p.fee_account_id) ||
        (p?.fee_id && f.id === p.fee_id) ||
        (p?.student_id && f.student_id === p.student_id)
    );

    const rawId = (
      p?.institute_id ??
      adm?.institute_id ??
      fa?.institute_id ??
      (!adm ? stu?.institute_id : '') ??
      ''
    ).trim();
    const rawName = (
      p?.institute_name ??
      adm?.institute_name ??
      fa?.institute_name ??
      (!adm ? stu?.institute_name : '') ??
      ''
    ).trim();

    if (!rawId && !rawName) {
      return 'unassigned';
    }

    const matched = configuredInstitutes.find((inst) => {
      if (rawId && (inst.id === rawId || canonicalInstituteKey(inst.id) === canonicalInstituteKey(rawId))) {
        return true;
      }
      if (
        rawName &&
        (inst.name.trim().toLowerCase() === rawName.toLowerCase() ||
          canonicalInstituteKey(inst.id) === canonicalInstituteKey(rawName))
      ) {
        return true;
      }
      return false;
    });

    return matched ? matched.id : 'unassigned';
  };

  const instituteTotals = new Map<string, { amount: number; transactions: number; admissions: number }>();
  for (const inst of configuredInstitutes) {
    instituteTotals.set(inst.id, { amount: 0, transactions: 0, admissions: 0 });
  }
  instituteTotals.set('unassigned', { amount: 0, transactions: 0, admissions: 0 });

  for (const p of periodApprovedPayments) {
    const bucketId = resolvePaymentInstituteBucket(p);
    const current = instituteTotals.get(bucketId) || { amount: 0, transactions: 0, admissions: 0 };
    current.amount += safeAmount(p.amount);
    current.transactions += 1;
    instituteTotals.set(bucketId, current);
  }

  // Authoritative Admission Month Calculation: based strictly on first verified admission-related payment date
  const resolvedAdmissions = resolveConfirmedAdmissions(admissions, allUnifiedPayments, {
    students: allStudents,
    feeAccounts: input.feeAccounts || [],
    timeZone,
  });
  const courseScopedResolvedAdmissions = resolvedAdmissions.filter((rec) =>
    matchesCourse(rec.admission.course_id)
  );
  const periodConfirmedAdmissions = filterConfirmedAdmissionsForPeriod(
    courseScopedResolvedAdmissions,
    period,
    customRange,
    now,
    timeZone
  );
  const periodAdmissions = periodConfirmedAdmissions.map((rec) => rec.admission);

  const resolveAdmissionInstituteBucket = (adm: Admission): string => {
    const rawId = (adm.institute_id ?? '').trim();
    const rawName = (adm.institute_name ?? '').trim();
    if (!rawId && !rawName) return 'unassigned';
    const matched = configuredInstitutes.find((inst) => {
      if (rawId && (inst.id === rawId || canonicalInstituteKey(inst.id) === canonicalInstituteKey(rawId))) {
        return true;
      }
      if (
        rawName &&
        (inst.name.trim().toLowerCase() === rawName.toLowerCase() ||
          canonicalInstituteKey(inst.id) === canonicalInstituteKey(rawName))
      ) {
        return true;
      }
      return false;
    });
    return matched ? matched.id : 'unassigned';
  };

  for (const rec of periodConfirmedAdmissions) {
    const bucketId = resolveAdmissionInstituteBucket(rec.admission);
    const current = instituteTotals.get(bucketId) || { amount: 0, transactions: 0, admissions: 0 };
    current.admissions += 1;
    instituteTotals.set(bucketId, current);
  }

  const allInstituteRows: InstituteBreakdownRow[] = [
    ...configuredInstitutes.map((inst) => ({
      id: inst.id,
      name: inst.name,
      amount: instituteTotals.get(inst.id)?.amount ?? 0,
      transactions: instituteTotals.get(inst.id)?.transactions ?? 0,
      admissions: instituteTotals.get(inst.id)?.admissions ?? 0,
    })),
    {
      id: 'unassigned',
      name: UNASSIGNED_INSTITUTE_LABEL,
      amount: instituteTotals.get('unassigned')?.amount ?? 0,
      transactions: instituteTotals.get('unassigned')?.transactions ?? 0,
      admissions: instituteTotals.get('unassigned')?.admissions ?? 0,
    },
  ];

  const instituteBreakdown: InstituteBreakdownRow[] = allInstituteRows.filter((row) => {
    if (!instituteId || instituteId === 'All') return true;
    if (instituteId === 'unassigned') return row.id === 'unassigned';
    return row.id === instituteId || canonicalInstituteKey(row.id) === canonicalInstituteKey(instituteId);
  });

  const instituteTotalCollections = instituteBreakdown.reduce((sum, row) => sum + row.amount, 0);
  const instituteTotalAdmissions = instituteBreakdown.reduce((sum, row) => sum + row.admissions, 0);

  const periodExpensesList = (input.expenses || []).filter((e) =>
    isDateInPeriod(e.expense_date || e.created_at, period, customRange, now, timeZone)
  );
  const periodExpenses = periodExpensesList
    .filter((e) => e.status === 'Paid' || e.status === 'Settled')
    .reduce((sum, e) => sum + safeAmount(e.amount), 0);

  const netOperatingBalance = periodCollections - periodExpenses;

  const paymentApprovalMetrics = calculatePaymentApprovalMetrics(periodPayments);
  const enrollmentMetrics = calculateEnrollmentMetrics(
    periodAdmissions,
    students,
    matchesCourse
  );
  const monthlyAdmissionsBreakdown = getMonthlyAdmissionsBreakdown(courseScopedResolvedAdmissions);
  const counsellorAdmissionsBreakdown = getCounsellorAdmissionsBreakdown(
    courseScopedResolvedAdmissions,
    period,
    customRange,
    now,
    timeZone
  );

  // Authoritative verified course payments per student (pending/rejected and Server/Rejoining Fee payments never reduce course outstanding fees)
  const verifiedPaidByStudent = new Map<string, number>();
  for (const p of allUnifiedPayments) {
    if (isPaymentApproved(p) && p.student_id && !isNonCourseAddonPayment(p)) {
      verifiedPaidByStudent.set(
        p.student_id,
        (verifiedPaidByStudent.get(p.student_id) || 0) + safeAmount(p.amount)
      );
    }
  }

  const resolveAccountCourseId = (f: any): string | undefined => {
    if (f.course_id) return f.course_id;
    const stu = allStudents.find((s) => s.id === f.student_id);
    if (stu?.course_id) return stu.course_id;
    const adm = allAdmissions.find((a) => a.id === f.admission_id || a.student_id === f.student_id);
    return adm?.course_id;
  };

  const computeAccountOutstanding = (f: any): number => {
    const standardFee = safeAmount(f.original_fee ?? f.total_fee ?? f.course_fee);
    const discount = safeAmount(f.discount ?? f.discount_amount);
    const netPayable =
      f.net_payable !== undefined && f.net_payable !== null
        ? safeAmount(f.net_payable)
        : Math.max(0, standardFee - discount);
    const verifiedPaid = f.student_id
      ? verifiedPaidByStudent.get(f.student_id) || 0
      : safeAmount(f.collected_amount ?? f.total_paid ?? f.paid_amount);
    return Math.max(0, netPayable - verifiedPaid);
  };

  const courseBreakdown: CourseBreakdownRow[] = [
    ...courses.map((c) => ({ id: c.id, name: c.course_name })),
    { id: UNASSIGNED_COURSE, name: 'Unassigned / unknown course' },
  ]
    .filter((course) => courseId === 'All' || course.id === courseId)
    .map((course) => {
      const payments = allUnifiedPayments.filter(
        (p) =>
          isDateInPeriod(p.payment_date || p.created_at, period, customRange, now, timeZone) &&
          isPaymentApproved(p) &&
          paymentCourseBucket(p, courseIds, feeAccounts, students) === course.id
      );
      const courseStudents = students.filter((s) => courseBucket(s.course_id, courseIds) === course.id);
      const courseAccounts = feeAccounts.filter(
        (f: any) => courseBucket(resolveAccountCourseId(f), courseIds) === course.id
      );
      return {
        ...course,
        transactions: payments.length,
        amount: payments.reduce((sum, p) => sum + safeAmount(p.amount), 0),
        students: courseStudents.length,
        outstanding: courseAccounts.reduce((sum, f) => sum + computeAccountOutstanding(f), 0),
      };
    });

  const filteredFeeAccounts = feeAccounts.filter((f: any) => matchesCourse(resolveAccountCourseId(f)));
  const totalOutstanding = filteredFeeAccounts.reduce((sum, f) => sum + computeAccountOutstanding(f), 0);
  const pendingAccounts = filteredFeeAccounts.filter((f: any) => computeAccountOutstanding(f) > 0);
  const pendingAmountInPeriod = pendingAccounts.reduce((sum, f) => sum + computeAccountOutstanding(f), 0);

  const leads = (input.leads || []).filter(matchesInst);
  const periodLeads = leads.filter(
    (l) => isDateInPeriod(l.created_at, period, customRange, now, timeZone) && matchesCourse(l.interested_course_id)
  );
  // Lead conversion must use actual lead-to-admission relationships (admissions.lead_id),
  // excluding unrelated direct admissions without a lead_id, within consistent course & institute scope.
  const convertedLeadIds = new Set(
    admissions
      .filter((a) => Boolean(a.lead_id) && matchesCourse(a.course_id))
      .map((a) => a.lead_id as string)
  );
  const totalLeads = periodLeads.length;
  const convertedLeads = periodLeads.filter((l) => convertedLeadIds.has(l.id)).length;
  const conversionRate = formatDashboardPercentage(convertedLeads, totalLeads);

  const courseScopedStudents = students.filter((s) => matchesCourse(s.course_id));
  const totalStudents = courseScopedStudents.length;
  const activeStudents = courseScopedStudents.filter((s) => s.status === 'Active').length;
  const completedStudents = courseScopedStudents.filter((s) => s.status === 'Completed').length;
  const inactiveStudents = courseScopedStudents.filter(
    (s) => s.status !== 'Active' && s.status !== 'Completed'
  ).length;
  const totalCourses = courseId === 'All' ? courses.length : courseId === UNASSIGNED_COURSE ? 0 : 1;

  // Relationship-based batch filtering: batches & batch_students have no tenant_id or institute_id columns
  const todayYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const authorizedStudentIds = new Set(students.map((s) => s.id));
  const batchStudentIds = (input.batchStudents || [])
    .filter((bs: any) => authorizedStudentIds.has(bs.student_id) && bs.status !== 'Dropped' && bs.status !== 'Transferred')
    .map((bs: any) => bs.batch_id)
    .filter(Boolean);
  const instituteBatchIds = new Set<string>([
    ...students.map((s: any) => s.batch_id).filter(Boolean),
    ...admissions.map((a: any) => a.batch_id).filter(Boolean),
    ...batchStudentIds,
  ]);
  const requiresBatchRelationshipFilter =
    instituteId !== 'All' || (input.tenantId && input.tenantId !== 'default');
  const activeBatches = (input.batches || []).filter((b: any) => {
    const normStatus = String(b.status || '').trim().toLowerCase();
    if (normStatus !== 'active' && normStatus !== 'ongoing') return false;
    const startYmd = b.start_date ? String(b.start_date).slice(0, 10) : '';
    const endYmd = b.end_date ? String(b.end_date).slice(0, 10) : '';
    if (startYmd && startYmd > todayYmd) return false;
    if (endYmd && endYmd < todayYmd) return false;
    if (!matchesCourse(b.course_id)) return false;
    if (requiresBatchRelationshipFilter && !instituteBatchIds.has(b.id)) return false;
    return true;
  }).length;
  const upcomingDemos = leads.filter((l) => l.stage === 'Demo Scheduled').length;
  const activeJobOpenings = (input.jobOpenings || []).filter((j: any) => j.status === 'Open').length;

  const scopedAllocations = (input.sapAllocations || []).filter((a) =>
    authorizedStudentIds.has(a.student_id)
  );
  const sapServerMetrics: SapServerDashboardMetrics = computeSapServerMetrics(
    scopedAllocations,
    allUnifiedPayments,
    now
  );

  return {
    allUnifiedPayments,
    periodPayments,
    periodApprovedPayments,
    recentVerifiedCollections,
    periodCollections,
    instituteBreakdown,
    instituteTotalCollections,
    instituteTotalAdmissions,
    monthlyAdmissionsBreakdown,
    counsellorAdmissionsBreakdown,
    periodExpensesList,
    periodExpenses,
    netOperatingBalance,
    periodAdmissions,
    paymentApprovalMetrics,
    enrollmentMetrics,
    courseBreakdown,
    totalOutstanding,
    pendingAccounts,
    pendingAmountInPeriod,
    totalLeads,
    convertedLeads,
    conversionRate,
    totalStudents,
    activeStudents,
    inactiveStudents,
    completedStudents,
    sapServerMetrics,
    totalCourses,
    activeBatches,
    upcomingDemos,
    activeJobOpenings,
  };
}
