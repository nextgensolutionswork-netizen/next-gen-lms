import { store } from './data-store';
import { assertSameTenant, tenantId } from '@/lib/auth/tenant';
import { paymentNotification } from './payment-events';
import type { StudentPaymentRecord } from '@/types';
import {
  OnboardingCase,
  OnboardingFinancialClearance,
  OnboardingStatus,
  OnboardingChecklistKey,
  OnboardingChecklistItem,
  OnboardingDocument,
  OnboardingAuditEvent,
  OnboardingKpis,
  OnboardingStaffPerformance,
  LegacyBackfillResult,
  UserProfile,
  Admission,
  Student,
} from '@/types';
import { canAccessOnboardingCase, canAssignOnboardingStaff } from '@/lib/auth/rbac';
import {
  dispatchMultiChannelNotification,
  sendMultiChannelNotification,
  sendResendEmail,
  buildStudentWelcomeEmailHtml,
  buildStudentWelcomeEmailSubject,
  PRODUCTION_STUDENT_LOGIN_URL,
} from './notification-service';
import { resolveInstituteEmailBrand } from '@/lib/constants/branding';
import { onTransactionCommit } from './payment-workflow-transaction';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { emitSyncEvent } from './sync-events';
import { getCachedDashboardConsultants } from './student-dashboard-profile-cache';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function persistOnboardingCaseToSupabase(caseRecord: OnboardingCase): Promise<void> {
  if (!isLiveSupabaseEnabled() || !caseRecord?.id || !UUID_RE.test(caseRecord.id)) {
    return;
  }
  const db = createAdminClient();
  const payload = {
    id: caseRecord.id,
    case_number: caseRecord.case_number,
    admission_id: caseRecord.admission_id,
    admission_number: caseRecord.admission_number,
    student_id: caseRecord.student_id && UUID_RE.test(caseRecord.student_id) ? caseRecord.student_id : null,
    course_id: caseRecord.course_id && UUID_RE.test(caseRecord.course_id) ? caseRecord.course_id : null,
    course_name: caseRecord.course_name || 'SAP Course',
    batch_id: caseRecord.batch_id && UUID_RE.test(caseRecord.batch_id) ? caseRecord.batch_id : null,
    batch_name: caseRecord.batch_name || null,
    trainer_id: caseRecord.trainer_id && UUID_RE.test(caseRecord.trainer_id) ? caseRecord.trainer_id : null,
    trainer_name: caseRecord.trainer_name || null,
    assigned_staff_id:
      caseRecord.assigned_staff_id && UUID_RE.test(caseRecord.assigned_staff_id)
        ? caseRecord.assigned_staff_id
        : null,
    assigned_staff_name: caseRecord.assigned_staff_name || null,
    assigned_at: caseRecord.assigned_at || null,
    status: caseRecord.status,
    blocked_reason: caseRecord.blocked_reason || null,
    checklist: caseRecord.checklist || {},
    documents: caseRecord.documents || [],
    orientation_date: caseRecord.orientation_date ? String(caseRecord.orientation_date).slice(0, 10) : null,
    orientation_mode: caseRecord.orientation_mode || null,
    lms_account_created: Boolean(caseRecord.lms_account_created),
    lms_account_activated_at: caseRecord.lms_account_activated_at || null,
    portal_access_confirmed: Boolean(caseRecord.portal_access_confirmed),
    academic_handover_confirmed: Boolean(caseRecord.academic_handover_confirmed),
    completed_at: caseRecord.completed_at || null,
    completed_by: caseRecord.completed_by || null,
    notes: caseRecord.notes || null,
    due_date: caseRecord.due_date ? String(caseRecord.due_date).slice(0, 10) : null,
    created_at: caseRecord.created_at || new Date().toISOString(),
    updated_at: caseRecord.updated_at || new Date().toISOString(),
  };

  const { error } = await db.from('onboarding_cases').upsert(payload, { onConflict: 'id' });
  if (error) {
    throw new Error(`Failed to persist onboarding case: ${error.message}`);
  }
}

export interface OnboardingFilters {
  search?: string;
  status?: string;
  courseId?: string;
  staffId?: string;
}

export function getNextOnboardingCaseNumber(year = new Date().getFullYear()): string {
  const prefix = `ONB-${year}-`;
  let maxSeq = 0;
  for (const c of store.onboardingCases || []) {
    const num = c.case_number;
    if (num && num.startsWith(prefix)) {
      const val = parseInt(num.slice(prefix.length), 10);
      if (Number.isFinite(val) && val > maxSeq) maxSeq = val;
    }
  }
  const highestMap = (store as any).highestOnboardingCaseSequence;
  if (highestMap && typeof highestMap[year] === 'number') {
    maxSeq = Math.max(maxSeq, highestMap[year]);
  }
  const nextSeq = maxSeq + 1;
  if (!(store as any).highestOnboardingCaseSequence) {
    (store as any).highestOnboardingCaseSequence = {};
  }
  (store as any).highestOnboardingCaseSequence[year] = nextSeq;
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
}

export function isPersonalTrainingCourse(courseName?: string | null): boolean {
  return Boolean(courseName && courseName.trim().toUpperCase().includes('PERSONAL TRAINING'));
}

export function buildDefaultChecklist(): Record<OnboardingChecklistKey, OnboardingChecklistItem> {
  return {
    batch_allocation: {
      key: 'batch_allocation',
      title: 'Batch Assignment',
      description: 'Assign the student to the appropriate batch based on their preferred timing (9 AM, 10 AM, 11 AM, 12 PM, 2 PM, 3 PM or 4 PM).',
      completed: false,
      mandatory: true,
    },
    welcome_notification: {
      key: 'welcome_notification',
      title: 'Welcome Notification',
      description: 'Send the welcome notification and onboarding kit.',
      completed: false,
      mandatory: true,
    },
    lms_account_activation: {
      key: 'lms_account_activation',
      title: 'Drive / LMS Access',
      description: 'Provide the required Google Drive or LMS access.',
      completed: false,
      mandatory: true,
    },
    server_access: {
      key: 'server_access',
      title: 'Server Access',
      description: 'Activate the required SAP server access.',
      completed: false,
      mandatory: true,
    },
    class_consultant_assignment: {
      key: 'class_consultant_assignment',
      title: 'Class & Consultant Assignment',
      description: 'Assign the student to the appropriate class and consultant.',
      completed: false,
      mandatory: true,
    },
    whatsapp_community: {
      key: 'whatsapp_community',
      title: 'WhatsApp Community',
      description: 'Add the student to the relevant WhatsApp community.',
      completed: false,
      mandatory: true,
    },
    whatsapp_group: {
      key: 'whatsapp_group',
      title: 'WhatsApp Group',
      description: 'Add the student to the respective batch group for class updates and communication.',
      completed: false,
      mandatory: true,
    },
  };
}

export function normalizeOnboardingChecklist(
  existing?: Partial<Record<string, OnboardingChecklistItem>> | null
): Record<OnboardingChecklistKey, OnboardingChecklistItem> {
  const defaults = buildDefaultChecklist();
  const keys = Object.keys(defaults) as OnboardingChecklistKey[];
  for (const key of keys) {
    const prev = existing?.[key];
    if (prev) {
      defaults[key] = {
        ...defaults[key],
        completed: Boolean(prev.completed),
        completed_at: prev.completed_at,
        completed_by: prev.completed_by,
        completed_by_name: prev.completed_by_name,
        notes: prev.notes,
      };
    }
  }
  return defaults;
}

