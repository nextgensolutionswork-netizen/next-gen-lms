import { randomUUID } from 'crypto';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { tenantId } from '@/lib/auth/tenant';
import {
  canAccessStudent,
  resolveCounsellorTeamMembers,
  resolveStudentScope,
} from '@/lib/auth/admission-access';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { recordAuditLog } from '@/lib/services/audit-service';
import { invalidateProfileCache } from '@/lib/auth/payment-session';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import type {
  Admission,
  RejoinCaseStatus,
  RejoinFollowupStatus,
  Student,
  StudentAccessRejoinCase,
  StudentRejoinFollowup,
  UserProfile,
  UserRole,
} from '@/types';

export class RevokeRejoinError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'REVOKE_REJOIN_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const SALES_REJOIN_ROLES: readonly UserRole[] = [
  'counsellor',
  'counsellor_lead',
  'super_admin',
];

export const ONBOARDING_CHECKLIST_REMOVAL_ROLES: readonly UserRole[] = [
  'onboarding_team',
  'super_admin',
];

export function canInitiateRevokeAccess(role?: UserRole | null): boolean {
  return Boolean(role && SALES_REJOIN_ROLES.includes(role));
}

export function canRemoveActiveChecklist(role?: UserRole | null): boolean {
  return Boolean(role && ONBOARDING_CHECKLIST_REMOVAL_ROLES.includes(role));
}

export function canManageWantsToRejoin(role?: UserRole | null): boolean {
  return Boolean(role && SALES_REJOIN_ROLES.includes(role));
}

export function canConfirmRejoin(role?: UserRole | null): boolean {
  return Boolean(role && SALES_REJOIN_ROLES.includes(role));
}

/**
 * MST-029 (STU-006, REJ-001): Enforces counsellor/lead-team assignment isolation
 * and institute scope for revoke/rejoin operations and listings.
 */
async function canActorAccessStudentForRevokeRejoin(
  actor: UserProfile,
  studentId: string,
  activeTenant: string,
  rejoinCase?: Pick<StudentAccessRejoinCase, 'institute_id'> | null
): Promise<boolean> {
  if (!actor || actor.is_active === false) {
    return false;
  }
  if (actor.role === 'super_admin' || actor.role === 'admin' || actor.role === 'onboarding_team') {
    return true;
  }
  if (
    actor.institute_id &&
    rejoinCase?.institute_id &&
    rejoinCase.institute_id !== actor.institute_id
  ) {
    return false;
  }

  let student: Student | undefined = (store.students || []).find(
    (s) => s && s.id === studentId && tenantId(s) === activeTenant
  );
  if (!student && isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('students')
      .select('id, tenant_id, counsellor_id, course_id, admission_id, institute_id')
      .eq('id', studentId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();
    if (error) {
      throw new RevokeRejoinError(500, 'Failed to verify student assignment scope.', 'SCOPE_ERROR');
    }
    if (data) student = data as Student;
  }
  if (!student) {
    return false;
  }

  let admission: Admission | undefined = student.admission_id
    ? (store.admissions || []).find(
        (a) => a && a.id === student!.admission_id && tenantId(a) === activeTenant
      )
    : undefined;
  if (!admission && student.admission_id && isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('admissions')
      .select('id, tenant_id, counsellor_id, course_id, institute_id')
      .eq('id', student.admission_id)
      .eq('tenant_id', activeTenant)
      .maybeSingle();
    if (error) {
      throw new RevokeRejoinError(500, 'Failed to verify admission assignment scope.', 'SCOPE_ERROR');
    }
    if (data) admission = data as Admission;
  }

  const teamMembers =
    actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
  const scope = await resolveStudentScope(actor, teamMembers);
  return canAccessStudent(scope, student, admission);
}

function normalizeDateInput(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new RevokeRejoinError(400, 'Date must be in YYYY-MM-DD format.', 'INVALID_DATE');
  }
  return trimmed;
}

function normalizeFollowupStatus(raw?: string | null): RejoinFollowupStatus {
  const valid: RejoinFollowupStatus[] = [
    'Pending Follow-up',
    'Contacted',
    'Rejoin Scheduled',
    'Rejoining Confirmed',
  ];
  if (raw && valid.includes(raw as RejoinFollowupStatus)) {
    return raw as RejoinFollowupStatus;
  }
  return 'Pending Follow-up';
}

async function hydrateRejoinCaseContacts(
  db: any,
  cases: StudentAccessRejoinCase[]
): Promise<StudentAccessRejoinCase[]> {
  if (!Array.isArray(cases) || cases.length === 0) return cases;
  const studentIds = Array.from(new Set(cases.map((c) => c.student_id).filter(Boolean)));
  if (studentIds.length === 0) return cases;
  try {
    const { data: stuRows } = await db
      .from('students')
      .select('id, full_name, phone, contact_id')
      .in('id', studentIds);
    const stuList = Array.isArray(stuRows) ? stuRows : [];
    const stuById = new Map<string, any>(stuList.map((s: any) => [String(s.id), s]));
    const contactIds = Array.from(
      new Set(stuList.map((s: any) => s.contact_id).filter(Boolean))
    ) as string[];
    const contactById = new Map<string, any>();
    if (contactIds.length > 0) {
      const { data: cRows } = await db
        .from('contacts')
        .select('id, full_name, phone')
        .in('id', contactIds);
      for (const c of cRows || []) {
        if (c?.id) contactById.set(String(c.id), c);
      }
    }
    return cases.map((c) => {
      const stu = c.student_id ? stuById.get(String(c.student_id)) : undefined;
      const contact = stu?.contact_id ? contactById.get(String(stu.contact_id)) : undefined;
      return {
        ...c,
        student_name: contact?.full_name || stu?.full_name || c.student_name || 'Student',
        mobile_number: contact?.phone ?? stu?.phone ?? c.mobile_number ?? null,
      };
    });
  } catch (err) {
    console.warn('[student-revoke-rejoin-service] Failed to hydrate contacts:', err);
    return cases;
  }
}

