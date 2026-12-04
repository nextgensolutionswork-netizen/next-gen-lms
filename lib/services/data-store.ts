import {
  UserProfile,
  Lead,
  Admission,
  Student,
  Course,
  CourseModule,
  Lesson,
  LessonProgress,
  Batch,
  BatchTransferAudit,
  ClassSession,
  AttendanceRecord,
  Assignment,
  AssignmentSubmission,
  Quiz,
  QuizQuestion,
  QuizAttempt,
  StudentFeeAccount,
  Installment,
  Payment,
  Receipt,
  Expense,
  Vendor,
  PlacementProfile,
  JobOpening,
  JobApplication,
  PlacementEnrollment,
  PlacementEnrollmentStatusHistory,
  PlacementEligibilitySettings,
  Certificate,
  NotificationItem,
  AuditLog,
  SystemSettings,
  SapServerSystem,
  SapServerAllocation,
  StudentDoubt,
  DoubtMessage,
  MeetingParticipantLog,
  FeeCategoryItem,
  StudentFee,
  FeeApprovalHistory,
  FeeRevisionRequest,
  StudentPaymentRecord,
  StudentFinancialLedgerEntry,
  StudentRefundRequest,
  FinanceWorkflowSettings,
  OnboardingCase,
  OnboardingAuditEvent,
} from '@/types';
import { tenantId } from '@/lib/auth/tenant';
import {
  normalizeCanonicalPaymentState,
  toLegacyPaymentStatus,
  toStudentPaymentStatuses,
} from '@/lib/utils/payment-status';
import { persistentStorage } from './persistent-storage-adapter';
import {
  buildDefaultReferenceBankAccounts,
  isObsoleteBankPreset,
  REFERENCE_20_BANK_ACCOUNTS,
} from '@/lib/constants/bank-accounts';
import {
  OFFICIAL_INSTITUTE_ADDRESS,
  OFFICIAL_INSTITUTE_PHONE,
  OFFICIAL_LOGO_PATH,
} from '@/lib/constants/branding';
import { DEFAULT_INSTITUTES } from '@/lib/constants/institutes';
import type { InstituteBrand } from '@/types';

// Default standard expense categories as per institutional requirements
export const DEFAULT_EXPENSE_CATEGORIES: string[] = [
  'Rent',
  'Trainer Payment',
  'Salary',
  'Marketing',
  'Google Ads',
  'Meta Ads',
  'Software Licenses',
  'Internet Leased Line',
  'Electricity & Lab Utilities',
  'Office Supplies',
  'Miscellaneous',
];

const REMOVED_LEGACY_SEED_COURSE_IDS = new Set([
  'crs-fico-01',
  'crs-mm-01',
  'crs-sd-01',
  'crs-abap-01',
]);

function isProductionEnv(): boolean {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.NEXT_PUBLIC_APP_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production'
  ) {
    return true;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (url && url.includes('tgohtdzwehhjfahtgovq')) {
    return true;
  }
  return false;
}

function isLiveDbEnabled(): boolean {
  if (process.env.VITEST && typeof window === 'undefined') return false;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return Boolean(url && key && !url.includes('mock-sap-lms') && !key.includes('mockAnonKey'));
}

// In-Memory initial seed data with durable filesystem persistence & Supabase Postgres bridge
class InstituteDataStore {
  constructor() {
    this.hydrateFromDisk();
    this.reconcileAuthoritativeStaffProfiles();
    this.reconcileAuthoritativeCourses();
    this.reconcileAdmissionsAndStudents();
    this.reconcileSeedInstituteDefaults();
    this.reconcileDualLedgers();
    this.reconcileBatchEnrollments();
    this.reconcileBankPresets();

    // TASK-01: When running in production or connected to live Supabase, business records
    // must be sourced exclusively from Supabase PostgREST queries, never from initial seed mock records.
    if (isProductionEnv() || isLiveDbEnabled()) {
      this.courses = this.courses.filter((c) => !REMOVED_LEGACY_SEED_COURSE_IDS.has(c.id));
      this.admissions = [];
      this.students = [];
      this.batches = [];
      this.expenses = [];
      this.payments = [];
      this.receipts = [];
      this.feeAccounts = [];
      this.studentFees = [];
      this.studentPayments = [];
      this.studentFinancialLedgers = [];
      this.onboardingCases = [];
      this.doubts = [];
    }
  }

  public hydrateFromDisk(): boolean {
    try {
      const snapshot = persistentStorage.loadState();
      if (snapshot) {
        if (snapshot.settings) {
          this.settings = snapshot.settings;
          if (!this.settings.address || this.settings.address.includes('Silicon Valley Towers') || this.settings.address.includes('60C, Western Hills')) {
            this.settings.address = OFFICIAL_INSTITUTE_ADDRESS;
          }
          if (!this.settings.logo_url) {
            this.settings.logo_url = OFFICIAL_LOGO_PATH;
          }
          if (!this.settings.phone || this.settings.phone.includes('98765 43210') || this.settings.phone.includes('81438 88401') || this.settings.phone.includes('96768 91219')) {
            this.settings.phone = OFFICIAL_INSTITUTE_PHONE;
          }
        }
        if (snapshot.users?.length) {
          const mappedUsers = snapshot.users.map((u: any) =>
            u.id === 'usr-counsellor' || (u.role === 'counsellor' && u.email?.toLowerCase() === 'counsellor@next-generpsolutions.com')
              ? { ...u, id: '44444444-4444-4444-4444-444444444444' }
              : u
          );
          const ananya = mappedUsers.find((u: any) => u.id === '44444444-4444-4444-4444-444444444444' || u.email?.toLowerCase() === 'counsellor@next-generpsolutions.com');
          if (ananya && !mappedUsers.some((u: any) => u.id === 'usr-counsellor')) {
            mappedUsers.push({ ...ananya, id: 'usr-counsellor' });
          }
          const suresh = mappedUsers.find((u: any) => u.id === '33333333-3333-3333-3333-333333333333' || u.email?.toLowerCase() === 'accounts@next-generpsolutions.com');
          if (suresh && !mappedUsers.some((u: any) => u.id === 'usr-accounts')) {
            mappedUsers.push({ ...suresh, id: 'usr-accounts' });
          }
          const rajesh = mappedUsers.find((u: any) => u.id === '11111111-1111-1111-1111-111111111111' || u.email?.toLowerCase() === 'admin@next-generpsolutions.com');
          if (rajesh && !mappedUsers.some((u: any) => u.id === 'usr-admin')) {
            mappedUsers.push({ ...rajesh, id: 'usr-admin' });
          }
          if (rajesh && !mappedUsers.some((u: any) => u.id === 'usr-superadmin')) {
            mappedUsers.push({ ...rajesh, id: 'usr-superadmin' });
          }
          const existingEmails = new Set(mappedUsers.map((u: any) => u.email?.toLowerCase()));
          const existingIds = new Set(mappedUsers.map((u: any) => u.id));
          const missingSeedUsers = this.users
            .filter((u) => !existingEmails.has(u.email.toLowerCase()))
            .map((u) => (existingIds.has(u.id) ? { ...u, id: `${u.id}-seed` } : u));
          this.users = [...mappedUsers, ...missingSeedUsers];
          this.reconcileAuthoritativeStaffProfiles();
        }
        if (Array.isArray(snapshot.admissions)) {
          this.admissions = snapshot.admissions;
        }
        this.reconcileAuthoritativeAdmissions();
        if (Array.isArray(snapshot.students)) {
          this.students = snapshot.students;
        }
        if (typeof window === 'undefined' && snapshot.leads) this.leads = snapshot.leads;
        if (snapshot.courses?.length) {
          const existingCodes = new Set(snapshot.courses.map((c: any) => c.course_code?.trim().toUpperCase()));
          const missingSeedCourses = this.courses.filter((c) => !existingCodes.has(c.course_code?.trim().toUpperCase()));
          this.courses = [...snapshot.courses, ...missingSeedCourses];
        }
        if (isProductionEnv() || isLiveDbEnabled()) {
          this.courses = this.courses.filter((c) => !REMOVED_LEGACY_SEED_COURSE_IDS.has(c.id));
        }
        this.reconcileAuthoritativeCourses();
        if (snapshot.modules?.length) this.modules = snapshot.modules;
        if (snapshot.lessons?.length) this.lessons = snapshot.lessons;
        if (snapshot.lessonProgress?.length) this.lessonProgress = snapshot.lessonProgress;
        if (snapshot.batches?.length) this.batches = snapshot.batches;
        if (snapshot.batchTransferAudits?.length) this.batchTransferAudits = snapshot.batchTransferAudits;
        if (snapshot.classSessions?.length) this.classSessions = snapshot.classSessions;
        if (snapshot.attendanceRecords?.length) this.attendanceRecords = snapshot.attendanceRecords;
        if (snapshot.assignments?.length) this.assignments = snapshot.assignments;
        if (snapshot.submissions?.length) this.submissions = snapshot.submissions;
        if (snapshot.quizzes?.length) this.quizzes = snapshot.quizzes;
        if (snapshot.quizQuestions?.length) this.quizQuestions = snapshot.quizQuestions;
        if (snapshot.quizAttempts?.length) this.quizAttempts = snapshot.quizAttempts;
        if (snapshot.feeAccounts?.length) this.feeAccounts = snapshot.feeAccounts;
        if (snapshot.installments?.length) this.installments = snapshot.installments;
        if (snapshot.payments?.length) this.payments = snapshot.payments;
        if (Array.isArray(snapshot.receipts)) {
          this.receipts = snapshot.receipts;
        }
        if (snapshot.expenses?.length) this.expenses = snapshot.expenses;
        if ((snapshot as any).expense_categories?.length) {
          const loadedCats: string[] = (snapshot as any).expense_categories;
          const existingSet = new Set(loadedCats.map((c: string) => c.trim().toLowerCase()));
          const missingDefaults = DEFAULT_EXPENSE_CATEGORIES.filter((c) => !existingSet.has(c.toLowerCase()));
          this.expense_categories = [...loadedCats, ...missingDefaults];
        }
        if (snapshot.vendors?.length) this.vendors = snapshot.vendors;
        if (snapshot.placementProfiles?.length) this.placementProfiles = snapshot.placementProfiles;
        if (snapshot.jobOpenings?.length) this.jobOpenings = snapshot.jobOpenings;
        if (snapshot.jobApplications?.length) this.jobApplications = snapshot.jobApplications;
        // BUG-09: Synchronize job opening application counts with authoritative job applications
        if (this.jobOpenings?.length && this.jobApplications) {
          for (const job of this.jobOpenings) {
            job.applications_count = this.jobApplications.filter((a) => a && a.job_id === job.id && a.status !== 'Withdrawn').length;
          }
        }
        if (snapshot.certificates?.length) this.certificates = snapshot.certificates;
        if (snapshot.notifications?.length) this.notifications = snapshot.notifications;
        if (snapshot.auditLogs?.length) this.auditLogs = typeof window === 'undefined' ? snapshot.auditLogs : snapshot.auditLogs.filter(l => l.module?.toUpperCase() !== 'CRM');
        if (snapshot.sapSystems?.length) this.sapSystems = snapshot.sapSystems;
        else if (snapshot.sapServers?.length) this.sapSystems = snapshot.sapServers;
        if (snapshot.sapAllocations?.length) this.sapAllocations = snapshot.sapAllocations;
        if (snapshot.doubts?.length) this.doubts = snapshot.doubts;
        if (snapshot.meetingLogs?.length) this.meetingLogs = snapshot.meetingLogs;
        if (snapshot.placementEnrollments?.length) this.placementEnrollments = snapshot.placementEnrollments;
        if (snapshot.placementEnrollmentStatusHistories?.length) this.placementEnrollmentStatusHistories = snapshot.placementEnrollmentStatusHistories;
        if (snapshot.placementEligibilitySettings) this.placementEligibilitySettings = snapshot.placementEligibilitySettings;
        if (snapshot.feeCategories?.length) this.feeCategories = snapshot.feeCategories;
        if (snapshot.studentFees?.length) this.studentFees = snapshot.studentFees;
        if (snapshot.feeApprovalHistories?.length) this.feeApprovalHistories = snapshot.feeApprovalHistories;
        if (snapshot.feeRevisionRequests?.length) this.feeRevisionRequests = snapshot.feeRevisionRequests;
        if (snapshot.studentPayments?.length) this.studentPayments = snapshot.studentPayments;
        if (snapshot.studentRefunds?.length) this.studentRefunds = snapshot.studentRefunds;
        if (snapshot.studentFinancialLedgers?.length) this.studentFinancialLedgers = snapshot.studentFinancialLedgers;
        if (snapshot.financeSettings) this.financeSettings = snapshot.financeSettings;
        if (Array.isArray((snapshot as any).institutes) && (snapshot as any).institutes.length > 0) this.institutes = (snapshot as any).institutes;
        if (snapshot.onboardingCases?.length) this.onboardingCases = snapshot.onboardingCases;
        if (snapshot.onboardingAuditLogs?.length) this.onboardingAuditLogs = snapshot.onboardingAuditLogs;
        if (Array.isArray((snapshot as any).personalTrainingPlans)) {
          this.personalTrainingPlans = (snapshot as any).personalTrainingPlans;
        }
        if (Array.isArray((snapshot as any).personalTrainingTopics)) {
          this.personalTrainingTopics = (snapshot as any).personalTrainingTopics;
        }
        if (Array.isArray((snapshot as any).personalTrainingDailyUpdates)) {
          this.personalTrainingDailyUpdates = (snapshot as any).personalTrainingDailyUpdates;
        }
        this.reconcileAdmissionsAndStudents();
        this.reconcileSeedInstituteDefaults();
        this.reconcileDualLedgers();
        this.reconcileBatchEnrollments();
        this.reconcileBankPresets();
        return true;
      }
    } catch (err) {
      console.warn('[InstituteDataStore] Error hydrating from disk, using seed defaults:', err);
    }
    return false;
  }

