import { tenantId } from '@/lib/auth/tenant';
import type { Student, UserProfile } from '@/types';

function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export interface StudentOwnershipActor {
  id?: string | null;
  email?: string | null;
  tenant_id?: string | null;
  student_id?: string | null;
}

/**
 * OBS-AUTH-002: Deterministic, tenant-scoped student ownership resolution.
 * - Matches strictly by authoritative `user_id === actor.id` or `id === actor.id`
 *   (or explicit `actor.student_id`) within the actor's tenant first.
 * - Duplicate authoritative matches fail closed (returns undefined).
 * - Legacy email fallback applies ONLY when no authoritative ID match exists,
 *   the student record has NO conflicting `user_id`, AND exactly one record
 *   matches the normalized email within the actor's tenant.
 */
export function resolveOwnStudent<T extends Partial<Student>>(
  students: T[] | null | undefined,
  actor: StudentOwnershipActor | UserProfile | null | undefined
): T | undefined {
  if (!actor || !Array.isArray(students) || students.length === 0) {
    return undefined;
  }

  const actorId = typeof actor.id === 'string' ? actor.id.trim() : '';
  const actorStudentId =
    typeof (actor as StudentOwnershipActor).student_id === 'string'
      ? (actor as StudentOwnershipActor).student_id!.trim()
      : '';
  const actorEmail = normalizeEmail(actor.email);
  const actorTenant = tenantId({ tenant_id: actor.tenant_id || undefined });

  const inTenant = students.filter(
    (s) => s && tenantId({ tenant_id: s.tenant_id }) === actorTenant
  );

  // 1. Authoritative user_id match (highest precedence)
  if (actorId) {
    const byUserId = inTenant.filter((s) => s.user_id === actorId);
    if (byUserId.length === 1) return byUserId[0];
    if (byUserId.length > 1) return undefined;

    // 2. Direct student record id match (legacy accounts where student.id === user.id)
    const byId = inTenant.filter(
      (s) => s.id === actorId && (!s.user_id || s.user_id === actorId)
    );
    if (byId.length === 1) return byId[0];
    if (byId.length > 1) return undefined;
  }

  // 3. Explicit actor.student_id (when present on session profile)
  if (actorStudentId) {
    const byStudentId = inTenant.filter(
      (s) => s.id === actorStudentId && (!s.user_id || s.user_id === actorId)
    );
    if (byStudentId.length === 1) return byStudentId[0];
    if (byStudentId.length > 1) return undefined;
  }

  // 4. Legacy email fallback ONLY for unlinked records (!s.user_id) with unique match in tenant
  if (actorEmail) {
    const byUnlinkedEmail = inTenant.filter(
      (s) => !s.user_id && normalizeEmail(s.email) === actorEmail
    );
    if (byUnlinkedEmail.length === 1) return byUnlinkedEmail[0];
  }

  return undefined;
}