async function resolveStudentForRevoke(studentIdOrCode: string, activeTenant: string): Promise<{
  student: Student;
  instituteId: string | null;
  instituteName: string | null;
  courseName: string | null;
}> {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: stuRow } = await db
      .from('students')
      .select('*')
      .eq('tenant_id', activeTenant)
      .or(`id.eq.${studentIdOrCode},student_code.eq.${studentIdOrCode},admission_number.eq.${studentIdOrCode}`)
      .maybeSingle();

    if (stuRow) {
      const stu = stuRow as unknown as Student;
      let courseName = stu.course_name || null;
      if (!courseName && stu.course_id) {
        const { data: crs } = await getCachedCourseRead(`course-name:${stu.course_id}`, () =>
          db.from('courses').select('course_name').eq('id', stu.course_id).maybeSingle()
        );
        if (crs?.course_name) courseName = crs.course_name;
      }
      return {
        student: stu,
        instituteId: stu.institute_id || null,
        instituteName: stu.institute_name || null,
        courseName,
      };
    }
  }

  const localStudent = (store.students || []).find(
    (s) =>
      tenantId(s) === activeTenant &&
      (s.id === studentIdOrCode ||
        s.student_code === studentIdOrCode ||
        s.admission_number === studentIdOrCode)
  );
  if (!localStudent) {
    throw new RevokeRejoinError(404, 'Student record not found.', 'STUDENT_NOT_FOUND');
  }
  const course = (store.courses || []).find((c) => c.id === localStudent.course_id);
  return {
    student: localStudent,
    instituteId: localStudent.institute_id || null,
    instituteName: localStudent.institute_name || null,
    courseName: course?.course_name || localStudent.course_name || null,
  };
}

/**
 * Checks whether a student's portal access is currently revoked.
 * Used by session auth and student portal endpoints to block revoked students immediately.
 */
export async function isStudentPortalAccessRevoked(user: Pick<UserProfile, 'id' | 'email' | 'role'>): Promise<boolean> {
  if (user.role !== 'student') return false;
  const normalizedEmail = user.email?.trim().toLowerCase();

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data: stuByUser } = await db
        .from('students')
        .select('id, portal_access_status')
        .eq('user_id', user.id)
        .maybeSingle();

      if (stuByUser?.portal_access_status === 'Revoked') return true;
      if (stuByUser?.id) {
        const { data: activeRevoke } = await db
          .from('student_access_rejoin_cases')
          .select('id')
          .eq('student_id', stuByUser.id)
          .eq('access_status', 'Revoked')
          .in('rejoin_case_status', ['Pending Checklist Removal', 'Wants to Rejoin'])
          .limit(1)
          .maybeSingle();
        if (activeRevoke) return true;
      }

      if (!stuByUser && normalizedEmail) {
        const { data: stuByEmail } = await db
          .from('students')
          .select('id, portal_access_status')
          .ilike('email', normalizedEmail)
          .maybeSingle();
        if (stuByEmail?.portal_access_status === 'Revoked') return true;
      }
      return false;
    } catch {
      // Fall through to local store check if column/table not yet migrated in an offline env
    }
  }

  // OBS-AUTH-002: Authoritative tenant-scoped student ownership
  const localStudent = resolveOwnStudent(store.students, user);
  if (localStudent?.portal_access_status === 'Revoked') return true;
  if (localStudent) {
    return (store.studentAccessRejoinCases || []).some(
      (c) =>
        c.student_id === localStudent.id &&
        c.access_status === 'Revoked' &&
        (c.rejoin_case_status === 'Pending Checklist Removal' || c.rejoin_case_status === 'Wants to Rejoin')
    );
  }
  return false;
}

/**
 * PHASE 1: Sales initiates Revoke Access on Student Details.
 * - Immediately revokes portal access (without modifying academic status or fee balances)
 * - Creates a task for Onboarding (Pending Checklist Removal)
 */
