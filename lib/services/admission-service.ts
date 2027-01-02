import { evaluateDiscountPolicy } from './fee-config-service';
import { authorizedLead } from './lead-security';
import { VERIFIED_HISTORICAL_LEAD_MAP } from './crm-service';
import { onTransactionCommit } from './payment-workflow-transaction';
import { createAdminClient } from '@/lib/supabase/admin';
import { createContactRecord, resolveContactId } from './contact-service';
import { actualPaymentDate, normalizePaymentFields, validatePaymentEntry } from './payment-entry-rules';
import { store, generateNextStudentCode } from './data-store';
import { COURSE_PORTAL_COLUMNS } from '@/lib/db/projections';
import {
  Admission,
  Course,
  Student,
  StudentFeeAccount,
  Installment,
  StudentFee,
  StudentFinancialLedgerEntry,
  FeeApprovalHistory,
  Payment,
  Receipt,
  PaymentMethod,
  Lead,
  UserProfile,
} from '@/types';
import { recordAuditLog } from './audit-service';
import { invalidateConsultantStudentIdsCache } from './ticketing-service';
import { generateAdmissionNumber, generateStudentUniqueId } from '@/lib/utils/formatters';
import { createClient, isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { ensureOnboardingCaseForAdmission } from './onboarding-service';
import { feeWorkflowService } from './fee-workflow-service';
import {
  grantComplimentaryServerEntitlements,
  persistComplimentaryServerEntitlementsToSupabase,
} from './sap-entitlement-service';
import { tenantId } from '@/lib/auth/tenant';
import type { StudentPaymentRecord } from '@/types';
import { resolvePhoneWithCountry, validateAlternatePhoneNumber } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { matchesCourseId } from '@/lib/services/academics-service';
import { detectTrainingCategory } from '@/lib/utils/course-batch-display';
import { invalidateStudentDashboardProfileCache } from '@/lib/services/student-dashboard-profile-cache';
import {
  PERSONAL_TRAINING_DEFAULT_SENTINEL,
  isPersonalTrainingBatch,
  isPersonalTrainingCourse,
  resolvePersonalTrainingBatchForCourse,
} from '@/lib/utils/batch-slots';
import {
  getEligibleAdmissionsCounsellors,
  resolveCanonicalCounsellorId,
  validateCounsellorAssignment,
  isEligibleAdmissionsCounsellor,
} from './counsellor-service';
import { resolveValidatedConsultant } from './consultant-service';
import {
  canAccessAdmission,
  resolveAdmissionScope,
  assertAdmissionAccess,
  validateAdmissionRegistrationOwnership,
} from '@/lib/auth/admission-access';

export {
  getEligibleAdmissionsCounsellors,
  resolveCanonicalCounsellorId,
  validateCounsellorAssignment,
  isEligibleAdmissionsCounsellor,
};

export function getNextStudentSequence(year = new Date().getFullYear()): number {
  const prefix = `NGERP-${year}-`;
  let maxSeq = 0;
  for (const s of store.students || []) {
    const id = s.student_unique_id || s.student_code;
    if (id && id.startsWith(prefix)) {
      const num = parseInt(id.slice(prefix.length), 10);
      if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
    }
  }
  for (const a of store.admissions || []) {
    const id = a.student_unique_id;
    if (id && id.startsWith(prefix)) {
      const num = parseInt(id.slice(prefix.length), 10);
      if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
    }
  }
  if ((store as any).highestStudentSequence && typeof (store as any).highestStudentSequence[year] === 'number') {
    maxSeq = Math.max(maxSeq, (store as any).highestStudentSequence[year]);
  }
  const nextSeq = maxSeq + 1;
  if (!(store as any).highestStudentSequence) (store as any).highestStudentSequence = {};
  (store as any).highestStudentSequence[year] = nextSeq;
  return nextSeq;
}

export function getNextAdmissionSequence(year = new Date().getFullYear()): number {
  const prefix = `ADM-${year}-`;
  let maxSeq = 0;
  for (const a of store.admissions || []) {
    const num = a.admission_number;
    if (num && num.startsWith(prefix)) {
      const val = parseInt(num.slice(prefix.length), 10);
      if (Number.isFinite(val) && val > maxSeq) maxSeq = val;
    }
  }
  if ((store as any).highestAdmissionSequence && typeof (store as any).highestAdmissionSequence[year] === 'number') {
    maxSeq = Math.max(maxSeq, (store as any).highestAdmissionSequence[year]);
  }
  const nextSeq = maxSeq + 1;
  if (!(store as any).highestAdmissionSequence) (store as any).highestAdmissionSequence = {};
  (store as any).highestAdmissionSequence[year] = nextSeq;
  return nextSeq;
}

export interface AdmissionListFilters {
  search?: string;
  status?: string;
  institute_id?: string;
  counsellor_id?: string;
  course_id?: string;
  training_mode?: string;
  training_category?: string;
  period?: string;
  from?: string;
  to?: string;
}

export interface AdmissionPaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaginatedAdmissionsResult {
  admissions: Admission[];
  pagination: AdmissionPaginationMeta;
}

export async function getAdmissionsPaginated(
  actor?: UserProfile,
  filters?: AdmissionListFilters,
  pagination?: { page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PaginatedAdmissionsResult> {
  const rawPage = Number(pagination?.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawSize = Number(pagination?.pageSize);
  const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(50, Math.floor(rawSize)) : 25;

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams({
      page: String(page),
      page_size: String(pageSize),
    });
    if (filters?.search?.trim()) params.set('search', filters.search.trim());
    if (filters?.status && filters.status !== 'All') params.set('status', filters.status);
    if (filters?.institute_id && filters.institute_id !== 'All') params.set('institute_id', filters.institute_id);
    if (filters?.counsellor_id && filters.counsellor_id !== 'All') params.set('counsellor_id', filters.counsellor_id);
    if (filters?.course_id && filters.course_id !== 'All') params.set('course_id', filters.course_id);
    if (filters?.training_mode && filters.training_mode !== 'All') params.set('training_mode', filters.training_mode);
    if (filters?.training_category && filters.training_category !== 'All') params.set('training_category', filters.training_category);
    if (filters?.period && filters.period !== 'all') params.set('period', filters.period);
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);

    const res = await fetch(`/api/admissions?${params.toString()}`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success || !Array.isArray(json.admissions)) {
      throw new Error(json.error || `Failed to load admissions (${res.status})`);
    }
    store.admissions = json.admissions;
    return {
      admissions: json.admissions,
      pagination: json.pagination || {
        page,
        pageSize,
        totalItems: json.admissions.length,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    };
  }

  const all = await getAdmissions(actor);
  const totalItems = all.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const clampedPage = Math.min(page, totalPages);
  const start = (clampedPage - 1) * pageSize;
  return {
    admissions: all.slice(start, start + pageSize),
    pagination: {
      page: clampedPage,
      pageSize,
      totalItems,
      totalPages,
      hasNextPage: clampedPage < totalPages,
      hasPreviousPage: clampedPage > 1,
    },
  };
}

export async function getAdmissions(actor?: UserProfile): Promise<Admission[]> {
  if (typeof window !== 'undefined') {
    const { paymentWorkflowClient } = await import('./payment-workflow-client');
    await paymentWorkflowClient.refreshAdmissions();
    let list = [...store.admissions].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    if (actor) {
      const scope = await resolveAdmissionScope(actor);
      list = list.filter((a) => canAccessAdmission(scope, a));
    }
    return list;
  }
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('admissions')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        console.error('[admission-service] Supabase admissions direct query failed:', error.message || error);
        throw new Error(`Failed to retrieve authoritative admissions: ${error.message || error}`);
      }

      if (Array.isArray(data)) {
        // Synchronize in-memory cache with authoritative database (even if empty)
        store.admissions = data as Admission[];
      }
    } catch (err: any) {
      if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
        throw err;
      }
      console.warn('Supabase admissions direct query error, falling back to local persistent store:', err);
    }
  } else if (isProductionEnvironment()) {
    store.admissions = [];
  }

  let list = [...store.admissions].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  if (actor) {
    const scope = await resolveAdmissionScope(actor);
    list = list.filter((a) => canAccessAdmission(scope, a));
  }

  return list;
}

