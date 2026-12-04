import { UserProfile } from '@/types';
import { DEFAULT_INSTITUTES } from '@/lib/constants/institutes';

// Untagged records belong only to the original single-institute installation.
// They must never become visible to a newly provisioned tenant.
export const LEGACY_TENANT = 'default';
export function tenantId(record: { tenant_id?: string | null }): string {
  return record.tenant_id || LEGACY_TENANT;
}
export function assertSameTenant(actor: UserProfile, record: { tenant_id?: string | null }): void {
  if (tenantId(actor) !== tenantId(record)) throw new Error('Access denied: Record belongs to another tenant.');
}
export function isAccountsUser(user?: UserProfile): boolean {
  return !!user && user.is_active !== false && ['accountant', 'admin', 'super_admin'].includes(user.role);
}

/**
 * Normalizes the actor's allowed institute IDs from trusted server profile fields.
 */
export function getActorAllowedInstitutes(actor?: Partial<UserProfile> | null): string[] {
  if (!actor) return [];
  const raw = [
    actor.institute_id,
    ...(Array.isArray(actor.allowed_institutes) ? actor.allowed_institutes : []),
  ];
  return Array.from(
    new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()))
  );
}

/**
 * Only active super_admin or explicitly authorized non-student staff with tenant_wide_access === true
 * can read across institutes within the same tenant.
 */
export function isActorUnrestrictedInstitute(actor?: Partial<UserProfile> | null): boolean {
  if (!actor || actor.is_active === false || !actor.role) return false;
  if (actor.role === 'super_admin') return true;
  return actor.role !== 'student' && actor.tenant_wide_access === true;
}

/**
 * Fail-closed tenant + multi-institute authorization check.
 */
export function canAccessInstituteRecord(
  actor: Partial<UserProfile> | null | undefined,
  record: { tenant_id?: string | null; institute_id?: string | null } | null | undefined
): boolean {
  if (!actor || actor.is_active === false || !actor.role || !record) return false;

  if (actor.role !== 'super_admin' && tenantId(actor) !== tenantId(record)) {
    return false;
  }

  if (isActorUnrestrictedInstitute(actor)) {
    return true;
  }

  const allowedInstitutes = getActorAllowedInstitutes(actor);
  if (allowedInstitutes.length === 0) {
    return false;
  }

  const recordInst = typeof record.institute_id === 'string' ? record.institute_id.trim() : '';
  if (!recordInst) {
    return false;
  }

  return allowedInstitutes.includes(recordInst);
}

export function assertInstituteAccess(
  actor: Partial<UserProfile> | null | undefined,
  record: { tenant_id?: string | null; institute_id?: string | null } | null | undefined
): void {
  if (!canAccessInstituteRecord(actor, record)) {
    throw new Error('Forbidden: Institute access denied.');
  }
}

/**
 * Resolves a safe institute filter for list/dashboard endpoints:
 * - Client-supplied institute_id filters never widen authorization beyond allowed institutes.
 * - Returns null when unrestricted across tenant; returns a non-empty array when scoped; returns ['__DENY__'] if requested filter is unauthorized.
 */
export function normalizeRequestedInstituteId(requestedInstituteId?: string | null): string | null {
  const clean = requestedInstituteId?.trim();
  if (!clean || clean === 'All') return null;
  const lower = clean.toLowerCase();
  if (lower === 'technopad') return 'inst-tecopad';
  const match = DEFAULT_INSTITUTES.find(
    (inst) =>
      inst.id.toLowerCase() === lower ||
      inst.name.toLowerCase() === lower ||
      (inst.code || '').toLowerCase() === lower
  );
  return match ? match.id : clean;
}

export function resolveAuthorizedInstituteFilter(
  actor: Partial<UserProfile> | null | undefined,
  requestedInstituteId?: string | null
): string[] | null {
  const normalizedReq = normalizeRequestedInstituteId(requestedInstituteId);

  if (isActorUnrestrictedInstitute(actor)) {
    return normalizedReq === null ? null : [normalizedReq];
  }

  const allowed = getActorAllowedInstitutes(actor);
  if (allowed.length === 0) {
    return [];
  }

  if (normalizedReq === null) {
    return allowed;
  }

  return allowed.includes(normalizedReq) ? [normalizedReq] : [];
}
