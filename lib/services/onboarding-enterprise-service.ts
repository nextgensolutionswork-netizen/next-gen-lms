import { store } from './data-store';
import { assertSameTenant, tenantId } from '@/lib/auth/tenant';
import { canAccessCourse, canAccessOnboardingCase, canActorAccessInstitute } from '@/lib/auth/rbac';
import { recordAuditLog } from './audit-service';
import {
  buildStudentWelcomeEmailHtml,
  sendResendEmail,
} from './notification-service';
import { isEffectiveActiveSapStatus } from '@/lib/utils/sap-server-status';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import {
  filterBatchesByCourseAndInstitute,
  isPersonalTrainingCourse,
  resolvePersonalTrainingBatchForCourse,
} from '@/lib/utils/batch-slots';
import type {
  Admission,
  Batch,
  Course,
  EnterpriseOnboardingActivityKey,
  OnboardingActivityRecord,
  OnboardingActivityStatus,
  OnboardingCase,
  OnboardingNotificationRecord,
  SapRenewalRegisterRow,
  SapServerAllocation,
  Student,
  UserProfile,
} from '@/types';

export const ENTERPRISE_ACTIVITY_DEFINITIONS: ReadonlyArray<{
  key: EnterpriseOnboardingActivityKey;
  title: string;
  order: number;
}> = [
  { key: 'batch_assignment', title: 'Batch Assignment', order: 1 },
  { key: 'welcome_notification', title: 'Welcome Notification & Onboarding Kit', order: 2 },
  { key: 'drive_lms_access', title: 'Google Drive / LMS Access', order: 3 },
  { key: 'sap_server_access', title: 'SAP Server Access', order: 4 },
  { key: 'class_consultant_assignment', title: 'Class & Consultant Assignment', order: 5 },
  { key: 'whatsapp_community', title: 'WhatsApp Community', order: 6 },
  { key: 'whatsapp_batch_group', title: 'WhatsApp Batch Group', order: 7 },
] as const;

export function suggestWhatsAppBatchGroup(
  courseName?: string | null,
  batchName?: string | null,
  instituteName?: string | null
): { groupName: string; inviteLinkPlaceholder: string } {
  const inst = (instituteName || 'MyERP Hub').trim();
  const course = (courseName || 'SAP Program').trim();
  const batch = (batchName || 'General Batch').trim();
  return {
    groupName: `${inst} · ${course} · ${batch}`,
    inviteLinkPlaceholder: `https://chat.whatsapp.com/invite/${encodeURIComponent(
      `${course}-${batch}`.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    )}`,
  };
}

export function computeOnboardingCompletion(activities: OnboardingActivityRecord[]): {
  completionPercentage: number;
  overallStatus: 'pending' | 'in_progress' | 'blocked' | 'completed';
  pendingCount: number;
  completedCount: number;
  applicableCount: number;
} {
  const applicable = activities.filter((a) => a.status !== 'not_applicable');
  const applicableCount = applicable.length;
  const completedCount = applicable.filter((a) => a.status === 'completed').length;
  const pendingCount = applicableCount - completedCount;
  const hasBlocked = applicable.some((a) => a.status === 'blocked');
  const hasInProgress = applicable.some((a) => a.status === 'in_progress');

  const completionPercentage =
    applicableCount === 0 ? 0 : Math.round((completedCount / applicableCount) * 100);

  let overallStatus: 'pending' | 'in_progress' | 'blocked' | 'completed' = 'pending';
  if (hasBlocked) {
    overallStatus = 'blocked';
  } else if (applicableCount > 0 && completedCount === applicableCount) {
    overallStatus = 'completed';
  } else if (completedCount > 0 || hasInProgress) {
    overallStatus = 'in_progress';
  }

  return {
    completionPercentage,
    overallStatus,
    pendingCount,
    completedCount,
    applicableCount,
  };
}

function getStudentSapAllocations(studentId: string): SapServerAllocation[] {
  return (store.sapAllocations || []).filter((a) => a.student_id === studentId);
}

function resolveSapPackageLabel(allocations: SapServerAllocation[], course?: Course): string {
  if (allocations.length > 0) {
    const primary = allocations[0];
    if (primary.is_complimentary) {
      return primary.server_type === 'SAP_S4HANA'
        ? 'SAP S/4HANA – 1 Month Complimentary'
        : 'SAP ECC – 3 Months Complimentary';
    }
    return `${primary.server_type || 'SAP'} – Paid Package`;
  }
  if ((course?.course_name || '').toUpperCase().includes('S/4')) {
    return 'SAP S/4HANA – 1 Month Complimentary';
  }
  return 'SAP ECC – 3 Months Complimentary';
}

export function hydrateEnterpriseOnboardingCase(caseRecord: OnboardingCase): OnboardingCase {
  const student = store.students.find((s) => s.id === caseRecord.student_id);
  const admission = store.admissions.find((a) => a.id === caseRecord.admission_id);
  const course = store.courses.find((c) => c.id === (caseRecord.course_id || student?.course_id));
  const institute = (store.institutes || []).find(
    (i) => i.id === (caseRecord.institute_id || admission?.institute_id || student?.institute_id)
  );
  const sapAllocations = getStudentSapAllocations(caseRecord.student_id);
  const counsellor = store.users.find(
    (u) => u.id === (caseRecord.counsellor_id || admission?.counsellor_id || student?.counsellor_id)
  );
  const consultant = store.users.find(
    (u) => u.id === (caseRecord.consultant_id || (admission as any)?.consultant_id || (student as any)?.consultant_id)
  );

  const nowIso = new Date().toISOString();
  const existingMap = new Map(
    (caseRecord.activities || []).map((a) => [a.activity_key, a])
  );

  const activities: OnboardingActivityRecord[] = ENTERPRISE_ACTIVITY_DEFINITIONS.map((def) => {
    const existing = existingMap.get(def.key);
    const base: OnboardingActivityRecord = existing
      ? { ...existing }
      : {
          id: `act-${caseRecord.id}-${def.key}`,
          case_id: caseRecord.id,
          activity_key: def.key,
          title: def.title,
          status: 'pending',
          assigned_staff_id: caseRecord.assigned_staff_id || null,
          assigned_staff_name: caseRecord.assigned_staff_name || null,
          created_at: caseRecord.created_at || nowIso,
          due_date: caseRecord.due_date || null,
          last_updated_at: caseRecord.updated_at || nowIso,
          metadata: {},
        };

    // Authoritative sync for Activity 1: Batch Assignment
    if (def.key === 'batch_assignment' && (caseRecord.batch_id || student?.batch_id) && base.status === 'pending') {
      base.status = 'completed';
      base.completed_at = base.completed_at || caseRecord.updated_at || nowIso;
      base.completed_by = base.completed_by || 'system';
      base.completed_by_name = base.completed_by_name || 'Batch Sync';
      base.evidence = `Assigned batch: ${caseRecord.batch_name || student?.batch_name || caseRecord.batch_id || student?.batch_id}`;
    }

    // Authoritative sync for Activity 4: SAP Server Access
    if (def.key === 'sap_server_access' && sapAllocations.length > 0) {
      const allActive = sapAllocations.every((a) => isEffectiveActiveSapStatus(a.status));
      if (allActive && base.status !== 'completed') {
        base.status = 'completed';
        base.completed_at = base.completed_at || sapAllocations[0].activated_at || nowIso;
        base.completed_by = base.completed_by || sapAllocations[0].allocated_by || 'system';
        base.evidence = `Active SAP User(s): ${sapAllocations.map((a) => a.sap_user_id).join(', ')}`;
      }
    }

    // Authoritative sync for Activity 5: Class & Consultant Assignment
    if (
      def.key === 'class_consultant_assignment' &&
      (caseRecord.consultant_id || consultant?.id) &&
      base.status === 'pending'
    ) {
      base.status = 'completed';
      base.completed_at = base.completed_at || nowIso;
      base.evidence = `Consultant: ${caseRecord.consultant_name || consultant?.full_name}`;
    }

    return base;
  });

  const completion = computeOnboardingCompletion(activities);

  // Preserve explicit legacy completed cases when no new activities have been mutated yet,
  // unless an applicable activity was explicitly blocked or reverted.
  const hasExplicitActivityHistory = Boolean(caseRecord.activities && caseRecord.activities.length > 0);
  const effectiveStatus =
    caseRecord.status === 'completed' && !hasExplicitActivityHistory
      ? 'completed'
      : completion.overallStatus;
  const effectiveCompletionPct =
    effectiveStatus === 'completed' ? 100 : completion.completionPercentage;

  return {
    ...caseRecord,
    lms_id: caseRecord.lms_id || student?.student_unique_id || admission?.student_unique_id,
    institute_id: caseRecord.institute_id ?? admission?.institute_id ?? student?.institute_id ?? null,
    institute_name:
      caseRecord.institute_name || institute?.name || admission?.institute_name || student?.institute_name || null,
    training_type:
      caseRecord.training_type ||
      (isPersonalTrainingCourse(course) ? 'Personal Training' : 'Normal Training'),
    admission_date: caseRecord.admission_date || admission?.admission_date || student?.joining_date,
    counsellor_id: caseRecord.counsellor_id || admission?.counsellor_id || student?.counsellor_id,
    counsellor_name:
      caseRecord.counsellor_name || admission?.counsellor_name || counsellor?.full_name,
    consultant_id: caseRecord.consultant_id || consultant?.id,
    consultant_name: caseRecord.consultant_name || consultant?.full_name,
    batch_id: caseRecord.batch_id || student?.batch_id || admission?.batch_id,
    batch_name: caseRecord.batch_name || student?.batch_name || admission?.batch_name,
    sap_package: caseRecord.sap_package || resolveSapPackageLabel(sapAllocations, course),
    activities,
    completion_percentage: effectiveCompletionPct,
    status: effectiveStatus,
  };
}

export interface UpdateActivityInput {
  status: OnboardingActivityStatus;
  remarks?: string;
  blocking_reason?: string;
  reopen_reason?: string;
  evidence?: string;
  due_date?: string;
  assigned_staff_id?: string;
  metadata?: Record<string, unknown>;
  // Activity-specific payloads
  batch_id?: string;
  consultant_id?: string;
  drive_access_granted?: boolean;
  lms_account_created?: boolean;
  lms_access_enabled?: boolean;
  learning_material_access?: boolean;
  access_confirmed?: boolean;
  community_name?: string;
  community_invite_link?: string;
  invitation_sent_date?: string;
  membership_confirmed?: boolean;
  group_name?: string;
  group_invite_link?: string;
}