export async function getAdmissionById(id: string, actor?: UserProfile): Promise<Admission | undefined> {
  let admission: Admission | undefined;
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('admissions')
        .select('*')
        .or(`id.eq.${id},admission_number.ilike.${id}`)
        .maybeSingle();

      if (error) {
        console.error('[admission-service] Supabase getAdmissionById error:', error.message || error);
        throw new Error(`Failed to retrieve authoritative admission: ${error.message || error}`);
      }

      if (data) {
        admission = data as Admission;
      }
    } catch (err: any) {
      if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
        throw err;
      }
      console.warn('Supabase getAdmissionById error, checking local persistent store:', err);
    }
  }

  if (!admission && !isProductionEnvironment() && !isLiveSupabaseEnabled()) {
    admission = store.admissions.find((a) => a.id === id || a.admission_number === id);
  }

  if (admission && actor) {
    const scope = await resolveAdmissionScope(actor);
    assertAdmissionAccess(scope, admission);
  }

  return admission;
}

export interface FeeDueDateValidationResult {
  isValid: boolean;
  isRequired: boolean;
  error?: string;
}

export function validateFeeDueDate(params: {
  feeDueDate?: string;
  admissionDate: string;
  netPayable: number;
  collectInitialPayment?: boolean;
  initialPaymentAmount?: number;
}): FeeDueDateValidationResult {
  const initialAmount = params.collectInitialPayment ? (params.initialPaymentAmount || 0) : 0;
  const isFullPayment = initialAmount >= params.netPayable || params.netPayable === 0;
  const rawDueDate = params.feeDueDate?.trim();

  if (isFullPayment) {
    if (!rawDueDate) {
      return { isValid: true, isRequired: false };
    }
  } else {
    if (!rawDueDate) {
      return {
        isValid: false,
        isRequired: true,
        error: 'Fee due date is required for partial payment or pay later.',
      };
    }
  }

  const parsedDueDate = new Date(`${rawDueDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDueDate) || !Number.isFinite(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== rawDueDate) {
    return {
      isValid: false,
      isRequired: !isFullPayment,
      error: 'Please enter a valid fee due date.',
    };
  }

  if (rawDueDate < params.admissionDate) {
    return {
      isValid: false,
      isRequired: !isFullPayment,
      error: 'Fee due date cannot be before the admission date.',
    };
  }

  return { isValid: true, isRequired: !isFullPayment };
}

export interface CreateAdmissionInput {
  student_name: string;
  country_code?: string;
  phone: string;
  alternate_phone?: string;
  email: string;
  photo_url?: string;
  dob: string;
  gender: 'Male' | 'Female' | 'Other';
  address: string;
  city: string;
  state?: string;
  state_code?: string;
  gstin?: string;
  education: string;
  experience_years: number;
  current_employment_status: 'Employed' | 'Unemployed' | 'Student' | 'Career Gap';
  course_id: string;
  training_mode?: 'Online' | 'Offline' | 'Classroom' | 'Hybrid';
  batch_id?: string;
  trainer_id?: string;
  admission_date: string;
  fee_due_date?: string;
  course_fee: number;
  discount: number;
  charges?: number;
  discount_reason?: string;
  payment_plan: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
  counsellor_id?: string;
  counsellor_name?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  require_consultant?: boolean;
  training_category?: 'Normal Training' | 'Personal Training';
  lead_id?: string; // Optional: if converted from CRM
  institute_id?: string | null;
  institute_name?: string | null;
  initial_payment_amount?: number;
  collect_initial_payment?: boolean;
  payment_mode?: PaymentMethod;
  transaction_reference?: string | null;
  bank_upi_reference?: string;
  initial_payment_notes?: string;
  payment_proof_url?: string;
  payment_date?: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
  idempotency_key?: string;
}

export async function createAdmissionWorkflow(
  input: CreateAdmissionInput,
  performedByUserId: string,
  transactional = false
): Promise<{
  admission: Admission;
  student: Student;
  feeAccount: StudentFeeAccount;
  studentFee?: StudentFee;
  installments?: Installment[];
  payment?: StudentPaymentRecord;
  receipt?: Receipt;
  lead?: Lead;
}> {
  if (typeof window !== 'undefined') {
    const { paymentWorkflowClient } = await import('./payment-workflow-client');
    const serverResult = await paymentWorkflowClient.createAdmission(input);
    if (!serverResult || !serverResult.admission) {
      throw new Error('Server admission creation returned invalid response.');
    }
    return serverResult;
  }
  if (input.lead_id && !store.users.some(u => u.id === performedByUserId || u.email === performedByUserId)) {
    throw new Error('Unauthorized: Verified lead conversion actor required.');
  }
  const performingUser =
    store.users.find((u) => u.id === performedByUserId || u.email === performedByUserId) ||
    store.users.find((u) => ['counsellor', 'counsellor_lead', 'admin', 'super_admin'].includes(u.role) && u.is_active !== false) ||
    store.users[0];
  if (!performingUser || !performingUser.is_active || !['counsellor', 'counsellor_lead', 'admin', 'super_admin'].includes(performingUser.role)) {
    throw new Error('Unauthorized admission registration.');
  }
  const admissionTenant = tenantId(performingUser);

  if (input.lead_id && typeof window === 'undefined') await authorizedLead(input.lead_id, performingUser);

  // Cross-Tenant Conversion Guard
  if (input.lead_id) {
    const lead = store.leads.find((l) => l.id === input.lead_id);
    if (lead && tenantId(lead) !== admissionTenant) {
      throw new Error(
        `Unauthorized cross-tenant conversion: Lead belongs to tenant "${tenantId(lead)}", but actor belongs to tenant "${admissionTenant}".`
      );
    }
  }

  // B09b: Lead Conversion Idempotency Check
  if (input.lead_id) {
    const existingAdmissionForLead = store.admissions.find(
      (a) =>
        tenantId(a) === admissionTenant &&
        (a.lead_id === input.lead_id ||
          (a as any).lead_id === input.lead_id ||
          (store.leads.find((l) => l.id === input.lead_id)?.notes?.includes(a.admission_number) &&
            (!a.email || !input.email || a.email.toLowerCase() === input.email.toLowerCase())))
    );
    if (existingAdmissionForLead) {
      const existingStudent = store.students.find((s) => s.id === existingAdmissionForLead.student_id);
      const existingFeeAccount = store.feeAccounts.find((fa) => fa.admission_id === existingAdmissionForLead.id);
      const existingStudentFee = store.studentFees?.find((sf) => sf.enrollment_id === existingAdmissionForLead.id);
      const existingPayment = store.studentPayments?.find((p) => p.enrollment_id === existingAdmissionForLead.id);
      const existingReceipt = store.receipts?.find(
        (r) => (r as any).enrollment_id === existingAdmissionForLead.id || (existingPayment && r.payment_id === existingPayment.id)
      );

      const lead = store.leads.find((l) => l.id === input.lead_id);
      if (lead && lead.stage !== 'Converted') {
        lead.stage = 'Converted';
        lead.updated_at = new Date().toISOString();
        store.persist();
      }

      return {
        admission: existingAdmissionForLead,
        student: existingStudent!,
        feeAccount: existingFeeAccount!,
        studentFee: existingStudentFee,
        payment: existingPayment,
        receipt: existingReceipt,
        lead,
      };
    }

    const lead = store.leads.find((l) => l.id === input.lead_id);
    if (lead) {
      const histRef = (lead as any).historical_admission_reference || (VERIFIED_HISTORICAL_LEAD_MAP as any)[lead.id];
      if (histRef) {
        throw new Error(`This lead was already converted to historical admission ${histRef}. Duplicate conversion is not permitted.`);
      }
    }
  }

  // B09: Admission Idempotency Check
  const idempotencyKey = input.idempotency_key;
  if (idempotencyKey) {
    const existingAdmission = store.admissions.find(
      (a: any) => a.idempotency_key === idempotencyKey && tenantId(a) === admissionTenant
    );
    if (existingAdmission) {
      const existingStudent = store.students.find((s) => s.id === existingAdmission.student_id);
      const existingFeeAccount = store.feeAccounts.find((fa) => fa.admission_id === existingAdmission.id);
      const existingStudentFee = store.studentFees?.find((sf) => sf.enrollment_id === existingAdmission.id);
      const existingPayment = store.studentPayments?.find((p) => p.enrollment_id === existingAdmission.id);
      const existingReceipt = store.receipts?.find(
        (r) => (r as any).enrollment_id === existingAdmission.id || (existingPayment && r.payment_id === existingPayment.id)
      );
      return {
        admission: existingAdmission,
        student: existingStudent!,
        feeAccount: existingFeeAccount!,
        studentFee: existingStudentFee,
        payment: existingPayment,
        receipt: existingReceipt,
      };
    }
  }

  const rawDueDate = input.fee_due_date?.trim();
  let feeDueDate: string;
  if (!rawDueDate) {
    feeDueDate = input.payment_date || input.admission_date;
  } else {
    const parsedDueDate = new Date(`${rawDueDate}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDueDate) || !Number.isFinite(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== rawDueDate) {
      throw new Error('Please enter a valid fee due date.');
    }
    if (rawDueDate < input.admission_date) {
      throw new Error('Fee due date cannot be before the admission date.');
    }
    feeDueDate = rawDueDate;
  }

  // Validate Email Address
  const emailValidation = validateEmailAddress(input.email, 'Student email', true);
  if (!emailValidation.isValid) {
    throw new Error(emailValidation.error || 'Please enter a valid student email address.');
  }
  const normalizedEmail = emailValidation.normalized!;

  // Validate Phone Numbers (preserve international dialing codes, never force +91)
  const phoneValidation = resolvePhoneWithCountry(input.country_code, input.phone, 'Phone number', true);
  if (!phoneValidation.isValid) {
    throw new Error(phoneValidation.error || 'Please enter a valid phone number.');
  }
  const normalizedPhone = phoneValidation.normalized || (input.phone.trim().startsWith('+') ? input.phone.trim() : input.phone.trim());

  let normalizedAltPhone: string | undefined = undefined;
  if (input.alternate_phone && input.alternate_phone.trim()) {
    const altValidation = validateAlternatePhoneNumber(input.alternate_phone, 'Alternate mobile number');
    if (!altValidation.isValid) {
      throw new Error(altValidation.error || 'Please enter a valid alternate mobile number.');
    }
    normalizedAltPhone = altValidation.normalized || input.alternate_phone.trim();
  }

  // Validate Course
  store.reconcileAuthoritativeCourses();
  let course = store.courses.find((c) => c.id === input.course_id || matchesCourseId(c.id, input.course_id));
  if (!course && isLiveSupabaseEnabled()) {
    try {
      const { data: liveCourse } = await createAdminClient()
        .from('courses')
        .select(COURSE_PORTAL_COLUMNS)
        .eq('id', input.course_id)
        .maybeSingle();
      if (liveCourse?.id) {
        course = liveCourse as unknown as Course;
        const idx = store.courses.findIndex((c) => c.id === course!.id);
        if (idx >= 0) store.courses[idx] = { ...store.courses[idx], ...course };
        else store.courses.push(course);
      }
    } catch (courseErr) {
      console.warn('[admission-service] Failed to hydrate course from Supabase:', courseErr);
    }
  }
  if (!course) {
    throw new Error(`Invalid Course: Selected course "${input.course_id}" does not exist.`);
  }

  // B02: Validate Base Course Fee & Discount Authorization
  if (input.course_fee <= 0) {
    throw new Error('Course fee must be greater than zero.');
  }
  const discount = input.discount || 0;
  if (discount < 0) {
    throw new Error('Discount cannot be negative.');
  }
  if (discount > input.course_fee) {
    throw new Error(`Invalid discount: Discount (₹${discount}) cannot exceed the course fee (₹${input.course_fee}).`);
  }

  let admission_number: string;
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createAdminClient();
      const currentYear = new Date().getFullYear();
      const { data, error } = await supabase.rpc('allocate_admission_number', {
        p_tenant: admissionTenant,
        p_year: currentYear,
      });
      if (error || !data) {
        throw new Error(`Failed to allocate atomic admission number: ${error?.message || 'Empty response'}`);
      }
      admission_number = data;
    } catch (allocErr) {
      if (transactional) {
        throw allocErr;
      }
      const sequence = getNextAdmissionSequence();
      admission_number = generateAdmissionNumber(sequence);
    }
  } else {
    const sequence = getNextAdmissionSequence();
    admission_number = generateAdmissionNumber(sequence);
  }
  const studentSequence = getNextStudentSequence();
  const studentUniqueId = generateStudentUniqueId(studentSequence);

  const net_payable = Math.max(0, input.course_fee - discount);
  const discountEval = evaluateDiscountPolicy({
    course,
    courseFee: input.course_fee,
    discount,
    actorRole: performingUser.role,
  });
  if (discountEval.isSuperAdminOverride && !(input.discount_reason || '').trim()) {
    throw new Error('Override reason is mandatory when Admin or Super Admin applies a discount exceeding normal course limits.');
  }
  const isPrivilegedDiscountActor = performingUser.role === 'super_admin' || performingUser.role === 'admin';
  if (!isPrivilegedDiscountActor && discountEval.exceedsCourseLimit) {
    throw new Error(
      `Discount exceeds the Sales limit for this course (max discount: ₹${discountEval.maxSalesDiscount.toLocaleString('en-IN')}, min fee: ₹${discountEval.minNetFee.toLocaleString('en-IN')}). Please contact Admin or Super Admin for higher discounts.`
    );
  }
  const withinCourseSalesLimit = !discountEval.exceedsCourseLimit;
  const requiresSuperAdminDiscountApproval = (input.discount || 0) > 0 && net_payable === 0;

  if (input.collect_initial_payment && (!input.initial_payment_amount || input.initial_payment_amount <= 0)) throw new Error('Amount to Collect must be greater than zero.');
  // B08: Shared Strict Payment Validation for Initial Payments
  if (input.initial_payment_amount !== undefined && input.initial_payment_amount > 0) {
    if (input.initial_payment_amount > net_payable) {
      throw new Error(
        `Initial payment amount (₹${input.initial_payment_amount}) cannot exceed net payable course fee (₹${net_payable}).`
      );
    }
    const mode = input.payment_mode || 'UPI';
    if (mode !== 'Cash' && !/^[0-9]{5}$/.test((input.transaction_reference ?? '').trim())) {
      throw new Error('Please enter exactly 5 digits.');
    }
    if (input.payment_date) {
      const parsedPaymentDate = new Date(`${input.payment_date}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.payment_date) || !Number.isFinite(parsedPaymentDate.getTime())) {
        throw new Error('Please enter a valid initial payment date.');
      }
      if (input.payment_date > actualPaymentDate()) {
        throw new Error('Payment date cannot be in the future.');
      }
    }
  }

  if (input.initial_payment_amount !== undefined && input.initial_payment_amount !== 0) {
    if (!Number.isFinite(input.initial_payment_amount) || input.initial_payment_amount <= 0) throw new Error('Amount to Collect must be greater than zero.');
    input = normalizePaymentFields({ ...input, payment_mode: input.payment_mode || 'UPI', payment_date: input.payment_date || actualPaymentDate() });
    validatePaymentEntry(input);
  }

  const isPtCourse = isPersonalTrainingCourse(course);
  const rawBatchInput = input.batch_id;
  const isPtSentinel = rawBatchInput === PERSONAL_TRAINING_DEFAULT_SENTINEL;
  const normalizedBatchId =
    rawBatchInput && !isPtSentinel ? rawBatchInput.replace(/^(btc|bch)-/, 'batch-') : undefined;

  let batch =
    rawBatchInput && !isPtSentinel
      ? store.batches.find(
          (b) => b.id === rawBatchInput || b.id === normalizedBatchId || b.batch_code === rawBatchInput
        )
      : undefined;

  if (rawBatchInput && !isPtSentinel && !batch) {
    throw new Error(`Invalid Batch: Selected batch "${rawBatchInput}" does not exist.`);
  }

  if (isPtCourse) {
    if (batch && batch.course_id && batch.course_id !== input.course_id) {
      throw new Error(
        `Course-Batch Mismatch: Selected batch "${batch.batch_name}" belongs to course "${batch.course_id}", not "${input.course_id}".`
      );
    }
    if (batch && !isPersonalTrainingBatch(batch)) {
      throw new Error(
        `Course-Batch Mismatch: Personal Training course "${course?.course_name}" cannot be assigned to regular batch "${batch.batch_name}".`
      );
    }
    if (!batch && course) {
      batch = resolvePersonalTrainingBatchForCourse(store.batches, course.id, input.institute_id || null);
      if (!batch) {
        const ptBatchCode = `PT-${(course.course_code || course.id).replace(/[^A-Za-z0-9-]/g, '').toUpperCase()}`;
        const existingByCode = store.batches.find((b) => b.batch_code === ptBatchCode);
        if (existingByCode) {
          batch = existingByCode;
        } else {
          const defaultTrainer = store.users.find((u) => u.role === 'trainer' && u.is_active) || performingUser;
          const nowIso = new Date().toISOString();
          batch = {
            id: crypto.randomUUID(),
            batch_code: ptBatchCode,
            batch_name: 'Personal Training',
            course_id: course.id,
            course_name: course.course_name,
            trainer_id: defaultTrainer.id,
            trainer_name: defaultTrainer.full_name,
            training_mode: 'Online',
            start_date: nowIso.slice(0, 10),
            end_date: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString().slice(0, 10),
            start_time: '06:00',
            end_time: '22:00',
            days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
            maximum_capacity: 10000,
            current_enrolled: 0,
            status: 'Active',
            created_at: nowIso,
            updated_at: nowIso,
          };
          store.batches.push(batch);
        }
      }
    }
  } else if (batch && isPersonalTrainingBatch(batch)) {
    throw new Error(
      `Course-Batch Mismatch: Normal Training course "${course?.course_name}" cannot be assigned to Personal Training batch "${batch.batch_name}".`
    );
  }

  if (batch) {
    if (input.course_id && batch.course_id && batch.course_id !== input.course_id) {
      throw new Error(`Course-Batch Mismatch: Selected batch "${batch.batch_name}" belongs to course "${batch.course_id}", not "${input.course_id}".`);
    }
    const maxCapacity = batch.maximum_capacity ?? 25;
    if (!isPersonalTrainingBatch(batch) && (batch.current_enrolled || 0) >= maxCapacity) {
      throw new Error(`Batch capacity reached: Selected batch "${batch.batch_name}" is full (${batch.current_enrolled}/${maxCapacity} enrolled).`);
    }
    batch.current_enrolled = (batch.current_enrolled || 0) + 1;
    batch.updated_at = new Date().toISOString();

    if (isLiveSupabaseEnabled() && batch.id && batch.course_id) {
      try {
        const supabase = createAdminClient();
        const { data: existingBatchRow } = await supabase
          .from('batches')
          .select('id')
          .eq('id', batch.id)
          .maybeSingle();

        if (!existingBatchRow) {
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const trainerId =
            batch.trainer_id && uuidRegex.test(batch.trainer_id)
              ? batch.trainer_id
              : performingUser.id;
          const { error: upsertBatchError } = await supabase.from('batches').upsert(
            {
              id: batch.id,
              batch_code: batch.batch_code || `BATCH-${batch.id.slice(0, 8)}`,
              batch_name: batch.batch_name || `${course.course_name} Batch`,
              course_id: batch.course_id,
              trainer_id: trainerId,
              training_mode: batch.training_mode || 'Online',
              start_date: batch.start_date || input.admission_date,
              end_date: batch.end_date || input.admission_date,
              start_time: batch.start_time || '09:00:00',
              end_time: batch.end_time || '11:00:00',
              days: Array.isArray(batch.days) ? batch.days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
              maximum_capacity: batch.maximum_capacity ?? 25,
              status: batch.status || 'Active',
              created_at: batch.created_at || new Date().toISOString(),
              updated_at: batch.updated_at,
            },
            { onConflict: 'id' }
          );
          if (upsertBatchError) {
            console.warn('[admission-service] Failed to sync batch to Supabase:', upsertBatchError.message);
          }
        }
      } catch (batchSyncErr) {
        console.warn('[admission-service] Batch sync error:', batchSyncErr);
      }
    }
  }
  const trainer = store.users.find((u) => u.id === (input.trainer_id || batch?.trainer_id));
  const fallbackCounsellor = store.users.find((u) => u.role === 'counsellor' && u.is_active && tenantId(u) === admissionTenant);
  let counsellor: UserProfile;
  if (performingUser.role === 'counsellor' || performingUser.role === 'counsellor_lead') {
    const ownership = validateAdmissionRegistrationOwnership(
      performingUser,
      input.counsellor_id,
      store.users
    );
    const target = store.users.find((u) => u.id === ownership.counsellor_id) || performingUser;
    counsellor = { ...target, id: ownership.counsellor_id, full_name: ownership.counsellor_name };
  } else if (input.counsellor_id) {
    counsellor = validateCounsellorAssignment(input.counsellor_id, store.users, admissionTenant);
  } else if (fallbackCounsellor) {
    counsellor = validateCounsellorAssignment(fallbackCounsellor.id, store.users, admissionTenant);
  } else {
    counsellor = performingUser;
  }
  const actor = performingUser;

  // Resolve student location
  const stateVal = input.state || (input.city?.toLowerCase().includes('pune') || input.city?.toLowerCase().includes('mumbai') ? 'Maharashtra' : input.city?.toLowerCase().includes('bengaluru') || input.city?.toLowerCase().includes('bangalore') ? 'Karnataka' : 'Telangana');
  const stateCodeVal = input.state_code || (stateVal === 'Maharashtra' ? '27' : stateVal === 'Karnataka' ? '29' : '36');

  const linkedLead = input.lead_id
    ? (store.leads || []).find((l) => l.id === input.lead_id)
    : undefined;
  const resolvedInstituteId = input.institute_id || linkedLead?.institute_id || null;
  const resolvedInstituteObj = resolvedInstituteId
    ? (store.institutes || []).find((i) => i.id === resolvedInstituteId)
    : undefined;
  const resolvedInstituteName =
    input.institute_name || linkedLead?.institute_name || resolvedInstituteObj?.name || null;

  const assignedConsultant = resolveValidatedConsultant(input.consultant_id, store.users || [], {
    tenant: admissionTenant,
    instituteId: resolvedInstituteId,
    courseId: input.course_id,
  });

  // Preserve separate WhatsApp number as alternate_phone if provided on linked lead and not overridden
  if (!normalizedAltPhone && linkedLead?.whatsapp_number) {
    const leadWaDigits = linkedLead.whatsapp_number.replace(/\D/g, '');
    const primaryDigits = normalizedPhone.replace(/\D/g, '');
    if (leadWaDigits && leadWaDigits !== primaryDigits) {
      normalizedAltPhone = linkedLead.whatsapp_number.trim();
    }
  }

  // Normalize training_mode ('Offline' -> 'Classroom' for DB constraint compliance)
  const rawMode = input.training_mode || linkedLead?.training_preference || 'Online';
  const normalizedTrainingMode: 'Online' | 'Classroom' | 'Hybrid' =
    rawMode === 'Offline' ? 'Classroom' : (rawMode as 'Online' | 'Classroom' | 'Hybrid');

  // Auto-detect Personal Training from course_name when not explicitly overridden
  const detectedTrainingCategory = detectTrainingCategory(course?.course_name);
  const resolvedTrainingCategory: 'Normal Training' | 'Personal Training' =
    input.training_category || detectedTrainingCategory || 'Normal Training';

  // 1. Create Admission Record with RFC-4122 UUID
  const newAdmissionId = crypto.randomUUID();
  const newAdmission: Admission = {
    tenant_id: admissionTenant,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    id: newAdmissionId,
    admission_number,
    student_unique_id: studentUniqueId,
    lead_id: input.lead_id,
    student_name: input.student_name,
    phone: normalizedPhone,
    alternate_phone: normalizedAltPhone,
    email: normalizedEmail,
    photo_url: input.photo_url,
    dob: input.dob,
    gender: input.gender,
    address: input.address,
    city: input.city,
    state: stateVal,
    state_code: stateCodeVal,
    gstin: input.gstin,
    education: input.education,
    experience_years: input.experience_years,
    current_employment_status: input.current_employment_status,
    course_id: input.course_id,
    course_name: course?.course_name,
    training_mode: normalizedTrainingMode,
    training_category: resolvedTrainingCategory,
    batch_id: batch?.id || (isPtSentinel ? undefined : input.batch_id),
    batch_name: batch?.batch_name,
    trainer_id: trainer?.id,
    trainer_name: trainer?.full_name,
    admission_date: input.admission_date,
    fee_due_date: input.fee_due_date ? input.fee_due_date.trim() : undefined,
    course_fee: input.course_fee,
    discount: input.discount || 0,
    discount_reason: input.discount_reason,
    net_payable,
    payment_plan: 'Full Payment',
    counsellor_id: counsellor?.id,
    counsellor_name: counsellor?.full_name || input.counsellor_name,
    consultant_id: assignedConsultant?.id ?? null,
    consultant_name: assignedConsultant?.full_name ?? null,
    our_bank_profile_id: input.our_bank_profile_id,
    our_bank_name: input.our_bank_name,
    our_bank_account_name: input.our_bank_account_name,
    our_bank_account_id: input.our_bank_account_id,
    our_upi_details: input.our_upi_details,
    status: 'Confirmed',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  (newAdmission as any).idempotency_key = input.idempotency_key;

  store.admissions.unshift(newAdmission);

  // 2. Automatically Create Student User Profile & Portal Account with RFC-4122 UUID
  const studentUserId = crypto.randomUUID();
  store.users.push({
    tenant_id: admissionTenant,
    id: studentUserId,
    email: normalizedEmail,
    full_name: input.student_name,
    role: 'student',
    phone: normalizedPhone,
    is_active: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  // 3. Automatically Create Student Record with RFC-4122 UUID
  const newStudentId = crypto.randomUUID();
  let studentCodePool: readonly Pick<Student, 'student_code'>[] = store.students;
  if (isLiveSupabaseEnabled()) {
    try {
      const { data: liveCodes } = await createAdminClient()
        .from('students')
        .select('student_code');
      if (Array.isArray(liveCodes) && liveCodes.length > 0) {
        studentCodePool = [...store.students, ...(liveCodes as Pick<Student, 'student_code'>[])];
      }
    } catch {
      // Fallback to store.students if live query fails
    }
  }
  const studentCode = generateNextStudentCode(studentCodePool, course?.course_code);
  const newStudent: Student = {
    onboarding_required: true,
    tenant_id: admissionTenant,
    id: newStudentId,
    user_id: studentUserId,
    admission_id: newAdmission.id,
    student_code: studentCode,
    student_unique_id: studentUniqueId,
    admission_number,
    full_name: input.student_name,
    email: normalizedEmail,
    phone: normalizedPhone,
    alternate_phone: normalizedAltPhone,
    profile_photo: input.photo_url,
    photo_url: input.photo_url,
    dob: input.dob || undefined,
    address: `${input.address}, ${input.city}, ${stateVal}`,
    city: input.city,
    state: stateVal,
    state_code: stateCodeVal,
    gstin: input.gstin,
    course_id: input.course_id,
    course_name: course?.course_name,
    batch_id: batch?.id || (isPtSentinel ? undefined : input.batch_id),
    batch_name: batch?.batch_name,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    trainer_id: trainer?.id,
    trainer_name: trainer?.full_name,
    counsellor_id: counsellor?.id,
    counsellor_name: counsellor?.full_name || input.counsellor_name,
    consultant_id: assignedConsultant?.id ?? null,
    consultant_name: assignedConsultant?.full_name ?? null,
    lead_id: input.lead_id,
    joining_date:
      input.collect_initial_payment && input.payment_date
        ? input.payment_date
        : input.admission_date,
    status: 'Active',
    total_fee: net_payable,
    paid_amount: 0,
    outstanding_amount: net_payable,
    attendance_percentage: 0,
    course_progress: 0,
    placement_status: 'Not Started',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  newAdmission.student_id = newStudent.id;
  store.students.unshift(newStudent);

  // Sync Assigned Consultant to Student Dashboard Profile (store + Supabase).
  // Contact/demographic fields live canonically in public.contacts.
  const consultantDashboardProfile = assignedConsultant
    ? {
        id: crypto.randomUUID(),
        tenant_id: admissionTenant,
        student_id: newStudent.id,
        course_duration: null,
        consultant_id: assignedConsultant.id,
        consultant_name: assignedConsultant.full_name,
        support_time_slot: null,
        shift_plan: null,
        current_topic: null,
        aadhar_full_name: newStudent.full_name,
        whatsapp_same_as_mobile: true,
        planned_start_date: null,
        planned_end_date: null,
        actual_start_date: null,
        actual_end_date: null,
        topic_schedule: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    : null;

  if (consultantDashboardProfile) {
    store.studentDashboardProfiles = [
      consultantDashboardProfile,
      ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== newStudent.id),
    ];
    if (isLiveSupabaseEnabled() && transactional) {
      const profilePayload = { ...consultantDashboardProfile };
      onTransactionCommit(async () => {
        try {
          const supabase = createAdminClient();
          const { error: sdpErr } = await supabase
            .from('student_dashboard_profiles')
            .upsert(profilePayload, { onConflict: 'student_id' });
          if (sdpErr) {
            console.warn('[admission-service] Failed to persist assigned consultant profile on commit:', sdpErr.message);
          } else {
            invalidateStudentDashboardProfileCache();
            invalidateConsultantStudentIdsCache(profilePayload.consultant_id);
          }
        } catch (err) {
          console.warn('[admission-service] Assigned consultant profile persistence error:', err);
        }
      });
    }
  }

  // 4. Automatically Create Student Fee Ledger with RFC-4122 UUID
  const newFeeAccountId = crypto.randomUUID();
  const newFeeAccount: StudentFeeAccount = {
    tenant_id: admissionTenant,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    id: newFeeAccountId,
    student_id: newStudent.id,
    student_name: newStudent.full_name,
    admission_id: newAdmission.id,
    course_id: input.course_id,
    course_name: course?.course_name,
    original_fee: input.course_fee,
    discount: input.discount || 0,
    discount_reason: input.discount_reason,
    net_payable,
    paid_amount: 0,
    outstanding_amount: net_payable,
    payment_plan: input.payment_plan || 'Full Payment',
    status: net_payable === 0 ? 'Paid' : 'Unpaid',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  store.feeAccounts.unshift(newFeeAccount);

  // 5b. Dual-Ledger Sync: Automatically Generate Approved StudentFee in Advanced Store
  const discountAmount = input.discount || 0;
  const courseFee = input.course_fee || 0;
  const discountPct = courseFee > 0 ? Number(((discountAmount / courseFee) * 100).toFixed(2)) : 0;
  const taxGstAmount = 0;
  const nowStr = new Date().toISOString();

  // B02: Financial separation of duties - Counsellors cannot self-approve discount waivers
  const approverUser =
    performingUser.role === 'admin' || performingUser.role === 'super_admin' || discountAmount === 0
      ? performingUser
      : store.users.find((u) => (u.role === 'accountant' || u.role === 'admin') && u.is_active && tenantId(u) === admissionTenant) ||
        { id: 'usr-accounts', full_name: 'Accounts Department' };

  const numInstallments = 0;

  const newStudentFeeId = crypto.randomUUID();
  const newStudentFee: StudentFee = {
    enrollment_id: newAdmission.id,
    fee_account_id: newFeeAccount.id,
    tenant_id: admissionTenant,
    id: newStudentFeeId,
    invoice_number: `INV-${newStudentFeeId}`,
    invoice_date: nowStr.split('T')[0],
    invoice_approved_amount: net_payable,
    student_id: newStudent.id,
    student_name: newStudent.full_name,
    student_code: newStudent.student_code || newStudent.id,
    admission_number: newAdmission.admission_number,
    fee_category: 'Course Admission Fee',
    reference_type: 'Course',
    reference_id: input.course_id,
    course_id: input.course_id,
    course_name: course?.course_name,
    batch_id: batch?.id || (isPtSentinel ? undefined : input.batch_id),
    batch_name: store.batches.find((b) => b.id === input.batch_id)?.batch_name,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    sap_module: course?.category || 'SAP',
    standard_fee: courseFee,
    proposed_fee: courseFee,
    discount_amount: discountAmount,
    discount_percentage: discountPct,
    discount_reason: input.discount_reason || 'Admission Discount',
    discount_approval_level:
      requiresSuperAdminDiscountApproval || discountPct > 10 ? 'Management' : 'Accountant',
    tax_gst_amount: taxGstAmount,
    additional_charges: Number(input.charges || 0),
    final_payable: net_payable,
    paid_amount: 0,
    outstanding_amount: net_payable,
    payment_plan: input.payment_plan || 'Full Payment',
    number_of_installments: numInstallments,
    first_due_date: feeDueDate,
    counsellor_id: counsellor.id,
    counsellor_name: counsellor.full_name || 'Counsellor Staff',
    counsellor_notes: `Admission confirmed: ${newAdmission.admission_number}`,
    approval_status: requiresSuperAdminDiscountApproval ? 'Pending Accountant Approval' : 'Approved',
    submitted_by: counsellor.id,
    submitted_by_name: counsellor.full_name || 'Counsellor Staff',
    submitted_at: nowStr,
    approved_by: requiresSuperAdminDiscountApproval ? undefined : approverUser.id,
    approved_by_name: requiresSuperAdminDiscountApproval ? undefined : approverUser.full_name || 'Accounts Department',
    approved_at: requiresSuperAdminDiscountApproval ? undefined : nowStr,
    approved_fee: courseFee,
    approved_discount: discountAmount,
    approved_tax: taxGstAmount,
    approved_total: net_payable,
    approval_notes: requiresSuperAdminDiscountApproval
      ? `100% Discount (${discountAmount.toLocaleString('en-IN')}) — Routed to Accounts Approval (${(input.discount_reason || '').trim()})`
      : discountEval.isSuperAdminOverride
      ? `Super Admin Override: ${(input.discount_reason || '').trim()}`
      : !discountEval.exceedsCourseLimit && discountAmount > 0
      ? 'Auto-approved within configured Sales discount limit.'
      : 'Auto-approved on admission workflow with Accounts authorization',
    version: 1,
    is_payable: !requiresSuperAdminDiscountApproval,
    created_at: nowStr,
    updated_at: nowStr,
  };

  if (!store.studentFees) store.studentFees = [];
  store.studentFees.unshift(newStudentFee);

  if (discountAmount > 0) {
    recordAuditLog({
      module: 'ADMISSIONS',
      action: 'ADMISSION_DISCOUNT_APPLIED',
      record_id: newAdmission.id,
      user_id: performingUser.id,
      user_name: performingUser.full_name || performingUser.email || 'Staff',
      user_role: performingUser.role,
      tenant_id: admissionTenant,
      new_value: {
        admission_id: newAdmission.id,
        admission_number: newAdmission.admission_number,
        course_id: input.course_id,
        course_name: course?.course_name,
        is_recording_course: discountEval.isRecordingCourse,
        original_fee: courseFee,
        discount_amount: discountAmount,
        final_fee: net_payable,
        discount_reason: input.discount_reason || null,
        sales_user_id: counsellor.id,
        actor_user_id: performingUser.id,
        super_admin_override: discountEval.isSuperAdminOverride,
        within_sales_limit: withinCourseSalesLimit,
        approval_status: newStudentFee.approval_status,
        timestamp: nowStr,
      },
    });
  }

  // B06: Generate Installments if payment plan specifies installments
  const newInstallments: Installment[] =
    numInstallments > 0
      ? feeWorkflowService.generateInstallmentsForFee(newStudentFee, newFeeAccount.id)
      : [];

  // 5c. Post Initial Entry to Student Financial Ledger (Fee Raised) with RFC-4122 UUID
  if (!store.studentFinancialLedgers) store.studentFinancialLedgers = [];
  store.studentFinancialLedgers.push({
    id: crypto.randomUUID(),
    student_id: newStudent.id,
    entry_date: input.admission_date,
    entry_type: 'Fee Raised',
    fee_category: 'Course Admission Fee',
    reference_type: 'Course',
    reference_id: newStudentFee.id,
    debit: net_payable,
    credit: 0,
    running_balance: net_payable,
    description: `Admission Course Fee (${course?.course_name || 'SAP Course'}) - ${newAdmission.admission_number}`,
    recorded_by: actor.id,
    created_at: nowStr,
  });

  // 5d. Record Approval History with RFC-4122 UUID
  if (!store.feeApprovalHistories) store.feeApprovalHistories = [];
  store.feeApprovalHistories.push({
    id: crypto.randomUUID(),
    fee_id: newStudentFee.id,
    student_id: newStudent.id,
    action: 'Approved',
    actor_id: actor.id,
    actor_name: actor.full_name || 'Administration',
    actor_role: actor.role || 'admin',
    new_status: 'Approved',
    amount_snapshot: net_payable,
    discount_snapshot: discountAmount,
    notes: 'Auto-approved on admission creation',
    timestamp: nowStr,
  });

  // 5e. Process Initial Admission Payment / Downpayment (if provided)
  let initialPayment: StudentPaymentRecord | undefined;
  if (input.initial_payment_amount && input.initial_payment_amount > 0) {
    const chargesValue = Number(input.charges || 0);
    const chargeNote = chargesValue > 0 ? `Transaction Charges: ₹${chargesValue.toLocaleString('en-IN')}` : '';
    const combinedNotes = [input.initial_payment_notes?.trim(), chargeNote].filter(Boolean).join(' | ') || undefined;
    initialPayment = feeWorkflowService.recordPayment({
      fee_id: newStudentFee.id, student_id: newStudent.id, enrollment_id: newAdmission.id,
      amount_paid: input.initial_payment_amount, payment_mode: input.payment_mode || 'UPI',
      payment_date: input.payment_date || actualPaymentDate(), transaction_reference: input.transaction_reference,
      payment_proof_url: input.payment_proof_url, notes: combinedNotes,
      our_bank_profile_id: input.our_bank_profile_id,
      our_bank_name: input.our_bank_name,
      our_bank_account_name: input.our_bank_account_name,
      our_bank_account_id: input.our_bank_account_id,
      our_upi_details: input.our_upi_details,
    }, performedByUserId, performingUser.role);
  } else if (requiresSuperAdminDiscountApproval) {
    const discountApprovalId = crypto.randomUUID();
    const zeroApprovalRecord: StudentPaymentRecord = {
      id: discountApprovalId,
      tenant_id: admissionTenant,
      fee_id: newStudentFee.id,
      student_id: newStudent.id,
      student_name: newStudent.full_name,
      student_code: newStudent.student_code || newStudent.id,
      admission_number: newAdmission.admission_number,
      enrollment_id: newAdmission.id,
      fee_category: '100% Discount Approval',
      amount_paid: 0,
      payment_mode: 'Other',
      payment_date: input.admission_date || actualPaymentDate(),
      transaction_reference: undefined,
      notes: `100% Discount (${discountAmount.toLocaleString('en-IN')}) — ${input.discount_reason || 'Requires Accounts Approval'}`,
      verification_status: 'Pending',
      status: 'Pending Approval',
      recorded_by: performedByUserId,
      recorded_by_name: performingUser.full_name || performingUser.email || 'Staff',
      recorded_by_role: performingUser.role,
      created_at: nowStr,
      updated_at: nowStr,
    };
    if (!store.studentPayments) store.studentPayments = [];
    store.studentPayments.unshift(zeroApprovalRecord);
    if (!store.payments) store.payments = [];
    store.payments.unshift({
      id: discountApprovalId,
      tenant_id: admissionTenant,
      student_id: newStudent.id,
      student_name: newStudent.full_name,
      fee_account_id: newFeeAccount.id,
      receipt_number: '',
      course_id: input.course_id,
      course_name: course?.course_name,
      collected_by: performedByUserId,
      amount: 0,
      payment_date: input.admission_date || actualPaymentDate(),
      payment_mode: 'Other',
      status: 'Pending',
      notes: zeroApprovalRecord.notes,
      created_at: nowStr,
    });
    initialPayment = zeroApprovalRecord;
  }

  // 6. If converted from CRM lead, mark lead as converted
  let convertedLead: Lead | undefined;
  if (input.lead_id) {
    const lead = store.leads.find((l) => l.id === input.lead_id);
    if (lead) {
      lead.stage = 'Converted';
      lead.notes = `${lead.notes || ''}\nConverted to Admission: ${admission_number}`.trim();
      lead.updated_at = new Date().toISOString();
      convertedLead = lead;
    }

    if (isLiveSupabaseEnabled() && transactional) {
      const targetLeadId = input.lead_id;
      const targetNotes = lead ? lead.notes : `Converted to Admission: ${admission_number}`;
      onTransactionCommit(async () => {
        try {
          const supabase = createAdminClient();
          await supabase
            .from('leads')
            .update({
              stage: 'Converted',
              notes: targetNotes,
              updated_at: new Date().toISOString(),
            })
            .eq('id', targetLeadId);
        } catch (err) {
          console.warn('[admission-service] Failed to update lead stage in Supabase on commit:', err);
        }
      });
    }
  }

  // Grant complimentary SAP ECC (3m, ₹0) and SAP S/4HANA (1m, ₹0) server entitlements idempotently
  if (newAdmission.status === 'Confirmed') {
    grantComplimentaryServerEntitlements(newAdmission, newStudent, performingUser.id);
    if (isLiveSupabaseEnabled() && transactional) {
      const admSnapshot = { ...newAdmission };
      const stuSnapshot = { ...newStudent };
      const actorIdSnapshot = performingUser.id;
      onTransactionCommit(async () => {
        await persistComplimentaryServerEntitlementsToSupabase(
          createAdminClient(),
          admSnapshot,
          stuSnapshot,
          actorIdSnapshot
        );
      });
    }
  }

  // Persist state to disk (ensures no data loss on restarts/cold starts)
  store.persist();

  // Direct Supabase queries utilizing PostgreSQL schema migrations
  if (isLiveSupabaseEnabled() && !transactional) {
    try {
      const supabase = createClient();

      let contactId = await resolveContactId(supabase, {
        leadId: newAdmission.lead_id || null,
      });
      if (!contactId) {
        contactId = await createContactRecord(supabase, newAdmission.tenant_id || 'default', {
          full_name: newAdmission.student_name,
          email: newAdmission.email || null,
          phone: newAdmission.phone || null,
          alternate_phone: newAdmission.alternate_phone || null,
          dob: newAdmission.dob || null,
          gender: newAdmission.gender || null,
          current_address: newAdmission.address || null,
          current_city: newAdmission.city || null,
          state: newAdmission.state || null,
          highest_qualification: newAdmission.education || null,
          current_employment_status: newAdmission.current_employment_status || null,
          total_work_experience:
            newAdmission.experience_years !== undefined && newAdmission.experience_years !== null
              ? String(newAdmission.experience_years)
              : null,
          photo_url: newAdmission.photo_url || null,
        });
      }

    // 1. Direct insert to admissions table
    const { error: admErr } = await supabase.from('admissions').insert({
      id: newAdmission.id,
      contact_id: contactId,
      admission_number: newAdmission.admission_number,
      student_name: newAdmission.student_name,
      phone: newAdmission.phone,
      email: newAdmission.email,
      course_id: newAdmission.course_id,
      training_mode: newAdmission.training_mode,
      batch_id: newAdmission.batch_id,
      trainer_id: newAdmission.trainer_id,
      admission_date: newAdmission.admission_date,
      course_fee: newAdmission.course_fee,
      discount: newAdmission.discount,
      discount_reason: newAdmission.discount_reason,
      net_payable: newAdmission.net_payable,
      payment_plan: newAdmission.payment_plan,
      counsellor_id: newAdmission.counsellor_id,
      counsellor_name: newAdmission.counsellor_name || null,
      status: newAdmission.status,
    });
    if (admErr) {
      throw new Error(`Failed to persist admission in database: ${admErr.message}`);
    }

    // 2. Direct insert to students table
    const { error: stuErr } = await supabase.from('students').insert({
      id: newStudent.id,
      contact_id: contactId,
      user_id: newStudent.user_id,
      admission_id: newAdmission.id,
      student_code: newStudent.student_code,
      admission_number: newStudent.admission_number,
      full_name: newStudent.full_name,
      email: newStudent.email,
      phone: newStudent.phone,
      course_id: newStudent.course_id,
      batch_id: newStudent.batch_id,
      trainer_id: newStudent.trainer_id,
      joining_date: newStudent.joining_date,
      status: newStudent.status,
      total_fee: newStudent.total_fee,
      paid_amount: newStudent.paid_amount,
      outstanding_amount: newStudent.outstanding_amount,
      attendance_percentage: newStudent.attendance_percentage,
      course_progress: newStudent.course_progress,
      placement_status: newStudent.placement_status,
    });
    if (stuErr) {
      throw new Error(`Failed to persist student in database: ${stuErr.message}`);
    }

    // 3. Direct insert to student_fee_accounts table
    await supabase.from('student_fee_accounts').insert({
      id: newFeeAccount.id,
      student_id: newStudent.id,
      admission_id: newAdmission.id,
      course_id: newFeeAccount.course_id,
      original_fee: newFeeAccount.original_fee,
      discount: newFeeAccount.discount,
      discount_reason: newFeeAccount.discount_reason,
      net_payable: newFeeAccount.net_payable,
      paid_amount: newFeeAccount.paid_amount,
      outstanding_amount: newFeeAccount.outstanding_amount,
      payment_plan: newFeeAccount.payment_plan,
      status: newFeeAccount.status,
    });

    if (consultantDashboardProfile) {
      await supabase
        .from('student_dashboard_profiles')
        .upsert(consultantDashboardProfile, { onConflict: 'student_id' });
      invalidateStudentDashboardProfileCache();
    }

    // 4. Direct update to leads table if converted ONLY after admission succeeded
    if (input.lead_id) {
      await supabase
        .from('leads')
        .update({
          stage: 'Converted',
          notes: `Converted to Admission: ${admission_number}`,
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.lead_id);
    }

    if (newAdmission.status === 'Confirmed') {
      await persistComplimentaryServerEntitlementsToSupabase(
        supabase,
        newAdmission,
        newStudent,
        performingUser.id
      );
    }
    } catch (err) {
      console.warn('Supabase direct admission insert warning, preserved in local persistent storage:', err);
    }
  }

  // 7. Audit Log
  const auditData = {
    tenant_id: admissionTenant,
    user_id: performedByUserId,
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'ADMISSION_CONFIRMED',
    module: 'ADMISSIONS',
    record_id: newAdmission.id,
    new_value: {
      admission_number,
      student: newStudent.full_name,
      course: course?.course_name,
      net_payable,
    },
  };
  if (transactional) store.auditLogs.unshift({ ...auditData, id: crypto.randomUUID(), created_at: new Date().toISOString() });
  else await recordAuditLog(auditData);

  return {
    admission: newAdmission,
    student: newStudent,
    feeAccount: newFeeAccount,
    studentFee: newStudentFee,
    installments: newInstallments,
    payment: initialPayment,
    receipt: undefined,
    lead: convertedLead,
  };
}
