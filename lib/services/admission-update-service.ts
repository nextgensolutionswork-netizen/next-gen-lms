import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  assertAdmissionAccess,
  resolveAdmissionScope,
  resolveCounsellorTeamMembers,
} from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { canActorAccessInstitute } from '@/lib/auth/rbac';
import { recordAuditLog } from '@/lib/services/audit-service';
import { createInAppNotification } from '@/lib/services/ticketing-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import { idempotencyService } from '@/lib/services/idempotency-service';
import { getStandardFeeForCourseAndTraining, type TrainingCategory } from '@/lib/services/fee-config-service';
import { resolvePhoneWithCountry, validateAlternatePhoneNumber } from '@/lib/utils/phone-validation';
import { detectTrainingCategory } from '@/lib/utils/course-batch-display';
import type { Admission, Student, UserProfile } from '@/types';

export class AdmissionUpdateError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, message: string, code = 'ADMISSION_UPDATE_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const ADMISSION_UPDATE_ROLES = [
  'super_admin',
  'admin',
  'counsellor_lead',
  'counsellor',
] as const;

export interface AdmissionUpdatePayload {
  student_name?: string;
  country_code?: string;
  phone?: string;
  alternate_phone?: string | null;
  email?: string;
  dob?: string | null;
  gender?: 'Male' | 'Female' | 'Other' | null;
  education?: string | null;
  experience_years?: number | null;
  current_employment_status?: 'Employed' | 'Unemployed' | 'Student' | 'Career Gap' | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  photo_url?: string | null;
  course_id?: string;
  training_category?: TrainingCategory;
  training_mode?: 'Online' | 'Offline' | 'Classroom' | 'Hybrid';
  batch_id?: string | null;
  batch_name?: string | null;
  counsellor_id?: string | null;
  counsellor_name?: string | null;
  consultant_id?: string | null;
  consultant_name?: string | null;
  course_fee?: number;
  discount?: number;
  discount_reason?: string | null;
  fee_due_date?: string | null;
  conversion_note?: string | null;
  effective_date?: string | null;
  confirm_course_change?: boolean;
  idempotency_key?: string | null;
  expected_updated_at?: string | null;
}

export const CONFLICT_STALE_ADMISSION_MESSAGE =
  'This admission was updated by another user. Refresh the admission and review the latest details before saving again.';

function isSameTimestampMs(expectedRaw: string, currentRaw?: string | null): boolean {
  const expectedMs = Date.parse(expectedRaw);
  const currentMs = currentRaw ? Date.parse(currentRaw) : NaN;
  if (!Number.isFinite(expectedMs)) {
    throw new AdmissionUpdateError(400, 'Invalid expected_updated_at timestamp.', 'INVALID_EXPECTED_VERSION');
  }
  if (!Number.isFinite(currentMs)) return false;
  return Math.trunc(expectedMs) === Math.trunc(currentMs);
}

const DEFAULT_SALES_DISCOUNT_MAX_PERCENT = 10;
const INVALID_PAYMENT_STATUSES = new Set([
  'rejected',
  'reversed',
  'refunded',
  'cancelled',
  'failed',
  'pending',
  'pending verification',
]);

function isRecognizedVerifiedPayment(p: any): boolean {
  const status = String(p?.status || '').trim().toLowerCase();
  const verStatus = String(p?.verification_status || '').trim().toLowerCase();
  if (INVALID_PAYMENT_STATUSES.has(status) || INVALID_PAYMENT_STATUSES.has(verStatus)) {
    return false;
  }
  return verStatus === 'verified' || status === 'approved' || status === 'success';
}

const usedIdemKeysInMemory = new Set<string>();

export function resolveApplicableDiscountForCourse(course?: { discount?: number; offer_discount?: number } | null): number {
  const configured = Number((course as any)?.offer_discount ?? (course as any)?.default_discount ?? 0);
  return Number.isFinite(configured) && configured > 0 ? Number(configured.toFixed(2)) : 0;
}

export function clearCourseChangeIdempotencyCache(): void {
  for (const composite of usedIdemKeysInMemory) {
    const [tenant, actorId, ...rest] = composite.split(':');
    idempotencyService.fail(rest.join(':'), actorId, tenant, 'course_transition');
  }
  usedIdemKeysInMemory.clear();
}

function computeVerifiedPaidAmount(admissionId: string, student?: Student | null): number {
  const studentId = student?.id;
  const studentPayments = (store.studentPayments || []).filter(
    (p) =>
      ((studentId && p.student_id === studentId) || (p as any).admission_id === admissionId) &&
      isRecognizedVerifiedPayment(p)
  );
  if (studentPayments.length > 0) {
    return Number(
      studentPayments.reduce((sum, p) => sum + Number((p as any).amount ?? (p as any).paid_amount ?? 0), 0).toFixed(2)
    );
  }
  const legacyPayments = (store.payments || []).filter(
    (p) =>
      ((studentId && p.student_id === studentId) || (p as any).admission_id === admissionId) &&
      isRecognizedVerifiedPayment(p)
  );
  if (legacyPayments.length > 0) {
    return Number(legacyPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0).toFixed(2));
  }
  return Number(student?.paid_amount || 0);
}

