import { UserProfile, UserRole } from '@/types';
import { tenantId } from '@/lib/auth/tenant';
import { isUserActive } from '@/lib/auth/rbac';
import { getRoleLabel } from '@/lib/utils/role-labels';
import { matchesCourseId } from '@/lib/services/academics-service';

export interface EligibleConsultantOption {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  designation: string;
  specialization: string | null;
  assigned_course_ids: string[];
  tenant_id: string;
  institute_id: string | null;
  display_label: string;
}

export interface ConsultantFilterOptions {
  tenant?: string;
  instituteId?: string | null;
  courseId?: string | null;
  courseName?: string | null;
  courseNamesById?: Record<string, string>;
}

const CONSULTANT_ELIGIBLE_ROLES: UserRole[] = [
  'consultant',
  'trainer',
  'placement_coordinator',
];

const DEMO_CONSULTANT_IDS = new Set([
  'usr-superadmin',
  'usr-admin',
  'usr-trainer',
  'usr-trainer-01',
  'usr-trainer-02',
  'usr-counsellor',
  'usr-counsellor-01',
]);

const DEMO_CONSULTANT_EMAILS = new Set([
  'rajesh.sharma@next-generpsolutions.com',
  'priya.nair@next-generpsolutions.com',
  'vikram.rao@next-generpsolutions.com',
  'neha.patel@next-generpsolutions.com',
  'director@next-generpsolutions.com',
  'admin@next-generpsolutions.com',
  'trainer@next-generpsolutions.com',
  'trainer2@next-generpsolutions.com',
]);

/**
 * Identifies legacy seeded/demo staff records that must never appear in production dropdowns.
 */
export function isStaleDemoConsultant(user: {
  id?: string | null;
  email?: string | null;
  full_name?: string | null;
}): boolean {
  if (!user) return false;
  const id = (user.id || '').trim().toLowerCase();
  const email = (user.email || '').trim().toLowerCase();
  const name = (user.full_name || '').trim().toLowerCase();

  if (DEMO_CONSULTANT_IDS.has(id)) return true;
  if (email && DEMO_CONSULTANT_EMAILS.has(email)) return true;

  return (
    name === 'rajesh sharma (director)' ||
    name === 'priya nair (operations head)' ||
    name === 'vikram rao (sap fico lead)' ||
    name === 'neha patel (sap mm lead)'
  );
}

/**
 * Checks whether a user profile is active, non-deleted, and authorized to act as a consultant.
 */
export function isEligibleConsultant(user: UserProfile | null | undefined): boolean {
  if (!user || !isUserActive(user)) {
    return false;
  }

  const u = user as UserProfile & {
    deleted_at?: string | null;
    can_act_as_consultant?: boolean;
    designation?: string | null;
    specialization?: string | null;
  };

  if (u.deleted_at) {
    return false;
  }

  if (u.status && typeof u.status === 'string') {
    const normalizedStatus = u.status.trim().toLowerCase();
    if (
      normalizedStatus === 'inactive' ||
      normalizedStatus === 'deactivated' ||
      normalizedStatus === 'deleted'
    ) {
      return false;
    }
  }

  if (isStaleDemoConsultant(u)) {
    return false;
  }

  if (u.can_act_as_consultant === false) {
    return false;
  }

  if (u.can_act_as_consultant === true) {
    return true;
  }

  if (Array.isArray(u.permissions) && u.permissions.includes('mock_interviews:write')) {
    return true;
  }

  return CONSULTANT_ELIGIBLE_ROLES.includes(u.role);
}

/**
 * Enforces institute-level isolation for consultant visibility.
 */
export function isConsultantInInstituteScope(
  user: UserProfile,
  targetInstituteId: string | null | undefined
): boolean {
  if (!targetInstituteId) {
    return true;
  }

  if (user.role === 'super_admin' || user.tenant_wide_access === true) {
    return true;
  }

  const userInstitutes = new Set(
    [user.institute_id, ...(user.allowed_institutes || [])].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    )
  );

  if (userInstitutes.size === 0) {
    return true;
  }

  return userInstitutes.has(targetInstituteId);
}

/**
 * Filters consultants by course/module assignment when the consultant has scoped course IDs.
 */
export function matchesCourseFilter(
  user: UserProfile,
  courseId: string | null | undefined
): boolean {
  if (!courseId) {
    return true;
  }

  if (Array.isArray(user.assigned_course_ids) && user.assigned_course_ids.length > 0) {
    return user.assigned_course_ids.some((id) => matchesCourseId(id, courseId));
  }

  return true;
}

/**
 * Resolves display designation and specialization from profile metadata and assigned courses.
 */
