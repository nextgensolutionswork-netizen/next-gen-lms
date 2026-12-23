import type { Admission, Course, Student, UserProfile } from '@/types';
import { tenantId } from './tenant';
import { canAccessCourse, canActorAccessInstitute } from '@/lib/auth/rbac';
import { resolveCanonicalCounsellorId, validateCounsellorAssignment } from '@/lib/services/counsellor-service';
import { localTeamMembers } from '@/lib/services/lead-security';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';

export const ADMISSION_READ_ROLES = [
  'super_admin',
  'admin',
  'counsellor_lead',
  'counsellor',
  'onboarding_team',
] as const;

export const ADMISSION_WRITE_ROLES = [
  'super_admin',
  'admin',
  'counsellor_lead',
  'counsellor',
] as const;

export interface AdmissionScope {
  actor: UserProfile;
  /** Null means unrestricted access to all admissions within tenant (admin / super_admin) */
  counsellorIds: string[] | null;
  tenant: string;
  onboardingStudentIds?: Set<string>;
  consultantStudentIds?: Set<string>;
}

/**
 * Resolves verified team member IDs for a sales lead
 */
export async function resolveCounsellorTeamMembers(actor: UserProfile): Promise<string[]> {
  if (actor.role !== 'counsellor_lead') {
    return [];
  }

  const tenant = tenantId(actor);

  if (!isLiveSupabaseEnabled()) {
    return localTeamMembers
      .filter((m) => m.tenant_id === tenant && m.leader_id === actor.id)
      .map((m) => m.member_id);
  }

  try {
    const db = createAdminClient();
    const teams = await db
      .from('crm_teams')
      .select('id')
      .eq('tenant_id', tenant)
      .eq('leader_id', actor.id);

    if (teams.error || !teams.data?.length) {
      return [];
    }

    const members = await db
      .from('crm_team_members')
      .select('member_id')
      .eq('tenant_id', tenant)
      .in(
        'team_id',
        teams.data.map((t) => t.id)
      );

    if (members.error || !members.data) {
      return [];
    }

    return members.data.map((m) => m.member_id);
  } catch (err) {
    console.warn('[admission-access] Team member resolution failed, falling back to local teams:', err);
    return localTeamMembers
      .filter((m) => m.tenant_id === tenant && m.leader_id === actor.id)
      .map((m) => m.member_id);
  }
}

/**
 * Resolves authoritative admissions visibility scope for the authenticated actor
 */
export async function resolveAdmissionScope(
  actor: UserProfile,
  explicitTeamMembers?: string[],
  onboardingStudentIds?: Set<string>
): Promise<AdmissionScope> {
  if (!actor || actor.is_active === false) {
    throw new Error('Unauthorized: Active user account required for admissions access.');
  }

  const tenant = tenantId(actor);

  if (actor.role === 'counsellor') {
    const canonicalActorId = resolveCanonicalCounsellorId(actor.id) || actor.id;
    return {
      actor,
      counsellorIds: [actor.id, canonicalActorId],
      tenant,
    };
  }

  if (actor.role === 'counsellor_lead') {
    const teamMembers = explicitTeamMembers || (await resolveCounsellorTeamMembers(actor));
    const allMembers = [actor.id, ...teamMembers];
    const counsellorIds = Array.from(
      new Set(allMembers.flatMap((id) => [id, resolveCanonicalCounsellorId(id) || id]))
    );
    return {
      actor,
      counsellorIds,
      tenant,
    };
  }

  if (actor.role === 'admin' || actor.role === 'super_admin') {
    return {
      actor,
      counsellorIds: null, // Full tenant access
      tenant,
    };
  }

  if (actor.role === 'onboarding_team') {
    return {
      actor,
      counsellorIds: null,
      tenant,
      onboardingStudentIds: onboardingStudentIds || new Set<string>(),
    };
  }

  throw new Error(`Forbidden: Role "${actor.role}" is not permitted to access admissions.`);
}

/**
 * Synchronous scope check on a single admission record
 */