  public reconcileDualLedgers(): void {
    if (!this.feeAccounts) this.feeAccounts = [];
    if (!this.installments) this.installments = [];
    if (!this.payments) this.payments = [];
    if (!this.studentFees) this.studentFees = [];
    if (!this.studentPayments) this.studentPayments = [];
    if (!this.studentFinancialLedgers) this.studentFinancialLedgers = [];

    // 1. For every legacy feeAccount, ensure an approved StudentFee exists
    for (const fa of this.feeAccounts) {
      let sf = this.studentFees.find(
        (f) =>
          f.id === `fee-${fa.id}` ||
          f.id === fa.id.replace('fa-', '') ||
          (f.fee_account_id ? f.fee_account_id === fa.id : false)
      );

      if (!sf) {
        sf = this.studentFees.find(
          (f) =>
            f.student_id === fa.student_id &&
            ((fa.course_id && (f.course_id === fa.course_id || f.reference_id === fa.course_id)) ||
              (!fa.course_id && !f.course_id)) &&
            !this.feeAccounts.some(
              (otherFa) =>
                otherFa.id !== fa.id &&
                (f.id === `fee-${otherFa.id}` ||
                  f.id === otherFa.id.replace('fa-', '') ||
                  f.fee_account_id === otherFa.id)
            )
        );
      }

      if (sf) {
        if (!sf.fee_account_id) sf.fee_account_id = fa.id;
        (fa as any).student_fee_id = sf.id;
      } else {
        const student = (this.students || []).find((s) => s.id === fa.student_id);
        const newSf: StudentFee = {
          tenant_id: fa.tenant_id, enrollment_id: fa.admission_id, fee_account_id: fa.id,
          id: `fee-${fa.id}`,
          student_id: fa.student_id,
          student_name: fa.student_name || student?.full_name || 'Student',
          student_code: student?.student_code || fa.student_id,
          admission_number: student?.admission_number || fa.admission_id,
          fee_category: 'Course Admission Fee',
          reference_type: 'Course',
          reference_id: fa.course_id,
          course_id: fa.course_id,
          course_name: fa.course_name,
          standard_fee: fa.original_fee,
          proposed_fee: fa.original_fee,
          discount_amount: fa.discount,
          discount_percentage: fa.original_fee > 0 ? Number(((fa.discount / fa.original_fee) * 100).toFixed(2)) : 0,
          discount_reason: fa.discount_reason,
          tax_gst_amount: 0,
          additional_charges: 0,
          final_payable: fa.net_payable,
          paid_amount: fa.paid_amount,
          outstanding_amount: fa.outstanding_amount,
          payment_plan: (fa.payment_plan as any) || 'Custom',
          number_of_installments: 1,
          first_due_date: fa.created_at ? fa.created_at.split('T')[0] : '2026-01-01',
          counsellor_id: 'usr-counsellor',
          counsellor_name: 'Ananya Desai',
          approval_status: 'Approved',
          approved_by: 'usr-accounts',
          approved_by_name: 'Suresh Kumar (Chief Accountant)',
          approved_at: fa.created_at || new Date().toISOString(),
          approved_fee: fa.original_fee,
          approved_discount: fa.discount,
          approved_tax: 0,
          approved_total: fa.net_payable,
          version: 1,
          is_payable: true,
          created_at: fa.created_at || new Date().toISOString(),
          updated_at: fa.updated_at || new Date().toISOString(),
        };
        (fa as any).student_fee_id = newSf.id;
        this.studentFees.push(newSf);
      }
    }

    // 2. For every approved StudentFee, ensure a StudentFeeAccount exists and is kept in sync
    for (const sf of this.studentFees) {
      if (sf.approval_status !== 'Approved') continue;
      // First try exact ID binding
      let fa = this.feeAccounts.find(
        (a) =>
          a.id === `fa-${sf.id}` ||
          a.id === sf.id.replace('fee-', '') ||
          (sf.fee_account_id ? a.id === sf.fee_account_id : false) ||
          (a as any).student_fee_id === sf.id
      );

      // If not bound by exact ID, search unassigned feeAccount for same student & course
      if (!fa) {
        fa = this.feeAccounts.find(
          (a) =>
            a.student_id === sf.student_id &&
            ((sf.course_id && a.course_id === sf.course_id) || (!sf.course_id && !a.course_id)) &&
            !(a as any).student_fee_id &&
            !this.studentFees.some(
              (other) =>
                other.id !== sf.id &&
                (a.id === `fa-${other.id}` ||
                  a.id === other.id.replace('fee-', '') ||
                  other.fee_account_id === a.id)
            )
        );
      }

      if (!fa) {
        fa = {
          tenant_id: sf.tenant_id,
          id: `fa-${sf.id}`,
          student_id: sf.student_id,
          student_name: sf.student_name,
          admission_id: sf.enrollment_id || sf.admission_number,
          course_id: sf.course_id || 'crs-general',
          course_name: sf.course_name || sf.fee_category,
          original_fee: sf.proposed_fee,
          discount: sf.discount_amount,
          discount_reason: sf.discount_reason,
          net_payable: sf.final_payable,
          paid_amount: sf.paid_amount,
          outstanding_amount: sf.outstanding_amount,
          payment_plan: sf.payment_plan,
          status: sf.outstanding_amount === 0 ? 'Paid' : (sf.paid_amount > 0 ? 'Partially Paid' : 'Unpaid'),
          next_due_date: sf.next_due_date,
          due_date: sf.next_due_date ?? undefined,
          created_at: sf.created_at,
          updated_at: sf.updated_at,
        };
        this.feeAccounts.push(fa);
      } else {
        // Backport approved fee figures so feeAccounts always displays accurate approved financial figures
        fa.original_fee = sf.proposed_fee;
        fa.discount = sf.discount_amount;
        fa.discount_reason = sf.discount_reason || fa.discount_reason;
        fa.net_payable = sf.final_payable;
        fa.paid_amount = sf.paid_amount;
        fa.outstanding_amount = sf.outstanding_amount;
        fa.payment_plan = sf.payment_plan || fa.payment_plan;
        if (
          fa.status !== 'Discontinued / Adjusted' &&
          (fa.status as string) !== 'Waived' &&
          !fa.discontinuation_record
        ) {
          fa.status = sf.outstanding_amount === 0 ? 'Paid' : (sf.paid_amount > 0 ? 'Partially Paid' : 'Unpaid');
        }
        if (sf.next_due_date !== undefined) {
          fa.next_due_date = sf.next_due_date;
          fa.due_date = sf.next_due_date;
        }
        fa.updated_at = sf.updated_at || new Date().toISOString();
      }

      const student = (this.students || []).find((s) => s.id === sf.student_id);
      if (student) {
        student.total_fee = sf.final_payable;
        student.discount = sf.discount_amount;
        student.paid_amount = sf.paid_amount;
        student.outstanding_amount = sf.outstanding_amount;
      }

    }

    // 3. For every legacy Payment, ensure StudentPaymentRecord exists
    for (const p of this.payments) {
      const spr = this.studentPayments.find(
        (sp) => sp.id === p.id || p.id === `pay-${sp.id}` || sp.id === `spr-${p.id}` || (p.receipt_number && sp.receipt_number === p.receipt_number)
      );
      if (!spr) {
        const matchingFee = this.studentFees.find((f) => f.student_id === p.student_id);
        const matchingStudent = (this.students || []).find((s) => s.id === p.student_id);
        const matchingAdm = (this.admissions || []).find(
          (a) => a.student_id === p.student_id || (p.admission_number && a.admission_number === p.admission_number)
        );
        const mappedStatuses = toStudentPaymentStatuses(normalizeCanonicalPaymentState(p));
        this.studentPayments.push({
          tenant_id: p.tenant_id,
          institute_id: p.institute_id ?? matchingStudent?.institute_id ?? matchingAdm?.institute_id ?? null,
          institute_name: p.institute_name ?? matchingStudent?.institute_name ?? matchingAdm?.institute_name ?? null,
          enrollment_id: matchingFee?.enrollment_id || matchingAdm?.id,
          status: mappedStatuses.status,
          id: `spr-${p.id}`,
          fee_id: matchingFee?.id || `fee-${p.fee_account_id}`,
          installment_id: p.installment_id,
          student_id: p.student_id,
          student_name: p.student_name || matchingStudent?.full_name || 'Student',
          admission_number: p.admission_number || matchingStudent?.admission_number || '',
          student_unique_id: matchingStudent?.student_unique_id || matchingAdm?.student_unique_id,
          student_code: matchingStudent?.student_code,
          student_phone: matchingStudent?.phone || matchingAdm?.phone,
          counsellor_id: matchingAdm?.counsellor_id || matchingFee?.counsellor_id,
          counsellor_name: matchingAdm?.counsellor_name || matchingFee?.counsellor_name,
          payment_category: p.payment_category,
          fee_category: p.fee_category || matchingFee?.fee_category || 'Course Fee',
          server_type: p.server_type,
          server_validity_months: p.server_validity_months,
          server_start_date: p.server_start_date,
          server_expiry_date: p.server_expiry_date,
          sap_allocation_id: p.sap_allocation_id,
          amount_paid: p.amount,
          payment_date: p.payment_date,
          payment_mode: p.payment_mode,
          transaction_reference: p.transaction_reference,
          receipt_number: p.receipt_number,
          notes: p.notes,
          our_bank_profile_id: (p as any).our_bank_profile_id,
          our_bank_name: p.our_bank_name,
          our_bank_account_name: p.our_bank_account_name,
          our_bank_account_id: p.our_bank_account_id,
          our_upi_details: p.our_upi_details,
          recorded_by: p.collected_by,
          recorded_by_name: p.collected_by_name || 'Accounts Staff',
          recorded_by_role: 'accountant',
          verification_status: mappedStatuses.verification_status,
          verified_by: mappedStatuses.verification_status === 'Verified' ? p.collected_by : undefined,
          verified_by_name: mappedStatuses.verification_status === 'Verified' ? (p.collected_by_name || 'Accounts Staff') : undefined,
          verified_at: mappedStatuses.verification_status === 'Verified' ? p.created_at : undefined,
          created_at: p.created_at,
        });
      }
    }

    // 4. For every StudentPaymentRecord, ensure legacy Payment exists and stays synchronized
    for (const sp of this.studentPayments) {
      const legacyP = this.payments.find(
        (p) => p.id === sp.id || p.id === `pay-${sp.id}` || `spr-${p.id}` === sp.id || (sp.receipt_number && p.receipt_number === sp.receipt_number)
      );
      const canonicalState = normalizeCanonicalPaymentState(sp);
      const paymentStatus = toLegacyPaymentStatus(canonicalState);

      if (legacyP) {
        // Never allow an unconsumed mirror to drop an already-consumed sap_allocation_id
        if (!sp.sap_allocation_id && legacyP.sap_allocation_id) {
          sp.sap_allocation_id = legacyP.sap_allocation_id;
        }
        if (!sp.server_expiry_date && legacyP.server_expiry_date) {
          sp.server_expiry_date = legacyP.server_expiry_date;
        }
        legacyP.status = paymentStatus;
        if (sp.receipt_number) legacyP.receipt_number = sp.receipt_number;
        legacyP.amount = sp.amount_paid;
        legacyP.payment_date = sp.payment_date;
        legacyP.payment_mode = sp.payment_mode;
        legacyP.payment_category = sp.payment_category ?? legacyP.payment_category;
        legacyP.fee_category = sp.fee_category ?? legacyP.fee_category;
        legacyP.server_type = sp.server_type ?? legacyP.server_type;
        legacyP.server_validity_months = sp.server_validity_months ?? legacyP.server_validity_months;
        legacyP.server_start_date = sp.server_start_date ?? legacyP.server_start_date;
        legacyP.server_expiry_date = sp.server_expiry_date ?? legacyP.server_expiry_date;
        legacyP.sap_allocation_id = sp.sap_allocation_id ?? legacyP.sap_allocation_id;
        if (sp.institute_id && !legacyP.institute_id) legacyP.institute_id = sp.institute_id;
        if (sp.institute_name && !legacyP.institute_name) legacyP.institute_name = sp.institute_name;
        legacyP.transaction_reference = sp.payment_mode === 'Cash' ? null : sp.transaction_reference || sp.bank_upi_reference || legacyP.transaction_reference;
        if (sp.our_bank_name) legacyP.our_bank_name = sp.our_bank_name;
        if (sp.our_bank_account_name) legacyP.our_bank_account_name = sp.our_bank_account_name;
        if (sp.our_bank_account_id) legacyP.our_bank_account_id = sp.our_bank_account_id;
        if (sp.our_upi_details) legacyP.our_upi_details = sp.our_upi_details;
        if (sp.our_bank_profile_id) (legacyP as any).our_bank_profile_id = sp.our_bank_profile_id;
      } else {
        const matchingFa = this.feeAccounts.find((fa) => fa.student_id === sp.student_id);
        const matchingFee = this.studentFees.find((f) => f.id === sp.fee_id);
        this.payments.unshift({
          tenant_id: sp.tenant_id,
          institute_id: sp.institute_id ?? matchingFa?.institute_id ?? null,
          institute_name: sp.institute_name ?? matchingFa?.institute_name ?? null,
          id: sp.id.startsWith('pay-') ? sp.id : `pay-${sp.id}`,
          receipt_number: sp.receipt_number || (sp.verification_status === 'Verified' ? `REC-${sp.id}` : `PENDING-${sp.id}`),
          student_id: sp.student_id,
          student_name: sp.student_name,
          admission_number: sp.admission_number,
          fee_account_id: matchingFa?.id || `fa-${sp.fee_id}`,
          installment_id: sp.installment_id,
          course_id: matchingFa?.course_id || matchingFee?.course_id || 'crs-general',
          course_name: matchingFa?.course_name || matchingFee?.course_name || sp.fee_category,
          payment_category: sp.payment_category,
          fee_category: sp.fee_category,
          server_type: sp.server_type,
          server_validity_months: sp.server_validity_months,
          server_start_date: sp.server_start_date,
          server_expiry_date: sp.server_expiry_date,
          sap_allocation_id: sp.sap_allocation_id,
          amount: sp.amount_paid,
          payment_date: sp.payment_date,
          payment_mode: sp.payment_mode,
          transaction_reference: sp.payment_mode === 'Cash' ? null : sp.transaction_reference || sp.bank_upi_reference,
          status: paymentStatus,
          collected_by: sp.recorded_by,
          collected_by_name: sp.recorded_by_name,
          notes: sp.notes,
          our_bank_profile_id: sp.our_bank_profile_id,
          our_bank_name: sp.our_bank_name,
          our_bank_account_name: sp.our_bank_account_name,
          our_bank_account_id: sp.our_bank_account_id,
          our_upi_details: sp.our_upi_details,
          created_at: sp.created_at,
        });
      }
    }

    // 5. Ensure Student Profile balances match verified course payments (exclude Server Fee / Rejoining Fee)
    for (const student of this.students || []) {
      const studentPaid = this.payments
        .filter((p) => {
          if (p.student_id !== student.id || p.status !== 'Success') return false;
          const cat = String(p.payment_category || p.fee_category || '').trim().toUpperCase();
          return cat !== 'SERVER_FEE' && cat !== 'SERVER FEE' && cat !== 'REJOINING_FEE' && cat !== 'REJOINING FEE';
        })
        .reduce((sum, p) => sum + p.amount, 0);
      const studentFeeAcc = this.feeAccounts.find((fa) => fa.student_id === student.id);
      if (studentFeeAcc) {
        student.paid_amount = studentPaid;
        student.outstanding_amount = Math.max(0, studentFeeAcc.net_payable - studentPaid);
      }
    }
  }