export async function updateEnterpriseActivity(
  caseId: string,
  activityKey: EnterpriseOnboardingActivityKey,
  input: UpdateActivityInput,
  actor: UserProfile
): Promise<OnboardingCase> {
  const idx = store.onboardingCases.findIndex((c) => c.id === caseId);
  if (idx === -1) {
    throw new Error(`Onboarding case "${caseId}" not found.`);
  }
  const rawCase = store.onboardingCases[idx];
  assertSameTenant(actor, rawCase);
  if (!canAccessOnboardingCase(actor, rawCase)) {
    throw new Error('Forbidden: Access denied to this onboarding case.');
  }
  if (!canActorAccessInstitute(actor, rawCase.institute_id)) {
    throw new Error('Forbidden: Cross-institute onboarding update denied.');
  }

  const hydrated = hydrateEnterpriseOnboardingCase(rawCase);
  const activities = [...(hydrated.activities || [])];
  const actIdx = activities.findIndex((a) => a.activity_key === activityKey);
  if (actIdx === -1) {
    throw new Error(`Invalid activity key "${activityKey}".`);
  }

  const target = { ...activities[actIdx] };
  const previousStatus = target.status;
  const nowIso = new Date().toISOString();

  // Business rule validations
  if (input.status === 'not_applicable') {
    const allowedNaKeys: EnterpriseOnboardingActivityKey[] = ['drive_lms_access', 'sap_server_access'];
    if (!allowedNaKeys.includes(activityKey) || !input.remarks?.trim()) {
      throw new Error(
        'Not Applicable is permitted only for eligible optional course-access activities with an explicit business justification.'
      );
    }
  }

  if (input.status === 'blocked' && !input.blocking_reason?.trim()) {
    throw new Error('Blocking reason is required when marking an activity as Blocked.');
  }

  // Activity 1: Batch Assignment
  if (activityKey === 'batch_assignment' && input.batch_id) {
    const batch = store.batches.find((b) => b.id === input.batch_id);
    if (!batch) {
      throw new Error(`Batch "${input.batch_id}" not found.`);
    }
    const course = store.courses.find((c) => c.id === hydrated.course_id);
    const compatible = filterBatchesByCourseAndInstitute([batch], hydrated.course_id, hydrated.institute_id);
    if (compatible.length === 0) {
      throw new Error('Selected batch is incompatible with student course or institute.');
    }
    if (isPersonalTrainingCourse(course)) {
      const ptBatch = resolvePersonalTrainingBatchForCourse(
        store.batches,
        hydrated.course_id,
        hydrated.institute_id
      );
      if (ptBatch && ptBatch.id !== batch.id && !batch.batch_name.toLowerCase().includes('personal')) {
        throw new Error('Personal Training courses must be assigned to a Personal Training batch.');
      }
    }
    hydrated.batch_id = batch.id;
    hydrated.batch_name = batch.batch_name;
    const student = store.students.find((s) => s.id === hydrated.student_id);
    if (student) {
      student.batch_id = batch.id;
      student.batch_name = batch.batch_name;
    }
    const admission = store.admissions.find((a) => a.id === hydrated.admission_id);
    if (admission) {
      admission.batch_id = batch.id;
      admission.batch_name = batch.batch_name;
    }
  }

  // Activity 2: Welcome Notification cannot be marked completed if delivery failed
  if (activityKey === 'welcome_notification' && input.status === 'completed') {
    const failedNotif = (store.onboardingNotifications || []).find(
      (n) => n.case_id === caseId && n.notification_type === 'welcome_kit' && n.status === 'failed'
    );
    const sentNotif = (store.onboardingNotifications || []).find(
      (n) =>
        n.case_id === caseId &&
        n.notification_type === 'welcome_kit' &&
        (n.status === 'sent' || n.status === 'delivered')
    );
    if (failedNotif && !sentNotif) {
      throw new Error('Cannot mark Welcome Notification as completed while delivery status is Failed.');
    }
  }

  // Activity 3: Drive / LMS Access cannot be marked completed without access confirmation
  if (activityKey === 'drive_lms_access') {
    const prevMeta = target.metadata || {};
    const nextMeta = {
      ...prevMeta,
      ...(input.metadata || {}),
      ...(input.drive_access_granted !== undefined ? { drive_access_granted: input.drive_access_granted } : {}),
      ...(input.lms_account_created !== undefined ? { lms_account_created: input.lms_account_created } : {}),
      ...(input.lms_access_enabled !== undefined ? { lms_access_enabled: input.lms_access_enabled } : {}),
      ...(input.learning_material_access !== undefined
        ? { learning_material_access: input.learning_material_access }
        : {}),
      ...(input.access_confirmed !== undefined ? { access_confirmed: input.access_confirmed } : {}),
    };
    target.metadata = nextMeta;
    if (input.status === 'completed') {
      if (!nextMeta.lms_account_created || !nextMeta.lms_access_enabled || !nextMeta.access_confirmed) {
        throw new Error(
          'Drive / LMS Access requires LMS account creation, LMS access enabled, and explicit access confirmation before completion.'
        );
      }
      hydrated.lms_account_created = true;
      hydrated.lms_account_activated_at = hydrated.lms_account_activated_at || nowIso;
      hydrated.portal_access_confirmed = true;
    }
  }

  // Activity 5: Class & Consultant Assignment
  if (activityKey === 'class_consultant_assignment' && input.consultant_id) {
    const consultant = store.users.find((u) => u.id === input.consultant_id);
    if (!consultant || consultant.is_active === false) {
      throw new Error('Selected Academic Mentor & Consultant is invalid or inactive.');
    }
    if (!canActorAccessInstitute(consultant, hydrated.institute_id)) {
      throw new Error('Consultant is not authorized for this student institute.');
    }
    if (consultant.role === 'consultant' || consultant.role === 'trainer') {
      if (!canAccessCourse(consultant, hydrated.course_id)) {
        throw new Error('Consultant is not authorized for the student course scope.');
      }
    }
    hydrated.consultant_id = consultant.id;
    hydrated.consultant_name = consultant.full_name;
    const student = store.students.find((s) => s.id === hydrated.student_id) as any;
    if (student) {
      student.consultant_id = consultant.id;
      student.consultant_name = consultant.full_name;
    }
    const admission = store.admissions.find((a) => a.id === hydrated.admission_id) as any;
    if (admission) {
      admission.consultant_id = consultant.id;
      admission.consultant_name = consultant.full_name;
    }
  }

  // Activity 6 & 7: WhatsApp Community & Batch Group metadata
  if (activityKey === 'whatsapp_community' || activityKey === 'whatsapp_batch_group') {
    const prevMeta = target.metadata || {};
    const nextMeta = {
      ...prevMeta,
      ...(input.metadata || {}),
      ...(input.community_name !== undefined ? { community_name: input.community_name } : {}),
      ...(input.community_invite_link !== undefined ? { community_invite_link: input.community_invite_link } : {}),
      ...(input.group_name !== undefined ? { group_name: input.group_name } : {}),
      ...(input.group_invite_link !== undefined ? { group_invite_link: input.group_invite_link } : {}),
      ...(input.invitation_sent_date !== undefined ? { invitation_sent_date: input.invitation_sent_date } : {}),
      ...(input.membership_confirmed !== undefined ? { membership_confirmed: input.membership_confirmed } : {}),
    };
    target.metadata = nextMeta;
    if (input.status === 'completed' && !nextMeta.membership_confirmed) {
      throw new Error('WhatsApp membership must be confirmed manually before completing this activity.');
    }
  }

  // Apply accountability fields
  target.status = input.status;
  target.remarks = input.remarks ?? target.remarks;
  target.blocking_reason = input.status === 'blocked' ? input.blocking_reason : null;
  target.evidence = input.evidence ?? target.evidence;
  target.due_date = input.due_date ?? target.due_date;
  if (input.assigned_staff_id) {
    const assignee = store.users.find((u) => u.id === input.assigned_staff_id);
    if (!assignee || assignee.is_active === false) {
      throw new Error('Selected employee is inactive or does not exist.');
    }
    if (!['onboarding_team', 'admin', 'super_admin'].includes(assignee.role)) {
      throw new Error('Selected employee does not have an authorized onboarding role.');
    }
    assertSameTenant(actor, assignee);
    if (!canActorAccessInstitute(assignee, hydrated.institute_id)) {
      throw new Error('Selected employee is not authorized for this student institute.');
    }
    target.assigned_staff_id = assignee.id;
    target.assigned_staff_name = assignee.full_name;
  }
  if (!target.started_at && input.status !== 'pending') {
    target.started_at = nowIso;
  }
  if (input.status === 'completed') {
    target.completed_at = nowIso;
    target.completed_by = actor.id;
    target.completed_by_name = actor.full_name;
  } else {
    target.completed_at = null;
    target.completed_by = null;
    target.completed_by_name = null;
  }
  target.last_updated_by = actor.id;
  target.last_updated_at = nowIso;

  activities[actIdx] = target;
  const completion = computeOnboardingCompletion(activities);

  const prevCaseStatus = hydrated.status;
  hydrated.activities = activities;
  hydrated.completion_percentage = completion.completionPercentage;
  hydrated.status = completion.overallStatus;
  hydrated.blocked_reason =
    completion.overallStatus === 'blocked'
      ? activities.find((a) => a.status === 'blocked')?.blocking_reason || 'Activity blocked'
      : undefined;
  if (completion.overallStatus === 'completed') {
    hydrated.completed_at = hydrated.completed_at || nowIso;
    hydrated.completed_by = hydrated.completed_by || actor.full_name;
  } else if (prevCaseStatus === 'completed') {
    const reopenReason = (input.reopen_reason || input.remarks || input.blocking_reason || '').trim();
    if (!reopenReason) {
      throw new Error('A mandatory reason is required to reopen a completed onboarding case.');
    }
    hydrated.completed_at = undefined;
    hydrated.completed_by = undefined;
    hydrated.notes = hydrated.notes
      ? `${hydrated.notes}\n[Reopened ${nowIso} by ${actor.full_name}]: ${reopenReason}`
      : `[Reopened ${nowIso} by ${actor.full_name}]: ${reopenReason}`;
  }
  hydrated.updated_at = nowIso;

  store.onboardingCases[idx] = hydrated;
  store.onboardingAuditLogs.unshift({
    tenant_id: tenantId(actor),
    id: `onb-aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    case_id: hydrated.id,
    timestamp: nowIso,
    action: 'ACTIVITY_STATUS_UPDATED',
    actor_id: actor.id,
    actor_name: actor.full_name,
    actor_role: actor.role,
    details: `${target.title}: ${previousStatus} -> ${target.status}${target.remarks ? ` (${target.remarks})` : ''}`,
  });
  store.persistSync();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    tenant_id: tenantId(actor),
    action: 'ONBOARDING_ACTIVITY_UPDATED',
    module: 'ONBOARDING',
    record_id: hydrated.id,
    old_value: { activity_key: activityKey, status: previousStatus, case_status: prevCaseStatus },
    new_value: {
      activity_key: activityKey,
      status: target.status,
      case_status: hydrated.status,
      completion_percentage: hydrated.completion_percentage,
    },
  });

  return hydrated;
}

export async function sendEnterpriseWelcomeKit(
  caseId: string,
  actor: UserProfile,
  options: { resend?: boolean } = {}
): Promise<{ notification: OnboardingNotificationRecord; case: OnboardingCase }> {
  const idx = store.onboardingCases.findIndex((c) => c.id === caseId);
  if (idx === -1) {
    throw new Error(`Onboarding case "${caseId}" not found.`);
  }
  const hydrated = hydrateEnterpriseOnboardingCase(store.onboardingCases[idx]);
  assertSameTenant(actor, hydrated);
  if (!canAccessOnboardingCase(actor, hydrated)) {
    throw new Error('Forbidden: Access denied to this onboarding case.');
  }

  const dedupeKey = `welcome:${hydrated.id}`;
  const existingSent = (store.onboardingNotifications || []).find(
    (n) => n.dedupe_key === dedupeKey && (n.status === 'sent' || n.status === 'delivered')
  );
  if (existingSent && !options.resend) {
    return { notification: existingSent, case: hydrated };
  }

  const nowIso = new Date().toISOString();
  const notif: OnboardingNotificationRecord = {
    id: `onb-notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenant_id: tenantId(actor),
    institute_id: hydrated.institute_id || null,
    case_id: hydrated.id,
    student_id: hydrated.student_id,
    notification_type: 'welcome_kit',
    channel: 'email',
    recipient: hydrated.student_email,
    subject: `Welcome to ${hydrated.institute_name || 'Next-Gen ERP LMS'} — ${hydrated.course_name}`,
    status: 'queued',
    retry_count: existingSent ? existingSent.retry_count + 1 : 0,
    dedupe_key: options.resend ? `${dedupeKey}:resend:${Date.now()}` : dedupeKey,
    created_by: actor.id,
    created_at: nowIso,
    updated_at: nowIso,
  };

  try {
    const html = buildStudentWelcomeEmailHtml({
      studentName: hydrated.student_name,
      courseName: hydrated.course_name,
      batchName: hydrated.batch_name || 'To Be Assigned',
      admissionNumber: hydrated.admission_number,
      portalUrl: '/portal',
    });
    const res = await sendResendEmail({
      to: hydrated.student_email,
      subject: notif.subject!,
      html,
    });
    if (res.success) {
      notif.status = 'sent';
      notif.sent_at = new Date().toISOString();
    } else {
      notif.status = 'failed';
      notif.last_error = res.error || 'Email delivery failed';
    }
  } catch (err: any) {
    notif.status = 'failed';
    notif.last_error = err?.message || 'Email dispatch exception';
  }

  notif.updated_at = new Date().toISOString();
  if (!store.onboardingNotifications) store.onboardingNotifications = [];
  store.onboardingNotifications.unshift(notif);

  let updatedCase = hydrated;
  if (notif.status === 'sent') {
    updatedCase = await updateEnterpriseActivity(
      hydrated.id,
      'welcome_notification',
      {
        status: 'completed',
        evidence: `Welcome Kit email sent to ${hydrated.student_email}`,
        remarks: options.resend ? 'Welcome kit resent' : 'Welcome kit sent via Resend',
        metadata: { notification_id: notif.id, delivery_status: notif.status },
      },
      actor
    );
  } else {
    store.persistSync();
  }

  return { notification: notif, case: updatedCase };
}

export function getServerRenewalRegister(
  actor: UserProfile,
  filter?: string
): SapRenewalRegisterRow[] {
  const tenant = tenantId(actor);
  const today = getTodayInInstituteTimezone();
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const monthPrefix = today.slice(0, 7);

  const visibleAllocs = (store.sapAllocations || []).filter((a) => {
    if (actor.role !== 'super_admin' && a.tenant_id && a.tenant_id !== tenant) return false;
    if (!canActorAccessInstitute(actor, a.institute_id)) return false;
    return true;
  });

  const rows: SapRenewalRegisterRow[] = visibleAllocs.map((a) => {
    const student = store.students.find((s) => s.id === a.student_id);
    const institute = (store.institutes || []).find((i) => i.id === (a.institute_id || student?.institute_id));
    const relatedPayments = [...(store.studentPayments || []), ...((store.payments || []) as any[])].filter(
      (p) =>
        p.student_id === a.student_id &&
        (p.payment_category === 'SERVER_FEE' || p.sap_allocation_id === a.id)
    );
    const pendingPay = relatedPayments.find((p) => p.status === 'Pending Approval' || p.status === 'Pending');
    const approvedPay = relatedPayments
      .filter((p) => p.status === 'Approved' || p.status === 'Verified' || p.status === 'Success')
      .sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))[0];

    const validTo = a.valid_to || '';
    const isActivated = a.status !== 'Pending Allocation' && Boolean(validTo);
    const expiryMs = isActivated ? Date.parse(`${validTo}T00:00:00Z`) : NaN;
    const remainingDays = Number.isFinite(expiryMs)
      ? Math.ceil((expiryMs - todayMs) / (1000 * 60 * 60 * 24))
      : 0;

    let renewalStatus: SapRenewalRegisterRow['renewal_status'] = 'Active';
    if (pendingPay) {
      renewalStatus = 'Payment Pending';
    } else if (a.status === 'Pending Allocation') {
      renewalStatus = 'Renewal Pending Activation';
    } else if (a.status === 'Expired' || (validTo && remainingDays < 0)) {
      renewalStatus = 'Expired';
    } else if (validTo && remainingDays <= 30) {
      renewalStatus = 'Expiring Soon';
    } else if ((a.applied_payment_ids?.length || 0) > 0 && a.status === 'Active – Paid') {
      renewalStatus = 'Renewed';
    }

    const renewalDate = approvedPay?.verified_at || approvedPay?.payment_date || null;

    return {
      allocation_id: a.id,
      student_id: a.student_id,
      student_name: student?.full_name || a.student_name,
      student_code: student?.student_code || a.student_id,
      course_name: a.course_name || student?.course_name || 'SAP Program',
      institute_id: a.institute_id || student?.institute_id || null,
      institute_name: institute?.name || 'Main Institute',
      server_type: a.server_type || 'SAP_ECC',
      sap_system: a.system_name,
      sap_user_id: a.sap_user_id,
      current_activation_date: a.valid_from || a.activated_at?.slice(0, 10) || '',
      current_expiry_date: validTo,
      remaining_days: remainingDays,
      renewal_package: approvedPay?.server_validity_months
        ? `${approvedPay.server_validity_months} Month(s)`
        : a.is_complimentary
        ? 'Complimentary'
        : 'Standard Paid',
      renewal_amount: Number(approvedPay?.amount || pendingPay?.amount || 0),
      payment_verification_status: approvedPay
        ? 'Verified'
        : pendingPay
        ? 'Pending Verification'
        : 'Not Requested',
      renewal_date: renewalDate,
      previous_expiry_date: null,
      new_expiry_date: validTo || null,
      renewal_status: renewalStatus,
      renewed_by: approvedPay?.verified_by || a.allocated_by || null,
      renewal_count: Math.max(0, (a.applied_payment_ids?.length || 0)),
    };
  });

  if (!filter || filter === 'all') return rows;
  return rows.filter((r) => {
    const isTrackableActive =
      Boolean(r.current_expiry_date) &&
      r.renewal_status !== 'Renewal Pending Activation' &&
      r.renewal_status !== 'Expired';
    if (filter === 'expiring_today') return isTrackableActive && r.current_expiry_date === today;
    if (filter === 'expiring_3d') return isTrackableActive && r.remaining_days >= 0 && r.remaining_days <= 3;
    if (filter === 'expiring_7d') return isTrackableActive && r.remaining_days >= 0 && r.remaining_days <= 7;
    if (filter === 'expiring_15d') return isTrackableActive && r.remaining_days >= 0 && r.remaining_days <= 15;
    if (filter === 'expiring_30d') return isTrackableActive && r.remaining_days >= 0 && r.remaining_days <= 30;
    if (filter === 'expired') return r.renewal_status === 'Expired';
    if (filter === 'renewed_this_month') {
      return Boolean(r.renewal_date && r.renewal_date.startsWith(monthPrefix));
    }
    return true;
  });
}