export async function revokeStudentAccess(params: {
  studentId: string;
  plannedRejoinDate?: string | null;
  note?: string | null;
  actor: UserProfile;
}): Promise<StudentAccessRejoinCase> {
  const { actor } = params;
  if (!canInitiateRevokeAccess(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Sales or Super Admin can initiate student access revocation.',
      'FORBIDDEN_REVOKE'
    );
  }

  const activeTenant = tenantId(actor);
  const { student, instituteId, instituteName, courseName } = await resolveStudentForRevoke(
    params.studentId,
    activeTenant
  );
  if (
    !(await canActorAccessStudentForRevokeRejoin(actor, student.id, activeTenant, {
      institute_id: instituteId,
    }))
  ) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: You can only revoke access for students assigned to you or your team.',
      'FORBIDDEN_UNASSIGNED_STUDENT'
    );
  }
  const plannedRejoinDate = normalizeDateInput(params.plannedRejoinDate);
  const note = typeof params.note === 'string' && params.note.trim() ? params.note.trim() : null;
  const now = new Date().toISOString();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: existingActive } = await db
      .from('student_access_rejoin_cases')
      .select('id, rejoin_case_status')
      .eq('student_id', student.id)
      .in('rejoin_case_status', ['Pending Checklist Removal', 'Wants to Rejoin'])
      .maybeSingle();

    if (existingActive) {
      throw new RevokeRejoinError(
        409,
        `An active revoke/rejoin case already exists for this student (${existingActive.rejoin_case_status}).`,
        'DUPLICATE_ACTIVE_CASE'
      );
    }

    const newCase = {
      id: randomUUID(),
      tenant_id: activeTenant,
      institute_id: instituteId,
      institute_name: instituteName,
      student_id: student.id,
      enrollment_id: student.admission_id || student.id,
      admission_number: student.admission_number || null,
      course_id: student.course_id || null,
      course_name: courseName,
      access_status: 'Revoked',
      revoked_by: actor.id,
      revoked_by_name: actor.full_name || actor.email || 'Sales User',
      revoked_at: now,
      planned_rejoin_date: plannedRejoinDate,
      revoke_note: note,
      checklist_removal_status: 'Pending',
      rejoin_case_status: 'Pending Checklist Removal',
      followup_status: 'Pending Follow-up',
      created_at: now,
      updated_at: now,
    };

    const { data: inserted, error: insertErr } = await db
      .from('student_access_rejoin_cases')
      .insert(newCase)
      .select('*')
      .single();

    if (insertErr) {
      throw new RevokeRejoinError(500, insertErr.message || 'Failed to create revoke access case.');
    }

    await db
      .from('students')
      .update({
        portal_access_status: 'Revoked',
        portal_access_revoked_at: now,
        portal_access_revoked_by: actor.id,
        updated_at: now,
      })
      .eq('id', student.id);

    if (student.user_id) {
      await db.from('profiles').update({ is_active: false, updated_at: now }).eq('id', student.user_id);
      invalidateProfileCache(student.user_id, student.email);
    }

    const localIdx = (store.students || []).findIndex((s) => s.id === student.id);
    if (localIdx !== -1) {
      store.students[localIdx] = {
        ...store.students[localIdx],
        portal_access_status: 'Revoked',
        portal_access_revoked_at: now,
        portal_access_revoked_by: actor.id,
      };
    }

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'REVOKE_STUDENT_ACCESS',
      module: 'Students',
      record_id: student.id,
      tenant_id: activeTenant,
      new_value: {
        case_id: inserted.id,
        access_status: 'Revoked',
        rejoin_case_status: 'Pending Checklist Removal',
        planned_rejoin_date: plannedRejoinDate,
        revoke_note: note,
      },
    });

    return {
      ...(inserted as unknown as StudentAccessRejoinCase),
      student_name: student.full_name,
      mobile_number: student.phone || null,
    };
  }

  // In-memory / Vitest store mode
  const existingActive = (store.studentAccessRejoinCases || []).find(
    (c) =>
      c.student_id === student.id &&
      (c.rejoin_case_status === 'Pending Checklist Removal' || c.rejoin_case_status === 'Wants to Rejoin')
  );
  if (existingActive) {
    throw new RevokeRejoinError(
      409,
      `An active revoke/rejoin case already exists for this student (${existingActive.rejoin_case_status}).`,
      'DUPLICATE_ACTIVE_CASE'
    );
  }

  const created: StudentAccessRejoinCase = {
    id: randomUUID(),
    tenant_id: activeTenant,
    institute_id: instituteId,
    institute_name: instituteName,
    student_id: student.id,
    enrollment_id: student.admission_id || student.id,
    admission_number: student.admission_number || null,
    student_name: student.full_name,
    mobile_number: student.phone || null,
    course_id: student.course_id || null,
    course_name: courseName,
    access_status: 'Revoked',
    revoked_by: actor.id,
    revoked_by_name: actor.full_name || actor.email || 'Sales User',
    revoked_at: now,
    planned_rejoin_date: plannedRejoinDate,
    revoke_note: note,
    checklist_removal_status: 'Pending',
    rejoin_case_status: 'Pending Checklist Removal',
    followup_status: 'Pending Follow-up',
    created_at: now,
    updated_at: now,
    followups: [],
  };

  store.studentAccessRejoinCases = [created, ...(store.studentAccessRejoinCases || [])];
  const sIdx = (store.students || []).findIndex((s) => s.id === student.id);
  if (sIdx !== -1) {
    store.students[sIdx] = {
      ...store.students[sIdx],
      portal_access_status: 'Revoked',
      portal_access_revoked_at: now,
      portal_access_revoked_by: actor.id,
      updated_at: now,
    };
  }
  if (student.user_id) {
    const uIdx = (store.users || []).findIndex((u) => u.id === student.user_id);
    if (uIdx !== -1) {
      store.users[uIdx] = { ...store.users[uIdx], is_active: false };
    }
    invalidateProfileCache(student.user_id, student.email);
  }
  store.persist();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'REVOKE_STUDENT_ACCESS',
    module: 'Students',
    record_id: student.id,
    tenant_id: activeTenant,
    new_value: {
      case_id: created.id,
      access_status: 'Revoked',
      rejoin_case_status: 'Pending Checklist Removal',
      planned_rejoin_date: plannedRejoinDate,
      revoke_note: note,
    },
  });

  return created;
}