function recordAuditEvent(
  caseId: string,
  action: string,
  actor: UserProfile,
  details: string
): void {
  const event: OnboardingAuditEvent = {
    tenant_id: tenantId(actor),
    id: `onb-aud-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    case_id: caseId,
    timestamp: new Date().toISOString(),
    action,
    actor_id: actor.id,
    actor_name: actor.full_name,
    actor_role: actor.role,
    details,
  };
  store.onboardingAuditLogs.unshift(event);
  store.persist();
}

function buildOnboardingFinancialClearance(
  caseRecord: OnboardingCase,
  checklist: Record<string, OnboardingChecklistItem>,
  activeTenant: string
): OnboardingFinancialClearance {
  const fee = (store.studentFees || []).find(
    (f) =>
      tenantId(f) === activeTenant &&
      (f.enrollment_id === caseRecord.admission_id || f.student_id === caseRecord.student_id)
  );
  const feeAccount = (store.feeAccounts || []).find(
    (f) =>
      tenantId(f) === activeTenant &&
      (f.admission_id === caseRecord.admission_id || f.student_id === caseRecord.student_id)
  );
  const admission = (store.admissions || []).find(
    (a) =>
      tenantId(a) === activeTenant &&
      (a.id === caseRecord.admission_id || a.admission_number === caseRecord.admission_number)
  );

  const verifiedPaymentsTotal = (store.studentPayments || [])
    .filter(
      (p) =>
        tenantId(p) === activeTenant &&
        p.student_id === caseRecord.student_id &&
        p.verification_status === 'Verified' &&
        p.status !== 'Voided' &&
        (!p.enrollment_id || p.enrollment_id === caseRecord.admission_id)
    )
    .reduce((sum, p) => sum + (Number(p.amount_paid) || 0), 0);

  const legacyVerifiedPaymentsTotal = (store.payments || [])
    .filter(
      (p) =>
        tenantId(p) === activeTenant &&
        (p.student_id === caseRecord.student_id ||
          (Boolean(caseRecord.admission_number) && p.admission_number === caseRecord.admission_number)) &&
        p.status === 'Success' || String(p.status) === 'Verified'
    )
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  const netPayable = Number(
    fee?.final_payable ?? feeAccount?.net_payable ?? admission?.net_payable ?? 0
  );
  const paidAmount = Math.max(
    verifiedPaymentsTotal,
    legacyVerifiedPaymentsTotal,
    Number(feeAccount?.paid_amount ?? 0)
  );
  const outstandingAmount = Math.max(0, netPayable - paidAmount);

  const minThresholdPct = store.financeSettings?.minimum_down_payment_percent ?? 25;
  const minRequiredClearance = netPayable > 0 ? (netPayable * minThresholdPct) / 100 : 0;
  const isCleared =
    Boolean(caseRecord.checklist?.fee_clearance_verification?.completed) ||
    Boolean(checklist.fee_clearance_verification?.completed) ||
    (paidAmount > 0 && (paidAmount >= netPayable || paidAmount >= minRequiredClearance));

  return {
    net_payable: netPayable,
    paid_amount: paidAmount,
    outstanding_amount: outstandingAmount,
    is_cleared: isCleared,
  };
}

async function loadDashboardConsultantMap(
  studentIds: string[],
  activeTenant: string
): Promise<Map<string, { consultant_id: string | null; consultant_name: string | null }>> {
  const map = new Map<string, { consultant_id: string | null; consultant_name: string | null }>();
  const wanted = new Set(studentIds.filter(Boolean));
  if (wanted.size === 0) return map;

  for (const profile of store.studentDashboardProfiles || []) {
    if (profile?.student_id && wanted.has(profile.student_id) && (profile.consultant_id || profile.consultant_name)) {
      map.set(profile.student_id, {
        consultant_id: profile.consultant_id || null,
        consultant_name: profile.consultant_name || null,
      });
    }
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const ids = Array.from(wanted).sort();
      const rows = await getCachedDashboardConsultants(
        `${activeTenant}:${ids.join(',')}`,
        async () => {
          const { data, error } = await db
            .from('student_dashboard_profiles')
            .select('student_id, consultant_id, consultant_name')
            .in('student_id', ids);
          if (error) throw new Error(`Failed to load dashboard consultant assignments: ${error.message}`);
          return (data || []) as Array<{
            student_id: string;
            consultant_id: string | null;
            consultant_name: string | null;
          }>;
        }
      );

      for (const row of rows) {
        if (row?.student_id && (row.consultant_id || row.consultant_name)) {
          map.set(row.student_id, {
            consultant_id: row.consultant_id || null,
            consultant_name: row.consultant_name || null,
          });
        }
      }
    } catch {
      // Fallback safely to in-memory store profiles
    }
  }

  return map;
}

function resolveCaseConsultant(
  caseRecord: OnboardingCase,
  activeTenant: string,
  userNameById: Map<string, string>,
  dashboardConsultantByStudentId?: Map<string, { consultant_id: string | null; consultant_name: string | null }>
): { consultant_id: string | null; consultant_name: string | null; counsellor_name: string | null } {
  const student = (store.students || []).find(
    (s) =>
      tenantId(s) === activeTenant &&
      (s.id === caseRecord.student_id ||
        (Boolean(caseRecord.admission_id) && s.admission_id === caseRecord.admission_id))
  );
  const admission = (store.admissions || []).find(
    (a) =>
      tenantId(a) === activeTenant &&
      (a.id === caseRecord.admission_id ||
        (Boolean(caseRecord.admission_number) && a.admission_number === caseRecord.admission_number))
  );
  const dash = caseRecord.student_id
    ? dashboardConsultantByStudentId?.get(caseRecord.student_id)
    : undefined;

  const consultantId =
    caseRecord.consultant_id ?? dash?.consultant_id ?? student?.consultant_id ?? admission?.consultant_id ?? null;
  const consultantName =
    caseRecord.consultant_name ||
    dash?.consultant_name ||
    student?.consultant_name ||
    admission?.consultant_name ||
    (consultantId ? userNameById.get(consultantId) : undefined) ||
    null;

  const counsellorId = admission?.counsellor_id || student?.counsellor_id;
  const counsellorName =
    caseRecord.counsellor_name ||
    admission?.counsellor_name ||
    student?.counsellor_name ||
    (counsellorId ? userNameById.get(counsellorId) : undefined) ||
    null;

  return {
    consultant_id: consultantId,
    consultant_name: consultantName,
    counsellor_name: counsellorName,
  };
}

/**
 * Retrieves onboarding cases scoped by user permissions and filters.
 * Super Admin & Admin see all cases.
 * Onboarding Team members ONLY see cases assigned to them.
 */
export async function getOnboardingCases(
  user: UserProfile,
  filters?: OnboardingFilters
): Promise<OnboardingCase[]> {
  if (!user || !user.is_active) return [];

  let cases: OnboardingCase[] = [];

  if (user.role === 'super_admin' || user.role === 'admin' || user.role === 'onboarding_team') {
    const userTenant = tenantId(user);
    if (isLiveSupabaseEnabled()) {
      const tenantStudents = (store.students || []).filter((s) => tenantId(s) === userTenant);
      const tenantAdmissions = (store.admissions || []).filter((a) => tenantId(a) === userTenant);
      const validStudentIds = new Set(tenantStudents.map((s) => s.id));
      const validAdmissionIds = new Set(tenantAdmissions.map((a) => a.id));

      cases = store.onboardingCases.filter((c) => {
        if (tenantId(c) !== userTenant) return false;
        if (c.checklist_removed_for_revoke) return false;
        // Exclude orphaned onboarding cases whose student or admission was permanently deleted
        if (c.student_id && !validStudentIds.has(c.student_id)) return false;
        if (c.admission_id && !validAdmissionIds.has(c.admission_id)) return false;
        return Boolean(c.student_id || c.admission_id);
      });
    } else {
      cases = store.onboardingCases.filter(
        (c) => tenantId(c) === userTenant && !c.checklist_removed_for_revoke
      );
    }
  } else {
    // Default-deny for any other role
    return [];
  }

  const studentsById = new Map((store.students || []).map((s) => [s.id, s]));
  const admissionsById = new Map((store.admissions || []).map((a) => [a.id, a]));
  const hydrateCaseContact = (c: OnboardingCase): OnboardingCase => {
    const stu = c.student_id ? studentsById.get(c.student_id) : undefined;
    const adm = c.admission_id ? admissionsById.get(c.admission_id) : undefined;
    return {
      ...c,
      student_name: stu?.full_name || adm?.student_name || c.student_name || 'Student',
      student_email: stu?.email ?? adm?.email ?? c.student_email ?? '',
      student_phone: stu?.phone ?? adm?.phone ?? c.student_phone ?? '',
    };
  };
  cases = cases.map(hydrateCaseContact);

  if (filters?.search?.trim()) {
    const q = filters.search.toLowerCase().trim();
    cases = cases.filter(
      (c) =>
        c.student_name?.toLowerCase().includes(q) ||
        c.admission_number?.toLowerCase().includes(q) ||
        c.case_number?.toLowerCase().includes(q) ||
        c.student_email?.toLowerCase().includes(q) ||
        c.student_phone?.includes(q)
    );
  }

  if (filters?.status && filters.status !== 'All') {
    cases = cases.filter((c) => c.status === filters.status);
  }

  if (filters?.courseId && filters.courseId !== 'All') {
    cases = cases.filter((c) => c.course_id === filters.courseId);
  }

  if (filters?.staffId && filters.staffId !== 'All') {
    cases = cases.filter((c) => c.assigned_staff_id === filters.staffId);
  }

  const dedupedByKey = new Map<string, OnboardingCase>();
  for (const c of cases) {
    const key = c.admission_id || c.student_id || c.case_number || c.id;
    const prev = dedupedByKey.get(key);
    if (!prev) {
      dedupedByKey.set(key, c);
    } else {
      const prevTs = prev.updated_at ? new Date(prev.updated_at).getTime() : 0;
      const curTs = c.updated_at ? new Date(c.updated_at).getTime() : 0;
      if (curTs >= prevTs) {
        dedupedByKey.set(key, c);
      }
    }
  }

  const activeTenant = tenantId(user);
  const activeOnboardingStaff = store.users.filter(
    (u) => u.role === 'onboarding_team' && u.is_active !== false && tenantId(u) === activeTenant
  );
  const staffNameById = new Map<string, string>(
    store.users.filter((u) => u?.id && u?.full_name).map((u) => [u.id, u.full_name])
  );
  const defaultOnboardingStaff = activeOnboardingStaff[0];
  const dedupedCases = Array.from(dedupedByKey.values());
  const dashboardConsultantByStudentId = await loadDashboardConsultantMap(
    dedupedCases.map((c) => c.student_id).filter(Boolean),
    activeTenant
  );

  return dedupedCases
    .map((c) => {
      const resolvedStaffId = c.assigned_staff_id || defaultOnboardingStaff?.id;
      const resolvedStaffName =
        c.assigned_staff_name ||
        (resolvedStaffId ? staffNameById.get(resolvedStaffId) : undefined) ||
        defaultOnboardingStaff?.full_name;
      const checklist = normalizeOnboardingChecklist(c.checklist);
      const consultant = resolveCaseConsultant(
        c,
        activeTenant,
        staffNameById,
        dashboardConsultantByStudentId
      );
      return {
        ...c,
        assigned_staff_id: resolvedStaffId,
        assigned_staff_name: resolvedStaffName,
        consultant_id: consultant.consultant_id,
        consultant_name: consultant.consultant_name,
        counsellor_name: consultant.counsellor_name,
        checklist,
        financial_clearance: buildOnboardingFinancialClearance(c, checklist, activeTenant),
      };
    })
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

/**
 * Retrieves a single onboarding case by ID with assignment-level authorization.
 */
export async function getOnboardingCaseById(
  id: string,
  user: UserProfile
): Promise<OnboardingCase | undefined> {
  const caseRecord = store.onboardingCases.find((c) => c.id === id);
  if (!caseRecord) return undefined;

  if (!canAccessOnboardingCase(user, caseRecord)) {
    throw new Error('Access denied: You are not authorized to view this onboarding case.');
  }

  const activeTenant = tenantId(user);
  const userNameById = new Map<string, string>(
    store.users.filter((u) => u?.id && u?.full_name).map((u) => [u.id, u.full_name])
  );
  const dashboardConsultantByStudentId = await loadDashboardConsultantMap(
    caseRecord.student_id ? [caseRecord.student_id] : [],
    activeTenant
  );
  const consultant = resolveCaseConsultant(
    caseRecord,
    activeTenant,
    userNameById,
    dashboardConsultantByStudentId
  );
  const checklist = normalizeOnboardingChecklist(caseRecord.checklist);
  const stu = caseRecord.student_id
    ? (store.students || []).find((s) => s.id === caseRecord.student_id)
    : undefined;
  const adm = caseRecord.admission_id
    ? (store.admissions || []).find((a) => a.id === caseRecord.admission_id)
    : undefined;
  return {
    ...caseRecord,
    student_name: stu?.full_name || adm?.student_name || caseRecord.student_name || 'Student',
    student_email: stu?.email ?? adm?.email ?? caseRecord.student_email ?? '',
    student_phone: stu?.phone ?? adm?.phone ?? caseRecord.student_phone ?? '',
    consultant_id: consultant.consultant_id,
    consultant_name: consultant.consultant_name,
    counsellor_name: consultant.counsellor_name,
    checklist,
    financial_clearance: buildOnboardingFinancialClearance(caseRecord, checklist, activeTenant),
  };
}

/**
 * Computes dashboard KPIs scoped to the requesting user.
 */
export async function getOnboardingKpis(
  user: UserProfile,
  cases?: OnboardingCase[]
): Promise<OnboardingKpis> {
  const onboardingCases = cases || await getOnboardingCases(user);
  const now = new Date();

  return {
    total: onboardingCases.length,
    pending: onboardingCases.filter((c) => c.status === 'pending').length,
    inProgress: onboardingCases.filter((c) => c.status === 'in_progress').length,
    completed: onboardingCases.filter((c) => c.status === 'completed').length,
    blocked: onboardingCases.filter((c) => c.status === 'blocked').length,
    overdue: onboardingCases.filter(
      (c) => c.status !== 'completed' && c.due_date && new Date(c.due_date) < now
    ).length,
  };
}

/**
 * Initializes an onboarding case from an authorized admission.
 * IDEMPOTENT: Prevents duplicate onboarding cases for the same admission or student.
 * STRICT: Only Confirmed admissions are allowed to enter onboarding.
 */
export async function ensureOnboardingCaseForAdmission(
  admissionId: string,
  performedByUserId?: string
): Promise<OnboardingCase> {
  return initializeOnboardingCase(admissionId, performedByUserId);
}

function initializeOnboardingCase(
  admissionId: string,
  performedByUserId?: string
): OnboardingCase {
  // Check if case already exists for this admission
  const existing = store.onboardingCases.find((c) => c.admission_id === admissionId);
  if (existing) {
    const actor = store.users.find((u) => u.id === performedByUserId);
    if (actor) assertSameTenant(actor, existing);
    return existing;
  }

  const admission = store.admissions.find((a) => a.id === admissionId);
  if (!admission) {
    throw new Error(`Admission not found: ${admissionId}`);
  }
  const initiatingUser = store.users.find((u) => u.id === performedByUserId);
  if (initiatingUser) assertSameTenant(initiatingUser, admission);

  if (admission.status !== 'Confirmed') {
    throw new Error(
      `Cannot initialize onboarding: Admission status is '${admission.status}'. Only Confirmed admissions are eligible for onboarding.`
    );
  }

  const student = store.students.find(
    (s) => s.admission_id === admission.id || s.admission_number === admission.admission_number
  );
  if (!student) {
    throw new Error(`Student record not found for admission: ${admission.admission_number}`);
  }

  // Double-check no existing case for this student
  const existingStudentCase = store.onboardingCases.find((c) => c.student_id === student.id);
  if (existingStudentCase) {
    return existingStudentCase;
  }

  const actor =
    store.users.find((u) => u.id === performedByUserId) ||
    store.users.find((u) => u.role === 'admin') || {
      id: 'system',
      full_name: 'Admissions Automation',
      role: 'admin' as const,
      email: 'system@next-gen.com',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

  const caseNumber = getNextOnboardingCaseNumber();

  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + 7); // Default 7-day onboarding SLA

  const checklist = buildDefaultChecklist();

  const newCase: OnboardingCase = {
    tenant_id: tenantId(admission),
    id: `onb-${crypto.randomUUID()}`,
    case_number: caseNumber,
    admission_id: admission.id,
    admission_number: admission.admission_number,
    institute_id: admission.institute_id ?? student.institute_id ?? null,
    institute_name: admission.institute_name ?? student.institute_name ?? null,
    student_id: student.id,
    student_name: student.full_name,
    student_email: student.email,
    student_phone: student.phone,
    course_id: student.course_id,
    course_name: student.course_name || 'SAP Course',
    batch_id: student.batch_id,
    batch_name: student.batch_name,
    trainer_id: student.trainer_id,
    trainer_name: student.trainer_name,
    status: 'pending',
    checklist,
    documents: [],
    lms_account_created: false,
    portal_access_confirmed: false,
    academic_handover_confirmed: false,
    due_date: dueDate.toISOString().slice(0, 10),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  store.onboardingCases.unshift(newCase);
  store.persist();

  recordAuditEvent(
    newCase.id,
    'CASE_INITIALIZED',
    actor,
    `Onboarding case ${newCase.case_number} created from confirmed admission ${admission.admission_number}`
  );

  return newCase;
}

function resolveAndEnsureOnboardingCase(
  payment: StudentPaymentRecord,
  actor: UserProfile,
  assignmentAuditNote: string
): { caseRecord: OnboardingCase; student: (typeof store.students)[number]; staff: UserProfile[] } | undefined {
  const student = store.students.find((s) => s.id === payment.student_id && tenantId(s) === tenantId(actor));
  const admission = store.admissions.find(
    (a) =>
      (a.id === (payment.enrollment_id || student?.admission_id) ||
        (payment.enrollment_id && a.admission_number === payment.enrollment_id) ||
        (student?.admission_id && a.id === student.admission_id) ||
        (student?.admission_number && a.admission_number === student.admission_number) ||
        (payment.admission_number && a.admission_number === payment.admission_number) ||
        (student?.id && a.student_id === student.id)) &&
      tenantId(a) === tenantId(actor)
  );
  if (!student || !admission) return undefined;
  const existingCase = store.onboardingCases.find(
    (c) => c.admission_id === admission.id && tenantId(c) === tenantId(actor)
  );
  if (!existingCase && admission.status !== 'Confirmed') return undefined;

  const caseRecord = initializeOnboardingCase(admission.id, actor.id);
  assertSameTenant(actor, caseRecord);

  const staff = store.users.filter((u) => u.role === 'onboarding_team' && u.is_active && tenantId(u) === tenantId(actor));
  if (!caseRecord.assigned_staff_id && staff.length) {
    staff.sort((a, b) => store.onboardingCases.filter((c) => c.assigned_staff_id === a.id && c.status !== 'completed').length - store.onboardingCases.filter((c) => c.assigned_staff_id === b.id && c.status !== 'completed').length || a.id.localeCompare(b.id));
    caseRecord.assigned_staff_id = staff[0].id;
    caseRecord.assigned_staff_name = staff[0].full_name;
    caseRecord.assigned_at = new Date().toISOString();
    recordAuditEvent(caseRecord.id, 'STAFF_ASSIGNED', actor, `Automatically assigned to ${staff[0].full_name} ${assignmentAuditNote}.`);
  }

  return { caseRecord, student, staff };
}

/** Starts onboarding in parallel when a payment is submitted, keeping financial clearance pending Finance approval. */
export function forwardSubmittedPaymentToOnboarding(payment: StudentPaymentRecord, actor: UserProfile): OnboardingCase | undefined {
  const resolved = resolveAndEnsureOnboardingCase(payment, actor, 'upon payment submission for parallel onboarding');
  if (!resolved) return undefined;

  const { caseRecord, student, staff } = resolved;
  const item = caseRecord.checklist.fee_clearance_verification;
  if (item && !item.completed) {
    item.notes = `Payment of ₹${payment.amount_paid} (${payment.payment_mode}) submitted; pending Finance verification. Non-financial onboarding steps can proceed in parallel.`;
  }
  caseRecord.updated_at = new Date().toISOString();

  const recipients = staff.length ? staff : store.users.filter((u) => ['admin', 'super_admin'].includes(u.role) && u.is_active && tenantId(u) === tenantId(actor));
  recipients.forEach((u) => paymentNotification(
    u,
    'Student ready for parallel onboarding',
    `${student.full_name}: payment submitted (pending Finance verification). Onboarding can begin in parallel.${staff.length ? '' : ' Assign an onboarding staff member.'}`,
    '/onboarding',
    `onboarding-parallel:${caseRecord.id}`
  ));
  return caseRecord;
}

/** A cleared partial payment is sufficient to enter onboarding, never to activate LMS access. */
export function forwardApprovedPaymentToOnboarding(payment: StudentPaymentRecord, actor: UserProfile): OnboardingCase | undefined {
  if (payment.verification_status !== 'Verified') return;
  const resolved = resolveAndEnsureOnboardingCase(payment, actor, 'after Accounts approval');
  if (!resolved) return undefined;

  const { caseRecord, student, staff } = resolved;
  const admissionId = caseRecord.admission_id;
  // B03: Evaluate financial clearance against configured policy threshold
  const fee = (store.studentFees || []).find(
    (f) => (f.enrollment_id === admissionId || f.student_id === student.id) && tenantId(f) === tenantId(actor)
  );
  const finalPayable = fee ? fee.final_payable : (store.admissions.find((a) => a.id === admissionId)?.net_payable ?? 0);
  const totalVerifiedPaid = (store.studentPayments || [])
    .filter(
      (p) =>
        p.student_id === student.id &&
        tenantId(p) === tenantId(actor) &&
        p.verification_status === 'Verified' &&
        p.status !== 'Voided' &&
        (!p.enrollment_id || p.enrollment_id === admissionId)
    )
    .reduce((sum, p) => sum + p.amount_paid, 0);

  const minThresholdPct = store.financeSettings?.minimum_down_payment_percent ?? 25;
  const minRequiredClearance = finalPayable > 0 ? (finalPayable * minThresholdPct) / 100 : 0;
  const isFinanciallyCleared = finalPayable === 0 || totalVerifiedPaid >= finalPayable || totalVerifiedPaid >= minRequiredClearance;

  const item = caseRecord.checklist.fee_clearance_verification;
  if (item) {
    if (isFinanciallyCleared) {
      item.completed = true;
      item.completed_by = actor.id;
      item.completed_by_name = actor.full_name;
      item.completed_at = payment.verified_at || new Date().toISOString();
      item.notes = `Accounts approved payment ${payment.id}; receipt ${payment.receipt_number}. Verified paid (₹${totalVerifiedPaid}/${finalPayable}) satisfies financial clearance policy.`;
    } else {
      item.completed = false;
      item.notes = `Partial payment of ₹${payment.amount_paid} recorded (Total verified: ₹${totalVerifiedPaid}/${finalPayable}). Required clearance threshold is ₹${minRequiredClearance} (${minThresholdPct}%). Financial clearance pending.`;
    }
  }
  caseRecord.updated_at = new Date().toISOString();
  const recipients = staff.length ? staff : store.users.filter((u) => ['admin', 'super_admin'].includes(u.role) && u.is_active && tenantId(u) === tenantId(actor));
  recipients.forEach((u) => paymentNotification(u, 'Student ready for onboarding', `${student.full_name}: admission confirmed and payment approved.${staff.length ? '' : ' Assign an onboarding staff member.'}`, '/onboarding', `onboarding-ready:${caseRecord.id}`));
  return caseRecord;
}

/**
 * Assigns or reassigns an onboarding case to an onboarding specialist.
 * Restricted to Super Admin and Admin roles.
 */
export async function assignOnboardingStaff(
  caseId: string,
  staffId: string,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  if (!canAssignOnboardingStaff(performedBy)) {
    throw new Error('Unauthorized: Only administrators can assign onboarding staff.');
  }

  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  const staff = store.users.find((u) => u.id === staffId);
  if (!staff || !staff.is_active) {
    throw new Error('Assigned staff member not found or is inactive.');
  }
  assertSameTenant(performedBy, caseRecord);
  assertSameTenant(performedBy, staff);

  if (
    staff.role !== 'onboarding_team' &&
    staff.role !== 'admin' &&
    staff.role !== 'super_admin'
  ) {
    throw new Error('User does not have an onboarding or administrative role.');
  }

  const prevStaff = caseRecord.assigned_staff_name || 'Unassigned';
  caseRecord.assigned_staff_id = staff.id;
  caseRecord.assigned_staff_name = staff.full_name;
  caseRecord.assigned_at = new Date().toISOString();
  if (caseRecord.status === 'pending') {
    caseRecord.status = 'in_progress';
  }
  caseRecord.updated_at = new Date().toISOString();

  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'STAFF_ASSIGNED',
    performedBy,
    `Assigned staff changed from ${prevStaff} to ${staff.full_name}`
  );

  return caseRecord;
}

/**
 * Updates a checklist item with validation and audit logging.
 */
export async function updateChecklistItem(
  caseId: string,
  itemKey: OnboardingChecklistKey,
  completed: boolean,
  notes: string | undefined,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to update this onboarding case.');
  }

  if (caseRecord.status === 'completed') {
    throw new Error('Cannot update checklist: This onboarding case is already completed.');
  }

  caseRecord.checklist = normalizeOnboardingChecklist(caseRecord.checklist);
  const item = caseRecord.checklist[itemKey];
  if (!item) {
    throw new Error(`Invalid checklist item key: ${itemKey}`);
  }

  item.completed = completed;
  if (completed) {
    item.completed_at = new Date().toISOString();
    item.completed_by = performedBy.id;
    item.completed_by_name = performedBy.full_name;
  } else {
    item.completed_at = undefined;
    item.completed_by = undefined;
    item.completed_by_name = undefined;
  }
  if (notes !== undefined) {
    item.notes = notes;
  }

  if (caseRecord.status === 'pending' && completed) {
    caseRecord.status = 'in_progress';
  }
  caseRecord.updated_at = new Date().toISOString();

  store.persist();

  recordAuditEvent(
    caseRecord.id,
    completed ? 'CHECKLIST_ITEM_COMPLETED' : 'CHECKLIST_ITEM_REOPENED',
    performedBy,
    `Checklist "${item.title}" marked as ${completed ? 'Completed' : 'Incomplete'}${notes ? ` (Notes: ${notes})` : ''}`
  );

  // If welcome_notification was marked completed, automatically dispatch multi-channel notification
  if (itemKey === 'welcome_notification' && completed) {
    try {
      await dispatchStudentWelcomeNotification(caseId, performedBy);
    } catch (notifErr) {
      console.warn('[updateChecklistItem] Could not auto-dispatch welcome notification:', notifErr);
    }
  }

  emitSyncEvent('onboarding', 'updated', {
    entity_id: caseId,
    actor_id: performedBy.id,
    metadata: { itemKey, completed },
  });

  return caseRecord;
}

/**
 * Securely uploads a student document and updates the case record.
 */
export async function uploadStudentDocument(
  caseId: string,
  doc: {
    name: string;
    doc_type: OnboardingDocument['doc_type'];
    file_url: string;
  },
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to upload documents for this case.');
  }

  const newDoc: OnboardingDocument = {
    id: `doc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    name: doc.name,
    doc_type: doc.doc_type,
    status: 'pending',
    file_url: doc.file_url,
    uploaded_at: new Date().toISOString(),
  };

  caseRecord.documents.push(newDoc);
  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'DOCUMENT_UPLOADED',
    performedBy,
    `Uploaded document "${newDoc.name}" (${newDoc.doc_type})`
  );

  return caseRecord;
}