export interface EnterpriseDashboardFilters {
  instituteId?: string;
  employeeId?: string;
  courseId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface RegisterQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  instituteId?: string;
  courseId?: string;
  trainingType?: string;
  batchId?: string;
  admissionMonth?: string;
  dateFrom?: string;
  dateTo?: string;
  counsellorId?: string;
  staffId?: string;
  consultantId?: string;
  status?: string;
  activityKey?: string;
  serverStatus?: string;
  sortBy?: 'oldest_pending' | 'admission_newest' | 'progress_asc' | 'last_updated';
}

export function queryEnterpriseRegisterCases(
  visibleCases: OnboardingCase[],
  params: RegisterQueryParams
): {
  items: OnboardingCase[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
} {
  const today = getTodayInInstituteTimezone();
  const q = (params.search || '').trim().toLowerCase();
  const filtered = visibleCases.filter((c) => {
    if (q) {
      const match =
        c.student_name.toLowerCase().includes(q) ||
        (c.lms_id || '').toLowerCase().includes(q) ||
        c.admission_number.toLowerCase().includes(q) ||
        c.student_phone.toLowerCase().includes(q) ||
        (c.student_email || '').toLowerCase().includes(q) ||
        c.course_name.toLowerCase().includes(q);
      if (!match) return false;
    }
    if (params.instituteId && params.instituteId !== 'All' && c.institute_id !== params.instituteId) return false;
    if (params.courseId && params.courseId !== 'All' && c.course_id !== params.courseId) return false;
    if (params.trainingType && params.trainingType !== 'All' && c.training_type !== params.trainingType) return false;
    if (params.batchId && params.batchId !== 'All' && c.batch_id !== params.batchId) return false;
    if (params.admissionMonth && !String(c.admission_date || c.created_at).startsWith(params.admissionMonth)) {
      return false;
    }
    if (params.dateFrom && String(c.admission_date || c.created_at).slice(0, 10) < params.dateFrom) return false;
    if (params.dateTo && String(c.admission_date || c.created_at).slice(0, 10) > params.dateTo) return false;
    if (params.counsellorId && params.counsellorId !== 'All' && c.counsellor_id !== params.counsellorId) return false;
    if (params.staffId === '__unassigned__') {
      if (c.assigned_staff_id) return false;
    } else if (params.staffId && params.staffId !== 'All' && c.assigned_staff_id !== params.staffId) {
      return false;
    }
    if (params.consultantId && params.consultantId !== 'All' && c.consultant_id !== params.consultantId) return false;
    if (params.status && params.status !== 'All') {
      if (params.status === 'incomplete') {
        if (c.status === 'completed') return false;
      } else if (params.status === 'new') {
        if (c.status !== 'pending' || (c.completion_percentage ?? 0) > 0) return false;
      } else if (params.status === 'overdue') {
        if (c.status === 'completed' || !c.due_date || c.due_date >= today) return false;
      } else if (c.status !== params.status) {
        return false;
      }
    }
    if (params.activityKey && params.activityKey !== 'All') {
      const targetAct = c.activities?.find((a) => a.activity_key === params.activityKey);
      if (!targetAct || targetAct.status === 'completed' || targetAct.status === 'not_applicable') return false;
    }
    if (params.serverStatus && params.serverStatus !== 'All') {
      const sapAct = c.activities?.find((a) => a.activity_key === 'sap_server_access');
      if (params.serverStatus === 'incomplete') {
        if (!sapAct || sapAct.status === 'completed' || sapAct.status === 'not_applicable') return false;
      } else if (sapAct?.status !== params.serverStatus) {
        return false;
      }
    }
    return true;
  });

  const sortBy = params.sortBy || 'oldest_pending';
  filtered.sort((a, b) => {
    let cmp = 0;
    if (sortBy === 'oldest_pending') {
      const aDone = a.status === 'completed' ? 1 : 0;
      const bDone = b.status === 'completed' ? 1 : 0;
      cmp = aDone !== bDone ? aDone - bDone : String(a.admission_date || a.created_at).localeCompare(String(b.admission_date || b.created_at));
    } else if (sortBy === 'admission_newest') {
      cmp = String(b.admission_date || b.created_at).localeCompare(String(a.admission_date || a.created_at));
    } else if (sortBy === 'progress_asc') {
      cmp = (a.completion_percentage ?? 0) - (b.completion_percentage ?? 0);
    } else {
      cmp = String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    }
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });

  const pageSize = [25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25;
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(Math.max(1, Math.floor(Number(params.page) || 1)), totalPages);
  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    page,
    pageSize,
    totalItems,
    totalPages,
  };
}

export function getEnterpriseDashboardData(actor: UserProfile, filters: EnterpriseDashboardFilters = {}) {
  const tenant = tenantId(actor);
  const today = getTodayInInstituteTimezone();
  const currentMonthPrefix = today.slice(0, 7);

  const visibleCases = (store.onboardingCases || [])
    .filter((c) => {
      if (actor.role !== 'super_admin' && (c.tenant_id || 'default') !== tenant) return false;
      if (!canAccessOnboardingCase(actor, c)) return false;
      if (!canActorAccessInstitute(actor, c.institute_id)) return false;
      return true;
    })
    .map(hydrateEnterpriseOnboardingCase);

  const total = visibleCases.length;
  const completed = visibleCases.filter((c) => c.status === 'completed').length;
  // Pending Onboardings = all incomplete cases, including in_progress and blocked
  const pending = visibleCases.filter((c) => c.status !== 'completed').length;
  const inProgress = visibleCases.filter((c) => c.status === 'in_progress').length;
  const blocked = visibleCases.filter((c) => c.status === 'blocked').length;
  const thisMonthPending = visibleCases.filter(
    (c) =>
      c.status !== 'completed' &&
      String(c.admission_date || c.created_at || '').startsWith(currentMonthPrefix)
  ).length;
  const overdue = visibleCases.filter(
    (c) => c.status !== 'completed' && Boolean(c.due_date && c.due_date < today)
  ).length;

  const visibleAllocs = (store.sapAllocations || []).filter(
    (a) =>
      (actor.role === 'super_admin' || (a.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, a.institute_id)
  );
  const uniqueServerCustomers = new Set(
    visibleAllocs.map((a: any) => a.customer_id || a.student_id || a.admission_number || a.id)
  ).size;
  const serverOnlyCustomers = new Set(
    visibleAllocs
      .filter((a: any) => a.customer_type === 'server_only')
      .map((a: any) => a.customer_id || a.admission_number || a.id)
  ).size;
  const unassigned = visibleCases.filter((c) => c.status !== 'completed' && !c.assigned_staff_id).length;

  const renewalRows = getServerRenewalRegister(actor, 'all');
  const totalServerRenewals = renewalRows.reduce((sum, r) => sum + r.renewal_count, 0);
  const serverRenewalsThisMonth = renewalRows.filter(
    (r) => r.renewal_date && r.renewal_date.startsWith(currentMonthPrefix)
  ).length;
  const pendingServerActivations = visibleAllocs.filter((a) => a.status === 'Pending Allocation').length;
  const activeServers = visibleAllocs.filter(
    (a) =>
      a.status !== 'Pending Allocation' &&
      isEffectiveActiveSapStatus(a.status) &&
      (!a.valid_to || String(a.valid_to).slice(0, 10) >= today)
  ).length;
  const trackableActiveRenewals = renewalRows.filter(
    (r) =>
      Boolean(r.current_expiry_date) &&
      r.renewal_status !== 'Renewal Pending Activation' &&
      r.renewal_status !== 'Expired'
  );
  const upcomingServerRenewals = trackableActiveRenewals.filter(
    (r) => r.remaining_days >= 0 && r.remaining_days <= 30
  ).length;
  const expiringToday = trackableActiveRenewals.filter((r) => r.current_expiry_date === today).length;
  const expiringIn3Days = trackableActiveRenewals.filter((r) => r.remaining_days >= 0 && r.remaining_days <= 3).length;
  const expiringIn7Days = trackableActiveRenewals.filter((r) => r.remaining_days >= 0 && r.remaining_days <= 7).length;
  const expiredServerAccess = renewalRows.filter((r) => r.renewal_status === 'Expired').length;

  const completionPercentage =
    total === 0
      ? 0
      : Math.round(
          visibleCases.reduce((sum, c) => sum + (c.completion_percentage || 0), 0) / total
        );

  // Activity-wise completed, pending, and applicable counts
  const activityPendingCounts = ENTERPRISE_ACTIVITY_DEFINITIONS.map((def) => {
    const completedCount = visibleCases.filter((c) =>
      c.activities?.some((a) => a.activity_key === def.key && a.status === 'completed')
    ).length;
    const pendingCount = visibleCases.filter((c) =>
      c.activities?.some((a) => a.activity_key === def.key && a.status !== 'completed' && a.status !== 'not_applicable')
    ).length;
    return {
      key: def.key,
      title: def.title,
      completed: completedCount,
      pending: pendingCount,
      applicable: completedCount + pendingCount,
    };
  });

  // Institute-wise performance
  const instituteMap = new Map<string, { name: string; total: number; completed: number; pending: number }>();
  for (const c of visibleCases) {
    const key = c.institute_id || 'default';
    const cur = instituteMap.get(key) || {
      name: c.institute_name || 'Main Institute',
      total: 0,
      completed: 0,
      pending: 0,
    };
    cur.total += 1;
    if (c.status === 'completed') cur.completed += 1;
    else cur.pending += 1;
    instituteMap.set(key, cur);
  }

  // Course-wise performance
  const courseMap = new Map<string, { name: string; total: number; completed: number; pending: number }>();
  for (const c of visibleCases) {
    const key = c.course_id || c.course_name;
    const cur = courseMap.get(key) || { name: c.course_name, total: 0, completed: 0, pending: 0 };
    cur.total += 1;
    if (c.status === 'completed') cur.completed += 1;
    else cur.pending += 1;
    courseMap.set(key, cur);
  }

  // Employee-wise performance: distinguish current ownership from historical activity completion credit
  const empMap = new Map<
    string,
    {
      staffId: string;
      staffName: string;
      pending: number;
      completed: number;
      assignedStudents: number;
      completedStudents: number;
      pendingStudents: number;
      completedToday: number;
      completedThisMonth: number;
      overdueStudents: number;
      blockedCases: number;
      sapActivations: number;
      serverRenewals: number;
      completionRate: number;
      avgCompletionDays: number;
      lastActivityAt: string;
      _completionDaysSum: number;
      _completionDaysCount: number;
    }
  >();
  const ensureEmp = (sid: string, sname: string) => {
    const existing = empMap.get(sid);
    if (existing) return existing;
    const created = {
      staffId: sid,
      staffName: sname,
      pending: 0,
      completed: 0,
      assignedStudents: 0,
      completedStudents: 0,
      pendingStudents: 0,
      completedToday: 0,
      completedThisMonth: 0,
      overdueStudents: 0,
      blockedCases: 0,
      sapActivations: 0,
      serverRenewals: 0,
      completionRate: 0,
      avgCompletionDays: 0,
      lastActivityAt: '',
      _completionDaysSum: 0,
      _completionDaysCount: 0,
    };
    empMap.set(sid, created);
    return created;
  };

  for (const c of visibleCases) {
    const ownerId = c.assigned_staff_id || 'unassigned';
    const ownerName = c.assigned_staff_name || 'Unassigned';
    const ownerEntry = ensureEmp(ownerId, ownerName);
    ownerEntry.assignedStudents += 1;
    if (c.status === 'completed') {
      ownerEntry.completedStudents += 1;
      if (String(c.completed_at || '').startsWith(today)) ownerEntry.completedToday += 1;
      if (String(c.completed_at || '').startsWith(currentMonthPrefix)) ownerEntry.completedThisMonth += 1;
      const startMs = Date.parse(c.admission_date || c.created_at || '');
      const endMs = Date.parse(c.completed_at || '');
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        ownerEntry._completionDaysSum += (endMs - startMs) / 86400000;
        ownerEntry._completionDaysCount += 1;
      }
    } else {
      ownerEntry.pendingStudents += 1;
      if (c.due_date && c.due_date < today) ownerEntry.overdueStudents += 1;
      if (c.status === 'blocked') ownerEntry.blockedCases += 1;
    }
    if (!ownerEntry.lastActivityAt || String(c.updated_at) > ownerEntry.lastActivityAt) {
      ownerEntry.lastActivityAt = c.updated_at;
    }

    for (const act of c.activities || []) {
      if (act.status === 'completed') {
        const creditId = act.completed_by || act.assigned_staff_id || ownerId;
        const creditName = act.completed_by_name || act.assigned_staff_name || ownerName;
        const creditEntry = ensureEmp(creditId, creditName);
        creditEntry.completed += 1;
        if (act.completed_at && act.completed_at > creditEntry.lastActivityAt) {
          creditEntry.lastActivityAt = act.completed_at;
        }
      } else if (act.status !== 'not_applicable') {
        const respId = act.assigned_staff_id || ownerId;
        const respName = act.assigned_staff_name || ownerName;
        ensureEmp(respId, respName).pending += 1;
      }
    }
  }

  for (const a of store.sapAllocations || []) {
    if (actor.role !== 'super_admin' && (a.tenant_id || 'default') !== tenant) continue;
    if (!canActorAccessInstitute(actor, a.institute_id)) continue;
    if (filters.instituteId && filters.instituteId !== 'All' && a.institute_id !== filters.instituteId) continue;
    if (a.allocated_by && a.status !== 'Pending Allocation') {
      const actDate = String(a.activated_at || a.sap_provisioned_at || '').slice(0, 10);
      const inRange =
        (!filters.dateFrom || (actDate && actDate >= filters.dateFrom)) &&
        (!filters.dateTo || (actDate && actDate <= filters.dateTo));
      if (inRange) {
        const staff = store.users.find((u) => u.id === a.allocated_by);
        if (staff) {
          ensureEmp(staff.id, staff.full_name).sapActivations += 1;
        }
      }
    }
    // Credit verified server renewals to the employee who completed the renewal (or Unattributed)
    const renewalHist = Array.isArray((a as unknown as { renewal_history?: Array<Record<string, unknown>> }).renewal_history)
      ? ((a as unknown as { renewal_history?: Array<Record<string, unknown>> }).renewal_history || [])
      : [];
    const seenRenewalTx = new Set<string>();
    for (const rh of renewalHist) {
      const st = String(rh.status || 'Renewed');
      if (['Pending', 'Payment Pending', 'Failed', 'Cancelled', 'Rejected'].includes(st)) continue;
      const txKey = String(rh.payment_id || rh.id || `${a.id}:${rh.renewal_date || rh.new_expiry_date || ''}`);
      if (seenRenewalTx.has(txKey)) continue;
      seenRenewalTx.add(txKey);
      const rDate = String(rh.renewal_date || rh.renewed_at || '').slice(0, 10);
      if (filters.dateFrom && (!rDate || rDate < filters.dateFrom)) continue;
      if (filters.dateTo && (!rDate || rDate > filters.dateTo)) continue;
      const renewerIdRaw = String(rh.renewed_by_id || rh.renewed_by || '');
      const staff = renewerIdRaw
        ? store.users.find((u) => u.id === renewerIdRaw || u.full_name === renewerIdRaw)
        : undefined;
      if (staff) {
        ensureEmp(staff.id, staff.full_name).serverRenewals += 1;
      } else {
        ensureEmp('unattributed', 'Unattributed').serverRenewals += 1;
      }
    }
  }

  let employeePerformance = Array.from(empMap.values()).map((e) => ({
    staffId: e.staffId,
    staffName: e.staffName,
    pending: e.pending,
    completed: e.completed,
    assignedStudents: e.assignedStudents,
    completedStudents: e.completedStudents,
    pendingStudents: e.pendingStudents,
    completedToday: e.completedToday,
    completedThisMonth: e.completedThisMonth,
    overdueStudents: e.overdueStudents,
    blockedCases: e.blockedCases,
    sapActivations: e.sapActivations,
    serverRenewals: e.serverRenewals,
    completionRate: e.assignedStudents === 0 ? 0 : Math.round((e.completedStudents / e.assignedStudents) * 100),
    avgCompletionDays:
      e._completionDaysCount === 0 ? 0 : Number((e._completionDaysSum / e._completionDaysCount).toFixed(1)),
    lastActivityAt: e.lastActivityAt,
  }));

  if (filters.employeeId && filters.employeeId !== 'All') {
    employeePerformance = employeePerformance.filter((e) => e.staffId === filters.employeeId);
  }

  const recentActivities = (store.onboardingAuditLogs || [])
    .filter((l) => (actor.role === 'super_admin' || (l.tenant_id || 'default') === tenant))
    .slice(0, 12);

  const oldestPendingCases = [...visibleCases]
    .filter((c) => c.status !== 'completed')
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .slice(0, 10);

  return {
    kpis: {
      total,
      completed,
      pending,
      inProgress,
      blocked,
      unassigned,
      thisMonthPending,
      overdue,
      uniqueServerCustomers,
      totalServerSubscriptions: visibleAllocs.length,
      serverOnlyCustomers,
      totalServerRenewals,
      serverRenewalsThisMonth,
      activeServers,
      pendingServerActivations,
      upcomingServerRenewals,
      expiringToday,
      expiringIn3Days,
      expiringIn7Days,
      expiredServerAccess,
    },
    completionPercentage,
    activityPendingCounts,
    institutePerformance: Array.from(instituteMap.values()),
    coursePerformance: Array.from(courseMap.values()),
    employeePerformance,
    recentActivities,
    oldestPendingCases,
    cases: visibleCases,
  };
}

export function getHistoricalStudentReconciliationReport(actor: UserProfile) {
  const tenant = tenantId(actor);
  const existingCaseStudentIds = new Set((store.onboardingCases || []).map((c) => c.student_id));
  const missingStudents = (store.students || []).filter((s) => {
    if (actor.role !== 'super_admin' && (s.tenant_id || 'default') !== tenant) return false;
    if (!canActorAccessInstitute(actor, s.institute_id)) return false;
    return !existingCaseStudentIds.has(s.id);
  });

  return missingStudents.map((s) => {
    const sapAllocs = getStudentSapAllocations(s.id);
    const hasBatch = Boolean(s.batch_id);
    const hasActiveSap = sapAllocs.some((a) => isEffectiveActiveSapStatus(a.status));
    const hasLms = Boolean(s.student_unique_id && s.user_id);
    const hasConsultant = Boolean((s as any).consultant_id);
    return {
      student_id: s.id,
      student_name: s.full_name,
      student_code: s.student_code,
      admission_number: s.admission_number,
      course_name: s.course_name,
      proposed_activities: {
        batch_assignment: hasBatch ? 'completed (verified batch)' : 'pending (no batch evidence)',
        drive_lms_access: hasLms ? 'in_progress (LMS ID present, confirmation needed)' : 'pending',
        sap_server_access: hasActiveSap ? 'completed (active SAP allocation)' : 'pending',
        class_consultant_assignment: hasConsultant ? 'completed (consultant assigned)' : 'pending',
      },
    };
  });
}

export function dispatchOnboardingAndServerReminders(
  actor: UserProfile,
  options: { dryRun?: boolean } = {}
): OnboardingNotificationRecord[] {
  const dashboard = getEnterpriseDashboardData(actor);
  const renewalRows = getServerRenewalRegister(actor, 'all');
  const today = getTodayInInstituteTimezone();
  const nowIso = new Date().toISOString();
  const created: OnboardingNotificationRecord[] = [];
  if (!store.onboardingNotifications) store.onboardingNotifications = [];

  const enqueue = (item: Omit<OnboardingNotificationRecord, 'id' | 'created_at' | 'updated_at' | 'retry_count'>) => {
    if (item.dedupe_key && store.onboardingNotifications.some((n) => n.dedupe_key === item.dedupe_key)) {
      return;
    }
    const rec: OnboardingNotificationRecord = {
      ...item,
      id: `onb-rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      retry_count: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };
    if (!options.dryRun) {
      store.onboardingNotifications.unshift(rec);
    }
    created.push(rec);
  };

  for (const c of dashboard.cases) {
    if (c.status !== 'completed' && c.due_date && c.due_date < today) {
      enqueue({
        tenant_id: c.tenant_id || 'default',
        institute_id: c.institute_id || null,
        case_id: c.id,
        student_id: c.student_id,
        notification_type: 'overdue_onboarding',
        channel: 'in_app',
        recipient: c.assigned_staff_name || 'Onboarding Team',
        subject: `Overdue Onboarding: ${c.student_name} (${c.case_number})`,
        status: process.env.NODE_ENV === 'test' ? 'queued' : 'sent',
        dedupe_key: `overdue:${c.id}:${today}`,
        created_by: actor.id,
      });
    }
  }

  for (const r of renewalRows) {
    if ([7, 3, 1, 0].includes(r.remaining_days)) {
      enqueue({
        tenant_id: tenantId(actor),
        institute_id: r.institute_id || null,
        student_id: r.student_id,
        notification_type: `server_expiry_${r.remaining_days}d`,
        channel: 'in_app',
        recipient: r.student_name,
        subject:
          r.remaining_days === 0
            ? `SAP Server Expires Today: ${r.sap_system} (${r.sap_user_id})`
            : `SAP Server Expiring in ${r.remaining_days} Day(s): ${r.sap_system}`,
        status: process.env.NODE_ENV === 'test' ? 'queued' : 'sent',
        dedupe_key: `sap-expiry:${r.allocation_id}:${r.remaining_days}d:${r.current_expiry_date}`,
        created_by: actor.id,
      });
    }
  }

  if (!options.dryRun && created.length > 0) {
    store.persistSync();
  }
  return created;
}

export interface HistoricalReconciliationSummary {
  totalEligibleStudents: number;
  studentsWithCases: number;
  studentsWithoutCases: number;
  duplicateOnboardingCases: number;
  missingActivityRecords: number;
  existingValidBatches: number;
  existingLmsAccess: number;
  existingConsultantAssignments: number;
  existingSapAllocations: number;
  expiredServerAccess: number;
  missingServerAllocations: number;
  existingRenewalHistory: number;
}

export function getHistoricalStudentReconciliationSummary(
  actor: UserProfile
): HistoricalReconciliationSummary {
  const tenant = tenantId(actor);
  const students = (store.students || []).filter(
    (s) =>
      (actor.role === 'super_admin' || (s.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, s.institute_id)
  );
  const cases = (store.onboardingCases || []).filter(
    (c) =>
      (actor.role === 'super_admin' || (c.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, c.institute_id)
  );
  const caseCountsByStudent = new Map<string, number>();
  for (const c of cases) {
    caseCountsByStudent.set(c.student_id, (caseCountsByStudent.get(c.student_id) || 0) + 1);
  }
  const duplicateOnboardingCases = Array.from(caseCountsByStudent.values()).filter((n) => n > 1).length;
  const studentsWithCases = students.filter((s) => caseCountsByStudent.has(s.id)).length;
  const missingActivityRecords = cases.filter((c) => !c.activities || c.activities.length < 7).length;

  const allocs = (store.sapAllocations || []).filter(
    (a) =>
      (actor.role === 'super_admin' || (a.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, a.institute_id)
  );
  const studentsWithSap = new Set(allocs.map((a) => a.student_id));
  const today = getTodayInInstituteTimezone();

  return {
    totalEligibleStudents: students.length,
    studentsWithCases,
    studentsWithoutCases: students.length - studentsWithCases,
    duplicateOnboardingCases,
    missingActivityRecords,
    existingValidBatches: students.filter((s) => Boolean(s.batch_id)).length,
    existingLmsAccess: students.filter((s) => Boolean(s.student_unique_id && s.user_id)).length,
    existingConsultantAssignments: students.filter((s) => Boolean((s as any).consultant_id)).length,
    existingSapAllocations: allocs.length,
    expiredServerAccess: allocs.filter(
      (a) => a.status === 'Expired' || Boolean(a.valid_to && a.valid_to < today)
    ).length,
    missingServerAllocations: students.filter((s) => !studentsWithSap.has(s.id)).length,
    existingRenewalHistory: allocs.reduce(
      (sum, a) => sum + (a.applied_payment_ids?.length || 0),
      0
    ),
  };
}

export interface ReminderSchedulerRun {
  runId: string;
  startedAt: string;
  completedAt: string;
  timezone: string;
  dryRun: boolean;
  triggeredBy: string;
  notificationsCreated: number;
  retriedCount: number;
  failedCount: number;
}

let isSchedulerRunning = false;
let schedulerLockExpiresAt = 0;
const SCHEDULER_LOCK_TTL_MS = 15 * 60 * 1000;
const schedulerExecutionHistory: ReminderSchedulerRun[] = [];

export function getReminderSchedulerHistory(): ReminderSchedulerRun[] {
  return [...schedulerExecutionHistory];
}

export async function runScheduledOnboardingReminders(
  actor: UserProfile,
  options: { dryRun?: boolean } = {}
): Promise<{
  run: ReminderSchedulerRun;
  notificationsCreated: number;
  retriedCount: number;
}> {
  const nowMs = Date.now();
  if (isSchedulerRunning && nowMs < schedulerLockExpiresAt) {
    throw new Error('Concurrent reminder scheduler run is already in progress.');
  }
  isSchedulerRunning = true;
  schedulerLockExpiresAt = nowMs + SCHEDULER_LOCK_TTL_MS;
  const startedAt = new Date().toISOString();
  const runId = `rem-run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // When live Supabase is enabled, acquire durable cross-instance lock in onboarding_scheduler_locks
  let dbClient: any = null;
  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (isLiveSupabaseEnabled()) {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    dbClient = createAdminClient();
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(nowMs + SCHEDULER_LOCK_TTL_MS).toISOString();
    // Clean expired stale locks from interrupted serverless runs
    await dbClient.from('onboarding_scheduler_locks').delete().eq('lock_name', 'daily_reminders').lt('expires_at', nowIso);
    const { error: lockErr } = await dbClient
      .from('onboarding_scheduler_locks')
      .insert({ lock_name: 'daily_reminders', locked_by: runId, locked_at: nowIso, expires_at: expiresIso });
    if (lockErr) {
      isSchedulerRunning = false;
      throw new Error('Concurrent reminder scheduler run is already in progress.');
    }
  }
  try {
    // Renew lease and fence against stale takeover before committing reminder mutations
    if (dbClient) {
      const renewedExpiresIso = new Date(Date.now() + SCHEDULER_LOCK_TTL_MS).toISOString();
      const { data: ownedLock } = await dbClient
        .from('onboarding_scheduler_locks')
        .update({ expires_at: renewedExpiresIso })
        .eq('lock_name', 'daily_reminders')
        .eq('locked_by', runId)
        .select('lock_name')
        .maybeSingle();
      if (!ownedLock) {
        throw new Error('Scheduler lease lost due to TTL expiry; aborting to prevent duplicate dispatch.');
      }
    }
    const created = dispatchOnboardingAndServerReminders(actor, { dryRun: options.dryRun });
    let retriedCount = 0;
    let failedCount = 0;

    for (const n of store.onboardingNotifications || []) {
      if (n.status === 'failed') {
        if (n.retry_count < 3) {
          retriedCount += 1;
          if (!options.dryRun) {
            n.retry_count += 1;
            n.status = process.env.NODE_ENV === 'test' ? 'queued' : 'sent';
            n.updated_at = new Date().toISOString();
          }
        } else {
          failedCount += 1;
        }
      }
    }

    if (!options.dryRun && retriedCount > 0) {
      store.persistSync();
    }

    const run: ReminderSchedulerRun = {
      runId,
      startedAt,
      completedAt: new Date().toISOString(),
      timezone: 'Asia/Kolkata',
      dryRun: Boolean(options.dryRun),
      triggeredBy: actor.id,
      notificationsCreated: created.length,
      retriedCount,
      failedCount,
    };
    schedulerExecutionHistory.unshift(run);
    if (schedulerExecutionHistory.length > 50) schedulerExecutionHistory.length = 50;

    if (dbClient) {
      await dbClient.from('onboarding_scheduler_runs').insert({
        run_id: run.runId,
        timezone: run.timezone,
        dry_run: run.dryRun,
        triggered_by: run.triggeredBy,
        status: 'completed',
        notifications_created: run.notificationsCreated,
        retried_count: run.retriedCount,
        failed_count: run.failedCount,
        started_at: run.startedAt,
        completed_at: run.completedAt,
      });
    }

    return { run, notificationsCreated: created.length, retriedCount };
  } finally {
    if (dbClient) {
      await dbClient
        .from('onboarding_scheduler_locks')
        .delete()
        .eq('lock_name', 'daily_reminders')
        .eq('locked_by', runId);
    }
    isSchedulerRunning = false;
  }
}

export type HistoricalVerificationStatus =
  | 'Not Verified'
  | 'Verification In Progress'
  | 'Verified'
  | 'Missing Information'
  | 'Action Required'
  | 'Blocked'
  | 'Not Applicable';

export type HistoricalPriority = 'Critical' | 'High' | 'Normal' | 'Low';

export interface HistoricalReconciliationRow {
  student_id: string;
  student_name: string;
  lms_id: string;
  admission_id: string;
  admission_number: string;
  admission_date: string;
  mobile: string;
  email: string;
  institute_id: string;
  institute_name: string;
  course_id: string;
  course_name: string;
  training_type: string;
  assigned_batch: string;
  assigned_trainer: string;
  assigned_consultant: string;
  counsellor: string;
  onboarding_owner: string;
  onboarding_owner_id: string;
  case_id: string;
  case_status: string;
  activities: Record<string, string>;
  sap_ecc_status: string;
  sap_s4_status: string;
  verification_status: HistoricalVerificationStatus;
  priority: HistoricalPriority;
  pending_activities: number;
  last_verified_date: string;
  verified_by: string;
  evidence: string;
  remarks: string;
}

export interface ProposedCorrectionItem {
  student_id: string;
  student_name: string;
  table_field: string;
  existing_value: string;
  proposed_value: string;
  reason: string;
  evidence: string;
  approval_required: boolean;
}

export function getHistoricalStudentReconciliationRegister(actor: UserProfile) {
  const tenant = tenantId(actor);
  const casesByStudent = new Map<string, OnboardingCase>();
  for (const raw of store.onboardingCases || []) {
    if (!casesByStudent.has(raw.student_id)) {
      casesByStudent.set(raw.student_id, hydrateEnterpriseOnboardingCase(raw));
    }
  }

  const rows: HistoricalReconciliationRow[] = [];
  const proposedCorrections: ProposedCorrectionItem[] = [];

  for (const s of store.students || []) {
    if (actor.role !== 'super_admin' && (s.tenant_id || 'default') !== tenant) continue;
    if (!canActorAccessInstitute(actor, s.institute_id)) continue;

    const c = casesByStudent.get(s.id);
    if (c && !canAccessOnboardingCase(actor, c) && actor.role !== 'super_admin' && actor.role !== 'admin') {
      continue;
    }

    const admission = store.admissions.find((a) => a.id === (c?.admission_id || s.admission_id));
    const sapAllocs = getStudentSapAllocations(s.id);
    const eccAlloc = sapAllocs.find((a) => a.server_type !== 'SAP_S4HANA');
    const s4Alloc = sapAllocs.find((a) => a.server_type === 'SAP_S4HANA');

    const actMap: Record<string, string> = {};
    let pendingActivities = 0;
    for (const def of ENTERPRISE_ACTIVITY_DEFINITIONS) {
      const st = c?.activities?.find((a) => a.activity_key === def.key)?.status || 'pending';
      actMap[def.key] = st;
      if (st !== 'completed' && st !== 'not_applicable') pendingActivities += 1;
    }

    const meta = ((c as unknown as { historical_verification?: Record<string, unknown> } | undefined)?.historical_verification || {}) as Record<string, unknown>;
    const defaultVerStatus: HistoricalVerificationStatus =
      !c || !s.batch_id || !c.consultant_id ? 'Missing Information' : c.status === 'blocked' ? 'Blocked' : 'Not Verified';
    const verificationStatus = (meta.verification_status as HistoricalVerificationStatus) || defaultVerStatus;

    const defaultPriority: HistoricalPriority =
      c?.status === 'blocked' || (sapAllocs.some((a) => a.status === 'Expired'))
        ? 'Critical'
        : !s.batch_id || !c?.consultant_id
          ? 'High'
          : pendingActivities > 0
            ? 'Normal'
            : 'Low';
    const priority = (meta.priority as HistoricalPriority) || defaultPriority;

    const course = store.courses.find((crs) => crs.id === s.course_id);
    const ptCourse = isPersonalTrainingCourse(course || { course_name: s.course_name });
    rows.push({
      student_id: s.id,
      student_name: s.full_name,
      lms_id: s.student_unique_id || s.student_code || '',
      admission_id: admission?.id || s.admission_id || '',
      admission_number: s.admission_number || admission?.admission_number || '',
      admission_date: c?.admission_date || admission?.admission_date || s.created_at || '',
      mobile: s.phone || '',
      email: s.email || '',
      institute_id: s.institute_id || 'default',
      institute_name: c?.institute_name || s.institute_name || 'Main Institute',
      course_id: s.course_id || '',
      course_name: s.course_name || '',
      training_type: c?.training_type || (ptCourse ? 'Personal Training' : 'Normal Training'),
      assigned_batch: c?.batch_name || s.batch_name || '',
      assigned_trainer: c?.trainer_name || '',
      assigned_consultant: c?.consultant_name || (s as unknown as { consultant_name?: string }).consultant_name || '',
      counsellor: c?.counsellor_name || admission?.counsellor_name || '',
      onboarding_owner: c?.assigned_staff_name || '',
      onboarding_owner_id: c?.assigned_staff_id || '',
      case_id: c?.id || '',
      case_status: c?.status || 'missing_case',
      activities: actMap,
      sap_ecc_status: eccAlloc ? `${eccAlloc.status} (${eccAlloc.sap_user_id && eccAlloc.status !== 'Pending Allocation' ? eccAlloc.sap_user_id : 'PENDING'})` : 'Not Allocated',
      sap_s4_status: s4Alloc ? `${s4Alloc.status} (${s4Alloc.sap_user_id && s4Alloc.status !== 'Pending Allocation' ? s4Alloc.sap_user_id : 'PENDING'})` : 'Not Allocated',
      verification_status: verificationStatus,
      priority,
      pending_activities: pendingActivities,
      last_verified_date: String(meta.verified_at || ''),
      verified_by: String(meta.verified_by_name || ''),
      evidence: String(meta.evidence || ''),
      remarks: String(meta.remarks || ''),
    });

    if (!c) {
      proposedCorrections.push({
        student_id: s.id,
        student_name: s.full_name,
        table_field: 'onboarding_cases (missing case)',
        existing_value: 'None',
        proposed_value: 'Create idempotent onboarding_case',
        reason: 'Enrolled student missing onboarding case',
        evidence: `Admission ${s.admission_number}`,
        approval_required: true,
      });
    }
    if (!s.batch_id && ptCourse) {
      const ptBatch = resolvePersonalTrainingBatchForCourse(store.batches || [], s.course_id, s.institute_id);
      if (ptBatch) {
        proposedCorrections.push({
          student_id: s.id,
          student_name: s.full_name,
          table_field: 'students.batch_id',
          existing_value: 'Unassigned',
          proposed_value: `${ptBatch.batch_name} (${ptBatch.id})`,
          reason: 'Personal Training course eligible for PT Default batch',
          evidence: `Course ${s.course_name}`,
          approval_required: true,
        });
      }
    }
  }

  const kpis = {
    totalStudents: rows.length,
    requiringReconciliation: rows.filter((r) => r.verification_status !== 'Verified' && r.verification_status !== 'Not Applicable').length,
    verificationCompleted: rows.filter((r) => r.verification_status === 'Verified').length,
    verificationPending: rows.filter((r) => r.verification_status === 'Not Verified' || r.verification_status === 'Verification In Progress').length,
    missingInformation: rows.filter((r) => r.verification_status === 'Missing Information').length,
    actionRequired: rows.filter((r) => r.verification_status === 'Action Required').length,
    unassignedStudents: rows.filter((r) => !r.onboarding_owner_id).length,
    batchPending: rows.filter((r) => !r.assigned_batch).length,
    consultantPending: rows.filter((r) => !r.assigned_consultant).length,
    sapVerificationPending: rows.filter((r) => r.activities.sap_server_access !== 'completed').length,
    fullyCompletedOnboarding: rows.filter((r) => r.case_status === 'completed').length,
  };

  const empMap = new Map<string, { staffId: string; staffName: string; assigned: number; verified: number; pending: number; blocked: number; completedOnboarding: number; pendingSap: number }>();
  for (const r of rows) {
    const sid = r.onboarding_owner_id || 'unassigned';
    const sname = r.onboarding_owner || 'Unassigned';
    const cur = empMap.get(sid) || { staffId: sid, staffName: sname, assigned: 0, verified: 0, pending: 0, blocked: 0, completedOnboarding: 0, pendingSap: 0 };
    cur.assigned += 1;
    if (r.verification_status === 'Verified') cur.verified += 1;
    else cur.pending += 1;
    if (r.verification_status === 'Blocked' || r.case_status === 'blocked') cur.blocked += 1;
    if (r.case_status === 'completed') cur.completedOnboarding += 1;
    if (r.activities.sap_server_access !== 'completed') cur.pendingSap += 1;
    empMap.set(sid, cur);
  }

  return {
    rows,
    kpis,
    employeeProductivity: Array.from(empMap.values()),
    proposedCorrections,
  };
}

export async function updateHistoricalVerification(
  input: {
    caseId: string;
    verification_status: HistoricalVerificationStatus;
    priority?: HistoricalPriority;
    priority_reason?: string;
    evidence?: string;
    previous_value?: string;
    proposed_value?: string;
    remarks?: string;
  },
  actor: UserProfile
): Promise<OnboardingCase> {
  const idx = store.onboardingCases.findIndex((c) => c.id === input.caseId);
  if (idx === -1) throw new Error(`Onboarding case "${input.caseId}" not found.`);
  const raw = store.onboardingCases[idx];
  assertSameTenant(actor, raw);
  if (!canAccessOnboardingCase(actor, raw)) throw new Error('Forbidden: Access denied to this onboarding case.');
  if (!canActorAccessInstitute(actor, raw.institute_id)) throw new Error('Forbidden: Cross-institute verification denied.');

  const prevMeta = ((raw as unknown as { historical_verification?: Record<string, unknown> }).historical_verification || {}) as Record<string, unknown>;
  if (input.priority && prevMeta.priority && input.priority !== prevMeta.priority && !input.priority_reason?.trim()) {
    throw new Error('Mandatory reason is required when manually changing priority.');
  }

  const nowIso = new Date().toISOString();
  const nextMeta = {
    ...prevMeta,
    verification_status: input.verification_status,
    priority: input.priority || prevMeta.priority || 'Normal',
    priority_reason: input.priority_reason || prevMeta.priority_reason || '',
    verified_by: actor.id,
    verified_by_name: actor.full_name,
    verified_at: nowIso,
    evidence: input.evidence ?? prevMeta.evidence ?? '',
    previous_value: input.previous_value ?? prevMeta.previous_value ?? '',
    proposed_value: input.proposed_value ?? prevMeta.proposed_value ?? '',
    remarks: input.remarks ?? prevMeta.remarks ?? '',
  };
  // Verification alone never automatically marks onboarding activities completed
  const updated = {
    ...raw,
    historical_verification: nextMeta,
    updated_at: nowIso,
  } as OnboardingCase & { historical_verification: Record<string, unknown> };
  store.onboardingCases[idx] = updated;
  store.onboardingAuditLogs.unshift({
    tenant_id: tenantId(actor),
    id: `onb-ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    case_id: raw.id,
    timestamp: nowIso,
    action: 'HISTORICAL_VERIFICATION_UPDATED',
    actor_id: actor.id,
    actor_name: actor.full_name,
    actor_role: actor.role,
    details: `Verification: ${input.verification_status} · Priority: ${nextMeta.priority}${input.remarks ? ` (${input.remarks})` : ''}`,
  });
  store.persistSync();

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    tenant_id: tenantId(actor),
    action: 'HISTORICAL_VERIFICATION_UPDATED',
    module: 'ONBOARDING',
    record_id: raw.id,
    old_value: prevMeta,
    new_value: { ...nextMeta, institute_id: raw.institute_id || null },
  });

  return hydrateEnterpriseOnboardingCase(updated);
}

export async function bulkAssignHistoricalOnboarding(
  input: { caseIds: string[]; assignedStaffId: string; reason?: string },
  actor: UserProfile
): Promise<{ updatedCount: number }> {
  const assignee = store.users.find((u) => u.id === input.assignedStaffId && u.is_active !== false);
  if (!assignee || !['onboarding_team', 'admin', 'super_admin'].includes(assignee.role)) {
    throw new Error('Selected onboarding employee is invalid or inactive.');
  }
  assertSameTenant(actor, assignee);

  // Pre-validate all cases atomically before mutating any record (no partial updates)
  const validatedIndices: number[] = [];
  for (const caseId of input.caseIds) {
    const idx = store.onboardingCases.findIndex((c) => c.id === caseId);
    if (idx === -1) {
      throw new Error(`Onboarding case "${caseId}" not found.`);
    }
    const raw = store.onboardingCases[idx];
    assertSameTenant(actor, raw);
    if (!canActorAccessInstitute(actor, raw.institute_id)) {
      throw new Error('Forbidden: Cross-institute assignment denied.');
    }
    if (!canActorAccessInstitute(assignee, raw.institute_id)) {
      throw new Error(`Employee ${assignee.full_name} is not authorized for ${raw.institute_name || 'this institute'}.`);
    }
    if (raw.assigned_staff_id && raw.assigned_staff_id !== assignee.id && !input.reason?.trim()) {
      throw new Error('Mandatory reassignment reason is required when changing an existing onboarding owner.');
    }
    validatedIndices.push(idx);
  }

  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  for (const idx of validatedIndices) {
    const raw = store.onboardingCases[idx] as OnboardingCase & {
      assigned_by_id?: string;
      assigned_by_name?: string;
      reassignment_history?: Array<Record<string, unknown>>;
    };
    const prevHistory = Array.isArray(raw.reassignment_history) ? raw.reassignment_history : [];
    const nextHistory = [
      ...prevHistory,
      {
        previous_staff_id: raw.assigned_staff_id || null,
        previous_staff_name: raw.assigned_staff_name || 'Unassigned',
        new_staff_id: assignee.id,
        new_staff_name: assignee.full_name,
        assigned_by_id: actor.id,
        assigned_by_name: actor.full_name,
        assigned_at: nowIso,
        reason: (input.reason || (raw.assigned_staff_id ? 'Reassigned' : 'Initial assignment')).trim(),
        case_id: raw.id,
        institute_id: raw.institute_id || 'default',
        tenant_id: raw.tenant_id || tenantId(actor),
      },
    ];

    // Bulk assignment assigns responsibility only; preserves activity completion and history
    store.onboardingCases[idx] = {
      ...raw,
      assigned_staff_id: assignee.id,
      assigned_staff_name: assignee.full_name,
      assigned_at: nowIso,
      assigned_by_id: actor.id,
      assigned_by_name: actor.full_name,
      reassignment_history: nextHistory,
      updated_at: nowIso,
    } as OnboardingCase;
    store.onboardingAuditLogs.unshift({
      tenant_id: tenantId(actor),
      id: `onb-asg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      case_id: raw.id,
      timestamp: nowIso,
      action: raw.assigned_staff_id ? 'ONBOARDING_OWNER_REASSIGNED' : 'ONBOARDING_OWNER_ASSIGNED',
      actor_id: actor.id,
      actor_name: actor.full_name,
      actor_role: actor.role,
      details: `${raw.assigned_staff_name || 'Unassigned'} -> ${assignee.full_name}${input.reason ? ` (${input.reason})` : ''}`,
    });
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    store.persistSync();
    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      tenant_id: tenantId(actor),
      action: 'HISTORICAL_BULK_ASSIGNED',
      module: 'ONBOARDING',
      record_id: input.assignedStaffId,
      new_value: {
        assigned_staff_id: assignee.id,
        assigned_staff_name: assignee.full_name,
        reason: input.reason || null,
        count: updatedCount,
      },
    });
  }

  return { updatedCount };
}

