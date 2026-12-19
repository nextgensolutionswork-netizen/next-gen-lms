import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { assertSameTenant, tenantId } from '@/lib/auth/tenant';
import { recordAuditLog } from '@/lib/services/audit-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import {
  getCanonicalPhoneDigits,
  parseStoredPhone,
  resolvePhoneWithCountry,
  validateAlternatePhoneNumber,
} from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { updateCanonicalContact } from '@/lib/services/contact-service';
import type { Admission, Lead, Student, UserProfile } from '@/types';

export class StudentSyncError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'STUDENT_SYNC_ERROR') {
    super(message);
    this.name = 'StudentSyncError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface LinkedContactUpdates {
  full_name?: string;
  country_code?: string;
  phone?: string;
  alternate_phone?: string | null;
  whatsapp_country_code?: string;
  whatsapp_number?: string | null;
  email?: string;
  training_category?: 'Normal Training' | 'Personal Training';
  training_mode?: 'Online' | 'Offline' | 'Classroom' | 'Hybrid';
}

export interface SyncLinkedContactParams {
  studentId?: string;
  admissionId?: string;
  leadId?: string;
  updates: LinkedContactUpdates;
  reason: string;
  actor: UserProfile;
}

export interface SyncFieldChange {
  previous: unknown;
  next: unknown;
}

export interface SyncLinkedContactResult {
  studentId?: string;
  admissionId?: string;
  leadId?: string;
  userId?: string;
  changes: Record<string, SyncFieldChange>;
  modified_by: string;
  modified_by_name: string;
  modification_date: string;
  reason: string;
}

const AUTHORIZED_SYNC_ROLES = new Set(['super_admin', 'admin', 'accountant']);