/**
 * PHASE 2: Onboarding completes checklist removal for a revoked student.
 * Preserves all checklist history; transitions case from Pending Checklist Removal -> Wants to Rejoin.
 */
export async function removeActiveChecklistForRevoke(params: {
  caseId: string;
  actor: UserProfile;
}): Promise<StudentAccessRejoinCase> {
  const { actor } = params;
  if (!canRemoveActiveChecklist(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Onboarding Team or Super Admin can remove active checklists.',
      'FORBIDDEN_CHECKLIST_REMOVAL'
    );
  }

  const activeTenant = tenantId(actor);
  const now = new Date().toISOString();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: existing, error: fetchErr } = await db
      .from('student_access_rejoin_cases')
      .select('*')
      .eq('id', params.caseId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();

    if (fetchErr || !existing) {
      throw new RevokeRejoinError(404, 'Revoke case not found.', 'CASE_NOT_FOUND');
    }

    if (
      existing.checklist_removal_status === 'Completed' ||
      existing.rejoin_case_status !== 'Pending Checklist Removal'
    ) {
      throw new RevokeRejoinError(
        409,
        'Checklist removal has already been completed for this case.',
        'INVALID_TRANSITION'
      );
    }

    // Check if an active onboarding checklist exists for this student
    const { data: activeOnb } = await db
      .from('onboarding_cases')
      .select('id, checklist_removed_for_revoke')
      .eq('student_id', existing.student_id)
      .eq('checklist_removed_for_revoke', false)
      .limit(1)
      .maybeSingle();

    const removalMode: 'removed_from_active' | 'marked_cleared' = activeOnb
      ? 'removed_from_active'
      : 'marked_cleared';

    if (activeOnb) {
      await db
        .from('onboarding_cases')
        .update({
          checklist_removed_for_revoke: true,
          checklist_removed_at: now,
          updated_at: now,
        })
        .eq('student_id', existing.student_id);
    }

    const { data: updated, error: updErr } = await db
      .from('student_access_rejoin_cases')
      .update({
        checklist_removal_status: 'Completed',
        checklist_removed_by: actor.id,
        checklist_removed_by_name: actor.full_name || actor.email || 'Onboarding Staff',
        checklist_removed_at: now,
        checklist_removal_mode: removalMode,
        rejoin_case_status: 'Wants to Rejoin',
        updated_at: now,
      })
      .eq('id', params.caseId)
      .eq('rejoin_case_status', 'Pending Checklist Removal')
      .select('*')
      .single();

    if (updErr || !updated) {
      throw new RevokeRejoinError(
        409,
        updErr?.message || 'Unable to complete checklist removal; state may have already changed.'
      );
    }

    const localOnbIdx = (store.onboardingCases || []).findIndex(
      (c) => c.student_id === existing.student_id && !c.checklist_removed_for_revoke
    );
    if (localOnbIdx !== -1) {
      store.onboardingCases[localOnbIdx] = {
        ...store.onboardingCases[localOnbIdx],
        checklist_removed_for_revoke: true,
        checklist_removed_at: now,
      };
    }

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action:
        removalMode === 'removed_from_active'
          ? 'REMOVE_ACTIVE_CHECKLIST_FOR_REVOKE'
          : 'MARK_CHECKLIST_CLEARED_FOR_REVOKE',
      module: 'Onboarding',
      record_id: existing.student_id,
      tenant_id: activeTenant,
      new_value: {
        case_id: params.caseId,
        checklist_removal_status: 'Completed',
        checklist_removal_mode: removalMode,
        rejoin_case_status: 'Wants to Rejoin',
      },
    });

    const [hydrated] = await hydrateRejoinCaseContacts(db, [
      updated as unknown as StudentAccessRejoinCase,
    ]);
    return hydrated;
  }

  // In-memory / Vitest store mode
  const idx = (store.studentAccessRejoinCases || []).findIndex(
    (c) => c.id === params.caseId && tenantId(c) === activeTenant
  );
  if (idx === -1) {
    throw new RevokeRejoinError(404, 'Revoke case not found.', 'CASE_NOT_FOUND');
  }
  const existing = store.studentAccessRejoinCases[idx];
  if (
    existing.checklist_removal_status === 'Completed' ||
    existing.rejoin_case_status !== 'Pending Checklist Removal'
  ) {
    throw new RevokeRejoinError(
      409,
      'Checklist removal has already been completed for this case.',
      'INVALID_TRANSITION'
    );
  }

  let hasActiveOnb = false;
  for (let i = 0; i < (store.onboardingCases || []).length; i++) {
    if (
      store.onboardingCases[i].student_id === existing.student_id &&
      !store.onboardingCases[i].checklist_removed_for_revoke
    ) {
      hasActiveOnb = true;
      store.onboardingCases[i] = {
        ...store.onboardingCases[i],
        checklist_removed_for_revoke: true,
        checklist_removed_at: now,
        updated_at: now,
      };
    }
  }

  const removalMode: 'removed_from_active' | 'marked_cleared' = hasActiveOnb
    ? 'removed_from_active'
    : 'marked_cleared';

  const updated: StudentAccessRejoinCase = {
    ...existing,
    checklist_removal_status: 'Completed',
    checklist_removed_by: actor.id,
    checklist_removed_by_name: actor.full_name || actor.email || 'Onboarding Staff',
    checklist_removed_at: now,
    checklist_removal_mode: removalMode,
    rejoin_case_status: 'Wants to Rejoin',
    updated_at: now,
  };
  store.studentAccessRejoinCases[idx] = updated;
  store.persist();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action:
      removalMode === 'removed_from_active'
        ? 'REMOVE_ACTIVE_CHECKLIST_FOR_REVOKE'
        : 'MARK_CHECKLIST_CLEARED_FOR_REVOKE',
    module: 'Onboarding',
    record_id: existing.student_id,
    tenant_id: activeTenant,
    new_value: {
      case_id: params.caseId,
      checklist_removal_status: 'Completed',
      checklist_removal_mode: removalMode,
      rejoin_case_status: 'Wants to Rejoin',
    },
  });

  return updated;
}