/**
 * Verifies or rejects a student document.
 */
export async function verifyStudentDocument(
  caseId: string,
  docId: string,
  status: 'verified' | 'rejected',
  rejectionReason: string | undefined,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to verify documents for this case.');
  }

  const doc = caseRecord.documents.find((d) => d.id === docId);
  if (!doc) {
    throw new Error(`Document not found: ${docId}`);
  }

  doc.status = status;
  if (status === 'verified') {
    doc.verified_at = new Date().toISOString();
    doc.verified_by = performedBy.full_name;
    doc.rejection_reason = undefined;
  } else {
    doc.verified_at = undefined;
    doc.verified_by = undefined;
    doc.rejection_reason = rejectionReason || 'Document did not meet verification criteria';
  }

  // If all documents are verified and at least 2 are present, auto-mark document_verification
  const allVerified =
    caseRecord.documents.length >= 2 &&
    caseRecord.documents.every((d) => d.status === 'verified');
  if (allVerified && caseRecord.checklist.document_verification) {
    caseRecord.checklist.document_verification.completed = true;
    caseRecord.checklist.document_verification.completed_at = new Date().toISOString();
    caseRecord.checklist.document_verification.completed_by = performedBy.id;
    caseRecord.checklist.document_verification.completed_by_name = performedBy.full_name;
  }

  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    status === 'verified' ? 'DOCUMENT_VERIFIED' : 'DOCUMENT_REJECTED',
    performedBy,
    `Document "${doc.name}" marked as ${status}${rejectionReason ? ` (Reason: ${rejectionReason})` : ''}`
  );

  return caseRecord;
}