export async function hydrateAuthoritativeSapAndOnboarding(tenant: string): Promise<void> {
  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (!isLiveSupabaseEnabled()) return;

  const { createAdminClient } = await import('@/lib/supabase/admin');
  const db = createAdminClient();

  const [sysRes, allocRes, casesRes, notifRes, batchRes, courseRes, instRes] = await Promise.all([
    db.from('sap_server_systems').select('*'),
    db.from('sap_server_allocations').select('*').order('created_at', { ascending: false }),
    db.from('onboarding_cases').select('*').order('created_at', { ascending: false }),
    db.from('onboarding_notifications').select('*').order('created_at', { ascending: false }).limit(300),
    db.from('batches').select('*'),
    db.from('courses').select('*'),
    db.from('institutes').select('*'),
  ]);

  if (sysRes.error) {
    throw new Error(`Authoritative SAP systems unavailable: ${sysRes.error.message}`);
  }
  if (allocRes.error) {
    throw new Error(`Authoritative SAP allocations unavailable: ${allocRes.error.message}`);
  }
  if (casesRes.error) {
    throw new Error(`Authoritative onboarding cases unavailable: ${casesRes.error.message}`);
  }

  const matchesTenant = (row: { tenant_id?: string | null }) =>
    !row?.tenant_id || row.tenant_id === tenant || tenant === 'default';

  if (Array.isArray(sysRes.data)) {
    store.sapSystems = sysRes.data.filter(matchesTenant) as any;
  }
  if (Array.isArray(allocRes.data)) {
    store.sapAllocations = allocRes.data
      .filter(matchesTenant)
      .map((a: any) => ({ ...a, sap_password: '' })) as SapServerAllocation[];
  }
  if (Array.isArray(casesRes.data)) {
    store.onboardingCases = casesRes.data.filter(matchesTenant) as OnboardingCase[];
  }
  if (!notifRes.error && Array.isArray(notifRes.data)) {
    store.onboardingNotifications = notifRes.data.filter(matchesTenant) as OnboardingNotificationRecord[];
  }
  if (!batchRes.error && Array.isArray(batchRes.data)) {
    store.batches = batchRes.data.filter(matchesTenant) as Batch[];
  }
  if (!courseRes.error && Array.isArray(courseRes.data)) {
    store.courses = courseRes.data.filter(matchesTenant) as Course[];
  }
  if (!instRes.error && Array.isArray(instRes.data)) {
    store.institutes = instRes.data.filter(matchesTenant) as any;
  }
}