/**
 * PHASE 4: Sales logs a rejoin follow-up, updates planned rejoin date, or updates follow-up status.
 * Never restores student portal access automatically.
 */
export async function addRejoinFollowup(params: {
  caseId: string;
  followupStatus?: string | null;
  notes?: string | null;
  nextFollowupDate?: string | null;
  plannedRejoinDate?: string | null;
  idempotencyKey?: string | null;
  actor: UserProfile;
}): Promise<{ caseRecord: StudentAccessRejoinCase; followup: StudentRejoinFollowup }> {
  const { actor } = params;
  if (!canManageWantsToRejoin(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Sales or Super Admin can manage rejoin follow-ups.',
      'FORBIDDEN_FOLLOWUP'
    );
  }

  const activeTenant = tenantId(actor);
  const followupStatus = normalizeFollowupStatus(params.followupStatus);
  const notes = typeof params.notes === 'string' && params.notes.trim() ? params.notes.trim() : null;
  const nextFollowupDate = normalizeDateInput(params.nextFollowupDate);
  const plannedRejoinDate =
    params.plannedRejoinDate !== undefined ? normalizeDateInput(params.plannedRejoinDate) : undefined;
  const idempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : null;
  const now = new Date().toISOString();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: existing } = await db
      .from('student_access_rejoin_cases')
      .select('*')
      .eq('id', params.caseId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();

    if (!existing) {
      throw new RevokeRejoinError(404, 'Rejoin case not found.', 'CASE_NOT_FOUND');
    }
    if (
      !(await canActorAccessStudentForRevokeRejoin(
        actor,
        existing.student_id,
        activeTenant,
        existing
      ))
    ) {
      throw new RevokeRejoinError(
        403,
        'Forbidden: You can only add follow-ups for students assigned to you or your team.',
        'FORBIDDEN_UNASSIGNED_CASE'
      );
    }
    if (existing.rejoin_case_status !== 'Wants to Rejoin') {
      throw new RevokeRejoinError(
        409,
        `Cannot add rejoin follow-up while case status is "${existing.rejoin_case_status}".`,
        'INVALID_TRANSITION'
      );
    }

    if (idempotencyKey) {
      const { data: dup } = await db
        .from('student_rejoin_followups')
        .select('*')
        .eq('case_id', params.caseId)
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle();
      if (dup) {
        return {
          caseRecord: existing as unknown as StudentAccessRejoinCase,
          followup: dup as unknown as StudentRejoinFollowup,
        };
      }
    }

    const newFollowup = {
      id: randomUUID(),
      case_id: params.caseId,
      tenant_id: activeTenant,
      sales_user_id: actor.id,
      sales_user_name: actor.full_name || actor.email || 'Sales User',
      followup_date: now,
      followup_status: followupStatus,
      notes,
      next_followup_date: nextFollowupDate,
      planned_rejoin_date: plannedRejoinDate ?? existing.planned_rejoin_date ?? null,
      idempotency_key: idempotencyKey,
      created_at: now,
    };

    const { data: insertedFollowup, error: fErr } = await db
      .from('student_rejoin_followups')
      .insert(newFollowup)
      .select('*')
      .single();

    if (fErr) {
      throw new RevokeRejoinError(500, fErr.message || 'Failed to save follow-up.');
    }

    const casePatch: Record<string, any> = {
      followup_status: followupStatus,
      next_followup_date: nextFollowupDate,
      updated_at: now,
    };
    if (plannedRejoinDate !== undefined) {
      casePatch.planned_rejoin_date = plannedRejoinDate;
    }

    const { data: updatedCase, error: cErr } = await db
      .from('student_access_rejoin_cases')
      .update(casePatch)
      .eq('id', params.caseId)
      .select('*')
      .single();

    if (cErr) {
      throw new RevokeRejoinError(500, cErr.message || 'Failed to update rejoin case.');
    }

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'ADD_REJOIN_FOLLOWUP',
      module: 'CRM',
      record_id: existing.student_id,
      tenant_id: activeTenant,
      new_value: {
        case_id: params.caseId,
        followup_status: followupStatus,
        planned_rejoin_date: casePatch.planned_rejoin_date ?? existing.planned_rejoin_date,
        next_followup_date: nextFollowupDate,
        notes,
      },
    });

    const [hydratedCase] = await hydrateRejoinCaseContacts(db, [
      updatedCase as unknown as StudentAccessRejoinCase,
    ]);
    return {
      caseRecord: hydratedCase,
      followup: insertedFollowup as unknown as StudentRejoinFollowup,
    };
  }

  // In-memory / Vitest store mode
  const idx = (store.studentAccessRejoinCases || []).findIndex(
    (c) => c.id === params.caseId && tenantId(c) === activeTenant
  );
  if (idx === -1) {
    throw new RevokeRejoinError(404, 'Rejoin case not found.', 'CASE_NOT_FOUND');
  }
  const existing = store.studentAccessRejoinCases[idx];
  if (
    !(await canActorAccessStudentForRevokeRejoin(
      actor,
      existing.student_id,
      activeTenant,
      existing
    ))
  ) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: You can only add follow-ups for students assigned to you or your team.',
      'FORBIDDEN_UNASSIGNED_CASE'
    );
  }
  if (existing.rejoin_case_status !== 'Wants to Rejoin') {
    throw new RevokeRejoinError(
      409,
      `Cannot add rejoin follow-up while case status is "${existing.rejoin_case_status}".`,
      'INVALID_TRANSITION'
    );
  }

  if (idempotencyKey) {
    const dup = (store.studentRejoinFollowups || []).find(
      (f) => f.case_id === params.caseId && f.idempotency_key === idempotencyKey
    );
    if (dup) {
      return { caseRecord: existing, followup: dup };
    }
  }

  const createdFollowup: StudentRejoinFollowup = {
    id: randomUUID(),
    case_id: params.caseId,
    tenant_id: activeTenant,
    sales_user_id: actor.id,
    sales_user_name: actor.full_name || actor.email || 'Sales User',
    followup_date: now,
    followup_status: followupStatus,
    notes,
    next_followup_date: nextFollowupDate,
    planned_rejoin_date: plannedRejoinDate ?? existing.planned_rejoin_date ?? null,
    idempotency_key: idempotencyKey,
    created_at: now,
  };

  store.studentRejoinFollowups = [createdFollowup, ...(store.studentRejoinFollowups || [])];
  const updatedCase: StudentAccessRejoinCase = {
    ...existing,
    followup_status: followupStatus,
    next_followup_date: nextFollowupDate,
    planned_rejoin_date: plannedRejoinDate !== undefined ? plannedRejoinDate : existing.planned_rejoin_date,
    updated_at: now,
  };
  store.studentAccessRejoinCases[idx] = updatedCase;
  store.persist();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'ADD_REJOIN_FOLLOWUP',
    module: 'CRM',
    record_id: existing.student_id,
    tenant_id: activeTenant,
    new_value: {
      case_id: params.caseId,
      followup_status: followupStatus,
      planned_rejoin_date: updatedCase.planned_rejoin_date,
      next_followup_date: nextFollowupDate,
      notes,
    },
  });

  return { caseRecord: updatedCase, followup: createdFollowup };
}