/**
 * Provisions student LMS account access.
 * PRIVILEGED & AUDITED: Safe activation without exposing temporary passwords or service keys.
 * IDEMPOTENT: Safe against repeated activation calls.
 */
export async function provisionStudentLmsAccount(
  caseId: string,
  performedBy: UserProfile
): Promise<{ success: boolean; message: string; caseRecord: OnboardingCase }> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to provision LMS access for this case.');
  }

  assertSameTenant(performedBy, caseRecord);
  caseRecord.checklist = normalizeOnboardingChecklist(caseRecord.checklist);
  if (caseRecord.status === 'blocked') throw new Error('Cannot activate LMS access while onboarding is blocked.');

  // B05: If documents are uploaded, ensure they are verified
  if (caseRecord.documents && caseRecord.documents.length > 0 && !caseRecord.documents.some((d) => d.status === 'verified')) {
    throw new Error('Cannot activate LMS access: Uploaded student verification documents must be verified.');
  }

  // B03: Admission status check
  const admission = store.admissions.find((a) => a.id === caseRecord.admission_id && tenantId(a) === tenantId(performedBy));
  if (admission && admission.status !== 'Confirmed') throw new Error('Confirmed admission is required for LMS activation.');
  if (caseRecord.lms_account_created) return { success: true, message: 'LMS account is already activated.', caseRecord };

  // Find student user profile
  let studentUser = store.users.find(
    (u) =>
      tenantId(u) === tenantId(caseRecord) && u.role === 'student' &&
      (u.email.toLowerCase() === caseRecord.student_email.toLowerCase() || u.id === caseRecord.student_id)
  );

  if (studentUser) {
    studentUser.is_active = true;
    studentUser.role = 'student';
    studentUser.updated_at = new Date().toISOString();
  } else {
    // Create student user account
    studentUser = {
      tenant_id: tenantId(caseRecord),
      id: `usr-${caseRecord.student_id}`,
      email: caseRecord.student_email,
      full_name: caseRecord.student_name,
      role: 'student',
      phone: caseRecord.student_phone,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.users.push(studentUser);
  }

  // Validate registered student email before provisioning or sending credentials
  const normalizedStudentEmail = (caseRecord.student_email || '').trim().toLowerCase();
  if (!normalizedStudentEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedStudentEmail)) {
    return {
      success: false,
      message: 'Cannot activate LMS access: A valid student email address is required.',
      caseRecord,
    };
  }

  // B04: Live Supabase Auth User Provisioning
  // OBS-MST030-02: Shared default student passwords are completely retired; every newly
  // created account receives a unique CSPRNG password (never disclosed in emails/API/logs),
  // even if a legacy default-password environment variable is set.
  let isNewlyCreatedAuthAccount = false;
  const provisionedDefaultPassword: string | undefined = undefined;

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const { generateTemporaryPassword } = await import('@/lib/security/password');
      const adminClient = createAdminClient();
      const { data: userList } = await adminClient.auth.admin.listUsers();
      const existingAuth = userList?.users?.find(
        (u) => u.email?.toLowerCase() === normalizedStudentEmail
      );
      let authId = existingAuth?.id;
      if (!authId) {
        const uniquePassword = generateTemporaryPassword();
        const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
          email: normalizedStudentEmail,
          password: uniquePassword,
          email_confirm: true,
          user_metadata: {
            full_name: caseRecord.student_name,
            role: 'student',
            tenant_id: tenantId(caseRecord),
            must_change_password: true,
          },
        });
        if (createErr || !created?.user) {
          throw new Error(createErr?.message || 'Failed to create Supabase Auth student identity');
        }
        authId = created.user.id;
        isNewlyCreatedAuthAccount = true;
      }
      if (authId) {
        studentUser.id = authId;
        const student = store.students.find((s) => s.id === caseRecord.student_id);
        if (student) student.user_id = authId;
        await adminClient.from('profiles').upsert({
          id: authId,
          email: normalizedStudentEmail,
          full_name: caseRecord.student_name,
          role: 'student',
          tenant_id: tenantId(caseRecord),
          is_active: true,
          ...(isNewlyCreatedAuthAccount ? { must_change_password: true } : {}),
          phone: caseRecord.student_phone,
          updated_at: new Date().toISOString(),
        });
      } else {
        throw new Error('Supabase Auth identity could not be established');
      }
    } catch (authErr: any) {
      console.error('Live Supabase Auth provisioning failure:', authErr?.message);
      const student = store.students.find((s) => s.id === caseRecord.student_id);
      if (student) {
        student.status = 'On Hold';
        student.updated_at = new Date().toISOString();
      }
      return {
        success: false,
        message: `Supabase Auth provisioning failure: ${authErr?.message || 'Authentication identity creation failed'}`,
        caseRecord,
      };
    }
  }

  // Update student status
  const student = store.students.find((s) => s.id === caseRecord.student_id);
  if (student) {
    student.status = 'Active';
    student.updated_at = new Date().toISOString();
  }

  // Update onboarding case record
  caseRecord.lms_account_created = true;
  caseRecord.lms_account_activated_at = new Date().toISOString();
  caseRecord.checklist.lms_account_activation.completed = true;
  caseRecord.checklist.lms_account_activation.completed_at = new Date().toISOString();
  caseRecord.checklist.lms_account_activation.completed_by = performedBy.id;
  caseRecord.checklist.lms_account_activation.completed_by_name = performedBy.full_name;
  caseRecord.checklist.lms_account_activation.notes = `LMS Portal activated for ${caseRecord.student_email}`;

  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'LMS_ACCOUNT_PROVISIONED',
    performedBy,
    `LMS access provisioned and enabled for ${caseRecord.student_name} (${caseRecord.student_email})`
  );

  try {
    // Mark welcome_notification checklist item completed
    if (!caseRecord.checklist.welcome_notification) {
      caseRecord.checklist.welcome_notification = {
        key: 'welcome_notification',
        title: 'Welcome Notification & Guidelines Dispatched',
        description: 'Send official onboarding kit, LMS access guide, and academic calendar',
        completed: false,
        mandatory: true,
      };
    }
    caseRecord.checklist.welcome_notification.completed = true;
    caseRecord.checklist.welcome_notification.completed_at = new Date().toISOString();
    caseRecord.checklist.welcome_notification.completed_by = performedBy.id;
    caseRecord.checklist.welcome_notification.completed_by_name = performedBy.full_name;
    caseRecord.checklist.welcome_notification.notes = `Welcome credentials and login link (/login) dispatched to ${caseRecord.student_email}`;
    store.persist();

    // B14: Outbox pattern - dispatch external notifications only after transaction commit
    onTransactionCommit(async () => {
      try {
        // Resolve institute strictly from the persisted admission record (never from logged-in staff)
        const persistedAdmission = store.admissions.find((a) => a.id === caseRecord.admission_id);
        let resolvedInstId = persistedAdmission?.institute_id || caseRecord.institute_id || null;
        let resolvedInstName = persistedAdmission?.institute_name || caseRecord.institute_name || null;

        if (!resolvedInstId && !resolvedInstName && isLiveSupabaseEnabled() && caseRecord.admission_id) {
          try {
            const { createAdminClient } = await import('@/lib/supabase/admin');
            const adminClient = createAdminClient();
            const { data: dbAdm } = await adminClient
              .from('admissions')
              .select('institute_id, institute_name')
              .eq('id', caseRecord.admission_id)
              .maybeSingle();
            if (dbAdm) {
              resolvedInstId = dbAdm.institute_id || null;
              resolvedInstName = dbAdm.institute_name || null;
            }
          } catch {}
        }

        const instituteBrand = resolveInstituteEmailBrand(resolvedInstId, resolvedInstName);
        if (!instituteBrand) {
          console.error(
            `[provisionStudentLmsAccount] Welcome email aborted: missing or invalid institute on admission ${caseRecord.admission_number || caseRecord.admission_id}`
          );
          if (caseRecord.checklist.welcome_notification) {
            caseRecord.checklist.welcome_notification.completed = false;
            caseRecord.checklist.welcome_notification.notes =
              'Configuration error: missing or unrecognized institute on admission record. Welcome email was not sent.';
            store.persist();
          }
          return;
        }

        const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
        const loginUrl = baseAppUrl ? `${baseAppUrl}/login` : PRODUCTION_STUDENT_LOGIN_URL;

        const welcomeEmailHtml = buildStudentWelcomeEmailHtml({
          studentName: caseRecord.student_name,
          studentEmail: normalizedStudentEmail,
          courseName: caseRecord.course_name,
          admissionNumber: caseRecord.admission_number,
          portalUrl: loginUrl,
          isNewAccount: isNewlyCreatedAuthAccount,
          defaultPassword: provisionedDefaultPassword,
          instituteBrand,
          helpdeskEmail: instituteBrand.supportEmail,
        });

        const welcomeSubject = buildStudentWelcomeEmailSubject(
          caseRecord.course_name,
          instituteBrand
        );

        const plainText =
          isNewlyCreatedAuthAccount && provisionedDefaultPassword
            ? `Dear ${caseRecord.student_name}, welcome to ${instituteBrand.displayName}! Your enrollment for ${caseRecord.course_name} (Admission: ${caseRecord.admission_number}) is confirmed. User ID / Email: ${normalizedStudentEmail}. Default Password: ${provisionedDefaultPassword}. Please change your password after your first login. Login: ${loginUrl}`
            : `Dear ${caseRecord.student_name}, welcome to ${instituteBrand.displayName}! Your enrollment for ${caseRecord.course_name} (Admission: ${caseRecord.admission_number}) is confirmed. User ID / Email: ${normalizedStudentEmail}. Sign in with your existing password or use Forgot Password on the login page. Login: ${loginUrl}`;

        // 1. Transactional Welcome Email via Resend (sent exactly once; never store password in metadata/logs)
        const emailResult = await sendResendEmail({
          to: normalizedStudentEmail,
          subject: welcomeSubject,
          html: welcomeEmailHtml,
          text: plainText,
        });

        if (emailResult.id && caseRecord.checklist.welcome_notification) {
          caseRecord.checklist.welcome_notification.notes = `Welcome email dispatched to ${normalizedStudentEmail} (${instituteBrand.displayName}, Resend ID: ${emailResult.id})`;
          store.persist();
        }

        // 2. Real-time Multi-Channel Notification Dispatch (In-App & WhatsApp only — email already sent above)
        await sendMultiChannelNotification({
          userId: studentUser.id,
          recipientName: caseRecord.student_name,
          recipientEmail: normalizedStudentEmail,
          recipientPhone: caseRecord.student_phone,
          title: 'LMS Student Portal Provisioned & Activated',
          message: `Your student portal account is now active. Log in at ${loginUrl} using ${normalizedStudentEmail}.`,
          category: 'onboarding',
          type: 'success',
          channels: ['in_app', 'whatsapp'],
          actionUrl: '/login',
          metadata: {
            loginUrl,
            admissionNumber: caseRecord.admission_number,
            instituteId: instituteBrand.id,
            resendMessageId: emailResult.id || null,
          },
        });
      } catch (dispatchErr) {
        console.warn('[provisionStudentLmsAccount] Post-commit notification dispatch error:', dispatchErr);
      }
    });
  } catch (err) {
    console.warn('[provisionStudentLmsAccount] Notification setup error:', err);
  }

  return {
    success: true,
    message: `LMS account activated successfully for ${caseRecord.student_name}. Access credentials dispatched via secure notification.`,
    caseRecord,
  };
}