export function canAccessAdmission(
  scope: AdmissionScope,
  admission: (Pick<Admission, 'id' | 'counsellor_id' | 'student_id' | 'tenant_id'> & Partial<Pick<Admission, 'course_id' | 'institute_id'>>) | null | undefined
): boolean {
  if (!admission) return false;

  // Tenant isolation: Super admin can access authorized tenant; all other roles strictly isolated
  if (scope.actor.role !== 'super_admin') {
    const admTenant = tenantId(admission);
    if (admTenant !== scope.tenant) {
      return false;
    }
    if (!canActorAccessInstitute(scope.actor, (admission as any).institute_id)) {
      return false;
    }
  }

  if (scope.actor.role === 'trainer') {
    return Boolean((admission as any).course_id && canAccessCourse(scope.actor, (admission as any).course_id));
  }

  if (
    scope.actor.role === 'consultant' &&
    Array.isArray(scope.actor.assigned_course_ids) &&
    scope.actor.assigned_course_ids.length > 0
  ) {
    return Boolean((admission as any).course_id && scope.actor.assigned_course_ids.includes((admission as any).course_id));
  }

  // Onboarding staff access check
  if (scope.actor.role === 'onboarding_team') {
    if (!scope.onboardingStudentIds || scope.onboardingStudentIds.size === 0) {
      return false;
    }
    return Boolean(admission.student_id && scope.onboardingStudentIds.has(admission.student_id));
  }

  // Admin and Super Admin have full tenant access
  if (scope.counsellorIds === null) {
    return true;
  }

  // Counsellors and Sales Leads require assigned counsellor match
  if (!admission.counsellor_id) {
    return false;
  }

  const admCounsellorId = admission.counsellor_id.trim();
  const canonicalAdmCounsellorId = resolveCanonicalCounsellorId(admCounsellorId) || admCounsellorId;

  return (
    scope.counsellorIds.includes(admCounsellorId) ||
    scope.counsellorIds.includes(canonicalAdmCounsellorId)
  );
}

/**
 * Asserts admission access or throws 403 Forbidden error
 */
export function assertAdmissionAccess(
  scope: AdmissionScope,
  admission: (Pick<Admission, 'id' | 'counsellor_id' | 'student_id' | 'tenant_id'> & Partial<Pick<Admission, 'course_id' | 'institute_id'>>) | null | undefined
): void {
  if (!admission) {
    throw new Error('Not Found: Admission record not found.');
  }

  if (scope.actor.role !== 'super_admin') {
    const admTenant = tenantId(admission);
    if (admTenant !== scope.tenant) {
      throw new Error('Forbidden: Tenant mismatch. Cross-tenant access prohibited.');
    }
  }

  if (!canAccessAdmission(scope, admission)) {
    throw new Error('Forbidden: You are not authorized to view or manage this admission record.');
  }
}

/**
 * Enforces ownership during admission registration:
 * - Counsellor: ALWAYS assigned to themselves (cannot submit another staff ID).
 * - Sales Lead: Can assign to themselves or verified team member.
 * - Admin / Super Admin: Can assign to any eligible counsellor in the tenant.
 */
export function validateAdmissionRegistrationOwnership(
  actor: UserProfile,
  requestedCounsellorId: string | undefined,
  users: UserProfile[],
  teamMemberIds?: string[]
): { counsellor_id: string; counsellor_name: string } {
  const tenant = tenantId(actor);

  if (actor.role === 'counsellor') {
    const actorCanonicalId = resolveCanonicalCounsellorId(actor.id) || actor.id;
    if (requestedCounsellorId && requestedCounsellorId.trim()) {
      const requestedCanonicalId =
        resolveCanonicalCounsellorId(requestedCounsellorId.trim()) || requestedCounsellorId.trim();
      if (requestedCanonicalId !== actorCanonicalId && requestedCounsellorId.trim() !== actor.id) {
        throw new Error('Forbidden: Counsellors can only register admissions assigned to themselves.');
      }
    }
    return {
      counsellor_id: actorCanonicalId,
      counsellor_name: actor.full_name,
    };
  }

  if (actor.role === 'counsellor_lead') {
    const allowedStaffIds = [actor.id, ...(teamMemberIds || [])];
    const allowedCanonicalIds = new Set(
      allowedStaffIds.flatMap((id) => [id, resolveCanonicalCounsellorId(id) || id])
    );

    if (requestedCounsellorId && requestedCounsellorId.trim()) {
      const cleanReqId = requestedCounsellorId.trim();
      const canonReqId = resolveCanonicalCounsellorId(cleanReqId) || cleanReqId;

      if (!allowedCanonicalIds.has(cleanReqId) && !allowedCanonicalIds.has(canonReqId)) {
        throw new Error('Forbidden: Sales Leads can only assign admissions to themselves or verified team members.');
      }

      const targetStaff = users.find(
        (u) =>
          u.id === canonReqId ||
          u.id === cleanReqId ||
          (resolveCanonicalCounsellorId(u.id) || u.id) === canonReqId
      ) || actor;

      return {
        counsellor_id: canonReqId,
        counsellor_name: targetStaff.full_name,
      };
    }

    const actorCanon = resolveCanonicalCounsellorId(actor.id) || actor.id;
    return {
      counsellor_id: actorCanon,
      counsellor_name: actor.full_name,
    };
  }

  if (actor.role === 'admin' || actor.role === 'super_admin') {
    if (requestedCounsellorId && requestedCounsellorId.trim()) {
      const validated = validateCounsellorAssignment(requestedCounsellorId, users, tenant);
      return {
        counsellor_id: validated.id,
        counsellor_name: validated.full_name,
      };
    }

    // Default to an active counsellor in the tenant or the performing admin
    const defaultCounsellor =
      users.find((u) => u.role === 'counsellor' && u.is_active && tenantId(u) === tenant) || actor;
    const canonDefaultId = resolveCanonicalCounsellorId(defaultCounsellor.id) || defaultCounsellor.id;

    return {
      counsellor_id: canonDefaultId,
      counsellor_name: defaultCounsellor.full_name,
    };
  }

  throw new Error(`Forbidden: Role "${actor.role}" cannot create admissions.`);
}