export function formatConsultantOption(
  user: UserProfile,
  courseNamesById: Record<string, string> = {},
  hasNameCollision = false
): EligibleConsultantOption {
  const u = user as UserProfile & {
    designation?: string | null;
    specialization?: string | null;
  };

  const designation =
    (typeof u.designation === 'string' && u.designation.trim()) ||
    getRoleLabel(user.role);

  const courseLabels = (user.assigned_course_ids || [])
    .map((id) => courseNamesById[id])
    .filter((name): name is string => Boolean(name && name.trim()));

  const specialization =
    (typeof u.specialization === 'string' && u.specialization.trim()) ||
    (courseLabels.length > 0 ? courseLabels.join(', ') : null);

  const specSuffix = specialization ? ` • ${specialization}` : '';
  const emailSuffix = hasNameCollision && user.email ? ` (${user.email})` : '';
  const display_label = `${user.full_name}${emailSuffix} — ${designation}${specSuffix}`;

  return {
    id: user.id,
    full_name: user.full_name,
    email: user.email,
    role: user.role,
    designation,
    specialization,
    assigned_course_ids: Array.isArray(user.assigned_course_ids) ? user.assigned_course_ids : [],
    tenant_id: tenantId(user),
    institute_id: user.institute_id || null,
    display_label,
  };
}

/**
 * Filters, isolates, deduplicates, and formats eligible consultants.
 */
export function getEligibleConsultants(
  users: UserProfile[],
  options: ConsultantFilterOptions = {}
): EligibleConsultantOption[] {
  if (!Array.isArray(users)) {
    return [];
  }

  const targetTenant = options.tenant || 'default';
  const targetInstituteId = options.instituteId || null;
  const targetCourseId = options.courseId || null;
  const courseNamesById = options.courseNamesById || {};

  const filtered = users.filter((u) => {
    if (!u) return false;
    if (tenantId(u) !== targetTenant) return false;
    if (!isEligibleConsultant(u)) return false;
    if (!isConsultantInInstituteScope(u, targetInstituteId)) return false;
    if (!matchesCourseFilter(u, targetCourseId)) return false;
    return true;
  });

  // Deduplicate by id and normalized email
  const seenIds = new Set<string>();
  const seenEmails = new Set<string>();
  const deduplicated: UserProfile[] = [];

  for (const u of filtered) {
    const emailKey = (u.email || '').trim().toLowerCase();
    if (seenIds.has(u.id)) continue;
    if (emailKey && seenEmails.has(emailKey)) continue;

    seenIds.add(u.id);
    if (emailKey) seenEmails.add(emailKey);
    deduplicated.push(u);
  }

  const nameCounts = new Map<string, number>();
  for (const u of deduplicated) {
    const key = (u.full_name || '').trim().toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }

  return deduplicated
    .map((u) => {
      const key = (u.full_name || '').trim().toLowerCase();
      return formatConsultantOption(u, courseNamesById, (nameCounts.get(key) || 0) > 1);
    })
    .sort((a, b) => {
      const nameCmp = a.full_name.localeCompare(b.full_name);
      if (nameCmp !== 0) return nameCmp;
      return a.email.localeCompare(b.email);
    });
}

/**
 * Fetches authoritative active consultants from the live API.
 * Never falls back to hardcoded demo data or local store on error.
 */
export async function fetchAuthoritativeConsultants(params: {
  studentId?: string;
  courseId?: string | null;
  instituteId?: string | null;
}): Promise<EligibleConsultantOption[]> {
  const search = new URLSearchParams();
  if (params.studentId) search.set('student_id', params.studentId);
  if (params.courseId) search.set('course_id', params.courseId);
  if (params.instituteId) search.set('institute_id', params.instituteId);

  const query = search.toString();
  const url = query ? `/api/consultants?${query}` : '/api/consultants';

  const res = await fetch(url, { cache: 'no-store' });
  const data = await res.json().catch(() => null);

  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'Failed to load active consultants from server.');
  }

  return Array.isArray(data.consultants) ? data.consultants : [];
}

/**
 * Validates and resolves an explicitly selected consultant for a student/admission.
 */
export function resolveValidatedConsultant(
  consultantId: string | null | undefined,
  users: UserProfile[],
  options: { tenant?: string; instituteId?: string | null; courseId?: string | null } = {}
): UserProfile | null {
  const trimmed = typeof consultantId === 'string' ? consultantId.trim() : '';
  if (!trimmed) return null;

  const targetTenant = options.tenant || 'default';
  const consultant = (users || []).find((u) => u.id === trimmed);
  if (!consultant || tenantId(consultant) !== targetTenant || !isEligibleConsultant(consultant)) {
    throw new Error('Selected consultant is inactive, deleted, or not authorized.');
  }
  if (!isConsultantInInstituteScope(consultant, options.instituteId || null)) {
    throw new Error('Selected consultant does not belong to the student institute.');
  }
  if (!matchesCourseFilter(consultant, options.courseId || null)) {
    throw new Error('Selected consultant is not assigned to the selected course.');
  }
  return consultant;
}