/**
 * Arranges student orientation session.
 */
export async function arrangeStudentOrientation(
  caseId: string,
  orientationDate: string,
  mode: 'Online' | 'Classroom' | 'Hybrid',
  notes: string | undefined,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to arrange orientation for this case.');
  }

  caseRecord.orientation_date = orientationDate;
  caseRecord.orientation_mode = mode;
  if (caseRecord.checklist.orientation_confirmation) {
    caseRecord.checklist.orientation_confirmation.completed = true;
    caseRecord.checklist.orientation_confirmation.completed_at = new Date().toISOString();
    caseRecord.checklist.orientation_confirmation.completed_by = performedBy.id;
    caseRecord.checklist.orientation_confirmation.completed_by_name = performedBy.full_name;
    caseRecord.checklist.orientation_confirmation.notes = `Orientation scheduled on ${orientationDate} (${mode})${notes ? `: ${notes}` : ''}`;
  }

  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'ORIENTATION_SCHEDULED',
    performedBy,
    `Orientation confirmed for ${orientationDate} via ${mode}`
  );

  // Auto-dispatch orientation update via multi-channel notification
  try {
    await dispatchStudentWelcomeNotification(caseId, performedBy, {
      orientationDate,
      orientationMode: mode,
      customMessage: `Your student orientation for ${caseRecord.course_name} is confirmed for ${orientationDate} (${mode}).`,
    });
  } catch (notifErr) {
    console.warn('[arrangeStudentOrientation] Could not auto-dispatch orientation update:', notifErr);
  }

  return caseRecord;
}

