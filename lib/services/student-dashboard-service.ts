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
import { fetchContactById, updateCanonicalContact } from '@/lib/services/contact-service';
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

const DASHBOARD_PROFILE_DB_FIELDS = new Set<string>([
  'id',
  'tenant_id',
  'student_id',
  'course_duration',
  'consultant_id',
  'consultant_name',
  'consultant_student_status',
  'support_time_slot',
  'shift_plan',
  'current_topic',
  'aadhar_full_name',
  'whatsapp_same_as_mobile',
  'planned_start_date',
  'planned_end_date',
  'actual_start_date',
  'actual_end_date',
  'topic_schedule',
  'created_at',
  'updated_at',
]);

function pickDashboardProfileDbRow(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(row)) {
    if (DASHBOARD_PROFILE_DB_FIELDS.has(key)) {
      out[key] = row[key];
    }
  }
  return out;
}

async function fetchLiveStudentAndAdmission(
  studentId: string
): Promise<{ student: any | null; admission: any | null; contact: any | null }> {
  let student: any = (store.students || []).find((s) => s.id === studentId) || null;
  let admission: any = student
    ? (store.admissions || []).find(
        (a) => a.id === student.admission_id || a.admission_number === student.admission_number
      ) || null
    : null;
  let contact: any | null = null;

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
        const admPromise =
          stuRow.admission_id || stuRow.admission_number
            ? (stuRow.admission_id
                ? db.from('admissions').select('*').eq('id', stuRow.admission_id).maybeSingle()
                : db.from('admissions').select('*').eq('admission_number', stuRow.admission_number).maybeSingle())
            : Promise.resolve({ data: null });
        const directContactId = (stuRow as any).contact_id;
        const [{ data: admRow }, directContact] = await Promise.all([
          admPromise,
          directContactId ? fetchContactById(db, directContactId) : Promise.resolve(null),
        ]);
        if (admRow) admission = admRow;
        const contactId = directContactId || (admission as any)?.contact_id;
        if (contactId) {
          contact = directContact || (await fetchContactById(db, contactId));
          if (contact) {
            student = {
              ...student,
              full_name: contact.full_name || student.full_name,
              email: contact.email ?? student.email,
              phone: contact.phone ?? student.phone,
              alternate_phone: contact.alternate_phone ?? student.alternate_phone,
              city: contact.current_city ?? student.city,
              state: contact.state ?? student.state,
              address: contact.current_address ?? student.address,
              dob: contact.dob ?? student.dob,
            };
            if (admission) {
              admission = {
                ...admission,
                student_name: contact.full_name || admission.student_name,
                email: contact.email ?? admission.email,
                phone: contact.phone ?? admission.phone,
                alternate_phone: contact.alternate_phone ?? admission.alternate_phone,
                city: contact.current_city ?? admission.city,
                state: contact.state ?? admission.state,
                address: contact.current_address ?? admission.address,
                dob: contact.dob ?? admission.dob,
                gender: contact.gender ?? admission.gender,
                education: contact.highest_qualification ?? admission.education,
                current_employment_status:
                  contact.current_employment_status ?? admission.current_employment_status,
                whatsapp_number: contact.whatsapp_number ?? admission.whatsapp_number,
              };
            }
          }
        }
      }
    } catch {
      // Fallback to in-memory student/admission
    }
  }

  return { student, admission, contact };
}