  public reconcileAdmissionsAndStudents(): void {
    if (!this.admissions) this.admissions = [];
    if (!this.students) this.students = [];

    const existingStudentMapById = new Map<string, Student>();
    const existingStudentMapByAdmId = new Map<string, Student>();
    const existingStudentMapByAdmNum = new Map<string, Student>();
    const existingStudentMapByUniqueId = new Map<string, Student>();

    for (const s of this.students) {
      if (s.id) existingStudentMapById.set(s.id.toLowerCase(), s);
      if (s.admission_id) existingStudentMapByAdmId.set(s.admission_id.toLowerCase(), s);
      if (s.admission_number) existingStudentMapByAdmNum.set(s.admission_number.toLowerCase(), s);
      if (s.student_unique_id) existingStudentMapByUniqueId.set(s.student_unique_id.toLowerCase(), s);
    }

    for (const adm of this.admissions) {
      if (!adm || adm.status === 'Cancelled') continue;

      let student = (adm.student_id ? existingStudentMapById.get(adm.student_id.toLowerCase()) : undefined)
        || existingStudentMapByAdmId.get(adm.id.toLowerCase())
        || (adm.admission_number ? existingStudentMapByAdmNum.get(adm.admission_number.toLowerCase()) : undefined)
        || (adm.student_unique_id ? existingStudentMapByUniqueId.get(adm.student_unique_id.toLowerCase()) : undefined);

      if (!student) {
        student = this.students.find(
          (s) =>
            (s.email && adm.email && s.email.toLowerCase() === adm.email.toLowerCase() && s.course_id === adm.course_id) ||
            (s.phone && adm.phone && s.phone.replace(/\D/g, '') === adm.phone.replace(/\D/g, '') && s.course_id === adm.course_id)
        );
      }

      const course = (this.courses || []).find((c) => c.id === adm.course_id);
      const batch = (this.batches || []).find((b) => b.id === adm.batch_id);
      const feeAccount = (this.feeAccounts || []).find(
        (fa) => fa.admission_id === adm.id || (student && fa.student_id === student.id)
      );

      if (!student) {
        const studentId = adm.student_id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `stu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
        const studentUserId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `usr-stu-${studentId}`;
        student = {
          tenant_id: adm.tenant_id || 'default',
          id: studentId,
          user_id: studentUserId,
          admission_id: adm.id,
          student_code: `STU-${course?.course_code?.slice(4, 8) || 'GEN'}-${String(this.students.length + 1).padStart(3, '0')}`,
          student_unique_id: adm.student_unique_id,
          admission_number: adm.admission_number,
          full_name: adm.student_name,
          email: adm.email,
          phone: adm.phone,
          alternate_phone: adm.alternate_phone,
          photo_url: adm.photo_url,
          profile_photo: adm.photo_url,
          address: adm.address,
          city: adm.city,
          state: adm.state,
          state_code: adm.state_code,
          gstin: adm.gstin,
          course_id: adm.course_id,
          course_name: adm.course_name || course?.course_name,
          batch_id: adm.batch_id,
          batch_name: adm.batch_name || batch?.batch_name,
          trainer_id: adm.trainer_id,
          trainer_name: adm.trainer_name,
          joining_date: adm.admission_date,
          status: 'Active',
          total_fee: feeAccount?.net_payable ?? adm.net_payable,
          paid_amount: feeAccount?.paid_amount ?? 0,
          outstanding_amount: feeAccount?.outstanding_amount ?? (adm.net_payable || 0),
          attendance_percentage: 0,
          course_progress: 0,
          placement_status: 'Not Started',
          lead_id: adm.lead_id,
          created_at: adm.created_at || new Date().toISOString(),
          updated_at: adm.updated_at || new Date().toISOString(),
        };
        this.students.push(student);
        existingStudentMapById.set(student.id.toLowerCase(), student);
        existingStudentMapByAdmId.set(adm.id.toLowerCase(), student);
        if (student.admission_number) existingStudentMapByAdmNum.set(student.admission_number.toLowerCase(), student);
        if (student.student_unique_id) existingStudentMapByUniqueId.set(student.student_unique_id.toLowerCase(), student);
      }

      // Ensure linkages are bidirectionally consistent
      if (!adm.student_id || adm.student_id !== student.id) {
        adm.student_id = student.id;
      }
      if (!student.admission_id) {
        student.admission_id = adm.id;
      }
      if (!student.admission_number) {
        student.admission_number = adm.admission_number;
      }
      if (adm.student_unique_id && !student.student_unique_id) {
        student.student_unique_id = adm.student_unique_id;
      }
      if (adm.lead_id && !student.lead_id) {
        student.lead_id = adm.lead_id;
      }
      if (adm.photo_url && !student.photo_url) {
        student.photo_url = adm.photo_url;
      }
      if (course && !student.course_name) {
        student.course_name = course.course_name;
      }
      if (batch && !student.batch_name) {
        student.batch_name = batch.batch_name;
      }

      // Reconcile fee balances from fee account if present
      if (feeAccount) {
        student.paid_amount = feeAccount.paid_amount;
        student.outstanding_amount = feeAccount.outstanding_amount;
        student.total_fee = feeAccount.net_payable;
      }
    }
  }

  public reconcileBatchEnrollments(): void {
    if (!this.batches || !this.students) return;
    const EXCLUDED_STATUSES = new Set(['cancelled', 'dropped', 'inactive', 'suspended', 'completed']);
    const BATCH_ALIASES: Record<string, string[]> = {
      'batch-mm-01': ['b1000000-0000-0000-0000-000000000002', 'B-2026-MM-01', 'B-MM-2601', 'bch-mm-01', 'btc-mm-01'],
      'b1000000-0000-0000-0000-000000000002': ['batch-mm-01', 'B-2026-MM-01', 'B-MM-2601', 'bch-mm-01', 'btc-mm-01'],
      'B-2026-MM-01': ['b1000000-0000-0000-0000-000000000002', 'batch-mm-01', 'B-MM-2601'],
      'batch-fico-01': ['b1000000-0000-0000-0000-000000000001', 'B-2026-FICO-01', 'B-FICO-2601', 'bch-fico-01', 'btc-fico-01'],
      'b1000000-0000-0000-0000-000000000001': ['batch-fico-01', 'B-2026-FICO-01', 'B-FICO-2601', 'bch-fico-01', 'btc-fico-01'],
      'B-2026-FICO-01': ['b1000000-0000-0000-0000-000000000001', 'batch-fico-01', 'B-FICO-2601'],
    };

    for (const batch of this.batches) {
      const rawList = this.students.filter(
        (s) => s.batch_id === batch.id || Boolean(s.batch_id && BATCH_ALIASES[batch.id]?.includes(s.batch_id))
      );
      const seen = new Set<string>();
      let count = 0;

      for (const s of rawList) {
        const status = (s.status || 'Active').trim().toLowerCase();
        if (EXCLUDED_STATUSES.has(status)) continue;

        if (s.admission_id && this.admissions) {
          const adm = this.admissions.find((a) => a.id === s.admission_id);
          if (adm && adm.status?.trim().toLowerCase() === 'cancelled') continue;
        }

        const primaryId = s.id || s.student_unique_id || s.student_code;
        const admissionId = s.admission_id;
        const admissionNumber = s.admission_number;

        if (primaryId && seen.has(primaryId)) continue;
        if (admissionId && seen.has(`adm:${admissionId}`)) continue;
        if (admissionNumber && seen.has(`admnum:${admissionNumber}`)) continue;

        if (primaryId) seen.add(primaryId);
        if (admissionId) seen.add(`adm:${admissionId}`);
        if (admissionNumber) seen.add(`admnum:${admissionNumber}`);

        count++;
      }
      batch.current_enrolled = count;
    }
  }

  public reconcileBankPresets(): void {
    if (!this.settings) return;
    const existing = this.settings.authorized_bank_accounts || [];

    // 1. Archive obsolete presets (50200088991122, NEXT GEN ERP SOLUTIONS, etc.)
    const updated = existing.map((acc) => {
      if (isObsoleteBankPreset(acc) && !acc.is_archived) {
        return {
          ...acc,
          is_primary: false,
          is_active: false,
          is_verified: false,
          verification_status: 'archived' as const,
          is_archived: true,
          archived_at: new Date().toISOString(),
        };
      }
      return acc;
    });

    // 2. Ensure the 20 reference accounts exist
    const refDefaults = buildDefaultReferenceBankAccounts();
    const finalAccounts = [...updated];

    refDefaults.forEach((ref) => {
      const cleanRefNumber = ref.account_number.replace(/\s+/g, '');
      const idx = finalAccounts.findIndex(
        (a) => a.id === ref.id || a.account_number.replace(/\s+/g, '') === cleanRefNumber
      );
      if (idx === -1) {
        finalAccounts.push(ref);
      } else {
        finalAccounts[idx] = {
          ...finalAccounts[idx],
          id: ref.id,
          account_holder_name: ref.account_holder_name,
          bank_name: ref.bank_name,
          account_number: ref.account_number,
          upi_id: ref.upi_id || '',
          is_primary: ref.is_primary ?? false,
          is_archived: false,
        };
      }
    });

    this.settings.authorized_bank_accounts = finalAccounts;

    // 3. Clean obsolete primary institute settings
    if (
      this.settings.bank_account_name === 'NEXT GEN ERP SOLUTIONS PRIVATE LIMITED' ||
      this.settings.bank_account_no === '50200088991122' ||
      this.settings.bank_account_number === '50200088991122' ||
      this.settings.bank_account_no === '998877665544' ||
      !this.settings.bank_account_name
    ) {
      this.settings.bank_account_name = 'Katari Charitha';
      this.settings.bank_name = 'HDFC Bank';
      this.settings.bank_account_no = '50100 76776 1140';
      this.settings.bank_account_number = '50100 76776 1140';
    }
    if (this.settings.upi_id === 'nextgenerp@hdfcbank') {
      this.settings.upi_id = '';
    }
    if (this.settings.bank_ifsc === 'HDFC0000123') {
      this.settings.bank_ifsc = '';
    }
  }

  public persist(): void {
    persistentStorage.scheduleSave(this);
  }

  public persistSync(): boolean {
    return persistentStorage.saveState(this);
  }
  public institutes: InstituteBrand[] = DEFAULT_INSTITUTES.map((i) => ({ ...i }));
  public settings: SystemSettings = {
    id: 'sys-01',
    institute_name: 'Next-Gen ERP Solutions',
    tagline: 'Premier SAP Training, Certification & Placement Institute',
    address: OFFICIAL_INSTITUTE_ADDRESS,
    logo_url: OFFICIAL_LOGO_PATH,
    phone: OFFICIAL_INSTITUTE_PHONE,
    email: 'admissions@next-generpsolutions.com',
    gst_number: '36AAACN1234F1Z8',
    bank_account_name: 'Katari Charitha',
    bank_name: 'HDFC Bank',
    bank_account_no: '50100 76776 1140',
    bank_account_number: '50100 76776 1140',
    bank_ifsc: '',
    bank_branch: 'Main Branch',
    upi_id: '',
    authorized_bank_accounts: buildDefaultReferenceBankAccounts(),
    default_currency: 'INR',
    academic_year: '2026-2027',
    receipt_prefix: 'REC',
    invoice_prefix: 'INV',
    admission_prefix: 'ADM',
    student_code_prefix: 'STU',
    invoice_terms: 'Full payment required before course completion certificate is generated.',
    authorized_signatory_name: 'Dr. Rajesh Kumar',
    authorized_signatory_designation: 'Managing Director & Academic Dean',
    timezone: 'Asia/Kolkata',
    enable_email_notifications: true,
    enable_sms_notifications: false,
    enable_whatsapp_notifications: true,
  };

  public users: UserProfile[] = [
    {
      id: 'usr-superadmin',
      email: 'superadmin@next-generpsolutions.com',
      full_name: 'Rajesh Sharma (Director)',
      role: 'super_admin',
      phone: '+91 98000 00001',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-admin',
      email: 'admin@next-generpsolutions.com',
      full_name: 'Priya Nair (Operations Head)',
      role: 'admin',
      phone: '+91 98000 00002',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-accounts',
      email: 'accounts@next-generpsolutions.com',
      full_name: 'Suresh Kumar (Chief Accountant)',
      role: 'accountant',
      phone: '+91 98000 00003',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-counsellor',
      email: 'counsellor@next-generpsolutions.com',
      full_name: 'Ananya Desai (Senior Counsellor)',
      role: 'counsellor',
      phone: '+91 98000 00004',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: '8fac380f-cc47-4209-9a13-e85153529dd1',
      email: 'vineethaa.myerp@gmail.com',
      full_name: 'Vineethaa',
      role: 'counsellor',
      phone: '+91 90000 00001',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '2983a160-0764-40c5-ab50-a41cff9f0c68',
      email: 'nextgen.radhika@gmail.com',
      full_name: 'Radhika',
      role: 'counsellor_lead',
      phone: '+91 90000 00002',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '3f5ba75a-ba23-4612-be74-e075a7d81f9b',
      email: 'sandhya.erphub@gmail.com',
      full_name: 'Sandhya',
      role: 'counsellor',
      phone: '+91 90000 00003',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '987c67ef-388c-4467-90d6-4c4635398ed7',
      email: 'amulya.sapficobhub@gmail.com',
      full_name: 'Amulya',
      role: 'counsellor',
      phone: '+91 90000 00004',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: 'fc148d96-cf7c-4189-a0ba-b99eb5826d15',
      email: 'mohanreddyc.erp@gmail.com',
      full_name: 'Mohan Reddy',
      role: 'counsellor',
      phone: '+91 90000 00005',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-11-23T11:56:43.485Z',
      updated_at: '2026-11-23T11:56:43.485Z',
    },
    {
      id: 'usr-trainer-fico',
      email: 'vikram.fico@next-generpsolutions.com',
      full_name: 'Vikram Rao (SAP FICO Lead)',
      role: 'trainer',
      phone: '+91 98000 00005',
      is_active: true,
      assigned_course_ids: ['crs-fico-01'],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-trainer-mm',
      email: 'neha.mm@next-generpsolutions.com',
      full_name: 'Neha Patel (SAP MM Lead)',
      role: 'trainer',
      phone: '+91 98000 00006',
      is_active: true,
      assigned_course_ids: ['crs-mm-01'],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-placement',
      email: 'placement@next-generpsolutions.com',
      full_name: 'Sunita Reddy (Placement Head)',
      role: 'placement_coordinator',
      phone: '+91 98000 00007',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-support-01',
      email: 'support@next-generpsolutions.com',
      full_name: 'Ananya Deshmukh (SAP Support Lead)',
      role: 'support',
      phone: '+91 98000 00008',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-onboarding-01',
      email: 'onboarding@next-generpsolutions.com',
      full_name: 'Sneha Patel (Student Onboarding Lead)',
      role: 'onboarding_team',
      phone: '+91 98000 00009',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr-student-01',
      email: 'amit.gupta@student.next-gen.com',
      full_name: 'Amit Gupta',
      role: 'student',
      phone: '+91 98111 22233',
      is_active: true,
      created_at: '2026-01-25T00:00:00Z',
      updated_at: '2026-01-25T00:00:00Z',
    },
    {
      id: 'usr-student-02',
      email: 'sneha.k@student.next-gen.com',
      full_name: 'Sneha Kulkarni',
      role: 'student',
      phone: '+91 98222 33344',
      is_active: true,
      created_at: '2026-02-02T00:00:00Z',
      updated_at: '2026-02-02T00:00:00Z',
    },
  ];

  public courses: Course[] = [
    {
      id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      course_code: 'SAP-FICO-2026',
      description: 'Comprehensive Financial Accounting and Controlling on SAP S/4HANA with live enterprise implementation scenarios and S/4HANA migration projects.',
      duration_weeks: 12,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 45000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 5,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      course_code: 'SAP-MM-2026',
      description: 'End-to-end Procurement, Inventory Management, Logistics Invoice Verification (LIV), and Master Data Governance (MDG).',
      duration_weeks: 10,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel (SAP MM Lead)',
      price: 40000,
      status: 'Published',
      modules_count: 2,
      lessons_count: 4,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'crs-sd-01',
      course_name: 'SAP Sales & Distribution (SD)',
      course_code: 'SAP-SD-2026',
      description: 'Order-to-Cash (O2C) cycle, Pricing Procedures, Shipping, Credit Management, and S/4HANA Sales integration.',
      duration_weeks: 10,
      category: 'SAP Functional',
      price: 40000,
      status: 'Published',
      modules_count: 2,
      lessons_count: 3,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'crs-abap-01',
      course_name: 'SAP ABAP on HANA & RESTful Application Programming (RAP)',
      course_code: 'SAP-ABAP-2026',
      description: 'Modern ABAP 7.5+, Core Data Services (CDS Views), AMDP, OData services, SAP Fiori elements, and RAP architecture.',
      duration_weeks: 12,
      category: 'SAP Technical',
      price: 50000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 6,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000101',
      course_name: 'SAP FICO PERSONAL TRAINING',
      course_code: 'SAP FICO 101',
      description: '1-on-1 personalized SAP S/4HANA Finance (FICO) training with dedicated mentorship and custom scheduling.',
      duration_weeks: 12,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 35000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 5,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000102',
      course_name: 'SAP FICO NORMAL TRAINING',
      course_code: 'SAP FICO 102',
      description: 'Standard cohort-based SAP S/4HANA Finance (FICO) normal batch training covering financial accounting and controlling.',
      duration_weeks: 12,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 28000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 5,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000103',
      course_name: 'SAP MM PERSONAL TRAINING',
      course_code: 'SAP MM 103',
      description: '1-on-1 personalized SAP S/4HANA Materials Management (MM) training with individual mentoring and hands-on scenarios.',
      duration_weeks: 10,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel (SAP MM Lead)',
      price: 35000,
      status: 'Published',
      modules_count: 2,
      lessons_count: 4,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000104',
      course_name: 'SAP ABAP NORMAL TRAINING',
      course_code: 'SAP ABAP 104',
      description: 'Standard cohort-based SAP ABAP on HANA normal batch training covering core syntax, CDS views, AMDP, and RAP.',
      duration_weeks: 12,
      category: 'SAP Technical',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 28000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 6,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
  ];

  public static readonly AUTHORITATIVE_TRAINING_COURSES: Course[] = [
    {
      id: 'c1000000-0000-4000-a000-000000000101',
      course_name: 'SAP FICO PERSONAL TRAINING',
      course_code: 'SAP FICO 101',
      description: '1-on-1 personalized SAP S/4HANA Finance (FICO) training with dedicated mentorship and custom scheduling.',
      duration_weeks: 12,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 35000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 5,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000102',
      course_name: 'SAP FICO NORMAL TRAINING',
      course_code: 'SAP FICO 102',
      description: 'Standard cohort-based SAP S/4HANA Finance (FICO) normal batch training covering financial accounting and controlling.',
      duration_weeks: 12,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 28000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 5,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000103',
      course_name: 'SAP MM PERSONAL TRAINING',
      course_code: 'SAP MM 103',
      description: '1-on-1 personalized SAP S/4HANA Materials Management (MM) training with individual mentoring and hands-on scenarios.',
      duration_weeks: 10,
      category: 'SAP Functional',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel (SAP MM Lead)',
      price: 35000,
      status: 'Published',
      modules_count: 2,
      lessons_count: 4,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
    {
      id: 'c1000000-0000-4000-a000-000000000104',
      course_name: 'SAP ABAP NORMAL TRAINING',
      course_code: 'SAP ABAP 104',
      description: 'Standard cohort-based SAP ABAP on HANA normal batch training covering core syntax, CDS views, AMDP, and RAP.',
      duration_weeks: 12,
      category: 'SAP Technical',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      price: 28000,
      status: 'Published',
      modules_count: 3,
      lessons_count: 6,
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
  ];

  public reconcileAuthoritativeCourses(): void {
    for (const auth of InstituteDataStore.AUTHORITATIVE_TRAINING_COURSES) {
      const codeMatch = auth.course_code.trim().toUpperCase();
      const nameMatch = auth.course_name.trim().toLowerCase();
      const existing = this.courses.find(
        (c) =>
          c.course_code?.trim().toUpperCase() === codeMatch ||
          c.course_name?.trim().toLowerCase() === nameMatch ||
          c.id === auth.id
      );
      if (!existing) {
        this.courses.push({ ...auth });
      } else {
        if (!existing.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existing.id)) {
          existing.id = auth.id;
        }
        existing.course_name = auth.course_name;
        existing.course_code = auth.course_code;
        existing.price = auth.price;
        existing.status = auth.status;
        existing.category = auth.category;
        existing.duration_weeks = auth.duration_weeks;
      }
    }
  }

  public static readonly AUTHORITATIVE_SALES_STAFF: UserProfile[] = [
    {
      id: '8fac380f-cc47-4209-9a13-e85153529dd1',
      email: 'vineethaa.myerp@gmail.com',
      full_name: 'Vineethaa',
      role: 'counsellor',
      phone: '+91 90000 00001',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: false,
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '2983a160-0764-40c5-ab50-a41cff9f0c68',
      email: 'nextgen.radhika@gmail.com',
      full_name: 'Radhika',
      role: 'counsellor_lead',
      phone: '+91 90000 00002',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: false,
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '3f5ba75a-ba23-4612-be74-e075a7d81f9b',
      email: 'sandhya.erphub@gmail.com',
      full_name: 'Sandhya',
      role: 'counsellor',
      phone: '+91 90000 00003',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: false,
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: '987c67ef-388c-4467-90d6-4c4635398ed7',
      email: 'amulya.sapficobhub@gmail.com',
      full_name: 'Amulya',
      role: 'counsellor',
      phone: '+91 90000 00004',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: false,
      created_at: '2026-11-23T12:01:15.863Z',
      updated_at: '2026-11-23T12:01:15.863Z',
    },
    {
      id: 'fc148d96-cf7c-4189-a0ba-b99eb5826d15',
      email: 'mohanreddyc.erp@gmail.com',
      full_name: 'Mohan Reddy',
      role: 'counsellor',
      phone: '+91 90000 00005',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: false,
      created_at: '2026-11-23T11:56:43.485Z',
      updated_at: '2026-11-23T11:56:43.485Z',
    },
  ];

  public reconcileSeedInstituteDefaults(): void {
    if (isProductionEnv() || isLiveDbEnabled()) return;
    const isSeedId = (id?: string) =>
      Boolean(
        id &&
          /^(adm-0|adm-nikhil|adm-sandeep|adm-moin|stu-0|stu-nikhil|stu-sandeep|stu-moin|lead-0|fa-0|pay-0|rec-0|rcpt-0|REC-2026-00|inst-0|onb-0|fee-0|spr-0|sfl-0)/i.test(
            id
          )
      );
    const collections = [
      this.admissions,
      this.students,
      this.leads,
      this.feeAccounts,
      this.installments,
      this.payments,
      this.receipts,
      this.studentFees,
      this.studentPayments,
      this.studentFinancialLedgers,
      this.onboardingCases,
    ];
    for (const list of collections) {
      for (const item of list || []) {
        if (
          item &&
          (item as any).institute_id === undefined &&
          (isSeedId((item as any).id) || isSeedId((item as any).receipt_number))
        ) {
          (item as any).institute_id = 'inst-myerp-hub';
          (item as any).institute_name = (item as any).institute_name || 'MyERP Hub';
        }
      }
    }
  }

  public reconcileAuthoritativeStaffProfiles(): void {
    if (!this.users) this.users = [];

    // Ensure seeded default staff profiles preserve production institute scope defaults
    for (const u of this.users) {
      if (u.role === 'super_admin') {
        if (u.tenant_wide_access === undefined) u.tenant_wide_access = true;
      } else if (
        !u.institute_id &&
        (!Array.isArray(u.allowed_institutes) || u.allowed_institutes.length === 0) &&
        u.tenant_wide_access === undefined &&
        (u.id.startsWith('usr-') ||
          u.id === '33333333-3333-3333-3333-333333333333' ||
          u.id === '44444444-4444-4444-4444-444444444444' ||
          u.email?.toLowerCase().endsWith('@next-generpsolutions.com'))
      ) {
        u.institute_id = 'inst-myerp-hub';
        u.allowed_institutes = ['inst-myerp-hub'];
        u.tenant_wide_access = false;
      }
    }

    // Ensure the 5 authoritative sales staff profiles exist
    for (const staff of InstituteDataStore.AUTHORITATIVE_SALES_STAFF) {
      const existing = this.users.find(
        (u) =>
          u.id === staff.id ||
          (u.email && u.email.trim().toLowerCase() === staff.email.trim().toLowerCase())
      );
      if (existing) {
        existing.id = staff.id;
        existing.full_name = staff.full_name;
        existing.email = staff.email;
        existing.role = staff.role;
        existing.is_active = true;
        existing.tenant_id = staff.tenant_id || 'default';
        if (!existing.institute_id) existing.institute_id = staff.institute_id;
        if (!Array.isArray(existing.allowed_institutes) || existing.allowed_institutes.length === 0) {
          existing.allowed_institutes = staff.allowed_institutes;
        }
        if (existing.tenant_wide_access === undefined) existing.tenant_wide_access = staff.tenant_wide_access;
      } else {
        this.users.push({ ...staff });
      }
    }
  }

  public static readonly AUTHORITATIVE_ACCEPTANCE_ADMISSIONS: Admission[] = [
    {
      tenant_id: 'default',
      id: 'adm-nikhil-01',
      admission_number: 'ADM-2026-0031',
      student_name: 'Nikhil Pamulaparthi',
      phone: '+91 98480 11221',
      email: 'nikhil.pamulaparthi@example.com',
      dob: '1999-04-12',
      gender: 'Male',
      address: 'Madhapur, Hyderabad',
      city: 'Hyderabad',
      education: 'B.Tech',
      experience_years: 2,
      current_employment_status: 'Employed',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      training_mode: 'Online',
      admission_date: '2026-02-10',
      course_fee: 45000,
      discount: 5000,
      net_payable: 40000,
      payment_plan: 'Full Payment',
      counsellor_id: '987c67ef-388c-4467-90d6-4c4635398ed7', // Amulya
      counsellor_name: 'Amulya',
      status: 'Confirmed',
      created_at: '2026-02-10T10:00:00Z',
      updated_at: '2026-02-10T10:00:00Z',
    },
    {
      tenant_id: 'default',
      id: 'adm-vedhasri-01',
      admission_number: 'ADM-2026-0032',
      student_name: 'Garpally Vedhasri',
      phone: '+91 98480 22332',
      email: 'vedhasri.garpally@example.com',
      dob: '2000-08-24',
      gender: 'Female',
      address: 'Kukatpally, Hyderabad',
      city: 'Hyderabad',
      education: 'B.Com / MBA',
      experience_years: 1,
      current_employment_status: 'Career Gap',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      training_mode: 'Online',
      admission_date: '2026-02-12',
      course_fee: 40000,
      discount: 0,
      net_payable: 40000,
      payment_plan: 'Full Payment',
      counsellor_id: '987c67ef-388c-4467-90d6-4c4635398ed7', // Amulya
      counsellor_name: 'Amulya',
      status: 'Confirmed',
      created_at: '2026-02-12T11:00:00Z',
      updated_at: '2026-02-12T11:00:00Z',
    },
    {
      tenant_id: 'default',
      id: 'adm-sandeep-01',
      admission_number: 'ADM-2026-0033',
      student_name: 'Sandeep Kumar',
      phone: '+91 98480 33443',
      email: 'sandeep.kumar@example.com',
      dob: '1998-11-15',
      gender: 'Male',
      address: 'Ameerpet, Hyderabad',
      city: 'Hyderabad',
      education: 'B.Tech Mechanical',
      experience_years: 3,
      current_employment_status: 'Employed',
      course_id: 'crs-sd-01',
      course_name: 'SAP S/4HANA Sales & Distribution (SD)',
      training_mode: 'Hybrid',
      admission_date: '2026-02-14',
      course_fee: 45000,
      discount: 3000,
      net_payable: 42000,
      payment_plan: 'Full Payment',
      counsellor_id: '3f5ba75a-ba23-4612-be74-e075a7d81f9b', // Sandhya
      counsellor_name: 'Sandhya',
      status: 'Confirmed',
      created_at: '2026-02-14T09:30:00Z',
      updated_at: '2026-02-14T09:30:00Z',
    },
    {
      tenant_id: 'default',
      id: 'adm-shawhul-01',
      admission_number: 'ADM-2026-0034',
      student_name: 'Shaik Shawhul Hameed',
      phone: '+91 98480 44554',
      email: 'shawhul.hameed@example.com',
      dob: '2001-02-19',
      gender: 'Male',
      address: 'Gachibowli, Hyderabad',
      city: 'Hyderabad',
      education: 'B.Com',
      experience_years: 0,
      current_employment_status: 'Student',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      training_mode: 'Online',
      admission_date: '2026-02-15',
      course_fee: 45000,
      discount: 0,
      net_payable: 45000,
      payment_plan: 'Full Payment',
      counsellor_id: '3f5ba75a-ba23-4612-be74-e075a7d81f9b', // Sandhya
      counsellor_name: 'Sandhya',
      status: 'Confirmed',
      created_at: '2026-02-15T14:15:00Z',
      updated_at: '2026-02-15T14:15:00Z',
    },
    {
      tenant_id: 'default',
      id: 'adm-moin-01',
      admission_number: 'ADM-2026-0035',
      student_name: 'Mohammed abdul moin siddiqui',
      phone: '+91 98480 55665',
      email: 'moin.siddiqui@example.com',
      dob: '1997-09-08',
      gender: 'Male',
      address: 'Tolichowki, Hyderabad',
      city: 'Hyderabad',
      education: 'B.E. Computer Science',
      experience_years: 4,
      current_employment_status: 'Employed',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      training_mode: 'Hybrid',
      admission_date: '2026-02-16',
      course_fee: 45000,
      discount: 5000,
      net_payable: 40000,
      payment_plan: 'Full Payment',
      counsellor_id: '8fac380f-cc47-4209-9a13-e85153529dd1', // Vineethaa
      counsellor_name: 'Vineethaa',
      status: 'Confirmed',
      created_at: '2026-02-16T16:00:00Z',
      updated_at: '2026-02-16T16:00:00Z',
    },
  ];

  public reconcileAuthoritativeAdmissions(): void {
    if (!this.admissions) this.admissions = [];
    for (const adm of InstituteDataStore.AUTHORITATIVE_ACCEPTANCE_ADMISSIONS) {
      const existing = this.admissions.find(
        (a) => a.id === adm.id || a.admission_number === adm.admission_number
      );
      if (existing) {
        existing.id = adm.id;
        existing.admission_number = adm.admission_number;
        existing.student_name = adm.student_name;
        existing.counsellor_id = adm.counsellor_id;
        existing.counsellor_name = adm.counsellor_name;
      } else {
        this.admissions.push({ ...adm });
      }
    }
  }

  public modules: CourseModule[] = [
    {
      id: 'mod-fico-01',
      course_id: 'crs-fico-01',
      title: 'Module 1: Enterprise Structure & General Ledger',
      description: 'Company Code, Chart of Accounts, Fiscal Year Variants, and Document Posting',
      order_index: 1,
      lessons_count: 3,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'mod-fico-02',
      course_id: 'crs-fico-01',
      title: 'Module 2: Accounts Payable & Accounts Receivable',
      description: 'Vendor/Customer Master, Automatic Payment Program (F110), and Dunning',
      order_index: 2,
      lessons_count: 2,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
  ];

  public lessons: Lesson[] = [
    {
      id: 'les-fico-101',
      module_id: 'mod-fico-01',
      course_id: 'crs-fico-01',
      title: '1.1 Introduction to SAP S/4HANA Architecture & Navigation',
      lesson_type: 'Video',
      duration_minutes: 45,
      order_index: 1,
      is_published: true,
      content_url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      text_content: 'SAP S/4HANA represents the next-generation ERP suite. Key changes include in-memory computing, Universal Journal (ACDOCA), and real-time financial reporting.',
      created_at: '2026-01-06T00:00:00Z',
      updated_at: '2026-01-06T00:00:00Z',
    },
    {
      id: 'les-fico-102',
      module_id: 'mod-fico-01',
      course_id: 'crs-fico-01',
      title: '1.2 Configuring Enterprise Structure (OX02, OX15, OX16)',
      lesson_type: 'Video',
      duration_minutes: 60,
      order_index: 2,
      is_published: true,
      content_url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
      text_content: 'Step-by-step configuration of Company, Company Code, Credit Control Area, and assignments.',
      created_at: '2026-01-06T00:00:00Z',
      updated_at: '2026-01-06T00:00:00Z',
    },
    {
      id: 'les-fico-103',
      module_id: 'mod-fico-01',
      course_id: 'crs-fico-01',
      title: 'Module 1 Blueprint Handout & Configuration Guide',
      lesson_type: 'PDF',
      duration_minutes: 20,
      order_index: 3,
      is_published: true,
      content_url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
      text_content: 'Comprehensive PDF reference documentation for Enterprise Structure setup.',
      created_at: '2026-01-06T00:00:00Z',
      updated_at: '2026-01-06T00:00:00Z',
    },
    {
      id: 'les-fico-201',
      module_id: 'mod-fico-02',
      course_id: 'crs-fico-01',
      title: '2.1 Business Partner (BP) Approach in S/4HANA',
      lesson_type: 'Video',
      duration_minutes: 55,
      order_index: 1,
      is_published: true,
      content_url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
      created_at: '2026-01-07T00:00:00Z',
      updated_at: '2026-01-07T00:00:00Z',
    },
    {
      id: 'les-fico-202',
      module_id: 'mod-fico-02',
      course_id: 'crs-fico-01',
      title: '2.2 Automatic Payment Program (F110) End-to-End',
      lesson_type: 'Video',
      duration_minutes: 75,
      order_index: 2,
      is_published: true,
      content_url: 'https://multiplatform-f.akamaihd.net/i/multi/will/bunny/big_buck_bunny_,640x360_400,640x360_700,960x540_1000,1280x720_1500,1920x1080_2500,.mp4.csmil/master.m3u8',
      created_at: '2026-01-07T00:00:00Z',
      updated_at: '2026-01-07T00:00:00Z',
    },
  ];

  public lessonProgress: LessonProgress[] = [
    {
      id: 'lp-01',
      student_id: 'stu-01',
      course_id: 'crs-fico-01',
      lesson_id: 'les-fico-101',
      last_watched_seconds: 2700,
      video_total_seconds: 2700,
      completed_percentage: 100,
      is_completed: true,
      completion_date: '2026-02-05T10:00:00Z',
      updated_at: '2026-02-05T10:00:00Z',
    },
    {
      id: 'lp-02',
      student_id: 'stu-01',
      course_id: 'crs-fico-01',
      lesson_id: 'les-fico-102',
      last_watched_seconds: 3600,
      video_total_seconds: 3600,
      completed_percentage: 100,
      is_completed: true,
      completion_date: '2026-02-07T11:00:00Z',
      updated_at: '2026-02-07T11:00:00Z',
    },
    {
      id: 'lp-03',
      student_id: 'stu-01',
      course_id: 'crs-fico-01',
      lesson_id: 'les-fico-201',
      last_watched_seconds: 1200,
      video_total_seconds: 3300,
      completed_percentage: 36.3,
      is_completed: false,
      updated_at: '2026-02-12T14:30:00Z',
    },
  ];

  public batches: Batch[] = [
    {
      id: 'batch-fico-01',
      batch_code: 'B-FICO-2601',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao (SAP FICO Lead)',
      training_mode: 'Hybrid',
      start_date: '2026-02-01',
      end_date: '2026-04-30',
      start_time: '08:00',
      end_time: '10:00',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      maximum_capacity: 25,
      current_enrolled: 18,
      status: 'Active',
      created_at: '2026-01-15T00:00:00Z',
      updated_at: '2026-01-15T00:00:00Z',
    },
    {
      id: 'batch-mm-01',
      batch_code: 'B-MM-2601',
      batch_name: 'SAP MM Weekend Professional Batch',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel (SAP MM Lead)',
      training_mode: 'Online',
      start_date: '2026-02-15',
      end_date: '2026-05-15',
      start_time: '10:00',
      end_time: '13:00',
      days: ['Sat', 'Sun'],
      maximum_capacity: 30,
      current_enrolled: 22,
      status: 'Active',
      created_at: '2026-01-15T00:00:00Z',
      updated_at: '2026-01-15T00:00:00Z',
    },
  ];

  public batchTransferAudits: BatchTransferAudit[] = [];

  public admissions: Admission[] = [
    {
      id: 'adm-01',
      admission_number: 'ADM-2026-0001',
      student_name: 'Amit Gupta',
      phone: '+91 98111 22233',
      email: 'amit.gupta@student.next-gen.com',
      dob: '1999-05-14',
      gender: 'Male',
      address: 'H-12, Madhapur',
      city: 'Hyderabad',
      education: 'B.Com, MBA Finance',
      experience_years: 2,
      current_employment_status: 'Employed',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      training_mode: 'Hybrid',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao',
      admission_date: '2026-01-25',
      course_fee: 45000,
      discount: 5000,
      discount_reason: 'Early bird registration discount',
      net_payable: 40000,
      payment_plan: '3 Installments',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai',
      status: 'Confirmed',
      created_at: '2026-01-25T10:00:00Z',
      updated_at: '2026-01-25T10:00:00Z',
    },
    {
      id: 'adm-02',
      admission_number: 'ADM-2026-0002',
      student_name: 'Sneha Kulkarni',
      phone: '+91 98222 33344',
      email: 'sneha.k@student.next-gen.com',
      dob: '2001-08-20',
      gender: 'Female',
      address: '404 Baner Road',
      city: 'Pune',
      education: 'B.Tech Mechanical',
      experience_years: 1,
      current_employment_status: 'Career Gap',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      training_mode: 'Online',
      batch_id: 'batch-mm-01',
      batch_name: 'SAP MM Weekend Professional Batch',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel',
      admission_date: '2026-02-02',
      course_fee: 40000,
      discount: 0,
      net_payable: 40000,
      payment_plan: '2 Installments',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai',
      status: 'Confirmed',
      created_at: '2026-02-02T11:00:00Z',
      updated_at: '2026-02-02T11:00:00Z',
    },
  ];

  public students: Student[] = [
    {
      id: 'stu-01',
      user_id: 'usr-student-01',
      admission_id: 'adm-01',
      student_code: 'STU-FICO-001',
      admission_number: 'ADM-2026-0001',
      full_name: 'Amit Gupta',
      email: 'amit.gupta@student.next-gen.com',
      phone: '+91 98111 22233',
      address: 'H-12, Madhapur, Hyderabad',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao',
      joining_date: '2026-02-01',
      status: 'Active',
      total_fee: 40000,
      paid_amount: 25000,
      outstanding_amount: 15000,
      attendance_percentage: 92.5,
      course_progress: 68.0,
      placement_status: 'Resume Preparation',
      created_at: '2026-01-25T10:00:00Z',
      updated_at: '2026-01-25T10:00:00Z',
    },
    {
      id: 'stu-02',
      user_id: 'usr-student-02',
      admission_id: 'adm-02',
      student_code: 'STU-MM-002',
      admission_number: 'ADM-2026-0002',
      full_name: 'Sneha Kulkarni',
      email: 'sneha.k@student.next-gen.com',
      phone: '+91 98222 33344',
      address: '404 Baner Road, Pune',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'batch-mm-01',
      batch_name: 'SAP MM Weekend Professional Batch',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel',
      joining_date: '2026-02-15',
      status: 'Active',
      total_fee: 40000,
      paid_amount: 20000,
      outstanding_amount: 20000,
      attendance_percentage: 88.0,
      course_progress: 52.0,
      placement_status: 'Not Started',
      created_at: '2026-02-02T11:00:00Z',
      updated_at: '2026-02-02T11:00:00Z',
    },
  ];

  public leads: Lead[] = [
    {
      id: 'lead-01',
      lead_code: 'LD-2026-001',
      full_name: 'Vikas Sharma',
      phone: '+91 99887 76655',
      email: 'vikas.sharma@gmail.com',
      interested_course_id: 'crs-fico-01',
      interested_course_name: 'SAP S/4HANA Finance (FICO)',
      current_status: 'Working as Accounts Executive (3 yrs)',
      experience_years: 3,
      training_preference: 'Hybrid',
      lead_source: 'Google Ads',
      campaign: 'FICO_S4HANA_Q1',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai',
      demo_preference: true,
      demo_date: '2026-03-01T11:00:00Z',
      follow_up_date: '2026-03-02',
      notes: 'Wants to transition from Tally to SAP FICO consultant. Inquired about weekend vs weekday batches.',
      stage: 'Demo Scheduled',
      created_at: '2026-02-20T09:30:00Z',
      updated_at: '2026-02-20T09:30:00Z',
    },
    {
      id: 'lead-02',
      lead_code: 'LD-2026-002',
      full_name: 'Deepika Reddy',
      phone: '+91 98711 22334',
      email: 'deepika.r@gmail.com',
      interested_course_id: 'crs-mm-01',
      interested_course_name: 'SAP S/4HANA Materials Management (MM)',
      current_status: 'Supply Chain Fresher',
      experience_years: 0,
      training_preference: 'Classroom',
      lead_source: 'Walk-in',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai',
      follow_up_date: '2026-03-05',
      notes: 'Interested in placement support and mock interview tracks.',
      stage: 'Interested',
      created_at: '2026-02-22T14:15:00Z',
      updated_at: '2026-02-22T14:15:00Z',
    },
    {
      id: 'lead-03',
      lead_code: 'LD-2026-003',
      full_name: 'Karthik Rao',
      phone: '+91 97654 32190',
      email: 'karthik.abap@gmail.com',
      interested_course_id: 'crs-abap-01',
      interested_course_name: 'SAP ABAP on HANA & RESTful Application Programming (RAP)',
      current_status: 'Java Developer',
      experience_years: 2,
      training_preference: 'Online',
      lead_source: 'Website',
      stage: 'New',
      created_at: '2026-02-26T16:00:00Z',
      updated_at: '2026-02-26T16:00:00Z',
    },
  ];

  public feeAccounts: StudentFeeAccount[] = [
    {
      id: 'fa-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_id: 'adm-01',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      original_fee: 45000,
      discount: 5000,
      discount_reason: 'Early bird registration discount',
      net_payable: 40000,
      paid_amount: 25000,
      outstanding_amount: 15000,
      payment_plan: '3 Installments',
      status: 'Partially Paid',
      created_at: '2026-01-25T10:00:00Z',
      updated_at: '2026-02-24T12:00:00Z',
    },
    {
      id: 'fa-02',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_id: 'adm-02',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      original_fee: 40000,
      discount: 0,
      net_payable: 40000,
      paid_amount: 20000,
      outstanding_amount: 20000,
      payment_plan: '2 Installments',
      status: 'Partially Paid',
      created_at: '2026-02-02T11:00:00Z',
      updated_at: '2026-02-02T11:00:00Z',
    },
  ];

  public installments: Installment[] = [
    {
      id: 'inst-01-1',
      fee_account_id: 'fa-01',
      student_id: 'stu-01',
      installment_number: 1,
      amount: 15000,
      due_date: '2026-01-25',
      paid_amount: 15000,
      paid_date: '2026-01-25',
      status: 'Paid',
    },
    {
      id: 'inst-01-2',
      fee_account_id: 'fa-01',
      student_id: 'stu-01',
      installment_number: 2,
      amount: 10000,
      due_date: '2026-02-25',
      paid_amount: 10000,
      paid_date: '2026-02-24',
      status: 'Paid',
    },
    {
      id: 'inst-01-3',
      fee_account_id: 'fa-01',
      student_id: 'stu-01',
      installment_number: 3,
      amount: 15000,
      due_date: '2026-03-25',
      paid_amount: 0,
      status: 'Upcoming',
    },
    {
      id: 'inst-02-1',
      fee_account_id: 'fa-02',
      student_id: 'stu-02',
      installment_number: 1,
      amount: 20000,
      due_date: '2026-02-02',
      paid_amount: 20000,
      paid_date: '2026-02-02',
      status: 'Paid',
    },
    {
      id: 'inst-02-2',
      fee_account_id: 'fa-02',
      student_id: 'stu-02',
      installment_number: 2,
      amount: 20000,
      due_date: '2026-03-02',
      paid_amount: 0,
      status: 'Due',
    },
  ];

  public payments: Payment[] = [
    {
      id: 'pay-01',
      receipt_number: 'REC-2026-0001',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      fee_account_id: 'fa-01',
      installment_id: 'inst-01-1',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      amount: 15000,
      payment_date: '2026-01-25',
      payment_mode: 'UPI',
      transaction_reference: 'UPI/260125/4491028',
      collected_by: 'usr-accounts',
      collected_by_name: 'Suresh Kumar',
      notes: 'Initial admission installment',
      created_at: '2026-01-25T10:15:00Z',
    },
    {
      id: 'pay-02',
      receipt_number: 'REC-2026-0002',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      fee_account_id: 'fa-01',
      installment_id: 'inst-01-2',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      amount: 10000,
      payment_date: '2026-02-24',
      payment_mode: 'Bank Transfer',
      transaction_reference: 'NEFT-HDFC-991823',
      collected_by: 'usr-accounts',
      collected_by_name: 'Suresh Kumar',
      notes: 'Second installment clear',
      created_at: '2026-02-24T11:45:00Z',
    },
    {
      id: 'pay-03',
      receipt_number: 'REC-2026-0003',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      fee_account_id: 'fa-02',
      installment_id: 'inst-02-1',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      amount: 20000,
      payment_date: '2026-02-02',
      payment_mode: 'UPI',
      transaction_reference: 'UPI/260202/882194',
      collected_by: 'usr-accounts',
      collected_by_name: 'Suresh Kumar',
      notes: 'First installment payment',
      created_at: '2026-02-02T11:20:00Z',
    },
  ];

  public receipts: Receipt[] = [
    {
      id: 'rcpt-01',
      receipt_number: 'REC-2026-0001',
      payment_id: 'pay-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      course_name: 'SAP S/4HANA Finance (FICO)',
      payment_amount: 15000,
      payment_mode: 'UPI',
      transaction_reference: 'UPI/260125/4491028',
      payment_date: '2026-01-25',
      remaining_balance: 25000,
      authorized_by: 'Suresh Kumar (Chief Accountant)',
      institute_name: 'Next-Gen ERP Solutions',
      institute_address: OFFICIAL_INSTITUTE_ADDRESS,
      institute_phone: OFFICIAL_INSTITUTE_PHONE,
      institute_gst: '36AAACN1234F1Z8',
      supply_type: 'INTRA_STATE',
      place_of_supply: 'Telangana (36)',
      place_of_supply_code: '36',
      sac_code: '999293',
      taxable_amount: 12711.86,
      cgst_rate: 9,
      cgst_amount: 1144.07,
      sgst_rate: 9,
      sgst_amount: 1144.07,
      igst_rate: 0,
      igst_amount: 0,
      total_tax: 2288.14,
      is_reverse_charge: false,
      irn: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ack_no: '1226102948191',
      ack_date: '2026-01-25T10:15:00Z',
      created_at: '2026-01-25T10:15:00Z',
    },
    {
      id: 'rcpt-02',
      receipt_number: 'REC-2026-0002',
      payment_id: 'pay-02',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      course_name: 'SAP S/4HANA Finance (FICO)',
      payment_amount: 10000,
      payment_mode: 'Bank Transfer',
      transaction_reference: 'NEFT-HDFC-991823',
      payment_date: '2026-02-24',
      remaining_balance: 15000,
      authorized_by: 'Suresh Kumar (Chief Accountant)',
      institute_name: 'Next-Gen ERP Solutions',
      institute_address: OFFICIAL_INSTITUTE_ADDRESS,
      institute_phone: OFFICIAL_INSTITUTE_PHONE,
      institute_gst: '36AAACN1234F1Z8',
      supply_type: 'INTRA_STATE',
      place_of_supply: 'Telangana (36)',
      place_of_supply_code: '36',
      sac_code: '999293',
      taxable_amount: 8474.58,
      cgst_rate: 9,
      cgst_amount: 762.71,
      sgst_rate: 9,
      sgst_amount: 762.71,
      igst_rate: 0,
      igst_amount: 0,
      total_tax: 1525.42,
      is_reverse_charge: false,
      irn: 'a4b1c23458fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b999',
      ack_no: '1226102948292',
      ack_date: '2026-02-24T11:45:00Z',
      created_at: '2026-02-24T11:45:00Z',
    },
    {
      id: 'rcpt-03',
      receipt_number: 'REC-2026-0003',
      payment_id: 'pay-03',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      payment_amount: 20000,
      payment_mode: 'UPI',
      transaction_reference: 'UPI/260202/882194',
      payment_date: '2026-02-02',
      remaining_balance: 20000,
      authorized_by: 'Suresh Kumar (Chief Accountant)',
      institute_name: 'Next-Gen ERP Solutions',
      institute_address: OFFICIAL_INSTITUTE_ADDRESS,
      institute_phone: OFFICIAL_INSTITUTE_PHONE,
      institute_gst: '36AAACN1234F1Z8',
      supply_type: 'INTER_STATE',
      place_of_supply: 'Maharashtra (27)',
      place_of_supply_code: '27',
      sac_code: '999293',
      taxable_amount: 16949.15,
      cgst_rate: 0,
      cgst_amount: 0,
      sgst_rate: 0,
      sgst_amount: 0,
      igst_rate: 18,
      igst_amount: 3050.85,
      total_tax: 3050.85,
      is_reverse_charge: false,
      irn: 'b7c2d34568fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b777',
      ack_no: '1226102948393',
      ack_date: '2026-02-02T11:20:00Z',
      created_at: '2026-02-02T11:20:00Z',
    },
  ];

  public vendors: Vendor[] = [
    {
      id: 'ven-01',
      vendor_name: 'Amazon Web Services India Pvt Ltd',
      contact_person: 'AWS Cloud Account Rep',
      phone: '+91 80 4000 1234',
      email: 'aws-billing@amazon.com',
      address: 'Bengaluru, Karnataka',
      gst_number: '29AABCA1234F1Z1',
      bank_name: 'Citibank N.A.',
      bank_account_number: '9827162541',
      bank_ifsc: 'CITI0000002',
      total_paid: 24500,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'ven-02',
      vendor_name: 'Silicon Towers Facilities Management',
      contact_person: 'K. Ramesh',
      phone: '+91 94400 11223',
      email: 'facilities@silicontowers.com',
      address: 'Hitec City, Hyderabad',
      gst_number: '36AAAFS5566G1Z2',
      bank_name: 'State Bank of India',
      bank_account_number: '33182749102',
      bank_ifsc: 'SBIN0004123',
      total_paid: 150000,
      created_at: '2026-01-01T00:00:00Z',
    },
  ];

  public expense_categories: string[] = [...DEFAULT_EXPENSE_CATEGORIES];

  public getExpenseCategories(): string[] {
    if (!this.expense_categories || this.expense_categories.length === 0) {
      this.expense_categories = [...DEFAULT_EXPENSE_CATEGORIES];
    }
    return [...this.expense_categories];
  }

  public addExpenseCategory(name: string): string {
    const trimmed = name?.trim();
    if (!trimmed) {
      throw new Error('Category name is required and cannot be empty.');
    }
    if (!this.expense_categories || this.expense_categories.length === 0) {
      this.expense_categories = [...DEFAULT_EXPENSE_CATEGORIES];
    }
    const exists = this.expense_categories.some(
      (c) => c.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      throw new Error(`Expense category "${trimmed}" already exists.`);
    }
    this.expense_categories.push(trimmed);
    this.persist();
    return trimmed;
  }

  public expenses: Expense[] = [
    {
      id: 'exp-01',
      expense_code: 'EXP-2026-001',
      expense_date: '2026-02-01',
      category: 'Rent',
      vendor_id: 'ven-02',
      vendor_name: 'Silicon Towers Facilities Management',
      description: 'Monthly Institute Premises & Lab Rent for Feb 2026',
      amount: 75000,
      payment_mode: 'Bank Transfer',
      reference: 'NEFT-RENT-FEB26',
      status: 'Paid',
      paid_by: 'usr-accounts',
      paid_by_name: 'Suresh Kumar',
      approved_by: 'usr-superadmin',
      approved_by_name: 'Rajesh Sharma',
      created_at: '2026-02-01T10:00:00Z',
      updated_at: '2026-02-01T10:00:00Z',
    },
    {
      id: 'exp-02',
      expense_code: 'EXP-2026-002',
      expense_date: '2026-02-05',
      category: 'Internet',
      vendor_id: 'ven-01',
      vendor_name: 'Amazon Web Services India Pvt Ltd',
      description: 'Dedicated Fiber Internet & Cloud Server Hosting',
      amount: 14500,
      payment_mode: 'Card',
      reference: 'TXN-AWS-FEB-26',
      status: 'Paid',
      paid_by: 'usr-accounts',
      approved_by: 'usr-superadmin',
      created_at: '2026-02-05T15:30:00Z',
      updated_at: '2026-02-05T15:30:00Z',
    },
    {
      id: 'exp-03',
      expense_code: 'EXP-2026-003',
      expense_date: '2026-02-28',
      category: 'Marketing',
      description: 'Meta & Google Ads Campaign for March SAP Batches',
      amount: 22000,
      payment_mode: 'Card',
      reference: 'FB-ADS-INV-9921',
      status: 'Paid',
      paid_by: 'usr-accounts',
      approved_by: 'usr-superadmin',
      created_at: '2026-02-28T09:00:00Z',
      updated_at: '2026-02-28T09:00:00Z',
    },
  ];

  public classSessions: ClassSession[] = [
    {
      id: 'sess-01',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao',
      topic: 'Financial Statement Version (FSV) & General Ledger Configuration',
      session_date: '2026-03-02',
      start_time: '08:00',
      end_time: '10:00',
      mode: 'Hybrid',
      meeting_link: 'https://meet.google.com/xyz-fico-sap',
      meeting_id: 'xyz-fico-sap',
      meeting_provider: 'Google Meet',
      classroom: 'Lab 2 (SAP S/4HANA Server Lab)',
      notes: 'Bring previous assignment blueprint printouts',
      status: 'Scheduled',
      created_at: '2026-02-25T10:00:00Z',
    },
    {
      id: 'sess-02',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'batch-mm-01',
      batch_name: 'SAP MM Weekend Professional Batch',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel',
      topic: 'Purchase Requisition to Purchase Order Workflow & Pricing Schema',
      session_date: '2026-03-07',
      start_time: '10:00',
      end_time: '13:00',
      mode: 'Online',
      meeting_link: 'https://zoom.us/j/9876543210',
      meeting_id: '9876543210',
      meeting_provider: 'Zoom',
      status: 'Scheduled',
      created_at: '2026-02-25T10:00:00Z',
    },
  ];

  public meetingLogs: MeetingParticipantLog[] = [];

  public attendanceRecords: AttendanceRecord[] = [
    {
      id: 'att-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      batch_id: 'batch-fico-01',
      session_id: 'sess-01',
      attendance_date: '2026-02-27',
      status: 'Present',
      source: 'Google Meet',
      meeting_id: 'xyz-fico-sap',
      duration_minutes: 115,
      marked_by: 'usr-trainer-fico',
      marked_by_name: 'Vikram Rao',
      marked_at: '2026-02-27T08:15:00Z',
    },
  ];

  public assignments: Assignment[] = [
    {
      id: 'asg-01',
      title: 'Company Code & Chart of Accounts Configuration Exercise',
      description: 'Configure a new global enterprise model with 2 Company Codes, operational chart of accounts, and fiscal year variant K4 in the SAP sandbox.',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      module_id: 'mod-fico-01',
      due_date: '2026-03-05T23:59:59Z',
      maximum_marks: 100,
      attachment_url: 'https://example.com/handouts/fico-asg1.pdf',
      created_by: 'usr-trainer-fico',
      created_at: '2026-02-20T10:00:00Z',
      submissions_count: 14,
    },
  ];

  public submissions: AssignmentSubmission[] = [
    {
      id: 'sub-01',
      assignment_id: 'asg-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      submission_text: 'Completed configuration for Company Code IN10 and US10 with Chart of Accounts CAIN. Screenshots and transport request logs attached.',
      submitted_at: '2026-02-26T18:30:00Z',
      status: 'Graded',
      marks_obtained: 95,
      feedback: 'Excellent configuration clarity. Posting period variant is correctly mapped.',
      graded_by: 'usr-trainer-fico',
      graded_at: '2026-02-27T14:00:00Z',
    },
  ];

  public quizzes: Quiz[] = [
    {
      id: 'quiz-01',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      title: 'SAP FICO Module 1 Certification Assessment',
      description: 'Assessment testing General Ledger concepts, Document Splitting, and S/4HANA ACDOCA table architecture.',
      duration_minutes: 45,
      pass_percentage: 70,
      attempts_allowed: 2,
      randomize_questions: true,
      show_answers_after: true,
      questions_count: 5,
      status: 'Published',
      created_at: '2026-02-15T10:00:00Z',
    },
  ];

  public quizQuestions: QuizQuestion[] = [
    {
      id: 'qq-01',
      quiz_id: 'quiz-01',
      question_text: 'Which table in SAP S/4HANA serves as the Universal Journal containing both FI and CO line items?',
      question_type: 'MCQ',
      points: 20,
      order_index: 1,
      options: [
        { id: 'opt-1', text: 'BSEG', is_correct: false },
        { id: 'opt-2', text: 'BKPF', is_correct: false },
        { id: 'opt-3', text: 'ACDOCA', is_correct: true },
        { id: 'opt-4', text: 'FAGLFLEXA', is_correct: false },
      ],
      explanation: 'ACDOCA is the Universal Journal table in SAP S/4HANA unifying general ledger, asset accounting, controlling, and profitability analysis.',
    },
    {
      id: 'qq-02',
      quiz_id: 'quiz-01',
      question_text: 'Is Business Partner (BP) mandatory for creating Customers and Vendors in SAP S/4HANA?',
      question_type: 'TrueFalse',
      points: 20,
      order_index: 2,
      options: [
        { id: 'opt-21', text: 'True', is_correct: true },
        { id: 'opt-22', text: 'False', is_correct: false },
      ],
      explanation: 'Yes, in S/4HANA, traditional transactions like XD01 and XK01 redirect to transaction BP (Business Partner).',
    },
  ];

  public quizAttempts: QuizAttempt[] = [
    {
      id: 'qa-01',
      quiz_id: 'quiz-01',
      quiz_title: 'SAP FICO Module 1 Certification Assessment',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      score: 40,
      total_points: 40,
      percentage: 100,
      passed: true,
      started_at: '2026-02-28T16:00:00Z',
      completed_at: '2026-02-28T16:25:00Z',
      status: 'Completed',
    },
  ];

  public placementProfiles: PlacementProfile[] = [
    {
      id: 'pp-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      resume_url: 'https://example.com/resumes/amit_gupta_fico.pdf',
      resume_status: 'Reviewed & Approved',
      mock_interview_status: 'Completed',
      technical_interview_score: 92,
      hr_interview_score: 88,
      skills: ['SAP FICO', 'S/4HANA New GL', 'Asset Accounting', 'F110', 'Dunning', 'B.Com / MBA'],
      experience_years: 2,
      preferred_location: 'Hyderabad / Bengaluru',
      expected_salary_lpa: 7.5,
      placement_status: 'Resume Preparation',
      created_at: '2026-02-10T10:00:00Z',
      updated_at: '2026-02-26T12:00:00Z',
    },
  ];

  public jobOpenings: JobOpening[] = [
    {
      id: 'job-01',
      company_name: 'Deloitte USI',
      job_title: 'SAP FICO Associate Consultant',
      module: 'SAP FICO',
      experience_required: '0 - 2 Years',
      location: 'Hyderabad / Bengaluru',
      salary_range: '₹6.5 - ₹8.5 LPA',
      description: 'Seeking trained SAP FICO consultants with solid grasp on General Ledger, Accounts Payable, Accounts Receivable, and Asset Accounting on S/4HANA.',
      application_deadline: '2026-12-31',
      status: 'Open',
      applications_count: 1, // Authoritatively synchronized with jobApplications (app-01)
      created_at: '2026-02-15T10:00:00Z',
    },
    {
      id: 'job-02',
      company_name: 'Accenture Solutions',
      job_title: 'SAP MM Functional Analyst',
      module: 'SAP MM',
      experience_required: '0 - 3 Years',
      location: 'Pune / Mumbai',
      salary_range: '₹6.0 - ₹8.0 LPA',
      description: 'Procure to pay lifecycle, master data governance, inventory control, and purchase order configuration.',
      application_deadline: '2026-12-31',
      status: 'Open',
      applications_count: 0, // Authoritatively synchronized with jobApplications (0 applications)
      created_at: '2026-02-18T10:00:00Z',
    },
  ];

  public jobApplications: JobApplication[] = [
    {
      id: 'app-01',
      job_id: 'job-01',
      job_title: 'SAP FICO Associate Consultant',
      company_name: 'Deloitte USI',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      applied_at: '2026-02-25T14:00:00Z',
      status: 'Shortlisted',
      notes: 'Candidate profiled for Round 1 technical interview on March 10.',
    },
  ];

  public placementEligibilitySettings: PlacementEligibilitySettings = {
    id: 'pes-default',
    min_course_progress_percentage: 80,
    min_attendance_percentage: 80,
    require_assessments_completed: true,
    require_mock_interview_completed: true,
    min_mock_interview_score: 75,
    require_resume_approved: true,
    require_mandatory_documents_verified: true,
    require_fees_cleared: true,
    allow_admin_override: true,
    updated_at: '2026-03-01T10:00:00Z',
    updated_by: 'usr-admin',
  };

  public placementEnrollments: PlacementEnrollment[] = [
    {
      id: 'pe-01',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      student_code: 'STU-2026-002',
      email: 'sneha.k@student.next-gen.com',
      mobile_number: '+91 98222 33344',
      whatsapp_number: '+91 98222 33344',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      sap_module: 'SAP MM',
      batch_id: 'bch-mm-01',
      batch_name: 'SAP MM Weekend Masterclass',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel (SAP MM Lead)',
      enrollment_status: 'Enrollment Approved',
      is_placement_eligible: false,
      eligibility_reasons: [
        'Resume review pending by placement officer',
        'Technical mock interview pending (scheduled)',
      ],
      current_status: 'Working Professional',
      employment_status: 'Currently Working',
      current_company: 'Tata Technologies Ltd',
      current_designation: 'Procurement Specialist',
      total_experience_years: 2.5,
      relevant_sap_experience_years: 1.0,
      current_ctc_lpa: 5.2,
      expected_ctc_lpa: 8.5,
      notice_period: '30 Days',
      highest_qualification: 'Post Graduate',
      degree: 'M.Tech / B.E. Mechanical',
      specialization: 'Industrial & Supply Chain',
      college_university: 'Savitribai Phule Pune University',
      graduation_year: 2023,
      percentage_or_cgpa: '8.4 CGPA',
      preferred_job_roles: ['SAP MM Functional Consultant', 'SAP SCM Analyst'],
      preferred_locations: ['Pune', 'Mumbai', 'Bengaluru', 'Hybrid'],
      preferred_work_mode: 'Hybrid',
      willing_to_relocate: true,
      immediate_joiner: false,
      preferred_industry: 'Manufacturing / Consulting',
      resume_url: 'https://example.com/resumes/sneha_kulkarni_mm.pdf',
      resume_name: 'Sneha_Kulkarni_SAP_MM_2026.pdf',
      resume_status: 'Pending Review',
      documents: [
        {
          id: 'doc-01',
          document_type: 'Degree Certificate',
          file_name: 'BE_Degree_Certificate.pdf',
          file_url: 'https://example.com/docs/sneha_degree.pdf',
          uploaded_at: '2026-03-01T12:00:00Z',
          is_verified: true,
          verified_by: 'usr-placement',
          verified_at: '2026-03-02T10:00:00Z',
        },
        {
          id: 'doc-02',
          document_type: 'Aadhaar / ID Proof',
          file_name: 'Govt_ID_Proof.pdf',
          file_url: 'https://example.com/docs/sneha_id.pdf',
          uploaded_at: '2026-03-01T12:05:00Z',
          is_verified: true,
          verified_by: 'usr-placement',
          verified_at: '2026-03-02T10:00:00Z',
        },
        {
          id: 'doc-03',
          document_type: 'Passport Photo',
          file_name: 'Passport_Photo.jpg',
          file_url: 'https://example.com/docs/sneha_photo.jpg',
          uploaded_at: '2026-03-01T12:10:00Z',
          is_verified: true,
          verified_by: 'usr-placement',
          verified_at: '2026-03-02T10:00:00Z',
        },
      ],
      declaration: {
        terms_version: 'v2026.1',
        accepted_by: 'stu-02',
        accepted_by_name: 'Sneha Kulkarni',
        accepted_at: '2026-03-01T11:45:00Z',
        confirmed_information_correct: true,
        understands_no_guarantee: true,
        agrees_attend_scheduled_interviews: true,
        agrees_inform_external_offer: true,
        authorizes_resume_sharing: true,
        understands_sensitive_docs_policy: true,
        agrees_keep_profile_updated: true,
      },
      enrollment_date: '2026-03-01T11:45:00Z',
      reviewed_at: '2026-03-02T10:00:00Z',
      reviewed_by: 'usr-placement',
      reviewed_by_name: 'Sunita Reddy (Placement Head)',
      assigned_placement_officer_id: 'usr-placement',
      assigned_placement_officer_name: 'Sunita Reddy',
      internal_notes: [
        'Candidate has strong procurement domain experience, preparing for Big 4 referrals.',
      ],
      created_at: '2026-03-01T11:45:00Z',
      updated_at: '2026-03-02T10:00:00Z',
    },
  ];

  public personalTrainingPlans: any[] = [];
  public personalTrainingTopics: any[] = [];
  public personalTrainingDailyUpdates: any[] = [];

  public placementEnrollmentStatusHistories: PlacementEnrollmentStatusHistory[] = [
    {
      id: 'pesh-01',
      enrollment_id: 'pe-01',
      student_id: 'stu-02',
      old_status: 'Not Enrolled',
      new_status: 'Application Submitted',
      changed_by: 'stu-02',
      changed_by_name: 'Sneha Kulkarni',
      changed_by_role: 'student',
      changed_at: '2026-03-01T11:45:00Z',
      reason: 'Initial student registration form submitted',
    },
    {
      id: 'pesh-02',
      enrollment_id: 'pe-01',
      student_id: 'stu-02',
      old_status: 'Application Submitted',
      new_status: 'Under Review',
      changed_by: 'usr-placement',
      changed_by_name: 'Sunita Reddy',
      changed_by_role: 'placement_coordinator',
      changed_at: '2026-03-01T14:30:00Z',
      reason: 'Profile taken up for primary screening',
    },
    {
      id: 'pesh-03',
      enrollment_id: 'pe-01',
      student_id: 'stu-02',
      old_status: 'Under Review',
      new_status: 'Enrollment Approved',
      changed_by: 'usr-placement',
      changed_by_name: 'Sunita Reddy',
      changed_by_role: 'placement_coordinator',
      changed_at: '2026-03-02T10:00:00Z',
      reason: 'Mandatory profile and education verified. Moved to resume review and mock interview queue.',
    },
  ];

  public feeCategories: FeeCategoryItem[] = [
    {
      id: 'cat-adm',
      name: 'Course Admission Fee',
      code: 'ADM-FEE',
      default_amount: 15000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Initial admission confirmation and seat booking charge',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-crs',
      name: 'Course Fee',
      code: 'CRS-FEE',
      default_amount: 60000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Standard tuition fee for SAP certification training',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-reg',
      name: 'Registration Fee',
      code: 'REG-FEE',
      default_amount: 5000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Student registration and portal onboarding fee',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-plc',
      name: 'Placement Fee',
      code: 'PLC-FEE',
      default_amount: 25000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Placement',
      description: 'Dedicated placement assistance, resume blast, and enterprise interview drives',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-crt',
      name: 'Certification Fee',
      code: 'CRT-FEE',
      default_amount: 10000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Certification',
      description: 'Global SAP examination voucher and verifiable credential issuance',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-exm',
      name: 'Exam / Assessment Fee',
      code: 'EXM-FEE',
      default_amount: 3500,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Assessment',
      description: 'Supplementary or retake examination evaluation charge',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-ft',
      name: 'Fast Track Fee',
      code: 'FT-FEE',
      default_amount: 15000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Fast Track',
      description: 'Accelerated 1-on-1 weekend booster mentor allocation',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-trn',
      name: 'Additional Training Fee',
      code: 'TRN-FEE',
      default_amount: 8000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'General',
      description: 'Extra server lab hours and supplementary topic coverage',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-rej',
      name: 'Rejoining Fee',
      code: 'REJ-FEE',
      default_amount: 7500,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'General',
      description: 'Re-activation fee for students resuming past drop-out threshold',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-mod',
      name: 'Module Change Fee',
      code: 'MOD-CHG',
      default_amount: 5000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Administrative fee for switching primary SAP specialization module',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-bch',
      name: 'Batch Transfer Fee',
      code: 'BCH-TRN',
      default_amount: 3000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Administrative processing fee for changing assigned batch schedule',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-lat',
      name: 'Late Fee',
      code: 'LAT-FEE',
      default_amount: 1000,
      is_taxable: false,
      gst_rate: 0,
      sac_code: '999293',
      reference_type: 'General',
      description: 'Penalty for overdue installment settlement past grace period',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-mat',
      name: 'Material Fee',
      code: 'MAT-FEE',
      default_amount: 4000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'General',
      description: 'Printed SAP Press guides and physical study courseware kits',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-prj',
      name: 'Project Fee',
      code: 'PRJ-FEE',
      default_amount: 12000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Course',
      description: 'Real-time client implementation capstone case study license',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'cat-oth',
      name: 'Other Student Charges',
      code: 'OTH-CHG',
      default_amount: 2000,
      is_taxable: true,
      gst_rate: 18,
      sac_code: '999293',
      reference_type: 'Other',
      description: 'Miscellaneous student-specific service or administrative fees',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
  ];

  public financeSettings: FinanceWorkflowSettings = {
    id: 'fws-default',
    low_discount_max_percent: 10,
    medium_discount_max_percent: 25,
    exceptional_discount_threshold: 40,
    require_payment_verification_for_all_non_accountants: true,
    auto_clearance_on_zero_balance: true,
    clearance_rules: {
      course_access: true,
      certificate_generation: true,
      placement_eligibility: true,
      exam_access: true,
      project_access: true,
      batch_transfer: true,
    },
    updated_at: '2026-03-01T10:00:00Z',
    updated_by: 'usr-superadmin',
  };

  public studentFees: StudentFee[] = [
    {
      id: 'fee-01',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      student_code: 'STU-2026-002',
      admission_number: 'ADM-2026-0002',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'crs-mm-01',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'bch-mm-01',
      batch_name: 'SAP MM Weekend Masterclass',
      sap_module: 'SAP MM',
      standard_fee: 60000,
      proposed_fee: 60000,
      discount_amount: 10000,
      discount_percentage: 16.67,
      discount_reason: 'Merit scholarship based on technical assessment',
      discount_approval_level: 'Accountant',
      tax_gst_amount: 9000,
      additional_charges: 0,
      final_payable: 59000,
      paid_amount: 20000,
      outstanding_amount: 39000,
      payment_plan: '2 Installments',
      number_of_installments: 2,
      first_due_date: '2026-02-15',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai (Senior Counsellor)',
      counsellor_notes: 'Eligible for standard 2-installment plan.',
      approval_status: 'Approved',
      submitted_by: 'usr-counsellor',
      submitted_by_name: 'Ananya Desai',
      submitted_at: '2026-02-01T10:00:00Z',
      approved_by: 'usr-accounts',
      approved_by_name: 'Suresh Kumar (Chief Accountant)',
      approved_at: '2026-02-01T11:30:00Z',
      approved_fee: 50000,
      approved_discount: 10000,
      approved_tax: 9000,
      approved_total: 59000,
      approval_notes: 'Approved with standard installment schedule.',
      version: 1,
      is_payable: true,
      created_at: '2026-02-01T10:00:00Z',
      updated_at: '2026-02-01T11:30:00Z',
    },
    {
      id: 'fee-02',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      student_code: 'STU-2026-002',
      admission_number: 'ADM-2026-0002',
      fee_category: 'Placement Fee',
      reference_type: 'Placement',
      reference_id: 'pe-01',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'bch-mm-01',
      batch_name: 'SAP MM Weekend Masterclass',
      sap_module: 'SAP MM',
      placement_enrollment_id: 'pe-01',
      standard_fee: 25000,
      proposed_fee: 25000,
      discount_amount: 5000,
      discount_percentage: 20,
      discount_reason: 'Early bird registration discount for placement support',
      discount_approval_level: 'Accountant',
      tax_gst_amount: 3600,
      additional_charges: 0,
      final_payable: 23600,
      paid_amount: 0,
      outstanding_amount: 23600,
      payment_plan: 'Full Payment',
      number_of_installments: 1,
      first_due_date: '2026-03-20',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai (Senior Counsellor)',
      counsellor_notes: 'Student registered for Placement Support module. Proposing 20% early bird discount.',
      approval_status: 'Pending Accountant Approval',
      submitted_by: 'usr-counsellor',
      submitted_by_name: 'Ananya Desai',
      submitted_at: '2026-03-05T09:30:00Z',
      version: 1,
      is_payable: false,
      created_at: '2026-03-05T09:30:00Z',
      updated_at: '2026-03-05T09:30:00Z',
    },
    {
      id: 'fee-03',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      student_code: 'STU-2026-001',
      admission_number: 'ADM-2026-0001',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'crs-fico-01',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      sap_module: 'SAP FICO',
      standard_fee: 45000,
      proposed_fee: 45000,
      discount_amount: 5000,
      discount_percentage: 11.11,
      discount_reason: 'Early bird registration discount',
      discount_approval_level: 'Accountant',
      tax_gst_amount: 0,
      additional_charges: 0,
      final_payable: 40000,
      paid_amount: 40000,
      outstanding_amount: 0,
      payment_plan: '2 Installments',
      number_of_installments: 2,
      first_due_date: '2026-01-20',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai (Senior Counsellor)',
      approval_status: 'Approved',
      submitted_by: 'usr-counsellor',
      submitted_by_name: 'Ananya Desai',
      submitted_at: '2026-01-10T11:00:00Z',
      approved_by: 'usr-accounts',
      approved_by_name: 'Suresh Kumar (Chief Accountant)',
      approved_at: '2026-01-10T12:00:00Z',
      approved_fee: 40000,
      approved_discount: 5000,
      approved_tax: 0,
      approved_total: 40000,
      version: 1,
      is_payable: true,
      created_at: '2026-01-10T11:00:00Z',
      updated_at: '2026-01-10T12:00:00Z',
    },
    {
      id: 'fee-04',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      student_code: 'STU-2026-001',
      admission_number: 'ADM-2026-0001',
      fee_category: 'Certification Fee',
      reference_type: 'Certification',
      reference_id: 'cert-01',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      sap_module: 'SAP FICO',
      standard_fee: 10000,
      proposed_fee: 10000,
      discount_amount: 2000,
      discount_percentage: 20,
      discount_reason: 'Fast-track completion reward',
      tax_gst_amount: 1440,
      additional_charges: 0,
      final_payable: 9440,
      paid_amount: 0,
      outstanding_amount: 9440,
      payment_plan: 'Full Payment',
      number_of_installments: 1,
      first_due_date: '2026-03-15',
      counsellor_id: 'usr-counsellor',
      counsellor_name: 'Ananya Desai (Senior Counsellor)',
      approval_status: 'Correction Required',
      submitted_by: 'usr-counsellor',
      submitted_by_name: 'Ananya Desai',
      submitted_at: '2026-03-02T15:00:00Z',
      correction_reason: 'Please attach official discount approval ticket or voucher reference number.',
      correction_notes: 'Discounts exceeding 15% on external certification exams require management signoff.',
      version: 1,
      is_payable: false,
      created_at: '2026-03-02T15:00:00Z',
      updated_at: '2026-03-03T10:00:00Z',
    },
  ];

  public feeApprovalHistories: FeeApprovalHistory[] = [
    {
      id: 'fah-01',
      fee_id: 'fee-01',
      student_id: 'stu-02',
      action: 'Created',
      actor_id: 'usr-counsellor',
      actor_name: 'Ananya Desai',
      actor_role: 'counsellor',
      new_status: 'Draft',
      amount_snapshot: 59000,
      discount_snapshot: 10000,
      timestamp: '2026-02-01T09:45:00Z',
    },
    {
      id: 'fah-02',
      fee_id: 'fee-01',
      student_id: 'stu-02',
      action: 'Submitted',
      actor_id: 'usr-counsellor',
      actor_name: 'Ananya Desai',
      actor_role: 'counsellor',
      old_status: 'Draft',
      new_status: 'Pending Accountant Approval',
      amount_snapshot: 59000,
      discount_snapshot: 10000,
      notes: 'Submitting proposed course fee with merit scholarship',
      timestamp: '2026-02-01T10:00:00Z',
    },
    {
      id: 'fah-03',
      fee_id: 'fee-01',
      student_id: 'stu-02',
      action: 'Approved',
      actor_id: 'usr-accounts',
      actor_name: 'Suresh Kumar',
      actor_role: 'accountant',
      old_status: 'Pending Accountant Approval',
      new_status: 'Approved',
      amount_snapshot: 59000,
      discount_snapshot: 10000,
      notes: 'Verified eligibility and approved installment plan',
      timestamp: '2026-02-01T11:30:00Z',
    },
    {
      id: 'fah-04',
      fee_id: 'fee-02',
      student_id: 'stu-02',
      action: 'Submitted',
      actor_id: 'usr-counsellor',
      actor_name: 'Ananya Desai',
      actor_role: 'counsellor',
      new_status: 'Pending Accountant Approval',
      amount_snapshot: 23600,
      discount_snapshot: 5000,
      notes: 'Placement fee proposed with early bird discount',
      timestamp: '2026-03-05T09:30:00Z',
    },
  ];

  public feeRevisionRequests: FeeRevisionRequest[] = [];

  public studentPayments: StudentPaymentRecord[] = [
    {
      id: 'spr-01',
      fee_id: 'fee-01',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      fee_category: 'Course Fee',
      amount_paid: 20000,
      payment_date: '2026-02-02',
      payment_mode: 'UPI',
      transaction_reference: 'UPI/260202/882194',
      bank_upi_reference: 'HDFC0001234',
      receipt_number: 'REC-2026-0003',
      recorded_by: 'usr-accounts',
      recorded_by_name: 'Suresh Kumar (Chief Accountant)',
      recorded_by_role: 'accountant',
      verification_status: 'Verified',
      verified_by: 'usr-accounts',
      verified_by_name: 'Suresh Kumar',
      verified_at: '2026-02-02T11:20:00Z',
      notes: '1st Installment received and verified.',
      created_at: '2026-02-02T11:20:00Z',
    },
    {
      id: 'spr-02',
      fee_id: 'fee-01',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      fee_category: 'Course Fee',
      amount_paid: 19000,
      payment_date: '2026-03-06',
      payment_mode: 'Bank Transfer',
      transaction_reference: 'NEFT/CMS/20260306/9912',
      bank_upi_reference: 'ICICI0009988',
      recorded_by: 'usr-counsellor',
      recorded_by_name: 'Ananya Desai (Senior Counsellor)',
      recorded_by_role: 'counsellor',
      verification_status: 'Pending Verification',
      notes: 'Student submitted bank transfer screenshot for 2nd installment.',
      created_at: '2026-03-06T15:00:00Z',
    },
  ];

  public studentRefunds: StudentRefundRequest[] = [];

  public studentFinancialLedgers: StudentFinancialLedgerEntry[] = [
    {
      id: 'sfl-01',
      student_id: 'stu-02',
      entry_date: '2026-02-01',
      entry_type: 'Fee Raised',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'fee-01',
      debit: 59000,
      credit: 0,
      running_balance: 59000,
      description: 'Approved Course Fee: SAP MM Masterclass (Net of ₹10,000 discount)',
      recorded_by: 'usr-accounts',
      created_at: '2026-02-01T11:30:00Z',
    },
    {
      id: 'sfl-02',
      student_id: 'stu-02',
      entry_date: '2026-02-02',
      entry_type: 'Payment Verified',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'spr-01',
      debit: 0,
      credit: 20000,
      running_balance: 39000,
      description: 'Verified Installment 1 via UPI (REC-2026-0003)',
      recorded_by: 'usr-accounts',
      receipt_id: 'rcpt-03',
      created_at: '2026-02-02T11:20:00Z',
    },
    {
      id: 'sfl-03',
      student_id: 'stu-01',
      entry_date: '2026-01-10',
      entry_type: 'Fee Raised',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'fee-03',
      debit: 40000,
      credit: 0,
      running_balance: 40000,
      description: 'Approved Course Fee: SAP S/4HANA Finance (FICO) (Net of ₹5,000 Early Bird Discount)',
      recorded_by: 'usr-accounts',
      created_at: '2026-01-10T12:00:00Z',
    },
    {
      id: 'sfl-04',
      student_id: 'stu-01',
      entry_date: '2026-01-25',
      entry_type: 'Payment Verified',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'pay-01',
      debit: 0,
      credit: 15000,
      running_balance: 25000,
      description: 'Verified Initial Installment via UPI (REC-2026-0001)',
      recorded_by: 'usr-accounts',
      created_at: '2026-01-25T10:15:00Z',
    },
    {
      id: 'sfl-05',
      student_id: 'stu-01',
      entry_date: '2026-02-24',
      entry_type: 'Payment Verified',
      fee_category: 'Course Fee',
      reference_type: 'Course',
      reference_id: 'pay-02',
      debit: 0,
      credit: 25000,
      running_balance: 0,
      description: 'Verified Balance Payments via Bank Transfer & UPI (REC-2026-0002) - Account Fully Cleared',
      recorded_by: 'usr-accounts',
      created_at: '2026-02-24T11:45:00Z',
    },
  ];

  public certificates: Certificate[] = [
    {
      id: 'cert-01',
      certificate_id: 'CERT-2026-FICO-0091',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      grade: 'A+ (Distinction)',
      issue_date: '2026-04-20',
      completion_date: '2026-04-18',
      attendance_percentage: 92.5,
      assignment_completion_rate: 95.0,
      exam_score_percentage: 91.0,
      verification_url: 'https://lms.next-generpsolutions.com/certificate/verify/CERT-2026-FICO-0091',
      is_valid: true,
      created_at: '2026-04-20T10:00:00Z',
    },
  ];

  public notifications: NotificationItem[] = [
    {
      id: 'notif-01',
      user_id: 'usr-student-01',
      title: 'Assignment Graded',
      message: 'Your assignment "Company Code & Chart of Accounts" scored 95/100.',
      type: 'success',
      category: 'assignment',
      is_read: false,
      action_url: '/portal',
      created_at: '2026-02-27T14:00:00Z',
    },
    {
      id: 'notif-02',
      user_id: 'usr-student-01',
      title: 'Upcoming Class Reminder',
      message: 'SAP FICO Live Lab Session scheduled for tomorrow at 08:00 AM.',
      type: 'info',
      category: 'class',
      is_read: false,
      action_url: '/portal',
      created_at: '2026-03-01T18:00:00Z',
    },
  ];

  public auditLogs: AuditLog[] = [
    {
      id: 'aud-01',
      user_id: 'usr-accounts',
      user_name: 'Suresh Kumar',
      user_role: 'accountant',
      action: 'PAYMENT_RECORDED',
      module: 'ACCOUNTS',
      record_id: 'pay-02',
      new_value: { amount: 10000, receipt: 'REC-2026-0002', student: 'Amit Gupta' },
      ip_address: '192.168.1.45',
      created_at: '2026-02-24T11:45:00Z',
    },
    {
      id: 'aud-02',
      user_id: 'usr-superadmin',
      user_name: 'Rajesh Sharma',
      user_role: 'super_admin',
      action: 'EXPENSE_APPROVED',
      module: 'FINANCE',
      record_id: 'exp-01',
      new_value: { amount: 75000, category: 'Rent', status: 'Approved' },
      ip_address: '192.168.1.10',
      created_at: '2026-02-01T10:05:00Z',
    },
  ];

  public sapSystems: SapServerSystem[] = [
    {
      id: 'sap-sys-01',
      system_name: 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
      sid: 'S4H',
      instance_number: '00',
      server_host: 's4h.lab.next-generpsolutions.com',
      sap_router: '/H/103.212.120.45/S/3299',
      default_client: '800',
      description: 'Dedicated S/4HANA practice sandbox with full FICO, MM, SD, and ABAP customization tables.',
      status: 'Online',
    },
    {
      id: 'sap-sys-02',
      system_name: 'SAP ECC 6.0 EHP8 Production Simulation',
      sid: 'DEV',
      instance_number: '01',
      server_host: 'ecc.lab.next-generpsolutions.com',
      default_client: '100',
      description: 'Classic ECC environment for legacy interface, IDoc, and transaction code reference practice.',
      status: 'Online',
    },
  ];

  public sapAllocations: SapServerAllocation[] = [
    {
      id: 'alloc-01',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      system_id: 'sap-sys-01',
      system_name: 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
      server_host: 's4h.lab.next-generpsolutions.com',
      sid: 'S4H',
      instance_number: '00',
      client_number: '800',
      sap_user_id: 'SAP_AMITG',
      sap_password: 'InitialPass#2026',
      valid_from: '2026-01-15',
      valid_to: '2026-05-15',
      status: 'Active',
      allocated_by: 'usr-admin',
      created_at: '2026-01-15T09:00:00Z',
      updated_at: '2026-01-15T09:00:00Z',
    },
  ];

  public doubts: StudentDoubt[] = [
    {
      id: 'dbt-01',
      ticket_number: 'DBT-2026-001',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      admission_number: 'ADM-2026-0001',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      assigned_to_id: 'usr-support-01',
      assigned_to_name: 'Ananya Deshmukh',
      assigned_to_role: 'support',
      title: 'Error F5151: Company code 1000 is not defined in transaction FB50',
      description: 'When I try to post a GL document in FB50 for company code 1000, the system displays error F5151 saying company code is not fully defined. I completed OX02 and OX16.',
      category: 'SAP Configuration',
      priority: 'High',
      status: 'In Progress',
      sap_tcode: 'FB50',
      messages: [
        {
          id: 'msg-01',
          doubt_id: 'dbt-01',
          sender_id: 'usr-student-01',
          sender_name: 'Amit Gupta',
          sender_role: 'student',
          message: 'When I try to post a GL document in FB50 for company code 1000, the system displays error F5151 saying company code is not fully defined. I completed OX02 and OX16.',
          created_at: '2026-02-28T09:30:00Z',
        },
        {
          id: 'msg-02',
          doubt_id: 'dbt-01',
          sender_id: 'usr-support-01',
          sender_name: 'Ananya Deshmukh (Support)',
          sender_role: 'support',
          message: 'Hi Amit, please check transaction OBY6 (Company Code Global Parameters) to ensure the fiscal year variant (e.g. V3) and chart of accounts (INT) are assigned to company code 1000. Also verify OB52 for open posting periods.',
          created_at: '2026-02-28T10:15:00Z',
        },
      ],
      created_at: '2026-02-28T09:30:00Z',
      updated_at: '2026-02-28T10:15:00Z',
    },
    {
      id: 'dbt-02',
      ticket_number: 'DBT-2026-002',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      admission_number: 'ADM-2026-0002',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'batch-mm-01',
      batch_name: 'SAP MM Weekend Professional Batch',
      assigned_to_id: 'usr-support-01',
      assigned_to_name: 'Ananya Deshmukh',
      assigned_to_role: 'support',
      title: 'Account Determination Error M8147 in MIRO Invoice Verification',
      description: 'I get error M8147 "No account is maintained for transaction WRX in chart of accounts INT" when simulating invoice verification in MIRO.',
      category: 'SAP Configuration',
      priority: 'Medium',
      status: 'Open',
      sap_tcode: 'MIRO',
      messages: [
        {
          id: 'msg-03',
          doubt_id: 'dbt-02',
          sender_id: 'usr-student-02',
          sender_name: 'Sneha Kulkarni',
          sender_role: 'student',
          message: 'I get error M8147 "No account is maintained for transaction WRX in chart of accounts INT" when simulating invoice verification in MIRO.',
          created_at: '2026-03-01T14:00:00Z',
        },
      ],
      created_at: '2026-03-01T14:00:00Z',
      updated_at: '2026-03-01T14:00:00Z',
    },
  ];

  public onboardingCases: OnboardingCase[] = [
    {
      id: 'onb-01',
      case_number: 'ONB-2026-0001',
      admission_id: 'adm-01',
      admission_number: 'ADM-2026-0001',
      student_id: 'stu-01',
      student_name: 'Amit Gupta',
      student_email: 'amit.gupta@student.next-gen.com',
      student_phone: '+91 98111 22233',
      course_id: 'crs-fico-01',
      course_name: 'SAP S/4HANA Finance (FICO)',
      batch_id: 'batch-fico-01',
      batch_name: 'SAP FICO Morning Fast-Track Batch',
      trainer_id: 'usr-trainer-fico',
      trainer_name: 'Vikram Rao',
      assigned_staff_id: 'usr-onboarding-01',
      assigned_staff_name: 'Sneha Patel (Student Onboarding Lead)',
      assigned_at: '2026-01-25T11:00:00Z',
      status: 'in_progress',
      checklist: {
        admission_confirmation: {
          key: 'admission_confirmation',
          title: 'Admission & Enrollment Verification',
          description: 'Confirm admission number and enrollment status',
          completed: true,
          completed_at: '2026-01-25T11:05:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Admission ADM-2026-0001 verified against institute register',
          mandatory: true,
        },
        student_details_verification: {
          key: 'student_details_verification',
          title: 'Student Details & Contact Confirmation',
          description: 'Confirm phone, email, address, and educational qualifications',
          completed: true,
          completed_at: '2026-01-25T11:30:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Phone and email verified via welcome call',
          mandatory: true,
        },
        document_verification: {
          key: 'document_verification',
          title: 'Document Verification Check',
          description: 'Check required government ID and degree certificates',
          completed: true,
          completed_at: '2026-01-25T14:00:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Aadhaar ID and MBA degree verified',
          mandatory: true,
        },
        course_confirmation: {
          key: 'course_confirmation',
          title: 'Course Selection Verification',
          description: 'Verify registered SAP module and curriculum prerequisites',
          completed: true,
          completed_at: '2026-01-25T14:15:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Confirmed SAP S/4HANA Finance (FICO)',
          mandatory: true,
        },
        batch_allocation: {
          key: 'batch_allocation',
          title: 'Batch Assignment Coordination',
          description: 'Coordinate batch timetable and trainer assignment',
          completed: true,
          completed_at: '2026-01-25T14:30:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Assigned to Morning Fast-Track Batch',
          mandatory: true,
        },
        fee_clearance_verification: {
          key: 'fee_clearance_verification',
          title: 'Financial Clearance Verification',
          description: 'Verify initial fee payment clearance without modifying accounts',
          completed: true,
          completed_at: '2026-01-25T15:00:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Initial fee receipt REC-2026-0001 verified on ledger',
          mandatory: true,
        },
        lms_account_activation: {
          key: 'lms_account_activation',
          title: 'LMS Account Provisioning & Activation',
          description: 'Coordinate LMS portal credentials and ensure active account',
          completed: true,
          completed_at: '2026-01-25T15:30:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Student portal account activated with default course access',
          mandatory: true,
        },
        welcome_notification: {
          key: 'welcome_notification',
          title: 'Welcome Notification & Guidelines Dispatched',
          description: 'Send official onboarding kit and login guidelines',
          completed: true,
          completed_at: '2026-01-25T16:00:00Z',
          completed_by: 'usr-onboarding-01',
          completed_by_name: 'Sneha Patel',
          notes: 'Welcome kit and schedule emailed to student',
          mandatory: true,
        },
        orientation_confirmation: {
          key: 'orientation_confirmation',
          title: 'Student Orientation Confirmation',
          description: 'Coordinate and confirm student orientation attendance',
          completed: false,
          mandatory: true,
        },
        first_class_confirmation: {
          key: 'first_class_confirmation',
          title: 'First-Class Session Confirmation',
          description: 'Confirm successful first class attendance and lab connectivity',
          completed: false,
          mandatory: true,
        },
        academic_handover: {
          key: 'academic_handover',
          title: 'Academic Team Handover',
          description: 'Formal handover to academic operations and mentor desk',
          completed: false,
          mandatory: true,
        },
      },
      documents: [
        {
          id: 'doc-01',
          name: 'Aadhaar_ID_Proof.pdf',
          doc_type: 'id_proof',
          status: 'verified',
          file_url: 'https://placehold.co/600x400.png?text=Aadhaar+ID+Proof',
          uploaded_at: '2026-01-25T10:30:00Z',
          verified_at: '2026-01-25T14:00:00Z',
          verified_by: 'Sneha Patel',
        },
        {
          id: 'doc-02',
          name: 'MBA_Degree_Certificate.pdf',
          doc_type: 'degree_certificate',
          status: 'verified',
          file_url: 'https://placehold.co/600x400.png?text=MBA+Degree+Certificate',
          uploaded_at: '2026-01-25T10:30:00Z',
          verified_at: '2026-01-25T14:00:00Z',
          verified_by: 'Sneha Patel',
        },
      ],
      orientation_date: '2026-02-01',
      orientation_mode: 'Hybrid',
      lms_account_created: true,
      lms_account_activated_at: '2026-01-25T15:30:00Z',
      portal_access_confirmed: false,
      academic_handover_confirmed: false,
      due_date: '2026-02-05',
      created_at: '2026-01-25T10:00:00Z',
      updated_at: '2026-01-25T16:00:00Z',
    },
    {
      id: 'onb-02',
      case_number: 'ONB-2026-0002',
      admission_id: 'adm-02',
      admission_number: 'ADM-2026-0002',
      student_id: 'stu-02',
      student_name: 'Sneha Kulkarni',
      student_email: 'sneha.k@student.next-gen.com',
      student_phone: '+91 98222 33344',
      course_id: 'crs-mm-01',
      course_name: 'SAP S/4HANA Materials Management (MM)',
      batch_id: 'batch-mm-01',
      batch_name: 'SAP MM Weekend Professional Batch',
      trainer_id: 'usr-trainer-mm',
      trainer_name: 'Neha Patel',
      status: 'pending',
      checklist: {
        admission_confirmation: {
          key: 'admission_confirmation',
          title: 'Admission & Enrollment Verification',
          description: 'Confirm admission number and enrollment status',
          completed: false,
          mandatory: true,
        },
        student_details_verification: {
          key: 'student_details_verification',
          title: 'Student Details & Contact Confirmation',
          description: 'Confirm phone, email, address, and educational qualifications',
          completed: false,
          mandatory: true,
        },
        document_verification: {
          key: 'document_verification',
          title: 'Document Verification Check',
          description: 'Check required government ID and degree certificates',
          completed: false,
          mandatory: true,
        },
        course_confirmation: {
          key: 'course_confirmation',
          title: 'Course Selection Verification',
          description: 'Verify registered SAP module and curriculum prerequisites',
          completed: false,
          mandatory: true,
        },
        batch_allocation: {
          key: 'batch_allocation',
          title: 'Batch Assignment Coordination',
          description: 'Coordinate batch timetable and trainer assignment',
          completed: false,
          mandatory: true,
        },
        fee_clearance_verification: {
          key: 'fee_clearance_verification',
          title: 'Financial Clearance Verification',
          description: 'Verify initial fee payment clearance without modifying accounts',
          completed: false,
          mandatory: true,
        },
        lms_account_activation: {
          key: 'lms_account_activation',
          title: 'LMS Account Provisioning & Activation',
          description: 'Coordinate LMS portal credentials and ensure active account',
          completed: false,
          mandatory: true,
        },
        welcome_notification: {
          key: 'welcome_notification',
          title: 'Welcome Notification & Guidelines Dispatched',
          description: 'Send official onboarding kit and login guidelines',
          completed: false,
          mandatory: true,
        },
        orientation_confirmation: {
          key: 'orientation_confirmation',
          title: 'Student Orientation Confirmation',
          description: 'Coordinate and confirm student orientation attendance',
          completed: false,
          mandatory: true,
        },
        first_class_confirmation: {
          key: 'first_class_confirmation',
          title: 'First-Class Session Confirmation',
          description: 'Confirm successful first class attendance and lab connectivity',
          completed: false,
          mandatory: true,
        },
        academic_handover: {
          key: 'academic_handover',
          title: 'Academic Team Handover',
          description: 'Formal handover to academic operations and mentor desk',
          completed: false,
          mandatory: true,
        },
      },
      documents: [
        {
          id: 'doc-03',
          name: 'Govt_ID_PAN.pdf',
          doc_type: 'id_proof',
          status: 'pending',
          file_url: 'https://placehold.co/600x400.png?text=PAN+Card+Doc',
          uploaded_at: '2026-02-02T11:30:00Z',
        },
      ],
      lms_account_created: false,
      portal_access_confirmed: false,
      academic_handover_confirmed: false,
      due_date: '2026-02-15',
      created_at: '2026-02-02T11:00:00Z',
      updated_at: '2026-02-02T11:00:00Z',
    },
  ];

  public onboardingAuditLogs: OnboardingAuditEvent[] = [
    {
      id: 'onb-aud-01',
      case_id: 'onb-01',
      timestamp: '2026-01-25T11:00:00Z',
      action: 'STAFF_ASSIGNED',
      actor_id: 'usr-admin',
      actor_name: 'Priya Nair (Operations Head)',
      actor_role: 'admin',
      details: 'Assigned onboarding case to Sneha Patel',
    },
    {
      id: 'onb-aud-02',
      case_id: 'onb-01',
      timestamp: '2026-01-25T15:30:00Z',
      action: 'LMS_ACCOUNT_PROVISIONED',
      actor_id: 'usr-onboarding-01',
      actor_name: 'Sneha Patel',
      actor_role: 'onboarding_team',
      details: 'Provisioned LMS access for student Amit Gupta (Course: crs-fico-01)',
    },
  ];
}

// Global Singleton to preserve state across Server Actions & Next.js API Routes in dev/preview
const globalForStore = globalThis as unknown as { instituteStore?: InstituteDataStore };

export const store = globalForStore.instituteStore ?? new InstituteDataStore();
if (process.env.NODE_ENV !== 'production') {
  // Keep live data across hot reloads while picking up fixes to store methods.
  Object.setPrototypeOf(store, InstituteDataStore.prototype);
  globalForStore.instituteStore = store;
}