export async function syncLinkedStudentContact(
  params: SyncLinkedContactParams
): Promise<SyncLinkedContactResult> {
  const { actor, updates, reason } = params;

  if (!actor || !AUTHORIZED_SYNC_ROLES.has(actor.role)) {
    throw new StudentSyncError(
      403,
      'Forbidden: Only super_admin, admin, or accountant may synchronize linked student contact records.',
      'FORBIDDEN_SYNC'
    );
  }

  const cleanReason = (reason || '').trim();
  if (!cleanReason) {
    throw new StudentSyncError(400, 'Modification reason is required for contact synchronization.', 'MISSING_REASON');
  }

  const tenant = tenantId(actor);
  const modificationDate = new Date().toISOString();

  // Validate incoming contact updates
  let normalizedPhone: string | undefined;
  let resolvedDialCode: string | undefined;
  let canonicalDigits: string | undefined;
  if (updates.phone !== undefined) {
    const phoneRes = resolvePhoneWithCountry(updates.country_code, updates.phone, 'Phone number', true);
    if (!phoneRes.isValid || !phoneRes.normalized) {
      throw new StudentSyncError(400, phoneRes.error || 'Invalid phone number.', 'INVALID_PHONE');
    }
    normalizedPhone = phoneRes.normalized;
    resolvedDialCode = phoneRes.dialCode || parseStoredPhone(normalizedPhone).dialCode;
    canonicalDigits = phoneRes.canonicalDigits || getCanonicalPhoneDigits(resolvedDialCode, normalizedPhone);
  }

  let normalizedAltPhone: string | null | undefined;
  if (updates.alternate_phone !== undefined) {
    if (updates.alternate_phone === null || updates.alternate_phone.trim() === '') {
      normalizedAltPhone = null;
    } else {
      const altRes = validateAlternatePhoneNumber(updates.alternate_phone, 'Alternate phone');
      if (!altRes.isValid) {
        throw new StudentSyncError(400, altRes.error || 'Invalid alternate phone number.', 'INVALID_ALT_PHONE');
      }
      normalizedAltPhone = altRes.normalized || updates.alternate_phone.trim();
    }
  }

  let normalizedWhatsapp: string | null | undefined;
  let resolvedWhatsappDial: string | undefined;
  if (updates.whatsapp_number !== undefined) {
    if (updates.whatsapp_number === null || updates.whatsapp_number.trim() === '') {
      normalizedWhatsapp = null;
    } else {
      const waRes = resolvePhoneWithCountry(
        updates.whatsapp_country_code || resolvedDialCode || updates.country_code,
        updates.whatsapp_number,
        'WhatsApp number',
        false
      );
      if (!waRes.isValid || !waRes.normalized) {
        throw new StudentSyncError(400, waRes.error || 'Invalid WhatsApp number.', 'INVALID_WHATSAPP');
      }
      normalizedWhatsapp = waRes.normalized;
      resolvedWhatsappDial = waRes.dialCode;
    }
  }

  let normalizedEmail: string | undefined;
  if (updates.email !== undefined) {
    const emailRes = validateEmailAddress(updates.email, 'Email', true);
    if (!emailRes.isValid || !emailRes.normalized) {
      throw new StudentSyncError(400, emailRes.error || 'Invalid email address.', 'INVALID_EMAIL');
    }
    normalizedEmail = emailRes.normalized;
  }

  const normalizedName = updates.full_name !== undefined ? updates.full_name.trim() : undefined;
  if (normalizedName !== undefined && !normalizedName) {
    throw new StudentSyncError(400, 'Student name cannot be empty.', 'INVALID_NAME');
  }

  const normalizedAdmissionMode =
    updates.training_mode === 'Offline' ? 'Classroom' : updates.training_mode;

  if (!isLiveSupabaseEnabled()) {
    // Resolve linked records strictly via explicit FK chain (never fuzzy match)
    let student: Student | undefined = params.studentId
      ? (store.students || []).find((s) => s.id === params.studentId)
      : undefined;
    let admission: Admission | undefined = params.admissionId
      ? (store.admissions || []).find((a) => a.id === params.admissionId)
      : student?.admission_id
      ? (store.admissions || []).find((a) => a.id === student!.admission_id)
      : undefined;

    if (!student && admission) {
      student = (store.students || []).find((s) => s.admission_id === admission!.id);
    }

    const resolvedLeadId = params.leadId || admission?.lead_id;
    const lead: Lead | undefined = resolvedLeadId
      ? (store.leads || []).find((l) => l.id === resolvedLeadId)
      : undefined;

    if (!student && !admission && !lead) {
      throw new StudentSyncError(404, 'No matching student, admission, or lead record found.', 'RECORD_NOT_FOUND');
    }

    if (student) assertSameTenant(actor, student);
    if (admission) assertSameTenant(actor, admission);
    if (lead) assertSameTenant(actor, lead);

    const changes: Record<string, SyncFieldChange> = {};

    const recordDiff = (field: string, previous: unknown, next: unknown) => {
      if (previous !== next) {
        changes[field] = { previous, next };
      }
    };

    if (normalizedName !== undefined) {
      recordDiff('full_name', student?.full_name ?? admission?.student_name ?? lead?.full_name, normalizedName);
      if (student) student.full_name = normalizedName;
      if (admission) admission.student_name = normalizedName;
      if (lead) lead.full_name = normalizedName;
    }

    if (normalizedPhone !== undefined) {
      recordDiff('phone', student?.phone ?? admission?.phone ?? lead?.phone, normalizedPhone);
      if (student) student.phone = normalizedPhone;
      if (admission) admission.phone = normalizedPhone;
      if (lead) {
        lead.phone = normalizedPhone;
        if (resolvedDialCode) lead.country_code = resolvedDialCode;
        if (canonicalDigits) (lead as Lead & { canonical_phone?: string }).canonical_phone = canonicalDigits;
      }
    }

    if (normalizedAltPhone !== undefined) {
      recordDiff('alternate_phone', student?.alternate_phone ?? admission?.alternate_phone, normalizedAltPhone);
      if (student) student.alternate_phone = normalizedAltPhone || undefined;
      if (admission) admission.alternate_phone = normalizedAltPhone || undefined;
    }

    if (normalizedWhatsapp !== undefined && lead) {
      recordDiff('whatsapp_number', lead.whatsapp_number, normalizedWhatsapp);
      lead.whatsapp_number = normalizedWhatsapp || undefined;
      if (resolvedWhatsappDial) lead.whatsapp_country_code = resolvedWhatsappDial;
    }

    if (normalizedEmail !== undefined) {
      recordDiff('email', student?.email ?? admission?.email ?? lead?.email, normalizedEmail);
      if (student) student.email = normalizedEmail;
      if (admission) admission.email = normalizedEmail;
      if (lead) lead.email = normalizedEmail;
    }

    if (updates.training_category !== undefined && admission) {
      recordDiff('training_category', admission.training_category, updates.training_category);
      admission.training_category = updates.training_category;
    }

    if (normalizedAdmissionMode !== undefined) {
      recordDiff('training_mode', admission?.training_mode ?? lead?.training_preference, normalizedAdmissionMode);
      if (admission) admission.training_mode = normalizedAdmissionMode;
      if (lead && updates.training_mode) lead.training_preference = updates.training_mode;
    }

    if (student?.user_id) {
      const profile = (store.users || []).find((u) => u.id === student!.user_id);
      if (profile) {
        assertSameTenant(actor, profile);
        if (normalizedName !== undefined) profile.full_name = normalizedName;
        if (normalizedPhone !== undefined) profile.phone = normalizedPhone;
        if (normalizedEmail !== undefined) profile.email = normalizedEmail;
        profile.updated_at = modificationDate;
      }
    }

    if (student) student.updated_at = modificationDate;
    if (admission) admission.updated_at = modificationDate;
    if (lead) lead.updated_at = modificationDate;

    if (student?.id) {
      const dashProfile = (store.studentDashboardProfiles || []).find(
        (p) => p.student_id === student!.id
      );
      if (dashProfile) {
        if (normalizedName !== undefined) dashProfile.aadhar_full_name = normalizedName;
        if (normalizedPhone !== undefined) dashProfile.mobile_number = normalizedPhone;
        if (normalizedAltPhone !== undefined) {
          dashProfile.alternate_mobile_number = normalizedAltPhone || null;
        }
        if (normalizedWhatsapp !== undefined) {
          dashProfile.whatsapp_number = normalizedWhatsapp || null;
        }
        if (normalizedEmail !== undefined) dashProfile.email = normalizedEmail;
        dashProfile.updated_at = modificationDate;
      }
    }

    await recordAuditLog({
      action: 'CONTACT_SYNCED',
      module: 'students',
      record_id: student?.id || admission?.id || lead?.id || 'unknown',
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      tenant_id: tenant,
      old_value: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.previous])),
      new_value: {
        ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.next])),
        reason: cleanReason,
        modification_date: modificationDate,
      },
    });

    return {
      studentId: student?.id,
      admissionId: admission?.id,
      leadId: lead?.id,
      userId: student?.user_id,
      changes,
      modified_by: actor.id,
      modified_by_name: actor.full_name,
      modification_date: modificationDate,
      reason: cleanReason,
    };
  }

  // Live Supabase Path — strictly linked by explicit FKs and tenant_id
  const admin = createAdminClient();

  let dbStudent: Record<string, unknown> | null = null;
  let dbAdmission: Record<string, unknown> | null = null;
  let dbLead: Record<string, unknown> | null = null;

  if (params.studentId) {
    const { data, error } = await admin
      .from('students')
      .select('*')
      .eq('id', params.studentId)
      .eq('tenant_id', tenant)
      .maybeSingle();
    if (error) throw new StudentSyncError(500, `Student lookup failed: ${error.message}`);
    dbStudent = data as Record<string, unknown> | null;
  }

  const targetAdmissionId = params.admissionId || (dbStudent?.admission_id as string | undefined);
  if (targetAdmissionId) {
    const { data, error } = await admin
      .from('admissions')
      .select('*')
      .eq('id', targetAdmissionId)
      .eq('tenant_id', tenant)
      .maybeSingle();
    if (error) throw new StudentSyncError(500, `Admission lookup failed: ${error.message}`);
    dbAdmission = data as Record<string, unknown> | null;
  }

  if (!dbStudent && dbAdmission?.id) {
    const { data } = await admin
      .from('students')
      .select('*')
      .eq('admission_id', dbAdmission.id as string)
      .eq('tenant_id', tenant)
      .maybeSingle();
    dbStudent = data as Record<string, unknown> | null;
  }

  const targetLeadId = params.leadId || (dbAdmission?.lead_id as string | undefined);
  if (targetLeadId) {
    const { data, error } = await admin
      .from('leads')
      .select('*')
      .eq('id', targetLeadId)
      .eq('tenant_id', tenant)
      .maybeSingle();
    if (error) throw new StudentSyncError(500, `Lead lookup failed: ${error.message}`);
    dbLead = data as Record<string, unknown> | null;
  }

  if (!dbStudent && !dbAdmission && !dbLead) {
    throw new StudentSyncError(404, 'No matching student, admission, or lead record found.', 'RECORD_NOT_FOUND');
  }

  const changes: Record<string, SyncFieldChange> = {};
  const studentPatch: Record<string, unknown> = { updated_at: modificationDate };
  const admissionPatch: Record<string, unknown> = { updated_at: modificationDate };
  const leadPatch: Record<string, unknown> = { updated_at: modificationDate };
  const profilePatch: Record<string, unknown> = { updated_at: modificationDate };

  const track = (field: string, prevVal: unknown, nextVal: unknown) => {
    if (prevVal !== nextVal) {
      changes[field] = { previous: prevVal, next: nextVal };
    }
  };

  if (normalizedName !== undefined) {
    track('full_name', dbStudent?.full_name ?? dbAdmission?.student_name ?? dbLead?.full_name, normalizedName);
    studentPatch.full_name = normalizedName;
    admissionPatch.student_name = normalizedName;
    leadPatch.full_name = normalizedName;
    profilePatch.full_name = normalizedName;
  }

  if (normalizedPhone !== undefined) {
    track('phone', dbStudent?.phone ?? dbAdmission?.phone ?? dbLead?.phone, normalizedPhone);
    studentPatch.phone = normalizedPhone;
    admissionPatch.phone = normalizedPhone;
    leadPatch.phone = normalizedPhone;
    if (resolvedDialCode) leadPatch.country_code = resolvedDialCode;
    if (canonicalDigits) leadPatch.canonical_phone = canonicalDigits;
    profilePatch.phone = normalizedPhone;
  }

  if (normalizedAltPhone !== undefined) {
    track('alternate_phone', dbStudent?.alternate_phone ?? dbAdmission?.alternate_phone, normalizedAltPhone);
    studentPatch.alternate_phone = normalizedAltPhone;
    admissionPatch.alternate_phone = normalizedAltPhone;
  }

  if (normalizedWhatsapp !== undefined && dbLead) {
    track('whatsapp_number', dbLead.whatsapp_number, normalizedWhatsapp);
    leadPatch.whatsapp_number = normalizedWhatsapp;
    if (resolvedWhatsappDial) leadPatch.whatsapp_country_code = resolvedWhatsappDial;
  }

  if (normalizedEmail !== undefined) {
    track('email', dbStudent?.email ?? dbAdmission?.email ?? dbLead?.email, normalizedEmail);
    studentPatch.email = normalizedEmail;
    admissionPatch.email = normalizedEmail;
    leadPatch.email = normalizedEmail;
    profilePatch.email = normalizedEmail;
  }

  if (updates.training_category !== undefined && dbAdmission) {
    track('training_category', dbAdmission.training_category, updates.training_category);
    admissionPatch.training_category = updates.training_category;
  }

  if (normalizedAdmissionMode !== undefined) {
    track('training_mode', dbAdmission?.training_mode ?? dbLead?.training_preference, normalizedAdmissionMode);
    admissionPatch.training_mode = normalizedAdmissionMode;
    if (updates.training_mode) leadPatch.training_preference = updates.training_mode;
  }

  const updateTasks: PromiseLike<{ error: { message: string } | null }>[] = [];
  if (dbStudent?.id && Object.keys(studentPatch).length > 1) {
    updateTasks.push(
      admin.from('students').update(studentPatch).eq('id', dbStudent.id as string).eq('tenant_id', tenant)
    );
  }
  if (dbAdmission?.id && Object.keys(admissionPatch).length > 1) {
    updateTasks.push(
      admin.from('admissions').update(admissionPatch).eq('id', dbAdmission.id as string).eq('tenant_id', tenant)
    );
  }
  if (dbLead?.id && Object.keys(leadPatch).length > 1) {
    updateTasks.push(
      admin.from('leads').update(leadPatch).eq('id', dbLead.id as string).eq('tenant_id', tenant)
    );
  }
  if (dbStudent?.user_id && Object.keys(profilePatch).length > 1) {
    updateTasks.push(
      admin.from('profiles').update(profilePatch).eq('id', dbStudent.user_id as string).eq('tenant_id', tenant)
    );
  }

  const results = await Promise.all(updateTasks);
  const failed = results.find((r) => r.error);
  if (failed?.error) {
    throw new StudentSyncError(500, `Linked contact synchronization failed: ${failed.error.message}`, 'DB_SYNC_FAILED');
  }

  if (dbStudent?.id) {
    await updateCanonicalContact(
      admin,
      {
        studentId: dbStudent.id as string,
        admissionId: dbAdmission?.id as string | undefined,
        leadId: dbLead?.id as string | undefined,
      },
      {
        ...(normalizedName !== undefined ? { full_name: normalizedName } : {}),
        ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
        ...(normalizedAltPhone !== undefined ? { alternate_phone: normalizedAltPhone || null } : {}),
        ...(normalizedWhatsapp !== undefined ? { whatsapp_number: normalizedWhatsapp || null } : {}),
        ...(normalizedEmail !== undefined ? { email: normalizedEmail } : {}),
      }
    );
    const dashPatch: Record<string, unknown> = {};
    if (normalizedName !== undefined) dashPatch.aadhar_full_name = normalizedName;
    if (normalizedPhone !== undefined) dashPatch.mobile_number = normalizedPhone;
    if (normalizedAltPhone !== undefined) dashPatch.alternate_mobile_number = normalizedAltPhone || null;
    if (normalizedWhatsapp !== undefined) dashPatch.whatsapp_number = normalizedWhatsapp || null;
    if (normalizedEmail !== undefined) dashPatch.email = normalizedEmail;
    if (Object.keys(dashPatch).length > 0) {
      dashPatch.updated_at = modificationDate;
      await admin
        .from('student_dashboard_profiles')
        .update(dashPatch)
        .eq('student_id', dbStudent.id as string);
    }
    const onboardingSync: Record<string, unknown> = {};
    if (normalizedName !== undefined) onboardingSync.student_name = normalizedName;
    if (normalizedEmail !== undefined) onboardingSync.student_email = normalizedEmail;
    if (normalizedPhone !== undefined) onboardingSync.student_phone = normalizedPhone;
    if (Object.keys(onboardingSync).length > 0) {
      onboardingSync.updated_at = modificationDate;
      await admin
        .from('onboarding_cases')
        .update(onboardingSync)
        .eq('student_id', dbStudent.id as string);
    }
    if (normalizedName !== undefined) {
      await admin
        .from('student_fees')
        .update({ student_name: normalizedName })
        .eq('student_id', dbStudent.id as string);
      await admin
        .from('sap_server_allocations')
        .update({ student_name: normalizedName, updated_at: modificationDate })
        .eq('student_id', dbStudent.id as string);
    }
  }

  await recordAuditLog({
    action: 'CONTACT_SYNCED',
    module: 'students',
    record_id: String(dbStudent?.id || dbAdmission?.id || dbLead?.id || 'unknown'),
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    tenant_id: tenant,
    old_value: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.previous])),
    new_value: {
      ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.next])),
      reason: cleanReason,
      modification_date: modificationDate,
    },
  });

  emitSyncEvent('students', 'updated', {
    entity_id: String(dbStudent?.id || dbAdmission?.id || ''),
    tenant_id: tenant,
    actor_id: actor.id,
  });

  return {
    studentId: dbStudent?.id as string | undefined,
    admissionId: dbAdmission?.id as string | undefined,
    leadId: dbLead?.id as string | undefined,
    userId: dbStudent?.user_id as string | undefined,
    changes,
    modified_by: actor.id,
    modified_by_name: actor.full_name,
    modification_date: modificationDate,
    reason: cleanReason,
  };
}
