import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { tenantId } from '@/lib/auth/tenant';
import { recordAuditLog } from '@/lib/services/audit-service';
import type { StudentDashboardProfile, UserProfile } from '@/types';

const STUDENT_EDITABLE_FIELDS = [
  'aadhar_full_name',
  'dob',
  'gender',
  'mobile_number',
  'alternate_mobile_number',
  'whatsapp_same_as_mobile',
  'whatsapp_number',
  'email',
  'current_city',
  'state',
  'native_place',
  'current_address',
  'highest_qualification',
  'year_of_passing',
  'percentage_or_cgpa',
  'current_employment_status',
  'total_work_experience',
  'current_or_last_company',
  'domain_experience',
  'career_gap_duration',
] as const;

const STAFF_ONLY_FIELDS = [
  'course_duration',
  'consultant_id',
  'consultant_name',
  'support_time_slot',
  'shift_plan',
  'current_topic',
  'planned_start_date',
  'planned_end_date',
  'actual_start_date',
  'actual_end_date',
  'topic_schedule',
] as const;

function buildDefaultProfile(studentId: string, tenant: string): StudentDashboardProfile {
  const student = (store.students || []).find((s) => s.id === studentId);
  const admission = student
    ? (store.admissions || []).find(
        (a) => a.id === student.admission_id || a.admission_number === student.admission_number
      )
    : undefined;
  const now = new Date().toISOString();

  return {
    id: crypto.randomUUID(),
    tenant_id: tenant,
    student_id: studentId,
    course_duration: null,
    consultant_id: null,
    consultant_name: null,
    support_time_slot: null,
    shift_plan: null,
    current_topic: null,
    aadhar_full_name: student?.full_name || admission?.student_name || null,
    dob: admission?.dob || null,
    gender: (admission?.gender as any) || null,
    mobile_number: student?.phone || admission?.phone || null,
    alternate_mobile_number: student?.alternate_phone || admission?.alternate_phone || null,
    whatsapp_same_as_mobile: true,
    whatsapp_number: student?.phone || admission?.phone || null,
    email: student?.email || admission?.email || null,
    current_city: student?.city || admission?.city || null,
    state: student?.state || admission?.state || null,
    native_place: null,
    current_address: student?.address || admission?.address || null,
    highest_qualification: admission?.education || null,
    year_of_passing: null,
    percentage_or_cgpa: null,
    current_employment_status: admission?.current_employment_status || null,
    total_work_experience:
      admission?.experience_years !== undefined && admission?.experience_years !== null
        ? String(admission.experience_years)
        : null,
    current_or_last_company: null,
    domain_experience: null,
    career_gap_duration: null,
    planned_start_date: null,
    planned_end_date: null,
    actual_start_date: null,
    actual_end_date: null,
    topic_schedule: [],
    created_at: now,
    updated_at: now,
  };
}

export async function getStudentDashboardProfile(
  studentId: string,
  tenant = 'default'
): Promise<StudentDashboardProfile> {
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data, error } = await db
        .from('student_dashboard_profiles')
        .select('*')
        .eq('student_id', studentId)
        .maybeSingle();

      if (!error && data) {
        const mapped = data as StudentDashboardProfile;
        store.studentDashboardProfiles = [
          mapped,
          ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
        ];
        return mapped;
      }
    } catch (err: any) {
      console.warn('[StudentDashboardService] Supabase read warning:', err?.message);
    }
  }

  const local = (store.studentDashboardProfiles || []).find((p) => p.student_id === studentId);
  if (local) return local;
  return buildDefaultProfile(studentId, tenant);
}

export async function upsertStudentDashboardProfile(
  studentId: string,
  patch: Partial<StudentDashboardProfile>,
  actor: UserProfile
): Promise<StudentDashboardProfile> {
  const tenant = tenantId(actor);
  const existing = await getStudentDashboardProfile(studentId, tenant);
  const isStudentActor = actor.role === 'student';
  const now = new Date().toISOString();

  const sanitizedPatch: Record<string, any> = {};
  for (const key of STUDENT_EDITABLE_FIELDS) {
    if (key in patch) {
      sanitizedPatch[key] = (patch as any)[key] ?? null;
    }
  }

  if (!isStudentActor) {
    for (const key of STAFF_ONLY_FIELDS) {
      if (key in patch) {
        sanitizedPatch[key] = (patch as any)[key] ?? null;
      }
    }
  }

  if (sanitizedPatch.whatsapp_same_as_mobile === true) {
    sanitizedPatch.whatsapp_number =
      sanitizedPatch.mobile_number ?? existing.mobile_number ?? null;
  }

  const merged: StudentDashboardProfile = {
    ...existing,
    ...sanitizedPatch,
    student_id: studentId,
    tenant_id: tenant,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('student_dashboard_profiles')
      .upsert(merged, { onConflict: 'student_id' })
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to save student dashboard profile.');
    }
    const saved = data as StudentDashboardProfile;
    store.studentDashboardProfiles = [
      saved,
      ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
    ];
    store.persist();
  } else {
    store.studentDashboardProfiles = [
      merged,
      ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
    ];
    store.persist();
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'UPDATE_STUDENT_DASHBOARD_PROFILE',
    module: isStudentActor ? 'Portal' : 'Students',
    record_id: studentId,
    new_value: sanitizedPatch,
  });

  return merged;
}

