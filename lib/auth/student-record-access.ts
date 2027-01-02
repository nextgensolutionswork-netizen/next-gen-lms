import { NextResponse } from 'next/server';
import {
  canAccessStudent,
  resolveCounsellorTeamMembers,
  resolveStudentScope,
} from '@/lib/auth/admission-access';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import type { Admission, Student, UserProfile } from '@/types';

const SAFE_STUDENT_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StudentRecordAuthResult =
  | {
      ok: true;
      student: Student;
      studentId: string;
      tenant: string;
      errorResponse: null;
    }
  | {
      ok: false;
      student: null;
      studentId: null;
      tenant: null;
      errorResponse: NextResponse;
    };

/**
 * MST-026 (STU-001, STU-002): Authoritative tenant- and assignment-scoped access check
 * for student sub-resource endpoints (conversations, follow-ups).
 *
 * - Validates and normalizes the student identifier.
 * - Resolves the student record from authoritative local/live storage (no email fallback).
 * - Enforces strict tenant isolation for all roles.
 * - Enforces deterministic student ownership via `resolveOwnStudent()` for students.
 * - Enforces counsellor/lead team, trainer course, consultant, and institute scope via
 *   `resolveStudentScope()` + `canAccessStudent()` for all staff roles.
 */
export async function authorizeStudentSubResource(
  actor: UserProfile,
  rawId: string,
  actionLabel = 'access this student record'
): Promise<StudentRecordAuthResult> {
  if (!actor || actor.is_active === false) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Forbidden: Active user account is required.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  let decodedId = '';
  try {
    decodedId = decodeURIComponent(String(rawId || '')).trim();
  } catch {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Invalid student identifier.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  if (!decodedId || !SAFE_STUDENT_ID_RE.test(decodedId)) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Invalid student identifier.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  const actorTenant = tenantId(actor);
  const localStudents = store.students || [];

  // Prefer exact ID match in the actor's tenant first; fall back to cross-tenant
  // presence check only so we return 403 rather than leaking existence across tenants.
  const localMatches = localStudents.filter((s) => s && s.id === decodedId);
  let student: Student | undefined =
    localMatches.find((s) => tenantId(s) === actorTenant) || localMatches[0];

  if (localMatches.length > 1 && localMatches.filter((s) => tenantId(s) === actorTenant).length > 1) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Forbidden: Ambiguous student identifier.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  if (!student && isLiveSupabaseEnabled()) {
    if (!UUID_RE.test(decodedId)) {
      return {
        ok: false,
        student: null,
        studentId: null,
        tenant: null,
        errorResponse: NextResponse.json(
          { success: false, error: 'Student not found.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        ),
      };
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from('students')
      .select(
        'id, tenant_id, user_id, email, counsellor_id, course_id, admission_id, institute_id'
      )
      .eq('id', decodedId)
      .maybeSingle();

    if (error) {
      throw new Error('Failed to resolve student record.');
    }

    if (data) {
      student = data as Student;
    }
  }

  if (!student) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Student not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  const targetTenant = tenantId(student);

  // Strict tenant boundary check before any role-specific check
  if (targetTenant !== actorTenant) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  if (actor.role === 'student') {
    const owned = resolveOwnStudent([student], actor);
    if (!owned || owned.id !== student.id) {
      return {
        ok: false,
        student: null,
        studentId: null,
        tenant: null,
        errorResponse: NextResponse.json(
          { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        ),
      };
    }

    return {
      ok: true,
      student,
      studentId: student.id,
      tenant: targetTenant,
      errorResponse: null,
    };
  }

  let admission: Admission | undefined = student.admission_id
    ? (store.admissions || []).find(
        (a) => a && a.id === student!.admission_id && tenantId(a) === targetTenant
      )
    : undefined;

  if (!admission && student.admission_id && isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('admissions')
      .select('id, tenant_id, counsellor_id, course_id, institute_id')
      .eq('id', student.admission_id)
      .eq('tenant_id', targetTenant)
      .maybeSingle();

    if (error) {
      throw new Error('Failed to resolve linked admission record.');
    }

    if (data) {
      admission = data as Admission;
    }
  }

  const teamMembers =
    actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
  const scope = await resolveStudentScope(actor, teamMembers);

  if (!canAccessStudent(scope, student, admission)) {
    return {
      ok: false,
      student: null,
      studentId: null,
      tenant: null,
      errorResponse: NextResponse.json(
        { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      ),
    };
  }

  return {
    ok: true,
    student,
    studentId: student.id,
    tenant: targetTenant,
    errorResponse: null,
  };
}