function mergePersonalDefaults(
  profile: StudentDashboardProfile,
  student: any | null,
  admission: any | null,
  contact?: any | null
): StudentDashboardProfile {
  if (!student && !admission && !contact) return profile;
  const fallbackPhone = contact?.phone || student?.phone || admission?.phone || null;
  const fallbackAltPhone = contact?.alternate_phone || student?.alternate_phone || admission?.alternate_phone || null;
  const fallbackEmail = contact?.email || student?.email || admission?.email || null;
  const fallbackName = contact?.full_name || student?.full_name || admission?.student_name || null;

  return {
    ...profile,
    aadhar_full_name: profile.aadhar_full_name || fallbackName,
    dob: contact?.dob ?? profile.dob ?? admission?.dob ?? student?.dob ?? null,
    gender: (contact?.gender as any) ?? profile.gender ?? (admission?.gender as any) ?? student?.gender ?? null,
    mobile_number: contact?.phone ?? profile.mobile_number ?? fallbackPhone,
    alternate_mobile_number: contact?.alternate_phone ?? profile.alternate_mobile_number ?? fallbackAltPhone,
    whatsapp_same_as_mobile:
      typeof contact?.whatsapp_same_as_mobile === 'boolean'
        ? contact.whatsapp_same_as_mobile
        : profile.whatsapp_same_as_mobile,
    whatsapp_number: contact?.whatsapp_number ?? profile.whatsapp_number ?? admission?.whatsapp_number ?? fallbackPhone,
    email: contact?.email ?? profile.email ?? fallbackEmail,
    current_city: contact?.current_city ?? profile.current_city ?? student?.city ?? admission?.city ?? null,
    state: contact?.state ?? profile.state ?? student?.state ?? admission?.state ?? null,
    native_place: contact?.native_place ?? profile.native_place ?? null,
    current_address: contact?.current_address ?? profile.current_address ?? student?.address ?? admission?.address ?? null,
    highest_qualification: contact?.highest_qualification ?? profile.highest_qualification ?? admission?.education ?? null,
    year_of_passing: contact?.year_of_passing ?? profile.year_of_passing ?? null,
    percentage_or_cgpa: contact?.percentage_or_cgpa ?? profile.percentage_or_cgpa ?? null,
    current_employment_status:
      contact?.current_employment_status ?? profile.current_employment_status ?? admission?.current_employment_status ?? null,
    total_work_experience:
      contact?.total_work_experience ??
      profile.total_work_experience ??
      (admission?.experience_years !== undefined && admission?.experience_years !== null
        ? String(admission.experience_years)
        : null),
    current_or_last_company: contact?.current_or_last_company ?? profile.current_or_last_company ?? null,
    domain_experience: contact?.domain_experience ?? profile.domain_experience ?? null,
    career_gap_duration: contact?.career_gap_duration ?? profile.career_gap_duration ?? null,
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
      const [{ data, error }, { student, admission, contact }] = await Promise.all([
        db
          .from('student_dashboard_profiles')
          .select('*')
          .eq('student_id', studentId)
          .maybeSingle(),
        fetchLiveStudentAndAdmission(studentId),
      ]);

      if (!error && data) {
        const mapped = mergePersonalDefaults(data as StudentDashboardProfile, student, admission, contact);
        store.studentDashboardProfiles = [
          mapped,
          ...(store.studentDashboardProfiles || []).filter((p) => p.student_id !== studentId),
        ];
        return mapped;
      }

      return mergePersonalDefaults(
        buildDefaultProfile(studentId, tenant, student, admission),
        student,
        admission,
        contact
      );
    } catch (err: any) {
      console.warn('[StudentDashboardService] Supabase read warning:', err?.message);
    }
  }

  const local = (store.studentDashboardProfiles || []).find((p) => p.student_id === studentId);
  const { student, admission, contact } = await fetchLiveStudentAndAdmission(studentId);
  if (local) return mergePersonalDefaults(local, student, admission, contact);
  return mergePersonalDefaults(
    buildDefaultProfile(studentId, tenant, student, admission),
    student,
    admission,
    contact
  );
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
    const dbRow = pickDashboardProfileDbRow(merged);
    const { data, error } = await db
      .from('student_dashboard_profiles')
      .upsert(dbRow, { onConflict: 'student_id' })
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to save student dashboard profile.');
    }
    const saved: StudentDashboardProfile = {
      ...merged,
      ...(data as StudentDashboardProfile),
    };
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

    let stuMeta: { admission_id?: string | null; admission_number?: string | null; user_id?: string | null; contact_id?: string | null } | null = null;
    if (Object.keys(studentContactPatch).length > 0) {
      studentContactPatch.updated_at = now;
      const { data: updatedStu } = await db
        .from('students')
        .update(studentContactPatch)
        .eq('id', studentId)
        .select('admission_id, admission_number, user_id, contact_id')
        .maybeSingle();
      stuMeta = updatedStu || null;
    } else {
      const { data: existingStu } = await db
        .from('students')
        .select('admission_id, admission_number, user_id, contact_id')
        .eq('id', studentId)
        .maybeSingle();
      stuMeta = existingStu || null;
    }

    const contactWritePromise = updateCanonicalContact(
      db,
      { contactId: stuMeta?.contact_id, studentId, admissionId: stuMeta?.admission_id },
      {
        ...(sanitizedPatch.aadhar_full_name ? { full_name: sanitizedPatch.aadhar_full_name } : {}),
        ...(sanitizedPatch.email ? { email: sanitizedPatch.email } : {}),
        ...(sanitizedPatch.mobile_number ? { phone: sanitizedPatch.mobile_number } : {}),
        ...('alternate_mobile_number' in sanitizedPatch
          ? { alternate_phone: sanitizedPatch.alternate_mobile_number || null }
          : {}),
        ...('whatsapp_same_as_mobile' in sanitizedPatch
          ? { whatsapp_same_as_mobile: Boolean(sanitizedPatch.whatsapp_same_as_mobile) }
          : {}),
        ...('whatsapp_number' in sanitizedPatch
          ? { whatsapp_number: sanitizedPatch.whatsapp_number || null }
          : {}),
        ...('dob' in sanitizedPatch ? { dob: sanitizedPatch.dob || null } : {}),
        ...('gender' in sanitizedPatch ? { gender: sanitizedPatch.gender || null } : {}),
        ...('current_address' in sanitizedPatch
          ? { current_address: sanitizedPatch.current_address || null }
          : {}),
        ...('current_city' in sanitizedPatch
          ? { current_city: sanitizedPatch.current_city || null }
          : {}),
        ...('state' in sanitizedPatch ? { state: sanitizedPatch.state || null } : {}),
        ...('native_place' in sanitizedPatch
          ? { native_place: sanitizedPatch.native_place || null }
          : {}),
        ...('highest_qualification' in sanitizedPatch
          ? { highest_qualification: sanitizedPatch.highest_qualification || null }
          : {}),
        ...('year_of_passing' in sanitizedPatch
          ? { year_of_passing: sanitizedPatch.year_of_passing || null }
          : {}),
        ...('percentage_or_cgpa' in sanitizedPatch
          ? { percentage_or_cgpa: sanitizedPatch.percentage_or_cgpa || null }
          : {}),
        ...('current_employment_status' in sanitizedPatch
          ? { current_employment_status: sanitizedPatch.current_employment_status || null }
          : {}),
        ...('total_work_experience' in sanitizedPatch
          ? { total_work_experience: sanitizedPatch.total_work_experience || null }
          : {}),
        ...('current_or_last_company' in sanitizedPatch
          ? { current_or_last_company: sanitizedPatch.current_or_last_company || null }
          : {}),
        ...('domain_experience' in sanitizedPatch
          ? { domain_experience: sanitizedPatch.domain_experience || null }
          : {}),
        ...('career_gap_duration' in sanitizedPatch
          ? { career_gap_duration: sanitizedPatch.career_gap_duration || null }
          : {}),
      }
    );

    const admissionPatch: Record<string, any> = {};
    if (studentContactPatch.full_name) admissionPatch.student_name = studentContactPatch.full_name;
    if (studentContactPatch.email) admissionPatch.email = studentContactPatch.email;
    if (studentContactPatch.phone) admissionPatch.phone = studentContactPatch.phone;
    if ('alternate_phone' in studentContactPatch) {
      admissionPatch.alternate_phone = studentContactPatch.alternate_phone;
    }

    const parallelSyncs: PromiseLike<any>[] = [contactWritePromise];

    let linkedLeadId: string | null = null;
    if (Object.keys(admissionPatch).length > 0 && (stuMeta?.admission_id || stuMeta?.admission_number)) {
      admissionPatch.updated_at = now;
      const admQuery = stuMeta.admission_id
        ? db.from('admissions').update(admissionPatch).eq('id', stuMeta.admission_id).select('lead_id').maybeSingle()
        : db.from('admissions').update(admissionPatch).eq('admission_number', stuMeta.admission_number).select('lead_id').maybeSingle();
      parallelSyncs.push(
        admQuery.then(({ data: updatedAdm }) => {
          linkedLeadId = (updatedAdm as any)?.lead_id || null;
        })
      );

      const localAdm = (store.admissions || []).find(
        (a) => (stuMeta?.admission_id && a.id === stuMeta.admission_id) || (stuMeta?.admission_number && a.admission_number === stuMeta.admission_number)
      );
      if (localAdm) {
        Object.assign(localAdm, admissionPatch);
      }
    }

    if (studentContactPatch.full_name) {
      parallelSyncs.push(
        db
          .from('sap_server_allocations')
          .update({ student_name: studentContactPatch.full_name, updated_at: now })
          .eq('student_id', studentId)
      );
    }

    const onboardingPatch: Record<string, any> = {};
    if (studentContactPatch.full_name) onboardingPatch.student_name = studentContactPatch.full_name;
    if (studentContactPatch.email) onboardingPatch.student_email = studentContactPatch.email;
    if (studentContactPatch.phone) onboardingPatch.student_phone = studentContactPatch.phone;
    if (Object.keys(onboardingPatch).length > 0) {
      onboardingPatch.updated_at = now;
      parallelSyncs.push(db.from('onboarding_cases').update(onboardingPatch).eq('student_id', studentId));
    }

    if (stuMeta?.user_id) {
      const profileAccountPatch: Record<string, any> = {};
      if (studentContactPatch.full_name) profileAccountPatch.full_name = studentContactPatch.full_name;
      if (studentContactPatch.email) profileAccountPatch.email = studentContactPatch.email;
      if (studentContactPatch.phone) profileAccountPatch.phone = studentContactPatch.phone;
      if (Object.keys(profileAccountPatch).length > 0) {
        profileAccountPatch.updated_at = now;
        parallelSyncs.push(db.from('profiles').update(profileAccountPatch).eq('id', stuMeta.user_id));
      }
    }

    await Promise.all(parallelSyncs);

    const leadPatch: Record<string, any> = {};
    if (studentContactPatch.full_name) leadPatch.full_name = studentContactPatch.full_name;
    if (studentContactPatch.email) leadPatch.email = studentContactPatch.email;
    if (studentContactPatch.phone) leadPatch.phone = studentContactPatch.phone;
    if (sanitizedPatch.whatsapp_number) leadPatch.whatsapp_number = sanitizedPatch.whatsapp_number;
    if (Object.keys(leadPatch).length > 0) {
      if (!linkedLeadId && (stuMeta?.admission_id || stuMeta?.admission_number)) {
        const admLookup = stuMeta.admission_id
          ? db.from('admissions').select('lead_id').eq('id', stuMeta.admission_id).maybeSingle()
          : db.from('admissions').select('lead_id').eq('admission_number', stuMeta.admission_number).maybeSingle();
        const { data: admRow } = await admLookup;
        linkedLeadId = (admRow as any)?.lead_id || null;
      }
      if (linkedLeadId) {
        leadPatch.updated_at = now;
        await db.from('leads').update(leadPatch).eq('id', linkedLeadId);
        const localLead = (store.leads || []).find((l) => l.id === linkedLeadId);
        if (localLead) {
          Object.assign(localLead, leadPatch);
        }
      }
    }

    const localIdx = (store.students || []).findIndex((s) => s.id === studentId);
    if (localIdx !== -1) {
      store.students[localIdx] = {
        ...store.students[localIdx],
        ...studentContactPatch,
        ...('current_city' in sanitizedPatch && sanitizedPatch.current_city !== undefined
          ? { city: sanitizedPatch.current_city || undefined }
          : {}),
        ...('dob' in sanitizedPatch && sanitizedPatch.dob ? { dob: sanitizedPatch.dob } : {}),
        ...('gender' in sanitizedPatch && sanitizedPatch.gender ? { gender: sanitizedPatch.gender as any } : {}),
      };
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