/**
 * Dispatches multi-channel welcome notification with orientation kit and portal credentials
 * via Resend Email and WhatsApp to the student.
 */
export async function dispatchStudentWelcomeNotification(
  caseId: string,
  performedBy: UserProfile,
  options?: {
    orientationDate?: string;
    orientationMode?: string;
    customMessage?: string;
  }
): Promise<{
  success: boolean;
  message: string;
  caseRecord: OnboardingCase;
  dispatchResult: any;
}> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to dispatch welcome notifications for this case.');
  }

  // Update orientation info if provided
  if (options?.orientationDate) {
    caseRecord.orientation_date = options.orientationDate;
  }
  if (options?.orientationMode) {
    caseRecord.orientation_mode = options.orientationMode as any;
  }

  const normalizedRecipientEmail = (caseRecord.student_email || '').trim().toLowerCase();
  if (!normalizedRecipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedRecipientEmail)) {
    throw new Error('Cannot dispatch welcome notification: A valid student email address is required.');
  }

  // Resolve institute strictly from persisted admission record (never from logged-in staff)
  const persistedAdmission = store.admissions.find((a) => a.id === caseRecord.admission_id);
  const resolvedInstId = persistedAdmission?.institute_id || caseRecord.institute_id || null;
  const resolvedInstName = persistedAdmission?.institute_name || caseRecord.institute_name || null;
  const instituteBrand = resolveInstituteEmailBrand(resolvedInstId, resolvedInstName);
  if (!instituteBrand) {
    throw new Error(
      'Configuration error: missing or unrecognized institute on admission record. Welcome email was not sent.'
    );
  }

  const baseAppUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
  const portalUrl = baseAppUrl ? `${baseAppUrl}/login` : PRODUCTION_STUDENT_LOGIN_URL;

  const coordinator = caseRecord.assigned_staff_name || performedBy.full_name;

  // Existing/already-provisioned account dispatch: never display or assume a default password
  const emailHtml = buildStudentWelcomeEmailHtml({
    studentName: caseRecord.student_name,
    studentEmail: normalizedRecipientEmail,
    courseName: caseRecord.course_name,
    admissionNumber: caseRecord.admission_number,
    portalUrl,
    instituteBrand,
    isNewAccount: false,
  });

  const waOrientationDetails = caseRecord.orientation_date
    ? `\n🗓 *Orientation*: ${caseRecord.orientation_date} (${caseRecord.orientation_mode || 'Online'})`
    : '';

  const waText = `*Welcome to ${instituteBrand.displayName}!* 🎉\n\nDear ${caseRecord.student_name},\nYour enrollment for *${caseRecord.course_name}* (Adm: ${caseRecord.admission_number}) is confirmed!${waOrientationDetails}\n🎓 *Batch*: ${caseRecord.batch_name || 'To Be Announced'}\n💻 *Student Portal*: ${portalUrl}\n\nYour onboarding coordinator is *${coordinator}*.\nPlease log in to your portal to review class schedules and access the learning center.\n\n_${instituteBrand.displayName} Team_`;

  // Dispatch multi-channel notification
  const dispatchResult = await dispatchMultiChannelNotification({
    userId: caseRecord.student_id,
    recipientName: caseRecord.student_name,
    recipientEmail: normalizedRecipientEmail,
    recipientPhone: caseRecord.student_phone,
    title: buildStudentWelcomeEmailSubject(caseRecord.course_name, instituteBrand),
    message:
      options?.customMessage ||
      `Welcome to Next-Gen ERP Solutions! Your student portal access link for ${caseRecord.course_name} has been prepared.`,
    category: 'onboarding',
    type: 'success',
    channels: ['in_app', 'email', 'whatsapp'],
    actionUrl: '/portal',
    metadata: {
    htmlTemplate: emailHtml,
    whatsAppText: waText,
    admissionNumber: caseRecord.admission_number,
    orientationDate: caseRecord.orientation_date,
    caseNumber: caseRecord.case_number,
  },
  });

// Update checklist item
caseRecord.checklist.welcome_notification.completed = true;
caseRecord.checklist.welcome_notification.completed_at = new Date().toISOString();
caseRecord.checklist.welcome_notification.completed_by = performedBy.id;
caseRecord.checklist.welcome_notification.completed_by_name = performedBy.full_name;
caseRecord.checklist.welcome_notification.notes = `Welcome kit and orientation dispatched via Email (${caseRecord.student_email}) & WhatsApp (${caseRecord.student_phone})`;

caseRecord.updated_at = new Date().toISOString();
store.persist();

recordAuditEvent(
  caseRecord.id,
  'WELCOME_NOTIFICATION_DISPATCHED',
  performedBy,
  `Multi-channel welcome kit & orientation dispatched via Email & WhatsApp to ${caseRecord.student_name} (${caseRecord.student_email})`
);

return {
  success: true,
  message: `✓ Multi-channel welcome kit & orientation details successfully sent to ${caseRecord.student_name} via Resend Email and WhatsApp.`,
  caseRecord,
  dispatchResult,
};
}

/**
 * Confirms successful portal access and live first class session.
 */
export async function confirmStudentPortalAccess(
  caseId: string,
  notes: string | undefined,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to update this case.');
  }

  if (!caseRecord.lms_account_created) {
    throw new Error('Cannot confirm portal access: LMS account has not been activated yet.');
  }

  caseRecord.portal_access_confirmed = true;
  if (caseRecord.checklist.first_class_confirmation) {
    caseRecord.checklist.first_class_confirmation.completed = true;
    caseRecord.checklist.first_class_confirmation.completed_at = new Date().toISOString();
    caseRecord.checklist.first_class_confirmation.completed_by = performedBy.id;
    caseRecord.checklist.first_class_confirmation.completed_by_name = performedBy.full_name;
    if (notes) caseRecord.checklist.first_class_confirmation.notes = notes;
  }

  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'PORTAL_ACCESS_CONFIRMED',
    performedBy,
    `Confirmed student logged into LMS portal and attended first session`
  );

  return caseRecord;
}