export interface AdmissionsRegisterRow {
  admission_id: string;
  admission_number: string;
  admission_date: string;
  student_id: string;
  student_name: string;
  lms_id: string;
  mobile: string;
  email: string;
  institute_id: string;
  institute_name: string;
  course_id: string;
  course_name: string;
  training_type: string;
  batch_id: string;
  batch_name: string;
  case_id: string | null;
  sap_ecc_status: string;
  sap_ecc_allocation_id: string | null;
  sap_ecc_notification_status: string;
  sap_s4_status: string;
  sap_s4_allocation_id: string | null;
  sap_s4_notification_status: string;
}

export function queryEnterpriseAdmissionsRegister(
  actor: UserProfile,
  filters: {
    page?: number;
    pageSize?: number;
    search?: string;
    instituteId?: string;
    courseId?: string;
    trainingType?: string;
    batchId?: string;
    serverStatus?: string;
  } = {}
): {
  items: AdmissionsRegisterRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const tenant = tenantId(actor);
  const studentsById = new Map((store.students || []).map((s) => [s.id, s]));
  const coursesById = new Map((store.courses || []).map((c) => [c.id, c]));
  const batchesById = new Map((store.batches || []).map((b) => [b.id, b]));
  const casesByStudentId = new Map((store.onboardingCases || []).map((c) => [c.student_id, c]));

  const latestNotifForAlloc = (allocId: string | null): string => {
    if (!allocId) return 'not_sent';
    const match = (store.onboardingNotifications || []).find(
      (n) => n.notification_type === 'sap_access_details' && (n.dedupe_key || '').includes(allocId)
    );
    return match?.status || 'not_sent';
  };

  let rows: AdmissionsRegisterRow[] = (store.admissions || [])
    .filter((adm) => {
      if ((adm.tenant_id || 'default') !== tenant && tenant !== 'default') return false;
      if (!canActorAccessInstitute(actor, adm.institute_id)) return false;
      const stu = studentsById.get(adm.student_id || '');
      if (actor.role === 'trainer' || actor.role === 'consultant') {
        if (!canAccessCourse(actor, adm.course_id || stu?.course_id || '')) return false;
      }
      return true;
    })
    .map((adm) => {
      const stu = studentsById.get(adm.student_id || '') || (store.students || []).find((s) => s.admission_id === adm.id);
      const studentId = stu?.id || adm.student_id || '';
      const course = coursesById.get(adm.course_id || stu?.course_id || '');
      const batch = batchesById.get(stu?.batch_id || adm.batch_id || '');
      const obCase = casesByStudentId.get(studentId);
      const allocs = (store.sapAllocations || []).filter((a) => a.student_id === studentId);
      const eccAlloc = allocs.find(
        (a) => a.server_type === 'SAP_ECC' || /ecc/i.test(a.system_name || '') || /^E\d/i.test(a.sid || '')
      );
      const s4Alloc = allocs.find(
        (a) => a.server_type === 'SAP_S4HANA' || /s\/?4/i.test(a.system_name || '') || /^S\d/i.test(a.sid || '')
      );
      const trainingType =
        (adm as any).training_mode ||
        (stu as any)?.training_mode ||
        (course && isPersonalTrainingCourse(course) ? 'Personal Training' : 'Normal Training');

      return {
        admission_id: adm.id,
        admission_number: adm.admission_number || obCase?.admission_number || '',
        admission_date: (adm.admission_date || adm.created_at || '').slice(0, 10),
        student_id: studentId,
        student_name: stu?.full_name || adm.student_name || 'Student',
        lms_id: stu?.student_code || obCase?.lms_id || '',
        mobile: stu?.phone || (adm as any).mobile || (adm as any).phone || '',
        email: stu?.email || adm.email || '',
        institute_id: adm.institute_id || stu?.institute_id || 'inst-myerp-hub',
        institute_name: adm.institute_name || stu?.institute_name || 'Next-Gen ERP Solutions',
        course_id: adm.course_id || stu?.course_id || '',
        course_name: adm.course_name || stu?.course_name || course?.course_name || '',
        training_type: trainingType,
        batch_id: batch?.id || stu?.batch_id || adm.batch_id || '',
        batch_name: batch?.batch_name || stu?.batch_name || adm.batch_name || 'Unassigned',
        case_id: obCase?.id || null,
        sap_ecc_status: eccAlloc?.status || 'Not Allocated',
        sap_ecc_allocation_id: eccAlloc?.id || null,
        sap_ecc_notification_status: latestNotifForAlloc(eccAlloc?.id || null),
        sap_s4_status: s4Alloc?.status || 'Not Allocated',
        sap_s4_allocation_id: s4Alloc?.id || null,
        sap_s4_notification_status: latestNotifForAlloc(s4Alloc?.id || null),
      };
    });

  if (filters.instituteId && filters.instituteId !== 'All') {
    rows = rows.filter((r) => r.institute_id === filters.instituteId);
  }
  if (filters.courseId && filters.courseId !== 'All') {
    rows = rows.filter((r) => r.course_id === filters.courseId);
  }
  if (filters.trainingType && filters.trainingType !== 'All') {
    rows = rows.filter((r) => r.training_type.toLowerCase().includes(filters.trainingType!.toLowerCase()));
  }
  if (filters.batchId && filters.batchId !== 'All') {
    rows = rows.filter((r) => r.batch_id === filters.batchId);
  }
  if (filters.serverStatus && filters.serverStatus !== 'All') {
    const target = filters.serverStatus.toLowerCase();
    rows = rows.filter(
      (r) =>
        r.sap_ecc_status.toLowerCase() === target ||
        r.sap_s4_status.toLowerCase() === target
    );
  }
  if (filters.search?.trim()) {
    const q = filters.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.student_name.toLowerCase().includes(q) ||
        r.lms_id.toLowerCase().includes(q) ||
        r.admission_number.toLowerCase().includes(q) ||
        r.mobile.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.course_name.toLowerCase().includes(q)
    );
  }

  rows.sort((a, b) => {
    const dateCmp = (b.admission_date || '').localeCompare(a.admission_date || '');
    return dateCmp !== 0 ? dateCmp : a.admission_id.localeCompare(b.admission_id);
  });

  const pageSize = [25, 50, 100].includes(Number(filters.pageSize)) ? Number(filters.pageSize) : 25;
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Number(filters.page) || 1), totalPages);
  const start = (page - 1) * pageSize;

  return {
    items: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  };
}