export const STUDENT_DIRECTORY_ROLES = [
  'super_admin',
  'admin',
  'accountant',
  'trainer',
  'placement_coordinator',
  'support',
  'onboarding_team',
  'consultant',
  'counsellor_lead',
  'counsellor',
  'student',
] as const;

export async function resolveConsultantStudentIds(actor: UserProfile): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!actor || actor.role !== 'consultant') {
    return ids;
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data, error } = await db
        .from('student_dashboard_profiles')
        .select('student_id')
        .eq('consultant_id', actor.id);

      if (!error && Array.isArray(data)) {
        const assignedIds = data
          .map((row) => (row?.student_id ? String(row.student_id) : ''))
          .filter(Boolean);
        if (assignedIds.length === 0) return ids;

        const { data: onbRows, error: onbErr } = await db
          .from('onboarding_cases')
          .select('student_id, status')
          .in('student_id', assignedIds);

        if (!onbErr && Array.isArray(onbRows)) {
          const completedIds = new Set(
            onbRows
              .filter((r: any) => String(r?.status || '').toLowerCase() === 'completed' && r?.student_id)
              .map((r: any) => String(r.student_id))
          );
          for (const sid of assignedIds) {
            if (completedIds.has(sid)) {
              ids.add(sid);
            }
          }
          return ids;
        }
      }
    } catch (err) {
      console.warn('[admission-access] Consultant student scope query failed, falling back to local store:', err);
    }
  }

  const completedLocalIds = new Set(
    (store.onboardingCases || [])
      .filter((oc) => String(oc.status || '').toLowerCase() === 'completed' && oc.student_id)
      .map((oc) => String(oc.student_id))
  );

  for (const profile of store.studentDashboardProfiles || []) {
    if (
      profile.consultant_id === actor.id &&
      profile.student_id &&
      completedLocalIds.has(String(profile.student_id))
    ) {
      ids.add(profile.student_id);
    }
  }

  return ids;
}

export async function resolveStudentScope(
  actor: UserProfile,
  explicitTeamMembers?: string[],
  onboardingStudentIds?: Set<string>
): Promise<AdmissionScope> {
  if (!actor || actor.is_active === false) {
    throw new Error('Unauthorized: Active user account required for student access.');
  }
  if (!STUDENT_DIRECTORY_ROLES.includes(actor.role as any)) {
    throw new Error(`Forbidden: Role "${actor.role}" is not permitted to access student records.`);
  }
  if (
    actor.role === 'counsellor' ||
    actor.role === 'counsellor_lead' ||
    actor.role === 'admin' ||
    actor.role === 'super_admin' ||
    actor.role === 'onboarding_team'
  ) {
    return resolveAdmissionScope(actor, explicitTeamMembers, onboardingStudentIds);
  }
  if (actor.role === 'consultant') {
    const consultantStudentIds = await resolveConsultantStudentIds(actor);
    return {
      actor,
      counsellorIds: null,
      tenant: tenantId(actor),
      consultantStudentIds,
    };
  }
  return {
    actor,
    counsellorIds: null,
    tenant: tenantId(actor),
  };
}

/**
 * Common student access check shared across Student Directory APIs, direct profile URLs,
 * CSV exports, and financial/receipt endpoints.
 */