async function resolveAdmissionAndStudent(
  admissionIdOrNumber: string,
  actor: UserProfile
): Promise<{
  admission: Admission;
  student: Student | null;
  consultantId: string | null;
  consultantName: string | null;
  verifiedPaidAmount: number;
}> {
  const cleanId = admissionIdOrNumber.trim();
  let admission = store.admissions.find(
    (a) =>
      a.id.toLowerCase() === cleanId.toLowerCase() ||
      a.admission_number.toLowerCase() === cleanId.toLowerCase() ||
      a.student_id?.toLowerCase() === cleanId.toLowerCase()
  );

  if (!admission && isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
    const { data } = isUuid
      ? await db
          .from('admissions')
          .select('*')
          .or(`id.eq.${cleanId},admission_number.ilike.${cleanId}`)
          .maybeSingle()
      : await db
          .from('admissions')
          .select('*')
          .ilike('admission_number', cleanId)
          .maybeSingle();
    if (data) {
      admission = data as unknown as Admission;
    } else if (isUuid) {
      const { data: stuRow } = await db
        .from('students')
        .select('admission_id')
        .eq('id', cleanId)
        .maybeSingle();
      if (stuRow?.admission_id) {
        const { data: admByStu } = await db
          .from('admissions')
          .select('*')
          .eq('id', stuRow.admission_id)
          .maybeSingle();
        if (admByStu) admission = admByStu as unknown as Admission;
      }
    }
  }

  if (!admission) {
    throw new AdmissionUpdateError(404, `Admission "${cleanId}" not found.`, 'ADMISSION_NOT_FOUND');
  }

  const teamMembers =
    actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
  const scope = await resolveAdmissionScope(actor, teamMembers);
  assertAdmissionAccess(scope, admission);

  let student =
    store.students.find(
      (s) => s.id === admission!.student_id || s.admission_id === admission!.id
    ) || null;

  if (!student && isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: stuRow } = await db
      .from('students')
      .select('*')
      .or(`admission_id.eq.${admission.id},admission_number.eq.${admission.admission_number}`)
      .maybeSingle();
    if (stuRow) student = stuRow as unknown as Student;
  }

  let consultantId: string | null = admission.consultant_id || student?.consultant_id || null;
  let consultantName: string | null = admission.consultant_name || student?.consultant_name || null;

  if (student) {
    const localDash = (store.studentDashboardProfiles || []).find((p) => p.student_id === student!.id);
    if (localDash?.consultant_id) {
      consultantId = localDash.consultant_id;
      consultantName = localDash.consultant_name || consultantName;
    }
    if (isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const { data: dbDash } = await db
          .from('student_dashboard_profiles')
          .select('consultant_id, consultant_name')
          .eq('student_id', student.id)
          .maybeSingle();
        if (dbDash?.consultant_id) {
          consultantId = dbDash.consultant_id;
          consultantName = dbDash.consultant_name || consultantName;
        }
      } catch {}
    }
  }

  let verifiedPaidAmount = computeVerifiedPaidAmount(admission.id, student);
  if (isLiveSupabaseEnabled() && student) {
    try {
      const db = createAdminClient();
      const { data: dbPays } = await db
        .from('student_payments')
        .select('paid_amount, verification_status, status')
        .eq('student_id', student.id);
      if (Array.isArray(dbPays) && dbPays.length > 0) {
        const verified = dbPays.filter((p: any) => isRecognizedVerifiedPayment(p));
        verifiedPaidAmount = Number(
          verified.reduce((sum: number, p: any) => sum + Number(p.paid_amount || 0), 0).toFixed(2)
        );
      } else {
        const { data: legacyDbPays } = await db
          .from('payments')
          .select('amount, verification_status, status')
          .eq('student_id', student.id);
        if (Array.isArray(legacyDbPays) && legacyDbPays.length > 0) {
          const verified = legacyDbPays.filter((p: any) => isRecognizedVerifiedPayment(p));
          verifiedPaidAmount = Number(
            verified.reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0).toFixed(2)
          );
        }
      }
    } catch {}
  }

  return {
    admission,
    student,
    consultantId,
    consultantName,
    verifiedPaidAmount,
  };
}

export async function getAdmissionEditBundle(
  admissionIdOrNumber: string,
  actor: UserProfile
) {
  const { admission, student, consultantId, consultantName, verifiedPaidAmount } =
    await resolveAdmissionAndStudent(admissionIdOrNumber, actor);

  const courseFee = Number(admission.course_fee || 0);
  const discount = Number(admission.discount || 0);
  const netPayable = Number(admission.net_payable ?? Math.max(0, courseFee - discount));
  const outstandingBalance = Math.max(0, Number((netPayable - verifiedPaidAmount).toFixed(2)));

  let conversionHistory = (store.auditLogs || [])
    .filter(
      (l) =>
        (l.record_id === admission.id || (student && l.record_id === student.id)) &&
        l.action === 'ADMISSION_UPDATED_OR_CONVERTED'
    )
    .slice(0, 10);

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data: logs } = await db
        .from('audit_logs')
        .select('*')
        .eq('record_id', admission.id)
        .eq('action', 'ADMISSION_UPDATED_OR_CONVERTED')
        .order('created_at', { ascending: false })
        .limit(10);
      if (Array.isArray(logs)) conversionHistory = logs as any[];
    } catch {}
  }

  return {
    admission,
    student,
    consultant_id: consultantId,
    consultant_name: consultantName,
    feeSummary: {
      courseFee,
      discount,
      netPayable,
      verifiedPaidAmount,
      outstandingBalance,
    },
    conversionHistory,
  };
}

