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
    target.assigned_staff_id = input.assigned_staff_id;
    target.assigned_staff_name = assignee?.full_name || target.assigned_staff_name;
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
    const expiryMs = validTo ? Date.parse(`${validTo}T00:00:00Z`) : NaN;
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
    if (filter === 'expiring_today') return r.current_expiry_date === today;
    if (filter === 'expiring_7d') return r.remaining_days >= 0 && r.remaining_days <= 7;
    if (filter === 'expiring_15d') return r.remaining_days >= 0 && r.remaining_days <= 15;
    if (filter === 'expiring_30d') return r.remaining_days >= 0 && r.remaining_days <= 30;
    if (filter === 'expired') return r.renewal_status === 'Expired';
    if (filter === 'renewed_this_month') {
      return Boolean(r.renewal_date && r.renewal_date.startsWith(monthPrefix));
    }
    return true;
  });
}

export function getEnterpriseDashboardData(actor: UserProfile) {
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

  const renewalRows = getServerRenewalRegister(actor, 'all');
  const totalServerRenewals = renewalRows.reduce((sum, r) => sum + r.renewal_count, 0);
  const serverRenewalsThisMonth = renewalRows.filter(
    (r) => r.renewal_date && r.renewal_date.startsWith(currentMonthPrefix)
  ).length;
  const pendingServerActivations = (store.sapAllocations || []).filter(
    (a) =>
      a.status === 'Pending Allocation' &&
      (actor.role === 'super_admin' || (a.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, a.institute_id)
  ).length;
  const activeServers = (store.sapAllocations || []).filter(
    (a) =>
      a.status !== 'Pending Allocation' &&
      isEffectiveActiveSapStatus(a.status) &&
      (!a.valid_to || String(a.valid_to).slice(0, 10) >= today) &&
      (actor.role === 'super_admin' || (a.tenant_id || 'default') === tenant) &&
      canActorAccessInstitute(actor, a.institute_id)
  ).length;
  const upcomingServerRenewals = renewalRows.filter(
    (r) => r.remaining_days >= 0 && r.remaining_days <= 30 && r.renewal_status !== 'Expired'
  ).length;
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

  // Employee-wise pending and completed activities
  const empMap = new Map<string, { staffId: string; staffName: string; pending: number; completed: number }>();
  for (const c of visibleCases) {
    for (const act of c.activities || []) {
      const sid = act.assigned_staff_id || c.assigned_staff_id || 'unassigned';
      const sname = act.assigned_staff_name || c.assigned_staff_name || 'Unassigned';
      const cur = empMap.get(sid) || { staffId: sid, staffName: sname, pending: 0, completed: 0 };
      if (act.status === 'completed') cur.completed += 1;
      else if (act.status !== 'not_applicable') cur.pending += 1;
      empMap.set(sid, cur);
    }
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
      thisMonthPending,
      overdue,
      totalServerRenewals,
      serverRenewalsThisMonth,
      activeServers,
      pendingServerActivations,
      upcomingServerRenewals,
      expiredServerAccess,
    },
    completionPercentage,
    activityPendingCounts,
    institutePerformance: Array.from(instituteMap.values()),
    coursePerformance: Array.from(courseMap.values()),
    employeePerformance: Array.from(empMap.values()),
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