export async function sendSapAccessDetailsNotification(input: {
  actor: UserProfile;
  allocationId: string;
  resend?: boolean;
}): Promise<{
  notification: OnboardingNotificationRecord;
  duplicatePrevented: boolean;
}> {
  const { actor, allocationId, resend } = input;
  const alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
  if (!alloc) {
    throw new Error('SAP server allocation not found.');
  }
  if (!canActorAccessInstitute(actor, alloc.institute_id)) {
    throw new Error('Forbidden: Cross-institute notification access denied.');
  }
  if (!isEffectiveActiveSapStatus(alloc.status)) {
    throw new Error('SAP server access must be active before sending access details.');
  }

  const student = (store.students || []).find((s) => s.id === alloc.student_id);
  const recipient = student?.email || '';
  if (!recipient) {
    throw new Error('Student email address is unavailable for notification delivery.');
  }

  const obCase = (store.onboardingCases || []).find((c) => c.student_id === alloc.student_id);
  const system = (store.sapSystems || []).find((s) => s.id === alloc.system_id);
  const baseDedupeKey = `sap_access:${alloc.id}`;
  const existing = (store.onboardingNotifications || []).find(
    (n) => n.notification_type === 'sap_access_details' && (n.dedupe_key === baseDedupeKey || (n.dedupe_key || '').startsWith(`${baseDedupeKey}:`))
  );

  if (existing && !resend && (existing.status === 'sent' || existing.status === 'delivered' || existing.status === 'queued')) {
    return { notification: existing, duplicatePrevented: true };
  }

  const nowIso = new Date().toISOString();
  const dedupeKey = resend ? `${baseDedupeKey}:resend:${Date.now()}` : baseDedupeKey;
  const serverTypeLabel = alloc.server_type === 'SAP_ECC' ? 'SAP ECC' : 'SAP S/4HANA';
  const subject = `Your ${serverTypeLabel} Server Access Details — ${alloc.system_name || system?.system_name || 'SAP Lab'}`;

  // Never include permanent passwords in ordinary email
  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #1e293b;">
      <h2>SAP Server Access Activated</h2>
      <p>Dear ${alloc.student_name || student?.full_name || 'Student'},</p>
      <p>Your <strong>${serverTypeLabel}</strong> server access has been activated. Connection details:</p>
      <ul>
        <li><strong>Server Type:</strong> ${serverTypeLabel}</li>
        <li><strong>Description:</strong> ${system?.description || alloc.system_name || 'SAP Practice Server'}</li>
        <li><strong>Application Server:</strong> ${alloc.server_host || system?.server_host || 'Configured on Portal'}</li>
        <li><strong>Instance Number:</strong> ${alloc.instance_number || system?.instance_number || '00'}</li>
        <li><strong>System ID (SID):</strong> ${alloc.sid || system?.sid || ''}</li>
        <li><strong>Client:</strong> ${alloc.client_number || system?.default_client || ''}</li>
        <li><strong>SAP Username:</strong> ${alloc.sap_user_id}</li>
        <li><strong>Activation Date:</strong> ${alloc.valid_from || (alloc.activated_at || nowIso).slice(0, 10)}</li>
        <li><strong>Expiry Date:</strong> ${alloc.valid_to || 'N/A'}</li>
      </ul>
      <p><strong>Credential Security Notice:</strong> For your security, passwords are never sent via ordinary email. Please sign in to your Student Portal &rarr; SAP Lab Access page to retrieve your credentials securely.</p>
    </div>
  `;

  const emailRes = await sendResendEmail({ to: recipient, subject, html });
  const status: OnboardingNotificationRecord['status'] = emailRes.success
    ? emailRes.simulated
      ? 'sent'
      : 'sent'
    : 'failed';

  const notif: OnboardingNotificationRecord = {
    id: `notif-sap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenant_id: alloc.tenant_id || tenantId(actor),
    institute_id: alloc.institute_id || 'inst-myerp-hub',
    case_id: obCase?.id || alloc.student_id,
    student_id: alloc.student_id,
    notification_type: 'sap_access_details',
    channel: 'email',
    recipient,
    subject,
    status,
    retry_count: existing ? (existing.retry_count || 0) + 1 : 0,
    last_error: emailRes.success ? undefined : emailRes.error || 'Email delivery failed',
    dedupe_key: dedupeKey,
    sent_at: emailRes.success ? nowIso : undefined,
    created_by: actor.id,
    created_at: nowIso,
    updated_at: nowIso,
  };

  store.onboardingNotifications.unshift(notif);
  store.persistSync();

  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (isLiveSupabaseEnabled() && obCase?.id) {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const db = createAdminClient();
    await db.from('onboarding_notifications').insert({
      tenant_id: notif.tenant_id,
      institute_id: notif.institute_id,
      case_id: obCase.id,
      student_id: notif.student_id,
      notification_type: notif.notification_type,
      channel: notif.channel,
      recipient: notif.recipient,
      subject: notif.subject,
      status: notif.status,
      retry_count: notif.retry_count,
      last_error: notif.last_error || null,
      dedupe_key: notif.dedupe_key,
      sent_at: notif.sent_at || null,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name || actor.email || 'Onboarding Staff',
    user_role: actor.role,
    tenant_id: notif.tenant_id,
    action: emailRes.success ? 'SAP_ACCESS_DETAILS_SENT' : 'SAP_ACCESS_DETAILS_FAILED',
    module: 'ONBOARDING',
    record_id: alloc.id,
    new_value: {
      allocation_id: alloc.id,
      student_id: alloc.student_id,
      recipient,
      sap_user_id: alloc.sap_user_id,
      status: notif.status,
      resend: Boolean(resend),
    },
  });

  return { notification: notif, duplicatePrevented: false };
}
