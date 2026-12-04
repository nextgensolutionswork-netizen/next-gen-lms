import { authorizedLead } from './lead-security';
import { VERIFIED_HISTORICAL_LEAD_MAP } from './crm-service';
import { paymentTransaction } from './payment-workflow-transaction';
import { createAdminClient } from '@/lib/supabase/admin';
import { actualPaymentDate, normalizePaymentFields, validatePaymentEntry } from './payment-entry-rules';
import { store } from './data-store';
import {
  Admission,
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
import { generateAdmissionNumber, generateStudentUniqueId } from '@/lib/utils/formatters';
import { createClient, isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { feeWorkflowService } from './fee-workflow-service';
import { grantComplimentaryServerEntitlements } from './sap-entitlement-service';
import {
  canAccessInstituteRecord,
  getActorAllowedInstitutes,
  isActorUnrestrictedInstitute,
  normalizeRequestedInstituteId,
  tenantId,
} from '@/lib/auth/tenant';
import {
  findOriginalReceivingAccount,
  isBankAccountAuthorizedForInstitute,
  resolveValidatedReceivingBankAccount,
} from '@/lib/utils/bank-autofill';
import type { StudentPaymentRecord } from '@/types';
import {
  validatePhoneNumber,
  validateAlternatePhoneNumber,
  detectPhoneValidationCountry,
} from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { matchesCourseId } from '@/lib/services/academics-service';
import {
  getEligibleAdmissionsCounsellors,
  resolveCanonicalCounsellorId,
  validateCounsellorAssignment,
  isEligibleAdmissionsCounsellor,
} from './counsellor-service';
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

export type NormalizedAdmissionTrainingMode = 'Online' | 'Classroom' | 'Hybrid';

export const MAX_MANUAL_ADMISSION_DISCOUNT_PERCENT = 20;

export function normalizeAdmissionTrainingMode(
  mode?: string | null
): NormalizedAdmissionTrainingMode {
  const trimmed = String(mode ?? '').trim();
  if (!trimmed) return 'Online';
  if (trimmed === 'Offline' || trimmed === 'Classroom') return 'Classroom';
  if (trimmed === 'Online') return 'Online';
  if (trimmed === 'Hybrid') return 'Hybrid';
  throw new Error(
    `Invalid training mode "${trimmed}". Supported training modes are Online, Classroom (or Offline), and Hybrid.`
  );
}

export interface CreateAdmissionInput {
  student_name: string;
  phone: string;
  alternate_phone?: string;
  phone_country_code?: string;
  alternate_phone_country_code?: string;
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
  discount_reason?: string;
  payment_plan: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
  counsellor_id?: string;
  counsellor_name?: string;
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

  // AUD-010: Never run non-transactional sequential admission writes against live PostgreSQL.
  if (!transactional && isLiveSupabaseEnabled()) {
    return paymentTransaction(performingUser, () =>
      createAdmissionWorkflow(input, performingUser.id, true)
    );
  }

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

  // Duplicate Admission Prevention: prevent creating duplicate Confirmed admissions for the same (tenant, email, course)
  const duplicateAdmission = (store.admissions || []).find(
    (a) =>
      tenantId(a) === admissionTenant &&
      a.status === 'Confirmed' &&
      (a.email || '').trim().toLowerCase() === normalizedEmail &&
      a.course_id === input.course_id &&
      (!input.idempotency_key || (a as any).idempotency_key !== input.idempotency_key)
  );
  if (duplicateAdmission) {
    throw Object.assign(
      new Error(
        `Duplicate admission: Student "${normalizedEmail}" already has confirmed admission "${duplicateAdmission.admission_number}" for this course.`
      ),
      { statusCode: 409 }
    );
  }

  // Validate Phone Numbers
  const phoneCountry = detectPhoneValidationCountry(
    input.phone,
    (input as any).phone_country_code || (input as any).country_code
  );
  const phoneValidation = validatePhoneNumber(phoneCountry, input.phone, 'Phone number', true);
  if (!phoneValidation.isValid) {
    throw new Error(phoneValidation.error || 'Please enter a valid phone number.');
  }
  const normalizedPhone = phoneValidation.normalized || input.phone.trim();

  let normalizedAltPhone: string | undefined = undefined;
  if (input.alternate_phone && input.alternate_phone.trim()) {
    const explicitAltCountry =
      input.alternate_phone_country_code || (input as any).alt_phone_country_code;
    const altValidation = explicitAltCountry
      ? validatePhoneNumber(
          detectPhoneValidationCountry(input.alternate_phone, explicitAltCountry),
          input.alternate_phone,
          'Alternate mobile number',
          false
        )
      : validateAlternatePhoneNumber(input.alternate_phone, 'Alternate mobile number');
    if (!altValidation.isValid) {
      throw new Error(altValidation.error || 'Please enter a valid alternate mobile number.');
    }
    normalizedAltPhone = altValidation.normalized || input.alternate_phone.trim();
  }

  const normalizedTrainingMode = normalizeAdmissionTrainingMode(input.training_mode);

  // Validate Course
  store.reconcileAuthoritativeCourses();
  const course = store.courses.find((c) => c.id === input.course_id || matchesCourseId(c.id, input.course_id));
  if (!course) {
    throw new Error(`Invalid Course: Selected course "${input.course_id}" does not exist.`);
  }

  // Validate Base Course Fee & Manual Discount Policy (Max 20%, mandatory reason when non-zero, no role bypass)
  if (input.course_fee <= 0) {
    throw new Error('Course fee must be greater than zero.');
  }
  const discount = Number(input.discount) || 0;
  if (discount < 0) {
    throw new Error('Discount cannot be negative.');
  }
  if (discount > input.course_fee) {
    throw new Error(`Invalid discount: Discount (₹${discount}) cannot exceed the course fee (₹${input.course_fee}).`);
  }
  if (discount * 100 > input.course_fee * MAX_MANUAL_ADMISSION_DISCOUNT_PERCENT) {
    const maxManualDiscountAmount =
      Math.floor(input.course_fee * MAX_MANUAL_ADMISSION_DISCOUNT_PERCENT) / 100;
    throw new Error(
      `Invalid discount: Manual Course Fee discount cannot exceed ${MAX_MANUAL_ADMISSION_DISCOUNT_PERCENT}% (₹${maxManualDiscountAmount.toLocaleString('en-IN')}). No role-based override above ${MAX_MANUAL_ADMISSION_DISCOUNT_PERCENT}% is permitted.`
    );
  }
  const cleanDiscountReason = (input.discount_reason || '').trim();
  if (discount > 0 && !cleanDiscountReason) {
    throw new Error('Discount reason is mandatory whenever a non-zero Course Fee discount is entered.');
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
  let studentUniqueId: string;
  const fallbackUniqueId = () => {
    const admSeqMatch = admission_number.match(/-(\d+)$/);
    const year = new Date().getFullYear();
    let seq = admSeqMatch ? parseInt(admSeqMatch[1], 10) : getNextStudentSequence(year);
    const usedIds = new Set([
      ...(store.students || []).map((s) => s.student_unique_id).filter(Boolean),
      ...(store.admissions || []).map((a) => a.student_unique_id).filter(Boolean),
    ]);
    let candidate = generateStudentUniqueId(seq, year);
    while (usedIds.has(candidate)) {
      seq += 1;
      candidate = generateStudentUniqueId(seq, year);
    }
    return candidate;
  };
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createAdminClient();
      const currentYear = new Date().getFullYear();
      const rpcRes = await supabase.rpc('allocate_student_unique_id', {
        p_tenant: admissionTenant,
        p_year: currentYear,
      });
      if (rpcRes?.error) {
        if (transactional && !/Could not find the function/i.test(rpcRes.error.message || '')) {
          throw new Error(`Failed to allocate atomic student unique ID: ${rpcRes.error.message}`);
        }
        studentUniqueId = fallbackUniqueId();
      } else if (rpcRes?.data) {
        studentUniqueId = rpcRes.data;
      } else {
        studentUniqueId = fallbackUniqueId();
      }
    } catch (uidAllocErr) {
      if (transactional) {
        throw uidAllocErr;
      }
      studentUniqueId = fallbackUniqueId();
    }
  } else {
    studentUniqueId = fallbackUniqueId();
  }

  const net_payable = Math.max(0, input.course_fee - discount);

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
    }
  }

  if (input.initial_payment_amount !== undefined && input.initial_payment_amount !== 0) {
    if (!Number.isFinite(input.initial_payment_amount) || input.initial_payment_amount <= 0) throw new Error('Amount to Collect must be greater than zero.');
    input = normalizePaymentFields({ ...input, payment_mode: input.payment_mode || 'UPI', payment_date: input.payment_date || actualPaymentDate() });
    validatePaymentEntry(input);
  }

  const normalizedBatchId = input.batch_id ? input.batch_id.replace(/^(btc|bch)-/, 'batch-') : undefined;
  const batch = input.batch_id
    ? store.batches.find((b) => b.id === input.batch_id || b.id === normalizedBatchId || b.batch_code === input.batch_id)
    : undefined;
  if (input.batch_id && !batch) {
    throw new Error(`Invalid Batch: Selected batch "${input.batch_id}" does not exist.`);
  }
  if (batch) {
    if (input.course_id && batch.course_id && batch.course_id !== input.course_id) {
      throw new Error(`Course-Batch Mismatch: Selected batch "${batch.batch_name}" belongs to course "${batch.course_id}", not "${input.course_id}".`);
    }
    const maxCapacity = batch.maximum_capacity ?? 25;
    if ((batch.current_enrolled || 0) >= maxCapacity) {
      throw new Error(`Batch capacity reached: Selected batch "${batch.batch_name}" is full (${batch.current_enrolled}/${maxCapacity} enrolled).`);
    }
    batch.current_enrolled = (batch.current_enrolled || 0) + 1;
    batch.updated_at = new Date().toISOString();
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

  const canonInstKey = (v?: string | null): string | null => {
    const raw = (v ?? '').trim();
    if (!raw) return null;
    const norm = normalizeRequestedInstituteId(raw);
    return (norm || raw).trim().toLowerCase();
  };
  const findConfiguredInstitute = (raw?: string | null) => {
    const key = canonInstKey(raw);
    if (!key) return undefined;
    return (store.institutes || []).find(
      (i) =>
        canonInstKey(i.id) === key ||
        canonInstKey(i.name) === key ||
        (i.code && canonInstKey(i.code) === key)
    );
  };

  const explicitInputInst = input.institute_id?.trim() || null;
  const leadInst = linkedLead?.institute_id?.trim() || null;
  const batchInst = (batch as { institute_id?: string | null } | undefined)?.institute_id?.trim() || null;

  if (explicitInputInst && leadInst && canonInstKey(explicitInputInst) !== canonInstKey(leadInst)) {
    throw new Error('Conflict: Selected institute does not match the linked CRM lead institute.');
  }
  if (batchInst && (explicitInputInst || leadInst)) {
    const primaryInst = explicitInputInst || leadInst;
    if (canonInstKey(primaryInst) !== canonInstKey(batchInst)) {
      throw new Error('Forbidden: Selected batch belongs to a different institute than the admission.');
    }
  }

  const actorAllowedInsts = getActorAllowedInstitutes(performingUser);
  const actorIsUnrestricted = isActorUnrestrictedInstitute(performingUser);
  const counsellorAllowedInsts = getActorAllowedInstitutes(counsellor);
  const counsellorIsUnrestricted = isActorUnrestrictedInstitute(counsellor);

  let resolvedInstituteId: string | null = explicitInputInst || leadInst || batchInst || null;

  if (!resolvedInstituteId) {
    if (isLiveSupabaseEnabled() && !actorIsUnrestricted && actorAllowedInsts.length === 0) {
      throw new Error('Forbidden: Your user account is not assigned to an authorized institute.');
    }
    if (!actorIsUnrestricted && actorAllowedInsts.length > 1) {
      throw new Error('Ambiguous institute: Multiple institutes are assigned to your account. Please select a specific institute.');
    }
    if (!counsellorIsUnrestricted && counsellorAllowedInsts.length > 1) {
      throw new Error('Ambiguous institute: Assigned counsellor belongs to multiple institutes. Please select a specific institute.');
    }

    const singleActorInst =
      !actorIsUnrestricted && actorAllowedInsts.length === 1
        ? actorAllowedInsts[0]
        : performingUser.institute_id?.trim() || null;
    const singleCounsellorInst =
      counsellorAllowedInsts.length === 1
        ? counsellorAllowedInsts[0]
        : counsellor.institute_id?.trim() || null;

    if (
      singleActorInst &&
      singleCounsellorInst &&
      !actorIsUnrestricted &&
      !counsellorIsUnrestricted &&
      canonInstKey(singleActorInst) !== canonInstKey(singleCounsellorInst)
    ) {
      throw new Error('Forbidden: Assigned counsellor belongs to a different institute than your account.');
    }

    resolvedInstituteId = singleCounsellorInst || singleActorInst || null;
  }

  const resolvedInstituteObj = resolvedInstituteId ? findConfiguredInstitute(resolvedInstituteId) : undefined;
  if (resolvedInstituteObj) {
    if ((resolvedInstituteObj as any).tenant_id && (resolvedInstituteObj as any).tenant_id !== admissionTenant) {
      throw new Error('Forbidden: Selected institute does not belong to the authorized tenant.');
    }
    if (resolvedInstituteObj.is_active === false) {
      throw new Error(`Invalid institute: Selected institute "${resolvedInstituteObj.name}" is inactive.`);
    }
    resolvedInstituteId = resolvedInstituteObj.id;
  }

  if (!actorIsUnrestricted && (isLiveSupabaseEnabled() || actorAllowedInsts.length > 0) && resolvedInstituteId) {
    const actorAuthorized = actorAllowedInsts.some(
      (id) => canonInstKey(id) === canonInstKey(resolvedInstituteId)
    );
    if (!actorAuthorized) {
      throw new Error('Forbidden: You are not authorized to register admissions for the specified institute.');
    }
  }

  if (resolvedInstituteId && !counsellorIsUnrestricted && counsellorAllowedInsts.length > 0) {
    const counsellorAuthorized = counsellorAllowedInsts.some(
      (id) => canonInstKey(id) === canonInstKey(resolvedInstituteId)
    );
    if (!counsellorAuthorized) {
      throw new Error('Forbidden: Assigned counsellor is not authorized for the selected institute.');
    }
  }

  if (
    input.initial_payment_amount &&
    input.initial_payment_amount > 0 &&
    (input.payment_mode || 'UPI') !== 'Cash'
  ) {
    if (typeof input.our_bank_profile_id === 'string') {
      const validatedBank = resolveValidatedReceivingBankAccount({
        paymentMode: input.payment_mode || 'UPI',
        our_bank_profile_id: input.our_bank_profile_id,
        our_bank_name: input.our_bank_name,
        our_bank_account_name: input.our_bank_account_name,
        our_bank_account_id: input.our_bank_account_id,
        our_upi_details: input.our_upi_details,
        studentInstituteId: resolvedInstituteId,
        tenantId: admissionTenant,
        actorAllowedInstitutes: actorIsUnrestricted ? null : actorAllowedInsts,
        requireSelection: true,
      });
      if (validatedBank) {
        input = { ...input, ...validatedBank };
      }
    } else if (input.our_bank_account_id || input.our_bank_name) {
      const matchedSettingsAccount = findOriginalReceivingAccount({
        our_bank_account_id: input.our_bank_account_id,
        our_bank_name: input.our_bank_name,
        our_bank_account_name: input.our_bank_account_name,
      });
      if (matchedSettingsAccount) {
        if (matchedSettingsAccount.tenant_id && matchedSettingsAccount.tenant_id !== admissionTenant) {
          throw new Error('Forbidden: Cross-tenant receiving bank account is not permitted.');
        }
        if (
          resolvedInstituteId &&
          !isBankAccountAuthorizedForInstitute(matchedSettingsAccount, resolvedInstituteId)
        ) {
          throw new Error(
            "Forbidden: Selected receiving bank account is not authorized for the student's institute."
          );
        }
      }
    }
  }

  const resolvedInstituteName =
    input.institute_name ||
    linkedLead?.institute_name ||
    resolvedInstituteObj?.name ||
    (batch as { institute_name?: string | null } | undefined)?.institute_name ||
    (counsellor as { institute_name?: string | null } | undefined)?.institute_name ||
    (performingUser as { institute_name?: string | null } | undefined)?.institute_name ||
    null;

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
    training_category: input.training_category || 'Normal Training',
    batch_id: input.batch_id,
    batch_name: batch?.batch_name,
    trainer_id: trainer?.id,
    trainer_name: trainer?.full_name,
    admission_date: input.admission_date,
    fee_due_date: input.fee_due_date ? input.fee_due_date.trim() : undefined,
    course_fee: input.course_fee,
    discount: input.discount || 0,
    discount_reason: discount > 0 ? cleanDiscountReason : undefined,
    net_payable,
    payment_plan: input.payment_plan || 'Full Payment',
    counsellor_id: counsellor?.id,
    counsellor_name: counsellor?.full_name || input.counsellor_name,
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

  // 3. Automatically Create Student Record with RFC-4122 UUID & non-colliding sequence code
  const newStudentId = crypto.randomUUID();
  const existingCodes = new Set((store.students || []).map((s) => s.student_code).filter(Boolean));
  const admSeqMatch = admission_number.match(/-(\d+)$/);
  let codeCounter = admSeqMatch ? parseInt(admSeqMatch[1], 10) : (store.students.length + 1);
  const coursePrefix = course?.course_code?.slice(4, 8) || 'GEN';
  let studentCode = `STU-${coursePrefix}-${String(codeCounter).padStart(3, '0')}`;
  while (existingCodes.has(studentCode)) {
    codeCounter += 1;
    studentCode = `STU-${coursePrefix}-${String(codeCounter).padStart(3, '0')}`;
  }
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
    address: `${input.address}, ${input.city}, ${stateVal}`,
    city: input.city,
    state: stateVal,
    state_code: stateCodeVal,
    gstin: input.gstin,
    course_id: input.course_id,
    course_name: course?.course_name,
    batch_id: input.batch_id,
    batch_name: batch?.batch_name,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    trainer_id: trainer?.id,
    trainer_name: trainer?.full_name,
    counsellor_id: counsellor?.id,
    lead_id: input.lead_id,
    joining_date: input.admission_date,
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
    status: 'Unpaid',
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
    batch_id: input.batch_id,
    batch_name: store.batches.find((b) => b.id === input.batch_id)?.batch_name,
    institute_id: resolvedInstituteId,
    institute_name: resolvedInstituteName,
    sap_module: course?.category || 'SAP',
    standard_fee: courseFee,
    proposed_fee: courseFee,
    discount_amount: discountAmount,
    discount_percentage: discountPct,
    discount_reason: discountAmount > 0 ? cleanDiscountReason : undefined,
    discount_approval_level: discountPct > 10 ? 'Management' : 'Accountant',
    tax_gst_amount: taxGstAmount,
    additional_charges: 0,
    final_payable: net_payable,
    paid_amount: 0,
    outstanding_amount: net_payable,
    payment_plan: input.payment_plan || 'Full Payment',
    number_of_installments: numInstallments,
    first_due_date: feeDueDate,
    counsellor_id: counsellor.id,
    counsellor_name: counsellor.full_name || 'Counsellor Staff',
    counsellor_notes: `Admission confirmed: ${newAdmission.admission_number}`,
    approval_status: 'Approved',
    submitted_by: counsellor.id,
    submitted_by_name: counsellor.full_name || 'Counsellor Staff',
    submitted_at: nowStr,
    approved_by: approverUser.id,
    approved_by_name: approverUser.full_name || 'Accounts Department',
    approved_at: nowStr,
    approved_fee: courseFee,
    approved_discount: discountAmount,
    approved_tax: taxGstAmount,
    approved_total: net_payable,
    approval_notes: 'Auto-approved on admission workflow with Accounts authorization',
    version: 1,
    is_payable: true,
    created_at: nowStr,
    updated_at: nowStr,
  };

  if (!store.studentFees) store.studentFees = [];
  store.studentFees.unshift(newStudentFee);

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
    initialPayment = feeWorkflowService.recordPayment({
      fee_id: newStudentFee.id, student_id: newStudent.id, enrollment_id: newAdmission.id,
      amount_paid: input.initial_payment_amount, payment_mode: input.payment_mode || 'UPI',
      payment_date: input.payment_date || actualPaymentDate(), transaction_reference: input.transaction_reference,
      payment_proof_url: input.payment_proof_url, notes: input.initial_payment_notes,
      our_bank_profile_id: input.our_bank_profile_id,
      our_bank_name: input.our_bank_name,
      our_bank_account_name: input.our_bank_account_name,
      our_bank_account_id: input.our_bank_account_id,
      our_upi_details: input.our_upi_details,
    }, performedByUserId, performingUser.role);
  }

  // 6. If converted from CRM lead, mark lead as converted (committed atomically in SQL commit_fee_workflow)
  let convertedLead: Lead | undefined;
  if (input.lead_id) {
    const lead = store.leads.find((l) => l.id === input.lead_id);
    if (lead) {
      lead.stage = 'Converted';
      lead.notes = `${lead.notes || ''}\nConverted to Admission: ${admission_number}`.trim();
      lead.updated_at = new Date().toISOString();
      convertedLead = lead;
    }
  }

  // Grant complimentary SAP ECC (3m, ₹0) and SAP S/4HANA (1m, ₹0) server entitlements idempotently
  if (newAdmission.status === 'Confirmed') {
    grantComplimentaryServerEntitlements(newAdmission, newStudent, performingUser.id);
  }

  // Persist state to disk when running outside paymentTransaction wrapper (offline/local test mode)
  if (!transactional && !isLiveSupabaseEnabled()) {
    if (!store.persistSync()) {
      throw new Error('Admission persistence failed: local storage write unsuccessful.');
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
