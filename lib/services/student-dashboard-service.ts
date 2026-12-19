import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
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

async function fetchLiveStudentAndAdmission(
  studentId: string
): Promise<{ student: any | null; admission: any | null }> {
  let student: any = (store.students || []).find((s) => s.id === studentId) || null;
  let admission: any = student
    ? (store.admissions || []).find(
        (a) => a.id === student.admission_id || a.admission_number === student.admission_number
      ) || null
    : null;

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data: stuRow } = await db
        .from('students')
        .select('*')
        .eq('id', studentId)
        .maybeSingle();
      if (stuRow) {
        student = stuRow;
        if (stuRow.admission_id || stuRow.admission_number) {
          const admQuery = stuRow.admission_id
            ? db.from('admissions').select('*').eq('id', stuRow.admission_id).maybeSingle()
            : db.from('admissions').select('*').eq('admission_number', stuRow.admission_number).maybeSingle();
          const { data: admRow } = await admQuery;
          if (admRow) admission = admRow;
        }
      }
    } catch {
      // Fallback to in-memory student/admission
    }
  }

  return { student, admission };
}

function mergePersonalDefaults(
  profile: StudentDashboardProfile,
  student: any | null,
  admission: any | null
): StudentDashboardProfile {
  if (!student && !admission) return profile;
  const fallbackPhone = student?.phone || admission?.phone || null;
  const fallbackAltPhone = student?.alternate_phone || admission?.alternate_phone || null;
  const fallbackEmail = student?.email || admission?.email || null;
  const fallbackName = student?.full_name || admission?.student_name || null;

  return {
    ...profile,
    aadhar_full_name: profile.aadhar_full_name || fallbackName,
    dob: profile.dob || admission?.dob || student?.dob || null,
    gender: profile.gender || (admission?.gender as any) || student?.gender || null,
    mobile_number: profile.mobile_number || fallbackPhone,
    alternate_mobile_number: profile.alternate_mobile_number || fallbackAltPhone,
    whatsapp_number: profile.whatsapp_number || admission?.whatsapp_number || fallbackPhone,
    email: profile.email || fallbackEmail,
    current_city: profile.current_city || student?.city || admission?.city || null,
    state: profile.state || student?.state || admission?.state || null,
    current_address: profile.current_address || student?.address || admission?.address || null,
    highest_qualification: profile.highest_qualification || admission?.education || null,
    current_employment_status:
      profile.current_employment_status || admission?.current_employment_status || null,
    total_work_experience:
      profile.total_work_experience ||
      (admission?.experience_years !== undefined && admission?.experience_years !== null
        ? String(admission.experience_years)
        : null),
  };
}

function buildDefaultProfile(
  studentId: string,
  tenant: string,
  student?: any | null,
  admission?: any | null
): StudentDashboardProfile {
  const resolvedStudent = student ?? (store.students || []).find((s) => s.id === studentId);
  const resolvedAdmission =
    admission ??
    (resolvedStudent
      ? (store.admissions || []).find(
          (a) =>
            a.id === resolvedStudent.admission_id ||
            a.admission_number === resolvedStudent.admission_number
        )
      : undefined);
  const now = new Date().toISOString();

  const base: StudentDashboardProfile = {
    id: crypto.randomUUID(),
    tenant_id: tenant,
    student_id: studentId,
    course_duration: null,
    consultant_id: null,
    consultant_name: null,
    support_time_slot: null,
    shift_plan: null,
    current_topic: null,
    aadhar_full_name: null,
    dob: null,
    gender: null,
    mobile_number: null,
    alternate_mobile_number: null,
    whatsapp_same_as_mobile: true,
    whatsapp_number: null,
    email: null,
    current_city: null,
    state: null,
    native_place: null,
    current_address: null,
    highest_qualification: null,
    year_of_passing: null,
    percentage_or_cgpa: null,
    current_employment_status: null,
    total_work_experience: null,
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

  return mergePersonalDefaults(base, resolvedStudent || null, resolvedAdmission || null);
}

export async function getStudentDashboardProfile(
  studentId: string,
  tenant = 'default'
): Promise<StudentDashboardProfile> {
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const [{ data, error }, { student, admission }] = await Promise.all([
        db
          .from('student_dashboard_profiles')
          .select('*')
          .eq('student_id', studentId)
          .maybeSingle(),
        fetchLiveStudentAndAdmission(studentId),
      ]);

      if (!error && data) {
        const mapped = mergePersonalDefaults(data as StudentDashboardProfile, student, admission);
        store.studentDashboardProfiles = [
          mapped,
          ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
        ];
        return mapped;
      }

      return buildDefaultProfile(studentId, tenant, student, admission);
    } catch (err: any) {
      console.warn('[StudentDashboardService] Supabase read warning:', err?.message);
    }
  }

  const local = (store.studentDashboardProfiles || []).find((p) => p.student_id === studentId);
  const { student, admission } = await fetchLiveStudentAndAdmission(studentId);
  if (local) return mergePersonalDefaults(local, student, admission);
  return buildDefaultProfile(studentId, tenant, student, admission);
}

export async function upsertStudentDashboardProfile(
  studentId: string,
  patch: Partial<StudentDashboardProfile>,
  actor: UserProfile
): Promise<StudentDashboardProfile> {
  const tenant = tenantId(actor);
  const existing = await getStudentDashboardProfile(studentId, tenant);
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
            db.from('profiles').select('*').eq('id', requestedConsultantId).maybeSingle(),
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
    tenant_id: tenant,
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
      const { data: updatedStu } = await db
        .from('students')
        .update(studentContactPatch)
        .eq('id', studentId)
        .select('admission_id, admission_number')
        .maybeSingle();

      const admissionPatch: Record<string, any> = {};
      if (studentContactPatch.full_name) admissionPatch.student_name = studentContactPatch.full_name;
      if (studentContactPatch.email) admissionPatch.email = studentContactPatch.email;
      if (studentContactPatch.phone) admissionPatch.phone = studentContactPatch.phone;
      if ('alternate_phone' in studentContactPatch) {
        admissionPatch.alternate_phone = studentContactPatch.alternate_phone;
      }
      if ('city' in studentContactPatch) admissionPatch.city = studentContactPatch.city;
      if ('state' in studentContactPatch) admissionPatch.state = studentContactPatch.state;
      if ('address' in studentContactPatch) admissionPatch.address = studentContactPatch.address;
      if ('dob' in sanitizedPatch && sanitizedPatch.dob) admissionPatch.dob = sanitizedPatch.dob;
      if ('gender' in sanitizedPatch && sanitizedPatch.gender) admissionPatch.gender = sanitizedPatch.gender;
      if ('highest_qualification' in sanitizedPatch) {
        admissionPatch.education = sanitizedPatch.highest_qualification || null;
      }
      if ('current_employment_status' in sanitizedPatch) {
        admissionPatch.current_employment_status = sanitizedPatch.current_employment_status || null;
      }

      if (Object.keys(admissionPatch).length > 0 && (updatedStu?.admission_id || updatedStu?.admission_number)) {
        admissionPatch.updated_at = now;
        const admQuery = updatedStu.admission_id
          ? db.from('admissions').update(admissionPatch).eq('id', updatedStu.admission_id)
          : db.from('admissions').update(admissionPatch).eq('admission_number', updatedStu.admission_number);
        await admQuery;
      }

      if (studentContactPatch.full_name) {
        await db
          .from('student_fees')
          .update({ student_name: studentContactPatch.full_name })
          .eq('student_id', studentId);
      }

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

