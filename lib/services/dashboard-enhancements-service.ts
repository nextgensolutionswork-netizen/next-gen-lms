import {
  isDateInPeriod,
  isPaymentApproved,
  unifyDualLedgerPayments,
  type DashboardPeriod,
  type DateRange,
} from '@/lib/utils/dashboard-metrics';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { resolveConfirmedAdmissions } from '@/lib/services/admission-calculation-service';
import type {
  Admission,
  Course,
  Lead,
  Student,
  StudentAccessRejoinCase,
  UpcomingPaymentDueItem,
} from '@/types';

export const COURSE_ENROLLMENT_CATEGORIES = [
  'SAP FICO Personal Training',
  'SAP FICO Normal Training',
  'SAP MM Personal Training',
  'SAP ABAP Normal Training',
  'FICO Direct Placement',
  'FICO Training to Placement',
  'Other',
] as const;

export type CourseEnrollmentCategory = (typeof COURSE_ENROLLMENT_CATEGORIES)[number];

export interface FeeFollowupDayBox {
  key: 'day1' | 'day2' | 'day3';
  label: string;
  date: string;
  count: number;
  totalAmount: number;
  items: Array<{
    id: string;
    student_id: string;
    student_name: string;
    course_name: string;
    due_amount: number;
    due_date: string;
    followup_status: string;
  }>;
}

export interface CourseCategoryEnrollmentRow {
  admission_id: string;
  student_id: string;
  student_name: string;
  course: string;
  enrollment_date: string;
  net_payable: number;
  paid_amount: number;
  outstanding_amount: number;
  assigned_sales_member: string;
}

export interface CourseCategoryBucket {
  category: CourseEnrollmentCategory;
  count: number;
  items: CourseCategoryEnrollmentRow[];
}

export interface LeadSummaryItem {
  id: string;
  lead_code: string;
  full_name: string;
  phone: string;
  course_name: string;
  stage: string;
  counsellor_name: string;
  created_at: string;
}

export interface CollectionPaymentRow {
  id: string;
  receipt_number: string;
  student_id: string;
  student_name: string;
  course_name: string;
  amount: number;
  payment_mode: string;
  payment_date: string;
}

export interface OutstandingStudentRow {
  student_id: string;
  student_name: string;
  course_name: string;
  phone: string;
  enrollment_date: string;
  net_payable: number;
  paid_amount: number;
  outstanding_amount: number;
  due_date: string;
}

export interface HardBalanceCaseRow {
  id: string;
  student_id: string;
  student_name: string;
  course_name: string;
  phone: string;
  outstanding_amount: number;
  status: string;
  reminder_date: string;
}

export interface ModuleEnrollmentSlice {
  module: string;
  count: number;
  percentage: number;
  items: CourseCategoryEnrollmentRow[];
}

export interface RejectedAdmissionRow {
  payment_id: string;
  admission_id: string;
  admission_number: string;
  student_id: string;
  student_name: string;
  course_name: string;
  amount: number;
  payment_date: string;
  rejected_at: string;
  rejection_reason: string;
  counsellor_name: string;
}

export interface DashboardEnhancementsPayload {
  asOfDate: string;
  feeFollowupDays: FeeFollowupDayBox[];
  courseWiseEnrollments: CourseCategoryBucket[];
  leadSummary: {
    allLeadsCount: number;
    allLeads: LeadSummaryItem[];
    thisMonthEnrollmentsCount: number;
    thisMonthEnrollments: CourseCategoryEnrollmentRow[];
    pendingToConvertCount: number;
    pendingToConvert: LeadSummaryItem[];
  };
  financialSummary: {
    thisMonthCollection: number;
    thisMonthCollectionCount?: number;
    thisMonthCollectionItems: CollectionPaymentRow[];
    thisMonthOutstanding: number;
    thisMonthOutstandingCount?: number;
    thisMonthOutstandingItems: OutstandingStudentRow[];
    totalOutstanding: number;
    totalOutstandingCount?: number;
    totalOutstandingItems: OutstandingStudentRow[];
  };
  hardBalance: {
    activeCount: number;
    activeItems: HardBalanceCaseRow[];
    wantsToRejoinCount: number;
    wantsToRejoinItems: HardBalanceCaseRow[];
    closedCount: number;
    closedItems: HardBalanceCaseRow[];
  };
  salesVisualizations: {
    totalEnrollments: number;
    moduleWiseEnrollments: ModuleEnrollmentSlice[];
    below5000Outstanding: OutstandingStudentRow[];
  };
  rejectedAdmissions?: {
    count: number;
    totalAmount: number;
    items: RejectedAdmissionRow[];
  };
}

function safeNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function formatYmdInTz(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function classifyCourseEnrollmentCategory(
  courseNameRaw?: string | null,
  trainingCategoryRaw?: string | null
): CourseEnrollmentCategory {
  const courseName = (courseNameRaw || '').toLowerCase().trim();
  const trainingCat = (trainingCategoryRaw || '').toLowerCase().trim();
  const isPersonal =
    trainingCat.includes('personal') ||
    courseName.includes('personal training') ||
    /\bpt\b/.test(courseName);

  if (courseName.includes('fico') && courseName.includes('direct placement')) {
    return 'FICO Direct Placement';
  }
  if (courseName.includes('fico') && courseName.includes('training to placement')) {
    return 'FICO Training to Placement';
  }
  if (courseName.includes('fico')) {
    return isPersonal ? 'SAP FICO Personal Training' : 'SAP FICO Normal Training';
  }
  if ((courseName.includes('mm') || courseName.includes('material')) && isPersonal) {
    return 'SAP MM Personal Training';
  }
  if (courseName.includes('abap') && !isPersonal) {
    return 'SAP ABAP Normal Training';
  }
  return 'Other';
}

export function extractSapModuleName(courseNameRaw?: string | null, sapModuleRaw?: string | null): string {
  const combined = `${sapModuleRaw || ''} ${courseNameRaw || ''}`.toUpperCase();
  if (combined.includes('FICO')) return 'SAP FICO';
  if (combined.includes('MM') || combined.includes('MATERIAL')) return 'SAP MM';
  if (combined.includes('ABAP')) return 'SAP ABAP';
  if (combined.includes('SD') || combined.includes('SALES')) return 'SAP SD';
  if (combined.includes('HANA')) return 'SAP S/4HANA';
  if (combined.includes('BASIS')) return 'SAP Basis';
  if (combined.includes('PP')) return 'SAP PP';
  if (combined.includes('HCM') || combined.includes('HR')) return 'SAP HCM';
  if (courseNameRaw && courseNameRaw.trim()) {
    return courseNameRaw.trim().split(/[-–(]/)[0].trim().slice(0, 28) || 'Other';
  }
  return 'Other';
}

function isClosedAccountStatus(fa: any, student?: Student): boolean {
  if (fa?.hard_balance_status === 'Closed') {
    return true;
  }
  const faStatus = String(fa?.status || '').toLowerCase().replace(/[-_]/g, ' ').trim();
  const stStatus = String(student?.status || '').toLowerCase().replace(/[-_]/g, ' ').trim();
  if (
    faStatus.includes('discontinued') ||
    faStatus === 'closed' ||
    faStatus === 'written off' ||
    faStatus === 'waived' ||
    faStatus === 'void' ||
    faStatus === 'voided' ||
    Boolean(fa?.discontinuation_record)
  ) {
    return true;
  }
  if (stStatus === 'dropped' || stStatus === 'discontinued' || stStatus === 'closed') {
    return true;
  }
  return false;
}

export function computeDashboardEnhancements(input: {
  courses: readonly Course[];
  students: readonly Student[];
  admissions: readonly Admission[];
  feeAccounts: readonly any[];
  payments: readonly any[];
  studentPayments: readonly any[];
  studentFees: readonly any[];
  receipts: readonly any[];
  leads: readonly Lead[];
  upcomingDues: readonly UpcomingPaymentDueItem[];
  rejoinCases?: readonly StudentAccessRejoinCase[];
  period?: DashboardPeriod;
  customRange?: DateRange | null;
  now?: Date;
  timeZone?: string;
}): DashboardEnhancementsPayload {
  const now = input.now || new Date();
  const timeZone = input.timeZone || getInstituteTimezone();
  const period: DashboardPeriod = input.period || 'month';
  const customRange: DateRange | null = input.customRange || null;
  const todayYmd = formatYmdInTz(now, timeZone);
  const day2Ymd = addDaysYmd(todayYmd, 1);
  const day3Ymd = addDaysYmd(todayYmd, 2);

  const courseMap = new Map((input.courses || []).map((c) => [c.id, c]));
  const studentMap = new Map((input.students || []).map((s) => [s.id, s]));

  // 1. Fee Follow-up Dashboard (First 3 Days)
  const dayDefinitions: Array<{ key: 'day1' | 'day2' | 'day3'; label: string; date: string }> = [
    { key: 'day1', label: 'Day 1 (Today)', date: todayYmd },
    { key: 'day2', label: 'Day 2 (Tomorrow)', date: day2Ymd },
    { key: 'day3', label: 'Day 3', date: day3Ymd },
  ];

  const feeFollowupDays: FeeFollowupDayBox[] = dayDefinitions.map((d) => {
    const matching = (input.upcomingDues || [])
      .filter((due) => String(due.due_date || '').slice(0, 10) === d.date && safeNum(due.outstanding_amount) > 0)
      .map((due) => ({
        id: due.id,
        student_id: due.student_id,
        student_name: due.student_name || 'Student',
        course_name: due.course_name || 'Course',
        due_amount: safeNum(due.outstanding_amount),
        due_date: due.due_date,
        followup_status: due.due_status || d.label,
      }));
    return {
      key: d.key,
      label: d.label,
      date: d.date,
      count: matching.length,
      totalAmount: matching.reduce((sum, item) => sum + item.due_amount, 0),
      items: matching,
    };
  });

  // Unify payments once for confirmed admissions and approved collections
  const unifiedPayments = unifyDualLedgerPayments(
    input.payments || [],
    input.studentPayments || [],
    {
      receipts: input.receipts || [],
      students: input.students || [],
      studentFees: input.studentFees || [],
      courses: input.courses || [],
    }
  );

  // Confirmed admissions (used for Req 2, 3, 6)
  const resolvedConfirmedAdmissions = resolveConfirmedAdmissions(
    input.admissions || [],
    unifiedPayments,
    {
      students: input.students || [],
      feeAccounts: input.feeAccounts || [],
      timeZone,
    }
  );
  const confirmedAdmissions = resolvedConfirmedAdmissions.map((rec) => rec.admission);
  const effectiveDateByAdmissionId = new Map<string, string>();
  for (const rec of resolvedConfirmedAdmissions) {
    if (rec.admission?.id && rec.firstVerifiedPaymentYmd) {
      effectiveDateByAdmissionId.set(rec.admission.id, rec.firstVerifiedPaymentYmd);
    }
  }

  // Build authoritative account financial lookup per student/admission
  const accountByAdmissionId = new Map<string, any>();
  const accountByStudentId = new Map<string, any>();
  for (const fa of input.feeAccounts || []) {
    if (fa.admission_id) accountByAdmissionId.set(fa.admission_id, fa);
    if (fa.student_id) accountByStudentId.set(fa.student_id, fa);
  }
  const studentByAdmissionId = new Map<string, any>();
  for (const s of input.students || []) {
    if (s.admission_id) studentByAdmissionId.set(s.admission_id, s);
  }
  const getAdmissionEnrollmentDate = (adm: Admission): string => {
    const stu =
      (adm.student_id ? studentMap.get(adm.student_id) : undefined) ||
      studentByAdmissionId.get(adm.id);
    return (
      effectiveDateByAdmissionId.get(adm.id) ||
      stu?.joining_date ||
      adm.admission_date ||
      adm.created_at ||
      ''
    ).slice(0, 10);
  };

  const toEnrollmentRow = (adm: Admission): CourseCategoryEnrollmentRow => {
    const student =
      (adm.student_id ? studentMap.get(adm.student_id) : undefined) ||
      studentByAdmissionId.get(adm.id);
    const course = adm.course_id ? courseMap.get(adm.course_id) : undefined;
    const fa =
      accountByAdmissionId.get(adm.id) ||
      (adm.student_id ? accountByStudentId.get(adm.student_id) : undefined);

    const netPayable = safeNum(fa?.net_payable ?? adm.net_payable ?? student?.total_fee);
    const paidAmount = safeNum(fa?.paid_amount ?? student?.paid_amount);
    const outstandingAmount = Math.max(
      0,
      safeNum(fa?.outstanding_amount ?? student?.outstanding_amount ?? netPayable - paidAmount)
    );

    return {
      admission_id: adm.id,
      student_id: adm.student_id || student?.id || adm.id,
      student_name: adm.student_name || student?.full_name || 'Student',
      course: course?.course_name || adm.course_name || student?.course_name || 'Course',
      enrollment_date: getAdmissionEnrollmentDate(adm),
      net_payable: netPayable,
      paid_amount: paidAmount,
      outstanding_amount: outstandingAmount,
      assigned_sales_member: adm.counsellor_name || 'Unassigned',
    };
  };

  // 2. Course-Wise Enrollment (Selected Period — based on first verified payment date or joining date)
  const thisMonthAdmissions = confirmedAdmissions.filter((adm) =>
    isDateInPeriod(
      getAdmissionEnrollmentDate(adm),
      period,
      customRange,
      now,
      timeZone
    )
  );
  const categoryBucketsMap = new Map<CourseEnrollmentCategory, CourseCategoryEnrollmentRow[]>();
  for (const cat of COURSE_ENROLLMENT_CATEGORIES) {
    categoryBucketsMap.set(cat, []);
  }
  for (const adm of thisMonthAdmissions) {
    const course = adm.course_id ? courseMap.get(adm.course_id) : undefined;
    const cat = classifyCourseEnrollmentCategory(
      course?.course_name || adm.course_name,
      adm.training_category
    );
    categoryBucketsMap.get(cat)!.push(toEnrollmentRow(adm));
  }
  const courseWiseEnrollments: CourseCategoryBucket[] = COURSE_ENROLLMENT_CATEGORIES.map((category) => {
    const items = categoryBucketsMap.get(category) || [];
    return { category, count: items.length, items };
  });

  // 3. Lead & Enrollment Summary
  const convertedLeadIds = new Set(
    confirmedAdmissions.filter((a) => Boolean(a.lead_id)).map((a) => a.lead_id as string)
  );
  const toLeadItem = (l: Lead): LeadSummaryItem => ({
    id: l.id,
    lead_code: l.lead_code || '',
    full_name: l.full_name || 'Lead',
    phone: l.phone || '',
    course_name:
      (l.interested_course_id ? courseMap.get(l.interested_course_id)?.course_name : undefined) ||
      l.interested_course_name ||
      '—',
    stage: l.stage || 'New',
    counsellor_name: l.counsellor_name || 'Unassigned',
    created_at: (l.created_at || '').slice(0, 10),
  });

  const allLeads = (input.leads || []).map(toLeadItem);
  const pendingToConvert = (input.leads || [])
    .filter(
      (l) =>
        l.stage !== 'Converted' &&
        l.stage !== 'Lost' &&
        !convertedLeadIds.has(l.id)
    )
    .map(toLeadItem);
  const thisMonthEnrollmentRows = thisMonthAdmissions.map(toEnrollmentRow);

  // 4. Fee Collection & Outstanding Summary (Approved payments & actual pending balances)
  const approvedThisMonthPayments = unifiedPayments.filter(
    (p) => isPaymentApproved(p) && isDateInPeriod(p.payment_date, period, customRange, now, timeZone)
  );
  const thisMonthCollectionItems: CollectionPaymentRow[] = approvedThisMonthPayments.map((p) => ({
    id: p.id,
    receipt_number: p.receipt_number || '—',
    student_id: p.student_id,
    student_name: p.student_name || 'Student',
    course_name: p.course_name || 'Course',
    amount: safeNum(p.amount),
    payment_mode: p.payment_mode || 'UPI',
    payment_date: (p.payment_date || '').slice(0, 10),
  }));
  const thisMonthCollection = thisMonthCollectionItems.reduce((sum, p) => sum + p.amount, 0);

  const admissionById = new Map(confirmedAdmissions.map((a) => [a.id, a]));
  const admissionByStudentId = new Map(
    confirmedAdmissions.filter((a) => a.student_id).map((a) => [a.student_id as string, a])
  );

  const totalOutstandingItems: OutstandingStudentRow[] = [];
  const thisMonthOutstandingItems: OutstandingStudentRow[] = [];
  const below5000Outstanding: OutstandingStudentRow[] = [];

  for (const fa of input.feeAccounts || []) {
    const student = fa.student_id ? studentMap.get(fa.student_id) : undefined;
    if (isClosedAccountStatus(fa, student)) continue;

    const netPayable = safeNum(fa.net_payable);
    const paidAmount = safeNum(fa.paid_amount);
    const outstanding = Math.max(0, safeNum(fa.outstanding_amount ?? netPayable - paidAmount));
    if (outstanding <= 0) continue;

    const adm =
      (fa.admission_id ? admissionById.get(fa.admission_id) : undefined) ||
      (fa.student_id ? admissionByStudentId.get(fa.student_id) : undefined);
    const course =
      (fa.course_id ? courseMap.get(fa.course_id) : undefined) ||
      (student?.course_id ? courseMap.get(student.course_id) : undefined);
    const enrollmentDate = (
      (adm?.id ? effectiveDateByAdmissionId.get(adm.id) : undefined) ||
      student?.joining_date ||
      adm?.admission_date ||
      fa.created_at ||
      ''
    ).slice(0, 10);

    const row: OutstandingStudentRow = {
      student_id: fa.student_id || student?.id || fa.id,
      student_name: student?.full_name || adm?.student_name || fa.student_name || 'Student',
      course_name: course?.course_name || fa.course_name || student?.course_name || 'Course',
      phone: student?.phone || adm?.phone || '',
      enrollment_date: enrollmentDate,
      net_payable: netPayable,
      paid_amount: paidAmount,
      outstanding_amount: outstanding,
      due_date: String(fa.next_due_date || fa.due_date || adm?.fee_due_date || '').slice(0, 10),
    };

    totalOutstandingItems.push(row);
    if (isDateInPeriod(enrollmentDate, period, customRange, now, timeZone)) {
      thisMonthOutstandingItems.push(row);
    }
  }

  const totalApprovedPaidByStudent = new Map<string, number>();
  for (const up of unifiedPayments) {
    if (up.verification_status !== 'Approved' && up.status !== 'Approved') continue;
    const key = String(up.student_id || '');
    if (!key) continue;
    totalApprovedPaidByStudent.set(key, (totalApprovedPaidByStudent.get(key) || 0) + safeNum(up.amount));
  }

  const below5kByStudent = new Map<
    string,
    { latestPayDate: string; samplePayment: any }
  >();
  for (const p of approvedThisMonthPayments) {
    const amt = safeNum(p.amount);
    if (amt <= 0) continue;
    const studentKey = String(p.student_id || p.id || '');
    if (!studentKey) continue;
    const payDate = String(p.payment_date || '').slice(0, 10);
    const existing = below5kByStudent.get(studentKey);
    if (!existing || payDate > existing.latestPayDate) {
      below5kByStudent.set(studentKey, { latestPayDate: payDate, samplePayment: p });
    }
  }

  for (const [studentKey, entry] of below5kByStudent.entries()) {
    const p = entry.samplePayment;
    const fa = accountByStudentId.get(studentKey);
    const totalPaid = Math.max(
      totalApprovedPaidByStudent.get(studentKey) || 0,
      safeNum(fa?.paid_amount)
    );
    if (totalPaid <= 0 || totalPaid >= 5000) continue;

    const student = p.student_id ? studentMap.get(p.student_id) : undefined;
    const adm = p.student_id ? admissionByStudentId.get(p.student_id) : undefined;
    below5000Outstanding.push({
      student_id: p.student_id || p.id,
      student_name: student?.full_name || adm?.student_name || p.student_name || 'Student',
      course_name: p.course_name || student?.course_name || 'Course',
      phone: student?.phone || adm?.phone || '',
      enrollment_date: entry.latestPayDate,
      net_payable: totalPaid,
      paid_amount: totalPaid,
      outstanding_amount: totalPaid,
      due_date: entry.latestPayDate,
    });
  }

  below5000Outstanding.sort((a, b) => {
    const ta = new Date(a.due_date || 0).getTime();
    const tb = new Date(b.due_date || 0).getTime();
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
  const thisMonthOutstanding = thisMonthOutstandingItems.reduce((sum, r) => sum + r.outstanding_amount, 0);
  const totalOutstanding = totalOutstandingItems.reduce((sum, r) => sum + r.outstanding_amount, 0);

  // 5. Hard Balance Dashboard
  const activeHardBalanceItems: HardBalanceCaseRow[] = [];
  const wantsToRejoinItems: HardBalanceCaseRow[] = [];
  const closedHardBalanceItems: HardBalanceCaseRow[] = [];

  for (const fa of input.feeAccounts || []) {
    const student = fa.student_id ? studentMap.get(fa.student_id) : undefined;
    const adm =
      (fa.admission_id ? admissionById.get(fa.admission_id) : undefined) ||
      (fa.student_id ? admissionByStudentId.get(fa.student_id) : undefined);
    const course =
      (fa.course_id ? courseMap.get(fa.course_id) : undefined) ||
      (student?.course_id ? courseMap.get(student.course_id) : undefined);

    const netPayable = safeNum(fa.net_payable);
    const paidAmount = safeNum(fa.paid_amount);
    const outstanding = Math.max(0, safeNum(fa.outstanding_amount ?? netPayable - paidAmount));
    const dueDate = String(fa.next_due_date || fa.due_date || adm?.fee_due_date || '').slice(0, 10);
    const reminderDate = String(
      (fa as any).rejoin_reminder_date || (student as any)?.rejoin_reminder_date || dueDate || ''
    ).slice(0, 10);

    const explicitHbStatus = (fa as any).hard_balance_status as
      | 'Active'
      | 'Wants to Rejoin'
      | 'Closed'
      | undefined;
    const faStatus = String(fa.status || '');
    const stStatus = String(student?.status || '');
    const combinedNotes = `${fa.notes || ''} ${(student as any)?.notes || ''} ${explicitHbStatus || ''}`.toLowerCase();
    const isClosed = isClosedAccountStatus(fa, student);

    const baseRow: HardBalanceCaseRow = {
      id: fa.id,
      student_id: fa.student_id || student?.id || fa.id,
      student_name: student?.full_name || adm?.student_name || fa.student_name || 'Student',
      course_name: course?.course_name || fa.course_name || student?.course_name || 'Course',
      phone: student?.phone || adm?.phone || '',
      outstanding_amount: outstanding,
      status: isClosed
        ? 'Hard Balance - Closed'
        : explicitHbStatus || (stStatus || faStatus || 'Active'),
      reminder_date: reminderDate,
    };

    if (isClosed) {
      closedHardBalanceItems.push(baseRow);
      continue;
    }

    const wantsRejoin =
      explicitHbStatus === 'Wants to Rejoin' ||
      combinedNotes.includes('rejoin') ||
      stStatus.toLowerCase().includes('rejoin') ||
      (stStatus === 'Inactive' && Boolean(reminderDate) && reminderDate >= todayYmd);

    if (wantsRejoin) {
      wantsToRejoinItems.push(baseRow);
      continue;
    }

    const isHardBalanceActive =
      outstanding > 0 &&
      (explicitHbStatus === 'Active' ||
        stStatus === 'Inactive' ||
        combinedNotes.includes('hard balance') ||
        (Boolean(dueDate) && dueDate < todayYmd));

    if (isHardBalanceActive) {
      activeHardBalanceItems.push(baseRow);
    }
  }

  // Include active Wants to Rejoin cases from Student Revoke & Rejoin workflow
  // (strictly after Onboarding checklist removal is Completed; never Pending Checklist Removal or Rejoined)
  const existingWantsStudentIds = new Set(wantsToRejoinItems.map((r) => r.student_id));
  for (const rc of input.rejoinCases || []) {
    if (
      rc.rejoin_case_status !== 'Wants to Rejoin' ||
      rc.checklist_removal_status !== 'Completed'
    ) {
      continue;
    }
    if (existingWantsStudentIds.has(rc.student_id)) continue;
    existingWantsStudentIds.add(rc.student_id);
    const linkedStudent = studentMap.get(rc.student_id);
    wantsToRejoinItems.push({
      id: rc.id,
      student_id: rc.student_id,
      student_name: rc.student_name || linkedStudent?.full_name || 'Student',
      course_name: rc.course_name || linkedStudent?.course_name || 'Course',
      phone: rc.mobile_number || linkedStudent?.phone || '',
      outstanding_amount: Math.max(0, safeNum(linkedStudent?.outstanding_amount || 0)),
      status: rc.followup_status || 'Wants to Rejoin',
      reminder_date: rc.planned_rejoin_date || '',
    });
  }

  // 6. Sales Dashboard: Module-Wise Enrollment Pie Chart
  const moduleGroups = new Map<string, CourseCategoryEnrollmentRow[]>();
  for (const adm of confirmedAdmissions) {
    const course = adm.course_id ? courseMap.get(adm.course_id) : undefined;
    const student = adm.student_id ? studentMap.get(adm.student_id) : undefined;
    const modName = extractSapModuleName(
      course?.course_name || adm.course_name,
      course?.category || student?.sap_module
    );
    if (!moduleGroups.has(modName)) moduleGroups.set(modName, []);
    moduleGroups.get(modName)!.push(toEnrollmentRow(adm));
  }

  const totalEnrollments = confirmedAdmissions.length;
  const moduleWiseEnrollments: ModuleEnrollmentSlice[] = Array.from(moduleGroups.entries())
    .map(([modName, items]) => ({
      module: modName,
      count: items.length,
      percentage: totalEnrollments > 0 ? Number(((items.length / totalEnrollments) * 100).toFixed(1)) : 0,
      items,
    }))
    .sort((a, b) => b.count - a.count);

  // Rejected Admissions / Returned Payments (role-scoped via input.admissions/students/payments)
  const rejAdmissionById = new Map<string, Admission>();
  const rejAdmissionByNumber = new Map<string, Admission>();
  const rejAdmissionByStudentId = new Map<string, Admission>();
  for (const adm of input.admissions || []) {
    if (adm?.id) rejAdmissionById.set(adm.id, adm);
    if (adm?.admission_number) rejAdmissionByNumber.set(adm.admission_number, adm);
    if (adm?.student_id) rejAdmissionByStudentId.set(adm.student_id, adm);
  }
  const rejStudentById = new Map<string, Student>();
  for (const s of input.students || []) {
    if (s?.id) {
      rejStudentById.set(s.id, s);
      if (s.admission_id && rejAdmissionById.has(s.admission_id) && !rejAdmissionByStudentId.has(s.id)) {
        rejAdmissionByStudentId.set(s.id, rejAdmissionById.get(s.admission_id)!);
      }
    }
  }

  const seenRejectedIds = new Set<string>();
  const rejectedItems: RejectedAdmissionRow[] = [];
  const rawPayPool = [...(input.studentPayments || []), ...(input.payments || [])];

  // Track the latest approved/verified payment timestamp per student/admission
  // so rejected payments superseded by a newer approved "Fix Payment" are cleared.
  const latestApprovedTsByKey = new Map<string, number>();
  for (const p of rawPayPool) {
    if (!p) continue;
    const statusStr = String(p.status || '').toLowerCase();
    const verStr = String(p.verification_status || '').toLowerCase();
    const isApproved =
      statusStr === 'approved' ||
      statusStr === 'verified' ||
      statusStr === 'success' ||
      verStr === 'verified';
    if (!isApproved) continue;
    const ts = new Date(
      p.verified_at || p.updated_at || p.created_at || p.payment_date || 0
    ).getTime();
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const keys = [p.student_id, p.admission_id, p.enrollment_id].filter(Boolean).map(String);
    for (const k of keys) {
      const prev = latestApprovedTsByKey.get(k) || 0;
      if (ts > prev) latestApprovedTsByKey.set(k, ts);
    }
  }

  for (const p of rawPayPool) {
    if (!p) continue;
    const statusStr = String(p.status || '').toLowerCase();
    const verStr = String(p.verification_status || '').toLowerCase();
    const isRejected = statusStr === 'rejected' || verStr === 'rejected';
    if (!isRejected) continue;
    const dedupKey = String(p.external_payment_id || p.id || '');
    if (!dedupKey || seenRejectedIds.has(dedupKey)) continue;
    seenRejectedIds.add(dedupKey);

    const rejTs = new Date(
      p.rejected_at || p.updated_at || p.created_at || p.payment_date || 0
    ).getTime();
    const lookupKeys = [p.student_id, p.admission_id, p.enrollment_id].filter(Boolean).map(String);
    const hasNewerApproved = lookupKeys.some((k) => {
      const appTs = latestApprovedTsByKey.get(k) || 0;
      return appTs > 0 && (!Number.isFinite(rejTs) || appTs >= rejTs);
    });
    if (hasNewerApproved) continue;

    const linkedAdm =
      (p.enrollment_id && rejAdmissionById.get(p.enrollment_id)) ||
      (p.admission_id && rejAdmissionById.get(p.admission_id)) ||
      (p.admission_number && rejAdmissionByNumber.get(p.admission_number)) ||
      (p.student_id && rejAdmissionByStudentId.get(p.student_id)) ||
      undefined;
    const linkedStu = p.student_id ? rejStudentById.get(p.student_id) : undefined;
    const courseId = linkedAdm?.course_id || linkedStu?.course_id;
    const course = courseId ? courseMap.get(courseId) : undefined;

    rejectedItems.push({
      payment_id: String(p.external_payment_id || p.id),
      admission_id: linkedAdm?.id || String(p.enrollment_id || p.student_id || ''),
      admission_number: linkedAdm?.admission_number || p.admission_number || linkedStu?.admission_number || '—',
      student_id: String(p.student_id || linkedAdm?.student_id || ''),
      student_name: linkedStu?.full_name || linkedAdm?.student_name || p.student_name || 'Student',
      course_name: course?.course_name || linkedAdm?.course_name || linkedStu?.course_name || p.course_name || '—',
      amount: safeNum(p.amount_paid ?? p.amount),
      payment_date: String(p.payment_date || p.created_at || '').slice(0, 10),
      rejected_at: String(p.rejected_at || p.updated_at || p.payment_date || p.created_at || ''),
      rejection_reason: String(p.rejection_reason || p.verification_notes || p.remarks || 'Rejected by Accounts'),
      counsellor_name: linkedAdm?.counsellor_name || p.counsellor_name || 'Unassigned',
    });
  }
  rejectedItems.sort((a, b) => {
    const ta = new Date(a.rejected_at || a.payment_date || 0).getTime();
    const tb = new Date(b.rejected_at || b.payment_date || 0).getTime();
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
  const rejectedTotalAmount = Number(
    rejectedItems.reduce((sum, item) => sum + safeNum(item.amount), 0).toFixed(2)
  );

  return {
    asOfDate: todayYmd,
    feeFollowupDays,
    courseWiseEnrollments,
    leadSummary: {
      allLeadsCount: allLeads.length,
      allLeads,
      thisMonthEnrollmentsCount: thisMonthEnrollmentRows.length,
      thisMonthEnrollments: thisMonthEnrollmentRows,
      pendingToConvertCount: pendingToConvert.length,
      pendingToConvert,
    },
    financialSummary: {
      thisMonthCollection,
      thisMonthCollectionCount: thisMonthCollectionItems.length,
      thisMonthCollectionItems,
      thisMonthOutstanding,
      thisMonthOutstandingCount: thisMonthOutstandingItems.length,
      thisMonthOutstandingItems,
      totalOutstanding,
      totalOutstandingCount: totalOutstandingItems.length,
      totalOutstandingItems,
    },
    hardBalance: {
      activeCount: activeHardBalanceItems.length,
      activeItems: activeHardBalanceItems,
      wantsToRejoinCount: wantsToRejoinItems.length,
      wantsToRejoinItems,
      closedCount: closedHardBalanceItems.length,
      closedItems: closedHardBalanceItems,
    },
    salesVisualizations: {
      totalEnrollments,
      moduleWiseEnrollments,
      below5000Outstanding,
    },
    rejectedAdmissions: {
      count: rejectedItems.length,
      totalAmount: rejectedTotalAmount,
      items: rejectedItems,
    },
  };
}