/**
 * PHASE 5: Sales confirms final rejoining & restores student portal access.
 * Strictly forbidden for Onboarding Team. Requires Checklist Removal = Completed.
 */
export async function confirmStudentRejoin(params: {
  caseId: string;
  actualRejoinDate?: string | null;
  note?: string | null;
  actor: UserProfile;
}): Promise<StudentAccessRejoinCase> {
  const { actor } = params;
  if (!canConfirmRejoin(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Sales or Super Admin can confirm student rejoining.',
      'FORBIDDEN_REJOIN'
    );
  }

  const activeTenant = tenantId(actor);
  const actualRejoinDate =
    normalizeDateInput(params.actualRejoinDate) || new Date().toISOString().slice(0, 10);
  const rejoinNote = typeof params.note === 'string' && params.note.trim() ? params.note.trim() : null;
  const now = new Date().toISOString();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: existing } = await db
      .from('student_access_rejoin_cases')
      .select('*')
      .eq('id', params.caseId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();

    if (!existing) {
      throw new RevokeRejoinError(404, 'Rejoin case not found.', 'CASE_NOT_FOUND');
    }

    if (
      !(await canActorAccessStudentForRevokeRejoin(
        actor,
        existing.student_id,
        activeTenant,
        existing
      ))
    ) {
      throw new RevokeRejoinError(
        403,
        'Forbidden: You can only confirm rejoining for students assigned to you or your team.',
        'FORBIDDEN_UNASSIGNED_CASE'
      );
    }

    if (existing.rejoin_case_status === 'Rejoined') {
      throw new RevokeRejoinError(
        409,
        'Student has already been rejoined for this case.',
        'ALREADY_REJOINED'
      );
    }

    if (
      existing.checklist_removal_status !== 'Completed' ||
      existing.rejoin_case_status !== 'Wants to Rejoin'
    ) {
      throw new RevokeRejoinError(
        409,
        'Cannot confirm rejoining until Onboarding completes active checklist removal.',
        'CHECKLIST_REMOVAL_REQUIRED'
      );
    }

    const { data: updated, error: updErr } = await db
      .from('student_access_rejoin_cases')
      .update({
        access_status: 'Active',
        rejoin_case_status: 'Rejoined',
        rejoined_by: actor.id,
        rejoined_by_name: actor.full_name || actor.email || 'Sales User',
        rejoined_at: now,
        actual_rejoin_date: actualRejoinDate,
        rejoin_note: rejoinNote,
        updated_at: now,
      })
      .eq('id', params.caseId)
      .eq('rejoin_case_status', 'Wants to Rejoin')
      .select('*')
      .single();

    if (updErr || !updated) {
      throw new RevokeRejoinError(
        409,
        updErr?.message || 'Failed to confirm rejoining; case state may have changed.'
      );
    }

    const { data: stuRow } = await db
      .from('students')
      .update({
        portal_access_status: 'Active',
        portal_access_restored_at: now,
        updated_at: now,
      })
      .eq('id', existing.student_id)
      .select('user_id, email')
      .maybeSingle();

    if (stuRow?.user_id) {
      await db.from('profiles').update({ is_active: true, updated_at: now }).eq('id', stuRow.user_id);
      invalidateProfileCache(stuRow.user_id, stuRow.email);
    }

    const localIdx = (store.students || []).findIndex((s) => s.id === existing.student_id);
    if (localIdx !== -1) {
      store.students[localIdx] = {
        ...store.students[localIdx],
        portal_access_status: 'Active',
        portal_access_restored_at: now,
      };
    }

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'CONFIRM_STUDENT_REJOIN',
      module: 'Students',
      record_id: existing.student_id,
      tenant_id: activeTenant,
      new_value: {
        case_id: params.caseId,
        access_status: 'Active',
        rejoin_case_status: 'Rejoined',
        actual_rejoin_date: actualRejoinDate,
        rejoin_note: rejoinNote,
      },
    });

    const [hydrated] = await hydrateRejoinCaseContacts(db, [
      updated as unknown as StudentAccessRejoinCase,
    ]);
    return hydrated;
  }

  // In-memory / Vitest store mode
  const idx = (store.studentAccessRejoinCases || []).findIndex(
    (c) => c.id === params.caseId && tenantId(c) === activeTenant
  );
  if (idx === -1) {
    throw new RevokeRejoinError(404, 'Rejoin case not found.', 'CASE_NOT_FOUND');
  }
  const existing = store.studentAccessRejoinCases[idx];
  if (
    !(await canActorAccessStudentForRevokeRejoin(
      actor,
      existing.student_id,
      activeTenant,
      existing
    ))
  ) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: You can only confirm rejoining for students assigned to you or your team.',
      'FORBIDDEN_UNASSIGNED_CASE'
    );
  }
  if (existing.rejoin_case_status === 'Rejoined') {
    throw new RevokeRejoinError(
      409,
      'Student has already been rejoined for this case.',
      'ALREADY_REJOINED'
    );
  }
  if (
    existing.checklist_removal_status !== 'Completed' ||
    existing.rejoin_case_status !== 'Wants to Rejoin'
  ) {
    throw new RevokeRejoinError(
      409,
      'Cannot confirm rejoining until Onboarding completes active checklist removal.',
      'CHECKLIST_REMOVAL_REQUIRED'
    );
  }

  const updated: StudentAccessRejoinCase = {
    ...existing,
    access_status: 'Active',
    rejoin_case_status: 'Rejoined',
    rejoined_by: actor.id,
    rejoined_by_name: actor.full_name || actor.email || 'Sales User',
    rejoined_at: now,
    actual_rejoin_date: actualRejoinDate,
    rejoin_note: rejoinNote,
    updated_at: now,
  };
  store.studentAccessRejoinCases[idx] = updated;

  const sIdx = (store.students || []).findIndex((s) => s.id === existing.student_id);
  if (sIdx !== -1) {
    const stu = store.students[sIdx];
    store.students[sIdx] = {
      ...stu,
      portal_access_status: 'Active',
      portal_access_restored_at: now,
      updated_at: now,
    };
    if (stu.user_id) {
      const uIdx = (store.users || []).findIndex((u) => u.id === stu.user_id);
      if (uIdx !== -1) store.users[uIdx] = { ...store.users[uIdx], is_active: true };
      invalidateProfileCache(stu.user_id, stu.email);
    }
  }
  store.persist();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'CONFIRM_STUDENT_REJOIN',
    module: 'Students',
    record_id: existing.student_id,
    tenant_id: activeTenant,
    new_value: {
      case_id: params.caseId,
      access_status: 'Active',
      rejoin_case_status: 'Rejoined',
      actual_rejoin_date: actualRejoinDate,
      rejoin_note: rejoinNote,
    },
  });

  return updated;
}