export async function updateStudentAdmissionAndConvert(params: {
  admissionId: string;
  payload: AdmissionUpdatePayload;
  actor: UserProfile;
}) {
  const { actor, payload } = params;
  if (!ADMISSION_UPDATE_ROLES.includes(actor.role as any)) {
    throw new AdmissionUpdateError(
      403,
      'Forbidden: You are not authorized to update student admissions.',
      'FORBIDDEN_ADMISSION_UPDATE'
    );
  }

  const { admission, student, consultantId: prevConsultantId, consultantName: prevConsultantName, verifiedPaidAmount } =
    await resolveAdmissionAndStudent(params.admissionId, actor);

  const prevUpdatedMs = admission.updated_at ? Date.parse(admission.updated_at) : 0;
  const now = new Date(
    Math.max(Date.now(), (Number.isFinite(prevUpdatedMs) ? prevUpdatedMs : 0) + 1)
  ).toISOString();
  const activeTenant = tenantId(actor);
  const rawIdemKey =
    typeof payload.idempotency_key === 'string' && payload.idempotency_key.trim()
      ? payload.idempotency_key.trim()
      : null;

  if (rawIdemKey) {
    const idemHashPayload = {
      admission_id: admission.id,
      course_id: payload.course_id || admission.course_id,
      training_category: payload.training_category || admission.training_category,
      discount: payload.discount ?? null,
      consultant_id: payload.consultant_id ?? null,
    };
    const lock = await idempotencyService.acquireAsync(
      rawIdemKey,
      actor.id,
      activeTenant,
      idemHashPayload,
      'course_transition'
    );
    usedIdemKeysInMemory.add(`${activeTenant}:${actor.id}:${rawIdemKey}`);
    if (lock.isExisting && lock.result) {
      return lock.result;
    }
  }

  try {
  // Optimistic concurrency guard: reject stale version BEFORE mutating any state.
  // Placed after idempotency lookup so identical retries of a completed key still return their prior result.
  const expectedUpdatedAt =
    typeof payload.expected_updated_at === 'string' && payload.expected_updated_at.trim()
      ? payload.expected_updated_at.trim()
      : null;
  if (expectedUpdatedAt && !isSameTimestampMs(expectedUpdatedAt, admission.updated_at)) {
    throw new AdmissionUpdateError(
      409,
      CONFLICT_STALE_ADMISSION_MESSAGE,
      'ADMISSION_VERSION_CONFLICT'
    );
  }

  // Validate phone if changed
  let normalizedPhone = admission.phone;
  if (payload.phone !== undefined) {
    const phoneCheck = resolvePhoneWithCountry(payload.country_code, payload.phone, 'Phone number', true);
    if (!phoneCheck.isValid) {
      throw new AdmissionUpdateError(400, phoneCheck.error || 'Invalid phone number.', 'INVALID_PHONE');
    }
    normalizedPhone = phoneCheck.normalized || payload.phone.trim();
  }

  let normalizedAltPhone = admission.alternate_phone;
  if (payload.alternate_phone !== undefined) {
    if (payload.alternate_phone && payload.alternate_phone.trim()) {
      const altCheck = validateAlternatePhoneNumber(payload.alternate_phone, 'Alternate mobile number');
      if (!altCheck.isValid) {
        throw new AdmissionUpdateError(400, altCheck.error || 'Invalid alternate mobile number.', 'INVALID_ALT_PHONE');
      }
      normalizedAltPhone = altCheck.normalized || payload.alternate_phone.trim();
    } else {
      normalizedAltPhone = undefined;
    }
  }

  const previousTrainingType: TrainingCategory =
    (admission.training_category as TrainingCategory) ||
    detectTrainingCategory(admission.course_name) ||
    'Normal Training';
  const newTrainingType: TrainingCategory = payload.training_category || previousTrainingType;
  const isConversion = newTrainingType !== previousTrainingType;

  // Resolve target course
  const nextCourseId = payload.course_id || admission.course_id;
  let targetCourse = (store.courses || []).find((c) => c.id === nextCourseId);
  if (!targetCourse && isLiveSupabaseEnabled() && nextCourseId) {
    const db = createAdminClient();
    const { data: crs } = await db.from('courses').select('id, course_name, price, status, category').eq('id', nextCourseId).maybeSingle();
    if (crs) targetCourse = crs as any;
  }

  const nextCourseName = targetCourse?.course_name || admission.course_name;
  const isCourseChange = Boolean(nextCourseId && admission.course_id && nextCourseId !== admission.course_id);
  const isCourseOrTrainingChange = isConversion || isCourseChange;

  if (isCourseOrTrainingChange && student && payload.confirm_course_change === false) {
    throw new AdmissionUpdateError(
      400,
      'Explicit confirmation is required before changing an enrolled student’s course or training type.',
      'CONFIRMATION_REQUIRED'
    );
  }

  const effectiveDate =
    typeof payload.effective_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.effective_date.trim())
      ? payload.effective_date.trim()
      : now.slice(0, 10);

  // Fee & Discount calculation
  const previousTrainingFee = Number(admission.course_fee || 0);
  const previousDiscount = Number(admission.discount || 0);
  const previousNetFee = Number(admission.net_payable ?? Math.max(0, previousTrainingFee - previousDiscount));

  const standardFee = targetCourse
    ? getStandardFeeForCourseAndTraining({
        courseId: nextCourseId,
        trainingCategory: newTrainingType,
        trainingMode: payload.training_mode || admission.training_mode || 'Online',
        selectedCourse: targetCourse,
        baselineFee: targetCourse.price ?? (targetCourse as any).fee,
        enrollmentDate: effectiveDate,
      }).standard_fee
    : previousTrainingFee;

  const isAdminRole = actor.role === 'super_admin' || actor.role === 'admin';
  const clientFeeOverride =
    isAdminRole &&
    payload.course_fee !== undefined &&
    Number.isFinite(Number(payload.course_fee)) &&
    Number(payload.course_fee) > 0
      ? Number(payload.course_fee)
      : undefined;

  // Non-admin (Sales) callers can NEVER override course_fee on course/training change.
  const newTrainingFee =
    clientFeeOverride !== undefined
      ? clientFeeOverride
      : isCourseOrTrainingChange
        ? standardFee
        : previousTrainingFee;

  // Never blindly transfer the previous course's discount on a course/training change.
  const applicableNewDiscount = isCourseOrTrainingChange
    ? resolveApplicableDiscountForCourse(targetCourse as any)
    : previousDiscount;

  const newDiscount =
    payload.discount !== undefined && Number.isFinite(Number(payload.discount))
      ? Number(payload.discount)
      : applicableNewDiscount;

  if (newDiscount < 0 || newDiscount > newTrainingFee) {
    throw new AdmissionUpdateError(
      400,
      `Discount (${newDiscount}) must be between 0 and the training fee (${newTrainingFee}).`,
      'INVALID_DISCOUNT'
    );
  }

  const isManualDiscountOverride = isCourseOrTrainingChange
    ? newDiscount !== applicableNewDiscount
    : newDiscount !== previousDiscount;
  const discountPercent = newTrainingFee > 0 ? Number(((newDiscount / newTrainingFee) * 100).toFixed(2)) : 0;
  const isSalesRole = actor.role === 'counsellor' || actor.role === 'counsellor_lead';
  const salesMaxDiscountPercent =
    store.financeSettings?.medium_discount_max_percent ?? DEFAULT_SALES_DISCOUNT_MAX_PERCENT;

  if (isManualDiscountOverride && isSalesRole) {
    if (newDiscount > 0 && !(payload.discount_reason || '').trim()) {
      throw new AdmissionUpdateError(
        400,
        'A discount reason is required when applying a manual discount override.',
        'DISCOUNT_REASON_REQUIRED'
      );
    }
    if (discountPercent > salesMaxDiscountPercent) {
      throw new AdmissionUpdateError(
        403,
        `Discount of ${discountPercent}% exceeds Sales authorization limit (${salesMaxDiscountPercent}%). Admin or Super Admin approval is required.`,
        'DISCOUNT_OVERRIDE_REQUIRES_ADMIN'
      );
    }
  }

  const newNetFee = Number((newTrainingFee - newDiscount).toFixed(2));
  const signedBalance = Number((newNetFee - verifiedPaidAmount).toFixed(2));
  const overpaymentAmount = signedBalance < 0 ? Number(Math.abs(signedBalance).toFixed(2)) : 0;
  const balanceStatus: 'due' | 'overpayment' | 'settled' =
    signedBalance < 0 ? 'overpayment' : signedBalance > 0 ? 'due' : 'settled';

  if (overpaymentAmount > 0 && actor.role !== 'super_admin' && actor.role !== 'admin') {
    throw new AdmissionUpdateError(
      403,
      `New Net Fee (₹${newNetFee}) is below verified payments already received (₹${verifiedPaidAmount}). Overpayment credit of ₹${overpaymentAmount} requires Admin or Super Admin authorization.`,
      'OVERPAYMENT_REQUIRES_FINANCE_AUTH'
    );
  }

  const revisedOutstanding = Math.max(0, signedBalance);

  // Consultant validation (active, same tenant, eligible institute)
  let nextConsultantId: string | null =
    payload.consultant_id !== undefined ? payload.consultant_id || null : prevConsultantId;
  let nextConsultantName: string | null =
    payload.consultant_name !== undefined ? payload.consultant_name || null : prevConsultantName;

  if (newTrainingType === 'Personal Training' && !nextConsultantId) {
    throw new AdmissionUpdateError(
      400,
      'Assign Consultant is required when converting to or updating Personal Training.',
      'CONSULTANT_REQUIRED'
    );
  }

  if (nextConsultantId) {
    let matchedConsultant: UserProfile | undefined = (store.users || []).find(
      (u) => u.id === nextConsultantId
    );
    if (!matchedConsultant && isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data: cRow } = await db
        .from('profiles')
        .select('id, full_name, role, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access')
        .eq('id', nextConsultantId)
        .maybeSingle();
      if (cRow) matchedConsultant = cRow as unknown as UserProfile;
    }
    if (matchedConsultant) {
      if (matchedConsultant.is_active === false) {
        throw new AdmissionUpdateError(400, 'Selected consultant is inactive.', 'CONSULTANT_INACTIVE');
      }
      if (
        actor.role !== 'super_admin' &&
        matchedConsultant.tenant_id &&
        matchedConsultant.tenant_id !== activeTenant
      ) {
        throw new AdmissionUpdateError(
          403,
          'Forbidden: Selected consultant belongs to another tenant.',
          'CONSULTANT_TENANT_MISMATCH'
        );
      }
      if (
        admission.institute_id &&
        !canActorAccessInstitute(matchedConsultant, admission.institute_id)
      ) {
        throw new AdmissionUpdateError(
          403,
          'Forbidden: Selected consultant is not authorized for this student’s institute.',
          'CONSULTANT_INSTITUTE_MISMATCH'
        );
      }
      nextConsultantName = matchedConsultant.full_name || nextConsultantName;
    }
  }

  const oldSnapshot = {
    student_name: admission.student_name,
    phone: admission.phone,
    email: admission.email,
    course_id: admission.course_id,
    course_name: admission.course_name,
    training_category: previousTrainingType,
    training_mode: admission.training_mode,
    course_fee: previousTrainingFee,
    discount: previousDiscount,
    net_payable: previousNetFee,
    consultant_id: prevConsultantId,
    consultant_name: prevConsultantName,
  };

  // Update admission in store
  const updatedAdmission: Admission = {
    ...admission,
    student_name: payload.student_name?.trim() || admission.student_name,
    phone: normalizedPhone,
    alternate_phone: normalizedAltPhone,
    email: payload.email?.trim() || admission.email,
    dob: payload.dob !== undefined ? payload.dob || admission.dob : admission.dob,
    gender: payload.gender !== undefined ? payload.gender || admission.gender : admission.gender,
    education: payload.education !== undefined ? payload.education || admission.education : admission.education,
    experience_years:
      payload.experience_years !== undefined
        ? payload.experience_years ?? admission.experience_years
        : admission.experience_years,
    current_employment_status:
      payload.current_employment_status !== undefined
        ? payload.current_employment_status || admission.current_employment_status
        : admission.current_employment_status,
    address: payload.address !== undefined ? payload.address || admission.address : admission.address,
    city: payload.city !== undefined ? payload.city || admission.city : admission.city,
    state: payload.state !== undefined ? payload.state || undefined : admission.state,
    course_id: nextCourseId,
    course_name: nextCourseName,
    training_category: newTrainingType,
    training_mode: payload.training_mode || admission.training_mode,
    batch_id: payload.batch_id !== undefined ? payload.batch_id || undefined : admission.batch_id,
    batch_name: payload.batch_name !== undefined ? payload.batch_name || undefined : admission.batch_name,
    counsellor_id:
      payload.counsellor_id !== undefined ? payload.counsellor_id || undefined : admission.counsellor_id,
    counsellor_name:
      payload.counsellor_name !== undefined ? payload.counsellor_name || undefined : admission.counsellor_name,
    consultant_id: nextConsultantId || undefined,
    consultant_name: nextConsultantName || undefined,
    course_fee: newTrainingFee,
    discount: newDiscount,
    net_payable: newNetFee,
    fee_due_date:
      payload.fee_due_date !== undefined ? payload.fee_due_date || undefined : admission.fee_due_date,
    updated_at: now,
  };

  const admIdx = store.admissions.findIndex((a) => a.id === admission.id);
  if (admIdx !== -1) {
    store.admissions[admIdx] = updatedAdmission;
  }

  if (student) {
    const stuIdx = store.students.findIndex((s) => s.id === student.id);
    const updatedStudent: Student = {
      ...student,
      full_name: updatedAdmission.student_name,
      phone: updatedAdmission.phone,
      alternate_phone: updatedAdmission.alternate_phone,
      email: updatedAdmission.email,
      address: updatedAdmission.address,
      city: updatedAdmission.city,
      state: updatedAdmission.state,
      course_id: updatedAdmission.course_id,
      course_name: updatedAdmission.course_name,
      training_category: updatedAdmission.training_category,
      training_mode: updatedAdmission.training_mode,
      batch_id: updatedAdmission.batch_id,
      batch_name: updatedAdmission.batch_name,
      consultant_id: nextConsultantId,
      consultant_name: nextConsultantName,
      total_fee: newNetFee,
      discount: newDiscount,
      outstanding_amount: revisedOutstanding,
      updated_at: now,
    };
    if (stuIdx !== -1) {
      store.students[stuIdx] = updatedStudent;
    }

    const dashIdx = (store.studentDashboardProfiles || []).findIndex(
      (p) => p.student_id === student.id
    );
    if (dashIdx !== -1) {
      store.studentDashboardProfiles[dashIdx] = {
        ...store.studentDashboardProfiles[dashIdx],
        aadhar_full_name: updatedAdmission.student_name,
        mobile_number: updatedAdmission.phone,
        email: updatedAdmission.email,
        consultant_id: nextConsultantId,
        consultant_name: nextConsultantName,
        updated_at: now,
      };
    }

    const faIdx = store.feeAccounts.findIndex(
      (fa) => fa.admission_id === admission.id || fa.student_id === student.id
    );
    if (faIdx !== -1) {
      store.feeAccounts[faIdx] = {
        ...store.feeAccounts[faIdx],
        original_fee: newTrainingFee,
        discount: newDiscount,
        net_payable: newNetFee,
        outstanding_amount: revisedOutstanding,
        updated_at: now,
      };
    }

    const sfIdx = store.studentFees.findIndex((sf) => sf.student_id === student.id);
    if (sfIdx !== -1) {
      store.studentFees[sfIdx] = {
        ...store.studentFees[sfIdx],
        standard_fee: newTrainingFee,
        proposed_fee: newTrainingFee,
        discount_amount: newDiscount,
        final_payable: newNetFee,
        outstanding_amount: revisedOutstanding,
        updated_at: now,
      };
    }
  }

  store.persist();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    if (isCourseOrTrainingChange) {
      // Fail-closed atomic PostgreSQL RPC — NEVER silently fall back to sequential writes.
      const rpcHash = JSON.stringify({
        admission_id: admission.id,
        course_id: nextCourseId,
        training_category: newTrainingType,
        discount: isManualDiscountOverride ? newDiscount : null,
        consultant_id: nextConsultantId,
      });
      const { data: rpcData, error: rpcErr } = await db.rpc('transition_admission_course_atomic', {
        p_actor_id: actor.id,
        p_admission_id: admission.id,
        p_new_course_id: nextCourseId,
        p_new_training_category: newTrainingType,
        p_new_training_mode: payload.training_mode || admission.training_mode || null,
        p_idempotency_key: rawIdemKey,
        p_manual_discount: isManualDiscountOverride ? newDiscount : null,
        p_discount_reason: payload.discount_reason || null,
        p_consultant_id: nextConsultantId,
        p_conversion_note: payload.conversion_note || null,
        p_effective_date: effectiveDate,
        p_payload_hash: rpcHash,
        p_new_batch_id: payload.batch_id || null,
        p_actor_override_reason: payload.discount_reason || null,
        p_sales_max_discount_percent: salesMaxDiscountPercent,
        p_expected_updated_at: expectedUpdatedAt,
      });
      if (rpcErr) {
        const code = String((rpcErr as any).code || '');
        const msg = String(rpcErr.message || '');
        const isVersionConflict =
          code === 'P0409' && /updated by another user|version conflict/i.test(msg);
        const statusCode =
          code === '42501'
            ? 403
            : code === '22023'
              ? 400
              : code === 'P0002'
                ? 404
                : code === 'P0409'
                  ? 409
                  : 500;
        throw new AdmissionUpdateError(
          statusCode,
          isVersionConflict ? CONFLICT_STALE_ADMISSION_MESSAGE : msg || 'Atomic course transition RPC failed.',
          isVersionConflict ? 'ADMISSION_VERSION_CONFLICT' : code || 'COURSE_TRANSITION_RPC_FAILED'
        );
      }
      if (rpcData && typeof rpcData === 'object') {
        const r = rpcData as Record<string, any>;
        updatedAdmission.course_fee = Number(r.new_standard_fee ?? updatedAdmission.course_fee);
        updatedAdmission.discount = Number(r.new_discount ?? updatedAdmission.discount);
        updatedAdmission.net_payable = Number(r.new_net_fee ?? updatedAdmission.net_payable);
        if (typeof r.updated_at === 'string' && r.updated_at) {
          updatedAdmission.updated_at = r.updated_at;
        }
      }
      emitSyncEvent('admissions', 'updated', { entity_id: admission.id, tenant_id: activeTenant, actor_id: actor.id });
      if (student) {
        emitSyncEvent('students', 'updated', { entity_id: student.id, tenant_id: activeTenant, actor_id: actor.id });
      }
      emitSyncEvent('finance', 'updated', { entity_id: admission.id, tenant_id: activeTenant, actor_id: actor.id });
      if (admission.lead_id) {
        emitSyncEvent('leads', 'updated', { entity_id: admission.lead_id, tenant_id: activeTenant, actor_id: actor.id });
      }
      return {
        admission: updatedAdmission,
        feeSummary: {
          previousTrainingFee,
          previousDiscount,
          previousNetFee,
          applicableNewDiscount,
          newTrainingFee: Number((rpcData as any)?.new_standard_fee ?? newTrainingFee),
          newDiscount: Number((rpcData as any)?.new_discount ?? newDiscount),
          newNetFee: Number((rpcData as any)?.new_net_fee ?? newNetFee),
          verifiedPaidAmount: Number((rpcData as any)?.verified_paid_amount ?? verifiedPaidAmount),
          signedBalance: Number((rpcData as any)?.signed_balance ?? signedBalance),
          balanceStatus: ((rpcData as any)?.balance_status || balanceStatus) as 'due' | 'overpayment' | 'settled',
          revisedOutstanding: Number((rpcData as any)?.revised_outstanding ?? revisedOutstanding),
          overpaymentAmount: Number((rpcData as any)?.overpayment_amount ?? overpaymentAmount),
          effectiveDate,
        },
        converted: Boolean((rpcData as any)?.converted ?? isConversion),
        courseChanged: Boolean((rpcData as any)?.course_changed ?? isCourseChange),
        previousTrainingType,
        newTrainingType,
      };
    }

    const { error: admErr } = await db
      .from('admissions')
      .update({
        student_name: updatedAdmission.student_name,
        phone: updatedAdmission.phone,
        alternate_phone: updatedAdmission.alternate_phone || null,
        email: updatedAdmission.email,
        dob: updatedAdmission.dob || null,
        gender: updatedAdmission.gender || null,
        education: updatedAdmission.education || null,
        experience_years: updatedAdmission.experience_years ?? null,
        current_employment_status: updatedAdmission.current_employment_status || null,
        address: updatedAdmission.address || null,
        city: updatedAdmission.city || null,
        state: updatedAdmission.state || null,
        course_id: updatedAdmission.course_id,
        training_category: updatedAdmission.training_category || null,
        training_mode: updatedAdmission.training_mode || null,
        batch_id: updatedAdmission.batch_id || null,
        counsellor_id: updatedAdmission.counsellor_id || null,
        counsellor_name: updatedAdmission.counsellor_name || null,
        course_fee: newTrainingFee,
        discount: newDiscount,
        discount_reason: payload.discount_reason !== undefined ? payload.discount_reason || null : admission.discount_reason || null,
        net_payable: newNetFee,
        updated_at: now,
      })
      .eq('id', admission.id);

    if (admErr) {
      throw new AdmissionUpdateError(500, admErr.message || 'Failed to update admission in database.');
    }

    const rollbackAdmission = async () => {
      await db
        .from('admissions')
        .update({
          course_id: admission.course_id,
          training_category: admission.training_category || null,
          training_mode: admission.training_mode || null,
          batch_id: admission.batch_id || null,
          course_fee: previousTrainingFee,
          discount: previousDiscount,
          discount_reason: admission.discount_reason || null,
          net_payable: previousNetFee,
          updated_at: admission.updated_at,
        })
        .eq('id', admission.id);
    };

    if (student) {
      const { error: stuErr } = await db
        .from('students')
        .update({
          full_name: updatedAdmission.student_name,
          phone: updatedAdmission.phone,
          alternate_phone: updatedAdmission.alternate_phone || null,
          email: updatedAdmission.email,
          address: updatedAdmission.address || null,
          state: updatedAdmission.state || null,
          course_id: updatedAdmission.course_id,
          batch_id: updatedAdmission.batch_id || null,
          total_fee: newNetFee,
          outstanding_amount: revisedOutstanding,
          updated_at: now,
        })
        .eq('id', student.id);

      if (stuErr) {
        await rollbackAdmission().catch(() => {});
        throw new AdmissionUpdateError(500, stuErr.message || 'Failed to synchronize enrolled student record.');
      }

      const rollbackStudent = async () => {
        await db
          .from('students')
          .update({
            course_id: student.course_id,
            batch_id: student.batch_id || null,
            total_fee: student.total_fee,
            outstanding_amount: student.outstanding_amount,
            updated_at: student.updated_at,
          })
          .eq('id', student.id);
      };

      const { error: dashErr } = await db
        .from('student_dashboard_profiles')
        .upsert(
          {
            student_id: student.id,
            tenant_id: activeTenant,
            aadhar_full_name: updatedAdmission.student_name,
            mobile_number: updatedAdmission.phone,
            email: updatedAdmission.email,
            consultant_id: nextConsultantId,
            consultant_name: nextConsultantName,
            updated_at: now,
          },
          { onConflict: 'student_id' }
        );

      if (dashErr) {
        await rollbackStudent().catch(() => {});
        await rollbackAdmission().catch(() => {});
        throw new AdmissionUpdateError(500, dashErr.message || 'Failed to update student consultant profile.');
      }

      const { error: faErr } = await db
        .from('student_fee_accounts')
        .update({
          original_fee: newTrainingFee,
          discount: newDiscount,
          net_payable: newNetFee,
          outstanding_balance: revisedOutstanding,
          updated_at: now,
        })
        .eq('admission_id', admission.id);

      if (faErr) {
        await db
          .from('student_dashboard_profiles')
          .update({
            consultant_id: prevConsultantId,
            consultant_name: prevConsultantName,
          })
          .eq('student_id', student.id);
        await rollbackStudent().catch(() => {});
        await rollbackAdmission().catch(() => {});
        throw new AdmissionUpdateError(500, faErr.message || 'Failed to update student fee account.');
      }
    }

    if (admission.lead_id) {
      await db
        .from('leads')
        .update({
          training_preference: updatedAdmission.training_mode || null,
          updated_at: now,
        })
        .eq('id', admission.lead_id);
    }
  }

  const newSnapshot = {
    student_name: updatedAdmission.student_name,
    phone: updatedAdmission.phone,
    email: updatedAdmission.email,
    course_id: updatedAdmission.course_id,
    course_name: updatedAdmission.course_name,
    training_category: newTrainingType,
    training_mode: updatedAdmission.training_mode,
    course_fee: newTrainingFee,
    discount: newDiscount,
    net_payable: newNetFee,
    verified_paid: verifiedPaidAmount,
    revised_outstanding: revisedOutstanding,
    overpayment_amount: overpaymentAmount,
    consultant_id: nextConsultantId,
    consultant_name: nextConsultantName,
    conversion_note: payload.conversion_note || undefined,
  };

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name || actor.email || 'Sales User',
    user_role: actor.role,
    action: 'ADMISSION_UPDATED_OR_CONVERTED',
    module: 'ADMISSIONS',
    record_id: admission.id,
    tenant_id: activeTenant,
    old_value: oldSnapshot,
    new_value: newSnapshot,
  });

  // Notify Onboarding Team when Training Type conversion occurs (never creates a Revoke/Rejoin case)
  if (isConversion) {
    let onboardingUsers: Array<{ id: string }> = (store.users || [])
      .filter((u) => u.role === 'onboarding_team' && u.is_active !== false)
      .map((u) => ({ id: u.id }));

    if (isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const { data: onbRows } = await db
          .from('profiles')
          .select('id')
          .eq('role', 'onboarding_team')
          .eq('is_active', true);
        if (Array.isArray(onbRows) && onbRows.length > 0) {
          onboardingUsers = onbRows.map((r: any) => ({ id: String(r.id) }));
        }
      } catch {}
    }

    const conversionDate = now.slice(0, 10);
    const convertedBy = actor.full_name || actor.email || 'Sales';
    const instituteLabel = updatedAdmission.institute_name || 'Next-Gen ERP';
    const notifTitle = `Training Conversion: ${updatedAdmission.student_name} (${updatedAdmission.admission_number})`;
    const notifMessage = [
      `Student: ${updatedAdmission.student_name} (${updatedAdmission.admission_number})`,
      `Course: ${updatedAdmission.course_name}`,
      `Institute: ${instituteLabel}`,
      `Conversion: ${previousTrainingType} -> ${newTrainingType}`,
      `Consultant: ${nextConsultantName || 'Not Assigned'}`,
      `Conversion Date: ${conversionDate}`,
      `Converted By: ${convertedBy}`,
    ].join(' | ');

    await Promise.all(
      onboardingUsers.map((u) =>
        createInAppNotification({
          userId: u.id,
          title: notifTitle,
          message: notifMessage,
          type: 'Info',
          link: `/onboarding?search=${encodeURIComponent(updatedAdmission.admission_number)}`,
        })
      )
    );
  }

  emitSyncEvent('admissions', 'updated', { entity_id: admission.id, tenant_id: activeTenant, actor_id: actor.id });
  if (student) {
    emitSyncEvent('students', 'updated', { entity_id: student.id, tenant_id: activeTenant, actor_id: actor.id });
  }
  emitSyncEvent('finance', 'updated', { entity_id: admission.id, tenant_id: activeTenant, actor_id: actor.id });
  if (admission.lead_id) {
    emitSyncEvent('leads', 'updated', { entity_id: admission.lead_id, tenant_id: activeTenant, actor_id: actor.id });
  }

  const responsePayload = {
    admission: updatedAdmission,
    feeSummary: {
      previousTrainingFee,
      previousDiscount,
      previousNetFee,
      applicableNewDiscount,
      newTrainingFee,
      newDiscount,
      newNetFee,
      verifiedPaidAmount,
      signedBalance,
      balanceStatus,
      revisedOutstanding,
      overpaymentAmount,
      effectiveDate,
    },
    converted: isConversion,
    courseChanged: isCourseChange,
    previousTrainingType,
    newTrainingType,
  };

  if (rawIdemKey) {
    await idempotencyService.completeAsync(rawIdemKey, actor.id, activeTenant, responsePayload, 'course_transition');
  }

  return responsePayload;
  } catch (err) {
    if (rawIdemKey) {
      await idempotencyService.failAsync(rawIdemKey, actor.id, activeTenant, 'course_transition');
    }
    throw err;
  }
}