/**
 * Sets an onboarding case as blocked with a mandatory reason.
 */
export async function setCaseBlocked(
  caseId: string,
  reason: string,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to modify this case.');
  }

  if (!reason?.trim()) {
    throw new Error('A blocking reason is required to place an onboarding case on hold.');
  }

  caseRecord.status = 'blocked';
  caseRecord.blocked_reason = reason.trim();
  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'CASE_BLOCKED',
    performedBy,
    `Onboarding placed on hold / blocked: ${reason.trim()}`
  );

  return caseRecord;
}

/**
 * Unblocks an onboarding case, returning it to in_progress.
 */
export async function unblockCase(
  caseId: string,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to modify this case.');
  }

  caseRecord.status = 'in_progress';
  const prevReason = caseRecord.blocked_reason;
  caseRecord.blocked_reason = undefined;
  caseRecord.updated_at = new Date().toISOString();
  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'CASE_UNBLOCKED',
    performedBy,
    `Onboarding unblocked and resumed (previous block reason: ${prevReason || 'None'})`
  );

  return caseRecord;
}

/**
 * Completes the onboarding workflow.
 * STRICT CHECKLIST RULE: All mandatory checklist items MUST be completed.
 */
export async function completeOnboardingWorkflow(
  caseId: string,
  performedBy: UserProfile
): Promise<OnboardingCase> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) {
    throw new Error(`Onboarding case not found: ${caseId}`);
  }

  if (!canAccessOnboardingCase(performedBy, caseRecord)) {
    throw new Error('Access denied: You are not authorized to complete this onboarding case.');
  }

  // Check mandatory items:
  // - Batch Assignment is not required for Personal Training
  // - Class & Consultant Assignment is not required for Normal Training
  const isPersonal = isPersonalTrainingCourse(caseRecord.course_name);
  const incompleteMandatory = Object.values(caseRecord.checklist).filter(
    (item) =>
      item.mandatory &&
      !(isPersonal && item.key === 'batch_allocation') &&
      !(!isPersonal && item.key === 'class_consultant_assignment') &&
      !item.completed
  );

  if (incompleteMandatory.length > 0) {
    const itemNames = incompleteMandatory.map((i) => `"${i.title}"`).join(', ');
    throw new Error(
      `Cannot complete onboarding: The following mandatory checklist items must be completed first: ${itemNames}`
    );
  }

  // Mark academic handover
  caseRecord.checklist = normalizeOnboardingChecklist(caseRecord.checklist);
  caseRecord.academic_handover_confirmed = true;

  caseRecord.status = 'completed';
  caseRecord.completed_at = new Date().toISOString();
  caseRecord.completed_by = performedBy.full_name;
  caseRecord.updated_at = new Date().toISOString();

  // Update student placement / onboarding status
  const student = store.students.find((s) => s.id === caseRecord.student_id);
  if (student) {
    student.status = 'Active';
    student.placement_status = 'Not Started';
    student.updated_at = new Date().toISOString();
  }

  // 1. Resolve batch & assigned trainer
  const batch = store.batches.find(
    (b) => b.id === caseRecord.batch_id || (student && b.id === student.batch_id)
  );
  const caseTenant = tenantId(caseRecord);
  const trainer =
    store.users.find(
      (u) =>
        tenantId(u) === caseTenant &&
        u.is_active !== false &&
        (u.id === caseRecord.trainer_id ||
          (student && u.id === student.trainer_id) ||
          (batch && u.id === batch.trainer_id))
    ) || store.users.find((u) => u.role === 'trainer' && u.is_active !== false && tenantId(u) === caseTenant);

  const batchName = caseRecord.batch_name || batch?.batch_name || 'Assigned Batch';
  const orientationDate = caseRecord.orientation_date || 'Attended & Verified';
  const firstLectureConfirmation = caseRecord.portal_access_confirmed
    ? 'Confirmed Attendance'
    : 'Cleared for First Lecture';

  const handoverNotes = `Handover package dispatched to Trainer ${trainer?.full_name || 'Academic Faculty'} and Academic Operations for batch ${batchName}. Orientation: ${orientationDate}. First Lecture: ${firstLectureConfirmation}.`;

  // 2. Prepare Academic Handover HTML template with mandatory payload fields
  const handoverHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background-color: #0A6ED1; padding: 24px; text-align: center; color: #ffffff;">
        <h1 style="margin: 0; font-size: 20px; font-weight: 800;">ACADEMIC HANDOVER CONFIRMATION</h1>
        <p style="margin: 4px 0 0; font-size: 13px; opacity: 0.9;">Student Onboarding Successfully Completed</p>
      </div>
      <div style="padding: 24px; color: #1e293b; line-height: 1.6;">
        <p style="font-size: 15px; margin-top: 0;">Academic Team Notification,</p>
        <p style="font-size: 14px; color: #475569;">
          Student <strong>${caseRecord.student_name}</strong> (${caseRecord.student_email}) has completed the full onboarding verification workflow and is ready to attend lectures.
        </p>
        <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 20px 0; font-size: 13px;">
          <p style="margin: 0 0 6px;"><strong>Student Name:</strong> ${caseRecord.student_name}</p>
          <p style="margin: 0 0 6px;"><strong>Course:</strong> ${caseRecord.course_name}</p>
          <p style="margin: 0 0 6px;"><strong>Batch:</strong> ${batchName}</p>
          <p style="margin: 0 0 6px;"><strong>Orientation Date:</strong> ${orientationDate}</p>
          <p style="margin: 0 0 6px;"><strong>First Lecture Confirmation:</strong> <span style="color: #059669; font-weight: 700;">${firstLectureConfirmation}</span></p>
          <p style="margin: 0 0 6px;"><strong>Admission No:</strong> ${caseRecord.admission_number}</p>
          <p style="margin: 0 0 6px;"><strong>LMS Portal Access:</strong> <span style="color: #059669; font-weight: 700;">Active & Provisioned</span></p>
          <p style="margin: 0;"><strong>Handover Completed By:</strong> ${performedBy.full_name} (${performedBy.role})</p>
        </div>
        <div style="text-align: center; margin: 24px 0;">
          <a href="http://localhost:3000/academics/batches" style="background-color: #0A6ED1; color: #ffffff; padding: 10px 24px; font-size: 13px; font-weight: 700; text-decoration: none; border-radius: 6px; display: inline-block;">
            View Batch & Student Roster
          </a>
        </div>
      </div>
    </div>
  `;

  // 3. Dispatch Formal Academic Handover Notification to Assigned Trainer (Email & In-App)
  if (trainer) {
    try {
      await sendMultiChannelNotification({
        userId: trainer.id,
        recipientName: trainer.full_name,
        recipientEmail: trainer.email,
        recipientPhone: trainer.phone,
        title: `Academic Handover: ${caseRecord.student_name} (${batchName})`,
        message: `Student ${caseRecord.student_name} has completed onboarding for ${caseRecord.course_name} (Batch: ${batchName}). Orientation Date: ${orientationDate}. First Lecture Confirmation: ${firstLectureConfirmation}. Ready to attend lectures.`,
        type: 'success',
        category: 'onboarding',
        actionUrl: '/academics/batches',
        channels: ['in_app', 'email'],
        metadata: {
          htmlTemplate: handoverHtml,
          studentName: caseRecord.student_name,
          course: caseRecord.course_name,
          batch: batchName,
          orientationDate,
          firstLectureConfirmation,
        },
      });
    } catch (err) {
      console.warn('Failed to dispatch trainer handover notification:', err);
    }
  }

  // 4. Dispatch Notification to Academic Operations Team (Email & In-App)
  const academicOpsUsers = store.users.filter(
    (u) =>
      tenantId(u) === caseTenant &&
      u.is_active !== false &&
      (u.role === 'support' || u.role === 'admin') &&
      u.id !== trainer?.id &&
      u.id !== performedBy.id
  );

  for (const supportUser of academicOpsUsers) {
    try {
      await sendMultiChannelNotification({
        userId: supportUser.id,
        recipientName: supportUser.full_name,
        recipientEmail: supportUser.email,
        recipientPhone: supportUser.phone,
        title: `Academic Handover Dispatched: ${caseRecord.student_name} (${batchName})`,
        message: `Student ${caseRecord.student_name} has completed onboarding for ${caseRecord.course_name} (Batch: ${batchName}). Orientation Date: ${orientationDate}. First Lecture Confirmation: ${firstLectureConfirmation}. Handover dispatched to Trainer ${trainer?.full_name || 'Faculty'}.`,
        type: 'info',
        category: 'onboarding',
        actionUrl: `/students/${caseRecord.student_id}`,
        channels: ['in_app', 'email'],
        metadata: {
          htmlTemplate: handoverHtml,
          studentName: caseRecord.student_name,
          course: caseRecord.course_name,
          batch: batchName,
          orientationDate,
          firstLectureConfirmation,
        },
      });
    } catch (err) {
      console.warn('Failed to dispatch support handover notification:', err);
    }
  }

  store.persist();

  recordAuditEvent(
    caseRecord.id,
    'ACADEMIC_HANDOVER_DISPATCHED',
    performedBy,
    `Academic handover package dispatched to Trainer ${trainer?.full_name || 'Faculty'} (${trainer?.email || 'N/A'}) for batch ${caseRecord.batch_name || 'Assigned Batch'}`
  );

  recordAuditEvent(
    caseRecord.id,
    'ONBOARDING_COMPLETED',
    performedBy,
    `Onboarding workflow completed and formally handed over to Academic Operations`
  );

  emitSyncEvent('onboarding', 'completed', {
    entity_id: caseRecord.id,
    actor_id: performedBy.id,
    metadata: { batch_id: caseRecord.batch_id, student_id: caseRecord.student_id },
  });
  if (caseRecord.batch_id) {
    emitSyncEvent('batches', 'updated', {
      entity_id: caseRecord.batch_id,
      actor_id: performedBy.id,
    });
  }

  return caseRecord;
}

/**
 * Retrieves audit logs for an onboarding case.
 */
export async function getOnboardingAuditLogs(
  caseId: string,
  user: UserProfile
): Promise<OnboardingAuditEvent[]> {
  const caseRecord = store.onboardingCases.find((c) => c.id === caseId);
  if (!caseRecord) return [];

  if (!canAccessOnboardingCase(user, caseRecord)) {
    throw new Error('Access denied: You are not authorized to view audit logs for this case.');
  }

  return store.onboardingAuditLogs.filter((a) => a.case_id === caseId);
}

/**
 * Returns list of onboarding staff eligible for assignment.
 */
export async function getEligibleOnboardingStaff(): Promise<UserProfile[]> {
  return store.users.filter(
    (u) =>
      u.is_active &&
      (u.role === 'onboarding_team' || u.role === 'admin' || u.role === 'super_admin')
  );
}

/**
 * Returns detailed staff performance and SLA turnaround metrics.
 * STRICT: Restricted exclusively to administrators and super administrators.
 */
export async function getOnboardingStaffPerformance(
  user: UserProfile
): Promise<OnboardingStaffPerformance[]> {
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    throw new Error('Access denied: Only administrators can view staff performance analytics.');
  }

  const staffList = (await getEligibleOnboardingStaff()).filter((u) => tenantId(u) === tenantId(user));
  const now = new Date().getTime();

  return staffList.map((staff) => {
    const staffCases = store.onboardingCases.filter((c) => c.assigned_staff_id === staff.id);
    const total = staffCases.length;
    const pending = staffCases.filter((c) => c.status === 'pending').length;
    const inProgress = staffCases.filter((c) => c.status === 'in_progress').length;
    const blocked = staffCases.filter((c) => c.status === 'blocked').length;
    const completedCases = staffCases.filter((c) => c.status === 'completed');
    const completed = completedCases.length;

    // Overdue: active cases older than 7 days
    const overdue = staffCases.filter((c) => {
      if (c.status === 'completed') return false;
      const createdTime = new Date(c.created_at).getTime();
      return now - createdTime > 7 * 24 * 60 * 60 * 1000;
    }).length;

    // Average completion days & SLA compliance (<= 7 days)
    let totalDays = 0;
    let compliantCount = 0;
    completedCases.forEach((c) => {
      const created = new Date(c.created_at).getTime();
      const finished = c.completed_at ? new Date(c.completed_at).getTime() : now;
      const days = Math.max(1, Math.round((finished - created) / (24 * 60 * 60 * 1000)));
      totalDays += days;
      if (days <= 7) {
        compliantCount += 1;
      }
    });

    const avgDays = completed > 0 ? Number((totalDays / completed).toFixed(1)) : 0;
    const slaRate = completed > 0 ? Math.round((compliantCount / completed) * 100) : 100;

    const activeCount = pending + inProgress + blocked;
    const workloadStatus: 'Available' | 'Balanced' | 'High Workload' =
      activeCount > 10 ? 'High Workload' : activeCount === 0 ? 'Available' : 'Balanced';

    return {
      staff_id: staff.id,
      staff_name: staff.full_name,
      staff_email: staff.email,
      staff_role: staff.role,
      total_assigned: total,
      pending_count: pending,
      in_progress_count: inProgress,
      blocked_count: blocked,
      completed_count: completed,
      overdue_count: overdue,
      avg_completion_days: avgDays,
      sla_compliance_rate: slaRate,
      workload_status: workloadStatus,
    };
  });
}

/**
 * Returns the count of confirmed admissions that do not yet have an onboarding case.
 * Restricted to administrators and super administrators.
 */
export async function getUnbackfilledAdmissionsCount(user: UserProfile): Promise<number> {
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    return 0;
  }
  const confirmedAdmissions = store.admissions.filter((a) => a.status === 'Confirmed' && tenantId(a) === tenantId(user));
  return confirmedAdmissions.filter((adm) => {
    if (store.onboardingCases.some((c) => c.admission_id === adm.id)) return false;
    const student = store.students.find(
      (s) => s.admission_id === adm.id || s.admission_number === adm.admission_number || s.email === adm.email
    );
    if (student && store.onboardingCases.some((c) => c.student_id === student.id)) return false;
    return true;
  }).length;
}

/**
 * Backfills onboarding cases for legacy confirmed admissions created prior to onboarding system introduction.
 * IDEMPOTENT: Prevents duplicate cases.
 * STRICT: Restricted to administrators and super administrators.
 */
export async function backfillLegacyAdmissions(
  user: UserProfile
): Promise<LegacyBackfillResult> {
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    throw new Error('Access denied: Only administrators can backfill legacy admissions.');
  }

  const confirmedAdmissions = store.admissions.filter((a) => a.status === 'Confirmed' && tenantId(a) === tenantId(user));
  let casesCreated = 0;
  let casesSkipped = 0;
  const createdNumbers: string[] = [];

  for (const adm of confirmedAdmissions) {
    // Check if case already exists by admission_id
    if (store.onboardingCases.some((c) => c.admission_id === adm.id)) {
      casesSkipped += 1;
      continue;
    }

    // Match student record
    const student = store.students.find(
      (s) =>
        s.admission_id === adm.id ||
        s.admission_number === adm.admission_number ||
        s.email === adm.email
    );

    // If student has an existing case by student_id
    if (student && store.onboardingCases.some((c) => c.student_id === student.id)) {
      casesSkipped += 1;
      continue;
    }

    const studentUserId = student?.user_id;
    const studentUser = studentUserId
      ? store.users.find((u) => u.id === studentUserId)
      : store.users.find((u) => u.email === adm.email);

    const feeAccount = student
      ? store.feeAccounts.find(
        (fa) => fa.admission_id === adm.id || fa.student_id === student.id
      )
      : null;

    const caseNumber = getNextOnboardingCaseNumber();

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7);

    const checklist = buildDefaultChecklist();

    // Batch allocation (if assigned)
    if (student?.batch_id || adm.batch_id) {
      checklist.batch_allocation.completed = true;
      checklist.batch_allocation.completed_at = new Date().toISOString();
      checklist.batch_allocation.completed_by = user.id;
      checklist.batch_allocation.completed_by_name = user.full_name;
      checklist.batch_allocation.notes = `Batch: ${student?.batch_name || adm.batch_name || 'Assigned'}`;
    }

    // 6. LMS account activation
    const isLmsActive = studentUser ? studentUser.is_active : false;
    if (isLmsActive) {
      checklist.lms_account_activation.completed = true;
      checklist.lms_account_activation.completed_at = new Date().toISOString();
      checklist.lms_account_activation.completed_by = user.id;
      checklist.lms_account_activation.completed_by_name = user.full_name;
      checklist.lms_account_activation.notes = `Active portal user account confirmed (${studentUser?.email})`;
    }

    const newCase: OnboardingCase = {
      id: `onb-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      case_number: caseNumber,
      admission_id: adm.id,
      admission_number: adm.admission_number,
      student_id: student ? student.id : `stu-legacy-${Date.now()}`,
      student_name: adm.student_name,
      student_email: adm.email,
      student_phone: adm.phone,
      course_id: adm.course_id,
      course_name: adm.course_name || 'SAP Course',
      batch_id: student?.batch_id || adm.batch_id,
      batch_name: student?.batch_name || adm.batch_name,
      trainer_id: student?.trainer_id || adm.trainer_id,
      trainer_name: student?.trainer_name || adm.trainer_name,
      status: 'pending',
      checklist,
      documents: [],
      lms_account_created: isLmsActive,
      portal_access_confirmed: false,
      academic_handover_confirmed: false,
      due_date: dueDate.toISOString().slice(0, 10),
      created_at: adm.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    store.onboardingCases.unshift(newCase);
    casesCreated += 1;
    createdNumbers.push(newCase.case_number);

    recordAuditEvent(
      newCase.id,
      'LEGACY_ADMISSION_BACKFILL',
      user,
      `Legacy confirmed admission ${adm.admission_number} synchronized into onboarding pipeline by ${user.full_name}`
    );
  }

  if (casesCreated > 0) {
    store.persist();
  }

  return {
    total_processed: confirmedAdmissions.length,
    cases_created: casesCreated,
    cases_skipped: casesSkipped,
    created_case_numbers: createdNumbers,
    message:
      casesCreated > 0
        ? `Successfully backfilled ${casesCreated} legacy admission${casesCreated > 1 ? 's' : ''} into the onboarding pipeline (${casesSkipped} skipped).`
        : `No new legacy admissions needed backfilling (${casesSkipped} admissions already have onboarding cases).`,
  };
}