export interface ListRejoinCasesFilters {
  view?: 'pending_checklist_removal' | 'wants_to_rejoin' | 'history' | 'all' | 'student';
  studentId?: string;
  search?: string;
  instituteId?: string;
  courseId?: string;
  salesPersonId?: string;
  followupStatus?: string;
  rejoinCaseStatus?: RejoinCaseStatus | string;
  plannedRejoinDate?: string;
}

/**
 * Lists revoke/rejoin cases scoped by role and view.
 * Critical rule: 'wants_to_rejoin' strictly excludes 'Pending Checklist Removal'.
 */
export async function listRejoinCases(
  actor: UserProfile,
  filters: ListRejoinCasesFilters = {}
): Promise<StudentAccessRejoinCase[]> {
  const view = filters.view || 'all';
  if (view === 'pending_checklist_removal' && !canRemoveActiveChecklist(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Onboarding Team or Super Admin can view pending checklist removals.',
      'FORBIDDEN_ONBOARDING_VIEW'
    );
  }
  if ((view === 'wants_to_rejoin' || view === 'history') && !canManageWantsToRejoin(actor.role)) {
    throw new RevokeRejoinError(
      403,
      'Forbidden: Only Sales or Super Admin can view Wants to Rejoin.',
      'FORBIDDEN_SALES_VIEW'
    );
  }

  const activeTenant = tenantId(actor);
  let cases: StudentAccessRejoinCase[] = [];
  let followupsByCase = new Map<string, StudentRejoinFollowup[]>();
  const activeChecklistStudents = new Set<string>();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('student_access_rejoin_cases')
      .select('*')
      .eq('tenant_id', activeTenant)
      .order('updated_at', { ascending: false });

    if (filters.studentId) {
      q = q.eq('student_id', filters.studentId);
    }

    const { data, error } = await q;
    if (error) {
      throw new RevokeRejoinError(500, error.message || 'Failed to load revoke/rejoin cases.');
    }
    cases = await hydrateRejoinCaseContacts(db, (data || []) as unknown as StudentAccessRejoinCase[]);

    if (cases.length > 0) {
      const caseIds = cases.map((c) => c.id);
      const studentIds = Array.from(new Set(cases.map((c) => c.student_id)));
      const [followupsRes, onbRes] = await Promise.all([
        db
          .from('student_rejoin_followups')
          .select('*')
          .in('case_id', caseIds)
          .order('created_at', { ascending: false }),
        db
          .from('onboarding_cases')
          .select('student_id, checklist_removed_for_revoke')
          .in('student_id', studentIds),
      ]);

      for (const f of (followupsRes.data || []) as unknown as StudentRejoinFollowup[]) {
        const list = followupsByCase.get(f.case_id) || [];
        list.push(f);
        followupsByCase.set(f.case_id, list);
      }
      for (const o of onbRes.data || []) {
        if (o.student_id && !o.checklist_removed_for_revoke) {
          activeChecklistStudents.add(String(o.student_id));
        }
      }
    }
  } else {
    cases = (store.studentAccessRejoinCases || []).filter((c) => tenantId(c) === activeTenant);
    if (filters.studentId) {
      cases = cases.filter((c) => c.student_id === filters.studentId);
    }
    for (const f of store.studentRejoinFollowups || []) {
      const list = followupsByCase.get(f.case_id) || [];
      list.push(f);
      followupsByCase.set(f.case_id, list);
    }
    for (const o of store.onboardingCases || []) {
      if (o.student_id && !o.checklist_removed_for_revoke) {
        activeChecklistStudents.add(o.student_id);
      }
    }
  }

  // Enrich with followups & checklist state
  cases = cases.map((c) => {
    const hasActiveChecklist = activeChecklistStudents.has(c.student_id);
    return {
      ...c,
      followups: followupsByCase.get(c.id) || [],
      has_active_checklist: hasActiveChecklist,
      checklist_status_label:
        c.checklist_removal_status === 'Completed'
          ? c.checklist_removal_mode === 'marked_cleared'
            ? 'Marked Cleared'
            : 'Removed'
          : hasActiveChecklist
            ? 'Active Checklist'
            : 'No Active Checklist',
    };
  });

  // View filtering
  if (view === 'pending_checklist_removal') {
    cases = cases.filter(
      (c) => c.rejoin_case_status === 'Pending Checklist Removal' && c.checklist_removal_status === 'Pending'
    );
  } else if (view === 'wants_to_rejoin') {
    // Critical rule: must NOT appear until checklist removal is Completed
    cases = cases.filter(
      (c) => c.rejoin_case_status === 'Wants to Rejoin' && c.checklist_removal_status === 'Completed'
    );
  } else if (view === 'history') {
    cases = cases.filter((c) => c.rejoin_case_status === 'Rejoined');
  }

  // MST-029 (STU-006, REJ-001): Enforce assignment, course, consultant, and institute scope
  if (actor.role !== 'super_admin' && actor.role !== 'admin' && actor.role !== 'onboarding_team') {
    const allowed: StudentAccessRejoinCase[] = [];
    for (const c of cases) {
      if (await canActorAccessStudentForRevokeRejoin(actor, c.student_id, activeTenant, c)) {
        allowed.push(c);
      }
    }
    cases = allowed;
  }

  // Additional filters
  if (filters.rejoinCaseStatus && filters.rejoinCaseStatus !== 'All') {
    cases = cases.filter((c) => c.rejoin_case_status === filters.rejoinCaseStatus);
  }
  if (filters.instituteId && filters.instituteId !== 'All') {
    cases = cases.filter(
      (c) => c.institute_id === filters.instituteId || c.institute_name === filters.instituteId
    );
  }
  if (filters.courseId && filters.courseId !== 'All') {
    cases = cases.filter((c) => c.course_id === filters.courseId || c.course_name === filters.courseId);
  }
  if (filters.salesPersonId && filters.salesPersonId !== 'All') {
    cases = cases.filter((c) => c.revoked_by === filters.salesPersonId);
  }
  if (filters.followupStatus && filters.followupStatus !== 'All') {
    cases = cases.filter((c) => c.followup_status === filters.followupStatus);
  }
  if (filters.plannedRejoinDate) {
    cases = cases.filter((c) => c.planned_rejoin_date === filters.plannedRejoinDate);
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    cases = cases.filter((c) => {
      const nameMatch = c.student_name?.toLowerCase().includes(q);
      const phoneMatch = c.mobile_number?.toLowerCase().includes(q);
      const digitMatch =
        qDigits.length >= 4 &&
        Boolean(c.mobile_number && c.mobile_number.replace(/\D/g, '').includes(qDigits));
      const admMatch = c.admission_number?.toLowerCase().includes(q);
      return Boolean(nameMatch || phoneMatch || digitMatch || admMatch);
    });
  }

  return cases;
}
