import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { PROFILE_AUTH_COLUMNS, STUDENT_DASHBOARD_PROFILE_COLUMNS } from '@/lib/db/projections';
import { tenantId } from '@/lib/auth/tenant';
import { recordAuditLog } from '@/lib/services/audit-service';
import {
  isConsultantInInstituteScope,
  isEligibleConsultant,
  matchesCourseFilter,
} from '@/lib/services/consultant-service';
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
  'actual_start_date',
  'actual_end_date',
] as const;

const STAFF_ONLY_FIELDS = [
  'course_duration',
  'consultant_id',
  'consultant_name',
  'support_time_slot',
  'shift_plan',
  'current_topic',
  'consultant_student_status',
  'planned_start_date',
  'planned_end_date',
  'actual_start_date',
  'actual_end_date',
  'topic_schedule',
] as const;

function buildDefaultProfile(studentId: string, tenant: string): StudentDashboardProfile {
  const student = (store.students || []).find(
    (s) => s.id === studentId && (s.tenant_id || 'default') === tenant
  );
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
        .select(STUDENT_DASHBOARD_PROFILE_COLUMNS)
        .eq('student_id', studentId)
        .eq('tenant_id', tenant)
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

  const local = (store.studentDashboardProfiles || []).find(
    (p) => p.student_id === studentId && (p.tenant_id || 'default') === tenant
  );
  if (local) return local;
  return buildDefaultProfile(studentId, tenant);
}