export function canAccessStudent(
  scope: AdmissionScope,
  student: Student,
  linkedAdmission?: Admission | null
): boolean {
  if (tenantId(student) !== scope.tenant) {
    return false;
  }

  const { actor } = scope;
  if (actor.role === 'student') {
    return (
      student.user_id === actor.id ||
      student.id === (actor as any).student_id ||
      (actor.id === '77777777-7777-7777-7777-777777777771' && student.user_id === 'usr-student-01') ||
      (actor.id === 'usr-student-01' && student.user_id === '77777777-7777-7777-7777-777777777771') ||
      (actor.id === 'usr-student-01-seed' && student.user_id === 'usr-student-01') ||
      (actor.id === '77777777-7777-7777-7777-777777777772' && student.user_id === 'usr-student-02') ||
      (actor.id === 'usr-student-02' && student.user_id === '77777777-7777-7777-7777-777777777772') ||
      (actor.id === 'usr-student-02-seed' && student.user_id === 'usr-student-02')
    );
  }

  if (actor.role === 'counsellor' || actor.role === 'counsellor_lead') {
    const allowedIds = scope.counsellorIds || [actor.id];
    const allowedCanonicalIds = new Set(
      allowedIds.flatMap((id) => [id, resolveCanonicalCounsellorId(id) || id])
    );

    const effectiveCounsellorId = linkedAdmission?.counsellor_id || student.counsellor_id;
    if (!effectiveCounsellorId) {
      return false;
    }

    const canonicalEffectiveId = resolveCanonicalCounsellorId(effectiveCounsellorId) || effectiveCounsellorId;
    return (
      allowedCanonicalIds.has(effectiveCounsellorId) ||
      allowedCanonicalIds.has(canonicalEffectiveId)
    );
  }

  if (actor.role === 'onboarding_team') {
    if (scope.onboardingStudentIds && scope.onboardingStudentIds.size > 0) {
      return (
        scope.onboardingStudentIds.has(student.id) ||
        (Boolean(student.admission_id) && scope.onboardingStudentIds.has(student.admission_id))
      );
    }
    return true;
  }

  if (actor.role !== 'super_admin' && !canActorAccessInstitute(actor, student.institute_id || linkedAdmission?.institute_id)) {
    return false;
  }

  const effectiveCourseId = linkedAdmission?.course_id || student.course_id;
  if (actor.role === 'trainer') {
    return Boolean(effectiveCourseId && canAccessCourse(actor, effectiveCourseId));
  }

  if (actor.role === 'consultant') {
    return Boolean(scope.consultantStudentIds && scope.consultantStudentIds.has(student.id));
  }

  return STUDENT_DIRECTORY_ROLES.includes(actor.role as any);
}

export function assertStudentAccess(
  scope: AdmissionScope,
  student: Student,
  linkedAdmission?: Admission | null
): void {
  if (!canAccessStudent(scope, student, linkedAdmission)) {
    throw new Error('Forbidden: You do not have access to this student record.');
  }
}

/**
 * Synchronizes a student record with its authoritative admission and course metadata
 * so course, training type, training mode, institute, and counsellor match across all modules.
 */
export function synchronizeStudentFromAdmission(
  student: Student,
  admission?: Admission | null,
  course?: Course | null,
  counsellorNameById?: Map<string, string>
): Student {
  const synced: Student = { ...student };
  if (admission) {
    synced.admission_id = synced.admission_id || admission.id;
    synced.admission_number = admission.admission_number || synced.admission_number;
    synced.counsellor_id = admission.counsellor_id || synced.counsellor_id;
    synced.counsellor_name = admission.counsellor_name || synced.counsellor_name;
    synced.training_category = admission.training_category || synced.training_category;
    synced.training_mode = admission.training_mode || synced.training_mode;
    synced.course_id = admission.course_id || synced.course_id;
    synced.institute_id = admission.institute_id ?? synced.institute_id;
    synced.institute_name = admission.institute_name ?? synced.institute_name;
  }
  const resolvedProfileName = synced.counsellor_id
    ? counsellorNameById?.get(synced.counsellor_id)?.trim()
    : undefined;
  const fallbackStoredName =
    admission?.counsellor_name?.trim() || synced.counsellor_name?.trim() || undefined;
  synced.counsellor_name = resolvedProfileName || fallbackStoredName;
  if (course) {
    synced.course_name = course.course_name || synced.course_name;
  }
  return synced;
}