export async function upsertStudentDashboardProfile(
  studentId: string,
  patch: Partial<StudentDashboardProfile>,
  actor: UserProfile
): Promise<StudentDashboardProfile> {
  const tenant = tenantId(actor);
  const isSuperAdmin = actor.role === 'super_admin';

  // MST-007: Enforce strict tenant boundary BEFORE reading or mutating any student/dashboard record
  let targetTenant = tenant;
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: targetStudent, error: targetStudentErr } = await db
      .from('students')
      .select('id, tenant_id')
      .eq('id', studentId)
      .maybeSingle();

    if (targetStudentErr) {
      throw new Error('Failed to verify target student tenant scope.');
    }
    if (!targetStudent) {
      throw new Error('Student record not found.');
    }
    const studentTenant = targetStudent.tenant_id || 'default';
    if (!isSuperAdmin && studentTenant !== tenant) {
      throw new Error('Forbidden: Cross-tenant dashboard profile mutation is denied.');
    }
    targetTenant = studentTenant;
  } else {
    const localStudent = (store.students || []).find((s) => s.id === studentId);
    if (localStudent) {
      const studentTenant = localStudent.tenant_id || 'default';
      if (!isSuperAdmin && studentTenant !== tenant) {
        throw new Error('Forbidden: Cross-tenant dashboard profile mutation is denied.');
      }
      targetTenant = studentTenant;
    }
  }

  const existing = await getStudentDashboardProfile(studentId, targetTenant);
  if (!isSuperAdmin && existing.tenant_id && existing.tenant_id !== tenant) {
    throw new Error('Forbidden: Cross-tenant dashboard profile mutation is denied.');
  }
  const isStudentActor = actor.role === 'student';
  const isSalesActor = actor.role === 'counsellor' || actor.role === 'counsellor_lead';
  const now = new Date().toISOString();

  const sanitizedPatch: Record<string, any> = {};
  for (const key of STUDENT_EDITABLE_FIELDS) {
    if (isSalesActor && (key === 'actual_start_date' || key === 'actual_end_date')) {
      continue;
    }
    if (key in patch) {
      sanitizedPatch[key] = (patch as any)[key] ?? null;
    }
  }

  if (isStudentActor && Array.isArray((patch as any).topic_schedule)) {
    const validStatuses = new Set(['Upcoming', 'In Progress', 'Completed']);
    const incomingById = new Map<string, any>();
    for (const row of (patch as any).topic_schedule) {
      if (row && typeof row === 'object' && row.id) {
        incomingById.set(String(row.id), row);
      }
    }
    sanitizedPatch.topic_schedule = (existing.topic_schedule || []).map((existingRow) => {
      const inc = incomingById.get(String(existingRow.id));
      if (!inc) return existingRow;
      return {
        ...existingRow,
        actual_start_date:
          'actual_start_date' in inc ? (inc.actual_start_date || '') : existingRow.actual_start_date,
        actual_end_date:
          'actual_end_date' in inc ? (inc.actual_end_date || '') : existingRow.actual_end_date,
        status:
          typeof inc.status === 'string' && validStatuses.has(inc.status)
            ? inc.status
            : existingRow.status,
      };
    });
  }

  if (!isStudentActor && !isSalesActor) {
    for (const key of STAFF_ONLY_FIELDS) {
      if (key in patch) {
        sanitizedPatch[key] = (patch as any)[key] ?? null;
      }
    }

    if ('consultant_id' in sanitizedPatch) {
      const requestedConsultantId =
        typeof sanitizedPatch.consultant_id === 'string'
          ? sanitizedPatch.consultant_id.trim()
          : '';

      if (!requestedConsultantId) {
        sanitizedPatch.consultant_id = null;
        sanitizedPatch.consultant_name = null;
      } else if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const [{ data: consultantRow, error: consultantErr }, { data: studentRow }] =
          await Promise.all([
            db.from('profiles').select(PROFILE_AUTH_COLUMNS).eq('id', requestedConsultantId).maybeSingle(),
            db
              .from('students')
              .select('id, tenant_id, institute_id, course_id')
              .eq('id', studentId)
              .maybeSingle(),
          ]);

        if (consultantErr) {
          throw new Error('Failed to verify selected consultant.');
        }

        const consultant = consultantRow as UserProfile | null;
        if (!consultant || tenantId(consultant) !== tenant || !isEligibleConsultant(consultant)) {
          throw new Error('Selected consultant is inactive, deleted, or not authorized.');
        }
        if (
          studentRow &&
          !isConsultantInInstituteScope(consultant, studentRow.institute_id || null)
        ) {
          throw new Error('Selected consultant does not belong to the student institute.');
        }
        if (studentRow && !matchesCourseFilter(consultant, studentRow.course_id || null)) {
          throw new Error('Selected consultant is not assigned to the student course.');
        }

        sanitizedPatch.consultant_id = consultant.id;
        sanitizedPatch.consultant_name = consultant.full_name;
      } else {
        const localStudent = (store.students || []).find((s) => s.id === studentId);
        const localConsultant = (store.users || []).find((u) => u.id === requestedConsultantId);
        if (!localConsultant || tenantId(localConsultant) !== tenant || !isEligibleConsultant(localConsultant)) {
          throw new Error('Selected consultant is inactive, deleted, or not authorized.');
        }
        if (
          localStudent &&
          !isConsultantInInstituteScope(localConsultant, localStudent.institute_id || null)
        ) {
          throw new Error('Selected consultant does not belong to the student institute.');
        }
        if (localStudent && !matchesCourseFilter(localConsultant, localStudent.course_id || null)) {
          throw new Error('Selected consultant is not assigned to the student course.');
        }
        sanitizedPatch.consultant_id = localConsultant.id;
        sanitizedPatch.consultant_name = localConsultant.full_name;
      }
    }
  }

  if (sanitizedPatch.whatsapp_same_as_mobile === true) {
    sanitizedPatch.whatsapp_number =
      sanitizedPatch.mobile_number ?? existing.mobile_number ?? null;
  }

  if ('support_time_slot' in sanitizedPatch && sanitizedPatch.support_time_slot) {
    const slotMap: Record<string, string> = {
      '6 AM – 2 PM': '6:00 AM',
      '6 AM to 2 PM': '6:00 AM',
      '9 AM – 6 PM': '9:00 AM',
      '9 AM to 6 PM': '9:00 AM',
      '2 PM – 10 PM': '2:00 PM',
      '2 PM to 10 PM': '2:00 PM',
    };
    const rawSlot = String(sanitizedPatch.support_time_slot).trim();
    sanitizedPatch.support_time_slot = slotMap[rawSlot] || rawSlot;
  }

  const merged: StudentDashboardProfile = {
    ...existing,
    ...sanitizedPatch,
    student_id: studentId,
    tenant_id: targetTenant,
    updated_at: now,
  };

  if (merged.planned_start_date && merged.planned_end_date && merged.planned_end_date < merged.planned_start_date) {
    throw new Error('Planned End Date cannot be earlier than Planned Start Date.');
  }
  if (merged.planned_start_date && merged.actual_start_date && merged.actual_start_date < merged.planned_start_date) {
    throw new Error('Actual Start Date cannot be earlier than Planned Start Date.');
  }
  if (merged.actual_start_date && merged.actual_end_date && merged.actual_end_date < merged.actual_start_date) {
    throw new Error('Actual End Date cannot be earlier than Actual Start Date.');
  }
  for (const row of merged.topic_schedule || []) {
    if (row.planned_start_date && row.planned_end_date && row.planned_end_date < row.planned_start_date) {
      throw new Error(`Planned End Date for "${row.topic || 'topic'}" cannot be earlier than its Planned Start Date.`);
    }
    if (row.planned_start_date && row.actual_start_date && row.actual_start_date < row.planned_start_date) {
      throw new Error(`Actual Start Date for "${row.topic || 'topic'}" cannot be earlier than its Planned Start Date.`);
    }
    if (row.actual_start_date && row.actual_end_date && row.actual_end_date < row.actual_start_date) {
      throw new Error(`Actual End Date for "${row.topic || 'topic'}" cannot be earlier than its Actual Start Date.`);
    }
  }

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('student_dashboard_profiles')
      .upsert(merged, { onConflict: 'student_id' })
      .select(STUDENT_DASHBOARD_PROFILE_COLUMNS)
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to save student dashboard profile.');
    }
    const saved = data as StudentDashboardProfile;
    store.studentDashboardProfiles = [
      saved,
      ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
    ];

    const studentContactPatch: Record<string, any> = {};
    if (sanitizedPatch.mobile_number) studentContactPatch.phone = sanitizedPatch.mobile_number;
    if ('alternate_mobile_number' in sanitizedPatch) {
      studentContactPatch.alternate_phone = sanitizedPatch.alternate_mobile_number || null;
    }
    if (sanitizedPatch.email) studentContactPatch.email = sanitizedPatch.email;
    if (sanitizedPatch.aadhar_full_name) studentContactPatch.full_name = sanitizedPatch.aadhar_full_name;
    if ('current_city' in sanitizedPatch && sanitizedPatch.current_city !== undefined) {
      studentContactPatch.city = sanitizedPatch.current_city || null;
    }
    if ('state' in sanitizedPatch && sanitizedPatch.state !== undefined) {
      studentContactPatch.state = sanitizedPatch.state || null;
    }
    if ('current_address' in sanitizedPatch && sanitizedPatch.current_address !== undefined) {
      studentContactPatch.address = sanitizedPatch.current_address || null;
    }

    if (Object.keys(studentContactPatch).length > 0) {
      studentContactPatch.updated_at = now;
      await db.from('students').update(studentContactPatch).eq('id', studentId).eq('tenant_id', targetTenant);
      const localIdx = (store.students || []).findIndex((s) => s.id === studentId);
      if (localIdx !== -1) {
        store.students[localIdx] = {
          ...store.students[localIdx],
          ...studentContactPatch,
        };
      }
    }

    store.persist();
  } else {
    store.studentDashboardProfiles = [
      merged,
      ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
    ];
    const localIdx = (store.students || []).findIndex((s) => s.id === studentId);
    if (localIdx !== -1) {
      store.students[localIdx] = {
        ...store.students[localIdx],
        ...(sanitizedPatch.mobile_number ? { phone: sanitizedPatch.mobile_number } : {}),
        ...('alternate_mobile_number' in sanitizedPatch
          ? { alternate_phone: sanitizedPatch.alternate_mobile_number || undefined }
          : {}),
        ...(sanitizedPatch.email ? { email: sanitizedPatch.email } : {}),
        ...(sanitizedPatch.aadhar_full_name ? { full_name: sanitizedPatch.aadhar_full_name } : {}),
        ...('current_city' in sanitizedPatch ? { city: sanitizedPatch.current_city || undefined } : {}),
        ...('state' in sanitizedPatch ? { state: sanitizedPatch.state || undefined } : {}),
        ...('current_address' in sanitizedPatch ? { address: sanitizedPatch.current_address || undefined } : {}),
        updated_at: now,
      };
    }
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

