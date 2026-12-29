import { randomUUID } from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import {
  TIMESHEET_ENTRY_COLUMNS,
  TIMESHEET_OVERLAP_COLUMNS,
  TIMESHEET_SUBMISSION_COLUMNS,
} from '@/lib/db/projections';
import { tenantId } from '@/lib/auth/tenant';
import { hasPermission } from '@/lib/auth/rbac';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { getKolkataTodayYmd, isValidYmd, resolveKolkataDateRange } from '@/lib/utils/kolkata-date';
import {
  ACTIVITY_CATEGORY_MAP,
  computeTimesheetInterval,
  getActivityTypeLabel,
  getEntryTimeBoundsMs,
  intervalsOverlap,
  isoToKolkataHm,
  isoToKolkataYmd,
  isNonDraftStatus,
  resolveConsultantTargetMinutes,
  resolveTimesheetDateRange,
} from '@/lib/utils/timesheet-utils';
import type {
  ConsultantTimesheetAuditLog,
  ConsultantTimesheetEntry,
  ConsultantTimesheetSubmission,
  ConsultantTimesheetTimer,
  TimesheetActivityType,
  TimesheetEntryStatus,
  UserProfile,
} from '@/types';

export class TimesheetError extends Error {
  public statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'TimesheetError';
    this.statusCode = statusCode;
  }
}

export interface UpsertTimesheetEntryInput {
  intent: 'DRAFT' | 'SAVED';
  activity_date: string;
  activity_type?: TimesheetActivityType | string;
  sub_activity?: string | null;
  student_id?: string | null;
  course_id?: string | null;
  enrollment_id?: string | null;
  ticket_id?: string | null;
  is_ticket_linked?: boolean;
  mock_interview_id?: string | null;
  onboarding_case_id?: string | null;
  entry_method?: 'MANUAL' | 'TIMER';
  start_time?: string | null;
  end_time?: string | null;
  crosses_midnight?: boolean;
  started_at?: string | null;
  ended_at?: string | null;
  description?: string | null;
  work_status?: string | null;
  remarks?: string | null;
  retroactive_reason?: string | null;
}

export interface TimesheetListFilters {
  consultantUserId?: string;
  date?: string;
  from?: string;
  to?: string;
  activityType?: string;
  studentId?: string;
  courseId?: string;
  ticketId?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

function isUuid(val?: string | null): boolean {
  return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
}

function sanitizeSearch(val?: string | null): string {
  return (val || '').trim().toLowerCase();
}

async function recordTimesheetAudit(params: {
  tenant_id: string;
  timesheet_entry_id?: string | null;
  submission_id?: string | null;
  action: string;
  old_values?: Record<string, any> | null;
  new_values?: Record<string, any> | null;
  actor: UserProfile;
  reason?: string | null;
}): Promise<void> {
  const log: ConsultantTimesheetAuditLog = {
    id: randomUUID(),
    tenant_id: params.tenant_id,
    timesheet_entry_id: params.timesheet_entry_id ?? null,
    submission_id: params.submission_id ?? null,
    action: params.action,
    old_values: params.old_values ?? null,
    new_values: params.new_values ?? null,
    actor_user_id: params.actor.id,
    actor_name: params.actor.full_name,
    actor_role: params.actor.role,
    reason: params.reason ?? null,
    created_at: new Date().toISOString(),
  };

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      await db.from('consultant_timesheet_audit_logs').insert({
        id: log.id,
        tenant_id: log.tenant_id,
        timesheet_entry_id: isUuid(log.timesheet_entry_id) ? log.timesheet_entry_id : null,
        submission_id: isUuid(log.submission_id) ? log.submission_id : null,
        action: log.action,
        old_values: log.old_values,
        new_values: log.new_values,
        actor_user_id: isUuid(log.actor_user_id) ? log.actor_user_id : null,
        actor_name: log.actor_name,
        actor_role: log.actor_role,
        reason: log.reason,
        created_at: log.created_at,
      });
    } catch (err) {
      console.warn('[timesheet-service] Failed to persist audit log to Supabase:', err);
    }
  } else {
    store.consultantTimesheetAuditLogs.unshift(log);
    store.persist();
  }
}

async function resolveAuthorizedStudentIds(actor: UserProfile): Promise<Set<string> | null> {
  if (actor.role === 'super_admin' || actor.role === 'admin') {
    return null; // All students in tenant
  }
  const ids = await resolveConsultantStudentIds(actor);
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data } = await db
        .from('student_dashboard_profiles')
        .select('student_id')
        .eq('consultant_id', actor.id);
      for (const row of data || []) {
        if (row?.student_id) ids.add(String(row.student_id));
      }
    } catch {
      // Ignore fallback
    }
  } else {
    for (const p of store.studentDashboardProfiles || []) {
      if (p.consultant_id === actor.id && p.student_id) {
        ids.add(String(p.student_id));
      }
    }
  }
  return ids;
}

async function loadStudentById(
  studentId: string,
  actorTenant: string
): Promise<{ id: string; full_name: string; course_id?: string | null; institute_id?: string | null; tenant_id?: string } | null> {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data } = await db
      .from('students')
      .select('id, full_name, course_id, institute_id, tenant_id')
      .eq('id', studentId)
      .maybeSingle();
    if (!data) return null;
    if (data.tenant_id && data.tenant_id !== actorTenant) return null;
    return data as any;
  }
  const found = (store.students || []).find((s) => s.id === studentId);
  if (!found) return null;
  if (tenantId(found) !== actorTenant) return null;
  return found;
}

async function loadCourseName(courseId?: string | null): Promise<string | null> {
  if (!courseId) return null;
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data } = await db.from('courses').select('course_name').eq('id', courseId).maybeSingle();
    return data?.course_name || null;
  }
  return (store.courses || []).find((c) => c.id === courseId)?.course_name || null;
}

async function loadTicketById(
  ticketId: string,
  actorTenant: string
): Promise<{ id: string; ticket_number?: string | null; student_id?: string | null; assigned_to_id?: string | null; tenant_id?: string | null } | null> {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data } = await db
      .from('student_doubts')
      .select('id, ticket_number, student_id, assigned_to_id, tenant_id')
      .eq('id', ticketId)
      .maybeSingle();
    if (!data) return null;
    if (data.tenant_id && data.tenant_id !== actorTenant) return null;
    return data as any;
  }
  const found = (store.doubts || []).find((d) => d.id === ticketId);
  if (!found) return null;
  if ((found as any).tenant_id && (found as any).tenant_id !== actorTenant) return null;
  return found as any;
}

async function loadEntriesForConsultantAndNeighbors(
  consultantUserId: string,
  activityDate: string,
  actorTenant: string
): Promise<ConsultantTimesheetEntry[]> {
  // Include previous day and activityDate to catch midnight-crossing overlaps
  const [y, m, d] = activityDate.split('-').map(Number);
  const prevYmd = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const nextYmd = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_entries')
      .select(TIMESHEET_OVERLAP_COLUMNS)
      .eq('tenant_id', actorTenant)
      .eq('consultant_user_id', consultantUserId)
      .gte('activity_date', prevYmd)
      .lte('activity_date', nextYmd);
    if (error) throw new TimesheetError(error.message, 500);
    return (data || []) as ConsultantTimesheetEntry[];
  }

  return (store.consultantTimesheetEntries || []).filter(
    (e) =>
      e.tenant_id === actorTenant &&
      e.consultant_user_id === consultantUserId &&
      e.activity_date >= prevYmd &&
      e.activity_date <= nextYmd
  );
}

export async function createTimesheetEntry(
  actor: UserProfile,
  input: UpsertTimesheetEntryInput
): Promise<ConsultantTimesheetEntry> {
  if (!hasPermission(actor, 'timesheet:write_own') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: You do not have permission to create timesheet activities.', 403);
  }

  const actorTenant = tenantId(actor);
  const isDraft = input.intent === 'DRAFT';
  const activityDate = (input.activity_date || getKolkataTodayYmd()).trim();

  if (!isValidYmd(activityDate)) {
    throw new TimesheetError('Invalid activity date. Expected YYYY-MM-DD.', 400);
  }

  const activityType = (input.activity_type || 'OTHERS') as TimesheetActivityType;
  const catDef = ACTIVITY_CATEGORY_MAP[activityType];
  if (!catDef) {
    throw new TimesheetError('Invalid activity type selected.', 400);
  }

  // Validate student ownership if provided, or require student for student-specific SAVED entries
  let studentName: string | null = null;
  let resolvedCourseId = input.course_id || null;
  let resolvedInstituteId = actor.institute_id || null;

  if (input.student_id) {
    const student = await loadStudentById(input.student_id, actorTenant);
    if (!student) {
      throw new TimesheetError('Selected student does not exist or belongs to another tenant.', 403);
    }
    const allowedIds = await resolveAuthorizedStudentIds(actor);
    if (allowedIds !== null && !allowedIds.has(student.id)) {
      throw new TimesheetError('Forbidden: You are not assigned to the selected student.', 403);
    }
    studentName = student.full_name;
    if (!resolvedCourseId && student.course_id) {
      resolvedCourseId = student.course_id;
    }
    if (student.institute_id) {
      resolvedInstituteId = student.institute_id;
    }
  } else if (!isDraft && catDef.requiresStudent) {
    throw new TimesheetError(`Student selection is required for ${catDef.label} activities.`, 400);
  }

  // Validate ticket ownership if provided
  let ticketNumber: string | null = null;
  if (input.ticket_id) {
    const ticket = await loadTicketById(input.ticket_id, actorTenant);
    if (!ticket) {
      throw new TimesheetError('Selected ticket does not exist or belongs to another tenant.', 403);
    }
    const allowedIds = await resolveAuthorizedStudentIds(actor);
    if (
      allowedIds !== null &&
      ticket.assigned_to_id !== actor.id &&
      (!ticket.student_id || !allowedIds.has(ticket.student_id))
    ) {
      throw new TimesheetError('Forbidden: You are not authorized to link this ticket.', 403);
    }
    ticketNumber = ticket.ticket_number || ticket.id;
  }

  const courseName = await loadCourseName(resolvedCourseId);
  const description = (input.description || '').trim();

  if (!isDraft && catDef.descriptionMandatory && !description) {
    throw new TimesheetError('Work description is mandatory for Others activities.', 400);
  }

  // Compute time interval & duration server-side
  let startedAtIso: string | null = input.started_at || null;
  let endedAtIso: string | null = input.ended_at || null;
  let startTimeIst: string | null = input.start_time || null;
  let endTimeIst: string | null = input.end_time || null;
  let crossesMidnight = false;
  let durationMinutes = 0;

  if (input.start_time && input.end_time) {
    const computed = computeTimesheetInterval({
      activityDate,
      startTime: input.start_time,
      endTime: input.end_time,
      allowMidnightCrossing: Boolean(input.crosses_midnight),
      requirePositiveDuration: !isDraft,
    });
    if (!computed.ok) {
      throw new TimesheetError(computed.error, 400);
    }
    startedAtIso = computed.interval.startedAtIso;
    endedAtIso = computed.interval.endedAtIso;
    startTimeIst = computed.interval.startTimeIst;
    endTimeIst = computed.interval.endTimeIst;
    crossesMidnight = computed.interval.crossesMidnight;
    durationMinutes = computed.interval.durationMinutes;
  } else if (input.started_at && input.ended_at) {
    const sMs = Date.parse(input.started_at);
    const eMs = Date.parse(input.ended_at);
    if (Number.isNaN(sMs) || Number.isNaN(eMs)) {
      throw new TimesheetError('Invalid start or end timestamp.', 400);
    }
    if (eMs < sMs) {
      throw new TimesheetError('End time cannot be earlier than start time.', 400);
    }
    const mins = Math.round((eMs - sMs) / 60000);
    if (!isDraft && mins <= 0) {
      throw new TimesheetError('Finalized activity duration must be greater than 0 minutes.', 400);
    }
    durationMinutes = mins;
    startedAtIso = new Date(sMs).toISOString();
    endedAtIso = new Date(eMs).toISOString();
    startTimeIst = isoToKolkataHm(startedAtIso);
    endTimeIst = isoToKolkataHm(endedAtIso);
    crossesMidnight = isoToKolkataYmd(endedAtIso) > isoToKolkataYmd(startedAtIso);
  } else if (!isDraft) {
    throw new TimesheetError('Start time and End time are required to save an activity.', 400);
  }

  // Overlap validation for finalized (SAVED) entries
  if (!isDraft && startedAtIso && endedAtIso) {
    const newStart = Date.parse(startedAtIso);
    const newEnd = Date.parse(endedAtIso);
    const existing = await loadEntriesForConsultantAndNeighbors(actor.id, activityDate, actorTenant);
    for (const item of existing) {
      if (!isNonDraftStatus(item.status)) continue;
      const bounds = getEntryTimeBoundsMs(item);
      if (!bounds) continue;
      if (intervalsOverlap(newStart, newEnd, bounds.startMs, bounds.endMs)) {
        throw new TimesheetError(
          `Time interval overlaps with an existing ${item.status} activity (${item.start_time_ist || ''} - ${item.end_time_ist || ''}).`,
          409
        );
      }
    }
  }

  const now = new Date().toISOString();
  const entry: ConsultantTimesheetEntry = {
    id: randomUUID(),
    tenant_id: actorTenant,
    institute_id: resolvedInstituteId,
    consultant_user_id: actor.id,
    consultant_name: actor.full_name,
    activity_date: activityDate,
    activity_type: activityType,
    sub_activity: input.sub_activity || null,
    student_id: input.student_id || null,
    student_name: studentName,
    course_id: resolvedCourseId,
    course_name: courseName,
    enrollment_id: input.enrollment_id || null,
    ticket_id: input.ticket_id || null,
    ticket_number: ticketNumber,
    is_ticket_linked: Boolean(input.ticket_id || input.is_ticket_linked),
    mock_interview_id: input.mock_interview_id || null,
    onboarding_case_id: input.onboarding_case_id || null,
    entry_method: input.entry_method || 'MANUAL',
    started_at: startedAtIso,
    ended_at: endedAtIso,
    start_time_ist: startTimeIst,
    end_time_ist: endTimeIst,
    crosses_midnight: crossesMidnight,
    duration_minutes: durationMinutes,
    description,
    work_status: input.work_status || null,
    remarks: input.remarks || null,
    status: isDraft ? 'DRAFT' : 'SAVED',
    submission_id: null,
    submitted_at: null,
    approved_at: null,
    approved_by: null,
    approved_by_name: null,
    returned_at: null,
    returned_by: null,
    return_reason: null,
    retroactive_reason: input.retroactive_reason || null,
    created_at: now,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_entries')
      .insert(entry)
      .select(TIMESHEET_ENTRY_COLUMNS)
      .single();
    if (error) throw new TimesheetError(error.message, 500);
    await recordTimesheetAudit({
      tenant_id: actorTenant,
      timesheet_entry_id: data.id,
      action: isDraft ? 'CREATE_DRAFT' : 'CREATE_SAVED',
      new_values: data,
      actor,
      reason: input.retroactive_reason || null,
    });
    return data as ConsultantTimesheetEntry;
  }

  store.consultantTimesheetEntries.unshift(entry);
  store.persist();
  await recordTimesheetAudit({
    tenant_id: actorTenant,
    timesheet_entry_id: entry.id,
    action: isDraft ? 'CREATE_DRAFT' : 'CREATE_SAVED',
    new_values: entry,
    actor,
    reason: input.retroactive_reason || null,
  });
  return entry;
}

export async function getTimesheetEntryById(
  actor: UserProfile,
  entryId: string
): Promise<ConsultantTimesheetEntry> {
  const actorTenant = tenantId(actor);
  let entry: ConsultantTimesheetEntry | null = null;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_entries')
      .select(TIMESHEET_ENTRY_COLUMNS)
      .eq('id', entryId)
      .eq('tenant_id', actorTenant)
      .maybeSingle();
    if (error) throw new TimesheetError(error.message, 500);
    entry = data as ConsultantTimesheetEntry | null;
  } else {
    entry =
      (store.consultantTimesheetEntries || []).find(
        (e) => e.id === entryId && e.tenant_id === actorTenant
      ) || null;
  }

  if (!entry) {
    throw new TimesheetError('Timesheet entry not found.', 404);
  }

  const isManager = hasPermission(actor, 'timesheet:read_team') || actor.role === 'super_admin';
  if (!isManager && entry.consultant_user_id !== actor.id) {
    throw new TimesheetError('Forbidden: You can only access your own timesheet entries.', 403);
  }

  return entry;
}

export async function updateTimesheetEntry(
  actor: UserProfile,
  entryId: string,
  input: Partial<UpsertTimesheetEntryInput> & { intent?: 'DRAFT' | 'SAVED' }
): Promise<ConsultantTimesheetEntry> {
  const existing = await getTimesheetEntryById(actor, entryId);
  const actorTenant = tenantId(actor);

  if (existing.consultant_user_id !== actor.id && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: You can only edit your own timesheet entries.', 403);
  }

  if (existing.status === 'SUBMITTED' || existing.status === 'APPROVED') {
    throw new TimesheetError(`Locked: ${existing.status} timesheet entries cannot be edited.`, 409);
  }

  const nextIntent = input.intent ?? (existing.status === 'DRAFT' ? 'DRAFT' : 'SAVED');
  const isDraft = nextIntent === 'DRAFT';

  // Saved/Returned entries cannot be downgraded back to DRAFT
  if (existing.status !== 'DRAFT' && isDraft) {
    throw new TimesheetError('Saved or returned entries cannot be reverted to Draft.', 400);
  }

  const activityDate = (input.activity_date ?? existing.activity_date).trim();
  if (!isValidYmd(activityDate)) {
    throw new TimesheetError('Invalid activity date.', 400);
  }

  // Retroactive edit check
  const todayYmd = getKolkataTodayYmd();
  if (
    existing.status !== 'DRAFT' &&
    activityDate < todayYmd &&
    actor.role === 'consultant' &&
    !input.retroactive_reason &&
    !existing.retroactive_reason &&
    existing.status !== 'RETURNED'
  ) {
    throw new TimesheetError('Retroactive edits to past finalized entries require a reason.', 400);
  }

  const activityType = (input.activity_type ?? existing.activity_type) as TimesheetActivityType;
  const catDef = ACTIVITY_CATEGORY_MAP[activityType];
  if (!catDef) {
    throw new TimesheetError('Invalid activity type.', 400);
  }

  const studentId = input.student_id !== undefined ? input.student_id : existing.student_id;
  let studentName = existing.student_name ?? null;
  let courseId = input.course_id !== undefined ? input.course_id : existing.course_id;
  let instituteId = existing.institute_id ?? null;

  if (studentId) {
    const student = await loadStudentById(studentId, actorTenant);
    if (!student) {
      throw new TimesheetError('Selected student does not exist or belongs to another tenant.', 403);
    }
    const allowedIds = await resolveAuthorizedStudentIds(actor);
    if (allowedIds !== null && !allowedIds.has(student.id)) {
      throw new TimesheetError('Forbidden: You are not assigned to the selected student.', 403);
    }
    studentName = student.full_name;
    if (!courseId && student.course_id) courseId = student.course_id;
    if (student.institute_id) instituteId = student.institute_id;
  } else if (!isDraft && catDef.requiresStudent) {
    throw new TimesheetError(`Student selection is required for ${catDef.label} activities.`, 400);
  } else {
    studentName = null;
  }

  const ticketId = input.ticket_id !== undefined ? input.ticket_id : existing.ticket_id;
  let ticketNumber = existing.ticket_number ?? null;
  if (ticketId) {
    const ticket = await loadTicketById(ticketId, actorTenant);
    if (!ticket) {
      throw new TimesheetError('Selected ticket does not exist or belongs to another tenant.', 403);
    }
    ticketNumber = ticket.ticket_number || ticket.id;
  } else {
    ticketNumber = null;
  }

  const courseName = await loadCourseName(courseId);
  const description = ((input.description !== undefined ? input.description : existing.description) || '').trim();
  if (!isDraft && catDef.descriptionMandatory && !description) {
    throw new TimesheetError('Work description is mandatory for Others activities.', 400);
  }

  const startTime = input.start_time !== undefined ? input.start_time : existing.start_time_ist;
  const endTime = input.end_time !== undefined ? input.end_time : existing.end_time_ist;

  let startedAtIso = existing.started_at ?? null;
  let endedAtIso = existing.ended_at ?? null;
  let startTimeIst = existing.start_time_ist ?? null;
  let endTimeIst = existing.end_time_ist ?? null;
  let crossesMidnight = existing.crosses_midnight;
  let durationMinutes = existing.duration_minutes;

  if (startTime && endTime) {
    const computed = computeTimesheetInterval({
      activityDate,
      startTime,
      endTime,
      allowMidnightCrossing: Boolean(input.crosses_midnight ?? existing.crosses_midnight),
      requirePositiveDuration: !isDraft,
    });
    if (!computed.ok) {
      throw new TimesheetError(computed.error, 400);
    }
    startedAtIso = computed.interval.startedAtIso;
    endedAtIso = computed.interval.endedAtIso;
    startTimeIst = computed.interval.startTimeIst;
    endTimeIst = computed.interval.endTimeIst;
    crossesMidnight = computed.interval.crossesMidnight;
    durationMinutes = computed.interval.durationMinutes;
  } else if (!isDraft) {
    throw new TimesheetError('Start time and End time are required to save an activity.', 400);
  }

  if (!isDraft && startedAtIso && endedAtIso) {
    const newStart = Date.parse(startedAtIso);
    const newEnd = Date.parse(endedAtIso);
    const neighbors = await loadEntriesForConsultantAndNeighbors(existing.consultant_user_id, activityDate, actorTenant);
    for (const item of neighbors) {
      if (item.id === entryId) continue;
      if (!isNonDraftStatus(item.status)) continue;
      const bounds = getEntryTimeBoundsMs(item);
      if (!bounds) continue;
      if (intervalsOverlap(newStart, newEnd, bounds.startMs, bounds.endMs)) {
        throw new TimesheetError(
          `Time interval overlaps with an existing ${item.status} activity (${item.start_time_ist || ''} - ${item.end_time_ist || ''}).`,
          409
        );
      }
    }
  }

  const nextStatus: TimesheetEntryStatus = isDraft ? 'DRAFT' : 'SAVED';
  const now = new Date().toISOString();
  const updated: ConsultantTimesheetEntry = {
    ...existing,
    activity_date: activityDate,
    activity_type: activityType,
    sub_activity: input.sub_activity !== undefined ? input.sub_activity : existing.sub_activity,
    student_id: studentId ?? null,
    student_name: studentName,
    course_id: courseId ?? null,
    course_name: courseName,
    enrollment_id: input.enrollment_id !== undefined ? input.enrollment_id : existing.enrollment_id,
    ticket_id: ticketId ?? null,
    ticket_number: ticketNumber,
    is_ticket_linked: Boolean(ticketId || (input.is_ticket_linked ?? existing.is_ticket_linked)),
    mock_interview_id: input.mock_interview_id !== undefined ? input.mock_interview_id : existing.mock_interview_id,
    onboarding_case_id: input.onboarding_case_id !== undefined ? input.onboarding_case_id : existing.onboarding_case_id,
    institute_id: instituteId,
    started_at: startedAtIso,
    ended_at: endedAtIso,
    start_time_ist: startTimeIst,
    end_time_ist: endTimeIst,
    crosses_midnight: crossesMidnight,
    duration_minutes: durationMinutes,
    description,
    work_status: input.work_status !== undefined ? input.work_status : existing.work_status,
    remarks: input.remarks !== undefined ? input.remarks : existing.remarks,
    retroactive_reason: input.retroactive_reason ?? existing.retroactive_reason,
    status: nextStatus,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_entries')
      .update(updated)
      .eq('id', entryId)
      .eq('tenant_id', actorTenant)
      .select(TIMESHEET_ENTRY_COLUMNS)
      .single();
    if (error) throw new TimesheetError(error.message, 500);
    await recordTimesheetAudit({
      tenant_id: actorTenant,
      timesheet_entry_id: entryId,
      action: existing.status === 'DRAFT' && nextStatus === 'SAVED' ? 'PROMOTE_DRAFT_TO_SAVED' : 'UPDATE_ENTRY',
      old_values: existing,
      new_values: data,
      actor,
      reason: input.retroactive_reason || null,
    });
    return data as ConsultantTimesheetEntry;
  }

  const idx = store.consultantTimesheetEntries.findIndex((e) => e.id === entryId);
  if (idx >= 0) {
    store.consultantTimesheetEntries[idx] = updated;
    store.persist();
  }
  await recordTimesheetAudit({
    tenant_id: actorTenant,
    timesheet_entry_id: entryId,
    action: existing.status === 'DRAFT' && nextStatus === 'SAVED' ? 'PROMOTE_DRAFT_TO_SAVED' : 'UPDATE_ENTRY',
    old_values: existing,
    new_values: updated,
    actor,
    reason: input.retroactive_reason || null,
  });
  return updated;
}

export async function deleteDraftTimesheetEntry(
  actor: UserProfile,
  entryId: string
): Promise<{ deleted: true; id: string }> {
  const existing = await getTimesheetEntryById(actor, entryId);
  const actorTenant = tenantId(actor);

  if (existing.consultant_user_id !== actor.id && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: You can only delete your own draft entries.', 403);
  }

  if (existing.status !== 'DRAFT') {
    throw new TimesheetError(
      `Deletion denied: Only DRAFT entries can be deleted (current status: ${existing.status}).`,
      409
    );
  }

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { error } = await db
      .from('consultant_timesheet_entries')
      .delete()
      .eq('id', entryId)
      .eq('tenant_id', actorTenant)
      .eq('status', 'DRAFT');
    if (error) throw new TimesheetError(error.message, 500);
  } else {
    store.consultantTimesheetEntries = store.consultantTimesheetEntries.filter((e) => e.id !== entryId);
    store.persist();
  }

  await recordTimesheetAudit({
    tenant_id: actorTenant,
    timesheet_entry_id: null,
    action: 'DELETE_DRAFT',
    old_values: existing,
    actor,
  });

  return { deleted: true, id: entryId };
}

export async function listTimesheetEntries(
  actor: UserProfile,
  filters: TimesheetListFilters = {}
): Promise<{
  entries: ConsultantTimesheetEntry[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}> {
  const actorTenant = tenantId(actor);
  const isManager = hasPermission(actor, 'timesheet:read_team') || actor.role === 'super_admin';

  // Enforce consultant isolation: non-managers can NEVER query other consultants' entries
  const targetConsultantId = isManager ? filters.consultantUserId : actor.id;
  if (!isManager && filters.consultantUserId && filters.consultantUserId !== actor.id) {
    throw new TimesheetError('Forbidden: You can only view your own timesheet entries.', 403);
  }

  const page = Math.max(1, Math.floor(filters.page || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(filters.pageSize || 25)));

  const qSearch = sanitizeSearch(filters.search);
  const canPushSearchToDb = Boolean(!qSearch || !/[,()%*\\]/.test(qSearch));
  let rows: ConsultantTimesheetEntry[] = [];
  let serverTotalItems: number | null = null;
  const offset = (page - 1) * pageSize;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const useServerRange = canPushSearchToDb;
    let q = db
      .from('consultant_timesheet_entries')
      .select(TIMESHEET_ENTRY_COLUMNS, useServerRange ? { count: 'exact' } : undefined)
      .eq('tenant_id', actorTenant)
      .order('activity_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (targetConsultantId) q = q.eq('consultant_user_id', targetConsultantId);
    if (filters.date && isValidYmd(filters.date)) q = q.eq('activity_date', filters.date);
    if (filters.from && isValidYmd(filters.from)) q = q.gte('activity_date', filters.from);
    if (filters.to && isValidYmd(filters.to)) q = q.lte('activity_date', filters.to);
    if (filters.activityType && filters.activityType !== 'All') q = q.eq('activity_type', filters.activityType);
    if (filters.studentId && filters.studentId !== 'All') q = q.eq('student_id', filters.studentId);
    if (filters.courseId && filters.courseId !== 'All') q = q.eq('course_id', filters.courseId);
    if (filters.ticketId && filters.ticketId !== 'All') q = q.eq('ticket_id', filters.ticketId);
    if (filters.status && filters.status !== 'All') q = q.eq('status', filters.status);
    if (qSearch && canPushSearchToDb) {
      const pattern = `%${qSearch}%`;
      const orClauses = [
        `consultant_name.ilike.${pattern}`,
        `student_name.ilike.${pattern}`,
        `course_name.ilike.${pattern}`,
        `ticket_number.ilike.${pattern}`,
        `activity_type.ilike.${pattern}`,
        `sub_activity.ilike.${pattern}`,
        `description.ilike.${pattern}`,
      ];
      const matchedLabelTypes = (Object.keys(ACTIVITY_CATEGORY_MAP) as TimesheetActivityType[]).filter(
        (code) => getActivityTypeLabel(code).toLowerCase().includes(qSearch)
      );
      if (matchedLabelTypes.length > 0) {
        orClauses.push(`activity_type.in.(${matchedLabelTypes.join(',')})`);
      }
      q = q.or(orClauses.join(','));
    }
    if (useServerRange) {
      q = q.range(offset, offset + pageSize - 1);
    }

    const { data, count, error } = await q;
    if (error) throw new TimesheetError(error.message, 500);
    rows = (data || []) as ConsultantTimesheetEntry[];
    if (useServerRange && typeof count === 'number') {
      serverTotalItems = count;
    }
  } else {
    rows = (store.consultantTimesheetEntries || [])
      .filter((e) => {
        if (e.tenant_id !== actorTenant) return false;
        if (targetConsultantId && e.consultant_user_id !== targetConsultantId) return false;
        if (filters.date && isValidYmd(filters.date) && e.activity_date !== filters.date) return false;
        if (filters.from && isValidYmd(filters.from) && e.activity_date < filters.from) return false;
        if (filters.to && isValidYmd(filters.to) && e.activity_date > filters.to) return false;
        if (filters.activityType && filters.activityType !== 'All' && e.activity_type !== filters.activityType) return false;
        if (filters.studentId && filters.studentId !== 'All' && e.student_id !== filters.studentId) return false;
        if (filters.courseId && filters.courseId !== 'All' && e.course_id !== filters.courseId) return false;
        if (filters.ticketId && filters.ticketId !== 'All' && e.ticket_id !== filters.ticketId) return false;
        if (filters.status && filters.status !== 'All' && e.status !== filters.status) return false;
        return true;
      })
      .sort((a, b) => {
        if (b.activity_date !== a.activity_date) return b.activity_date.localeCompare(a.activity_date);
        return b.created_at.localeCompare(a.created_at);
      });
  }

  if (qSearch && serverTotalItems === null) {
    rows = rows.filter((e) =>
      [
        e.consultant_name,
        e.student_name || '',
        e.course_name || '',
        e.ticket_number || '',
        e.activity_type,
        getActivityTypeLabel(e.activity_type),
        e.sub_activity || '',
        e.description || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(qSearch)
    );
  }

  const totalItems = serverTotalItems ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  return {
    entries: serverTotalItems !== null ? rows : rows.slice(offset, offset + pageSize),
    pagination: { page, pageSize, totalItems, totalPages },
  };
}

// ============================================================================
// SERVER-AUTHORITATIVE START / STOP TIMER
// ============================================================================

export async function getActiveTimer(actor: UserProfile): Promise<ConsultantTimesheetTimer | null> {
  const actorTenant = tenantId(actor);
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_timers')
      .select('*')
      .eq('tenant_id', actorTenant)
      .eq('consultant_user_id', actor.id)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw new TimesheetError(error.message, 500);
    return (data as ConsultantTimesheetTimer | null) || null;
  }

  return (
    (store.consultantTimesheetTimers || []).find(
      (t) => t.tenant_id === actorTenant && t.consultant_user_id === actor.id && t.is_active
    ) || null
  );
}

export async function startTimer(
  actor: UserProfile,
  input: {
    activity_type?: TimesheetActivityType | null;
    sub_activity?: string | null;
    student_id?: string | null;
    course_id?: string | null;
    ticket_id?: string | null;
    mock_interview_id?: string | null;
    onboarding_case_id?: string | null;
    description?: string | null;
  } = {}
): Promise<ConsultantTimesheetTimer> {
  if (!hasPermission(actor, 'timesheet:write_own') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: You do not have permission to start a timer.', 403);
  }
  const actorTenant = tenantId(actor);
  const existing = await getActiveTimer(actor);
  if (existing) {
    throw new TimesheetError('An active timer is already running. Stop it before starting a new one.', 409);
  }

  const now = new Date();
  const timer: ConsultantTimesheetTimer = {
    id: randomUUID(),
    tenant_id: actorTenant,
    consultant_user_id: actor.id,
    activity_date: getKolkataTodayYmd(now),
    activity_type: input.activity_type ?? null,
    sub_activity: input.sub_activity ?? null,
    student_id: input.student_id ?? null,
    course_id: input.course_id ?? null,
    ticket_id: input.ticket_id ?? null,
    mock_interview_id: input.mock_interview_id ?? null,
    onboarding_case_id: input.onboarding_case_id ?? null,
    description: input.description ?? null,
    started_at: now.toISOString(),
    paused_at: null,
    accumulated_paused_seconds: 0,
    ended_at: null,
    is_active: true,
    is_paused: false,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_timers')
      .insert(timer)
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new TimesheetError('An active timer is already running.', 409);
      }
      throw new TimesheetError(error.message, 500);
    }
    return data as ConsultantTimesheetTimer;
  }

  store.consultantTimesheetTimers.push(timer);
  store.persist();
  return timer;
}

export async function pauseTimer(actor: UserProfile): Promise<ConsultantTimesheetTimer> {
  const actorTenant = tenantId(actor);
  const active = await getActiveTimer(actor);
  if (!active) {
    throw new TimesheetError('No active timer found to pause.', 404);
  }
  if (active.is_paused || active.paused_at) {
    throw new TimesheetError('Timer is already paused.', 409);
  }

  const nowIso = new Date().toISOString();
  const paused: ConsultantTimesheetTimer = {
    ...active,
    paused_at: nowIso,
    is_paused: true,
    updated_at: nowIso,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_timers')
      .update({ paused_at: nowIso, is_paused: true, updated_at: nowIso })
      .eq('id', active.id)
      .eq('tenant_id', actorTenant)
      .eq('is_active', true)
      .select('*')
      .single();
    if (error) throw new TimesheetError(error.message, 500);
    return data as ConsultantTimesheetTimer;
  }

  const idx = store.consultantTimesheetTimers.findIndex((t) => t.id === active.id);
  if (idx >= 0) {
    store.consultantTimesheetTimers[idx] = paused;
    store.persist();
  }
  return paused;
}

export async function resumeTimer(actor: UserProfile): Promise<ConsultantTimesheetTimer> {
  const actorTenant = tenantId(actor);
  const active = await getActiveTimer(actor);
  if (!active) {
    throw new TimesheetError('No active timer found to resume.', 404);
  }
  if (!active.is_paused || !active.paused_at) {
    throw new TimesheetError('Timer is not currently paused.', 409);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const additionalPausedSecs = Math.max(0, Math.round((nowMs - Date.parse(active.paused_at)) / 1000));
  const totalPausedSecs = (active.accumulated_paused_seconds || 0) + additionalPausedSecs;

  const resumed: ConsultantTimesheetTimer = {
    ...active,
    paused_at: null,
    is_paused: false,
    accumulated_paused_seconds: totalPausedSecs,
    updated_at: nowIso,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_timers')
      .update({
        paused_at: null,
        is_paused: false,
        accumulated_paused_seconds: totalPausedSecs,
        updated_at: nowIso,
      })
      .eq('id', active.id)
      .eq('tenant_id', actorTenant)
      .eq('is_active', true)
      .select('*')
      .single();
    if (error) throw new TimesheetError(error.message, 500);
    return data as ConsultantTimesheetTimer;
  }

  const idx = store.consultantTimesheetTimers.findIndex((t) => t.id === active.id);
  if (idx >= 0) {
    store.consultantTimesheetTimers[idx] = resumed;
    store.persist();
  }
  return resumed;
}

export async function stopTimer(actor: UserProfile): Promise<{
  timer: ConsultantTimesheetTimer;
  started_at: string;
  ended_at: string;
  activity_date: string;
  start_time_ist: string;
  end_time_ist: string;
  duration_minutes: number;
  crosses_midnight: boolean;
}> {
  const actorTenant = tenantId(actor);
  const active = await getActiveTimer(actor);
  if (!active) {
    throw new TimesheetError('No active timer found to stop.', 404);
  }

  const now = new Date();
  const endedAtIso = now.toISOString();
  const startMs = Date.parse(active.started_at);
  const endMs = now.getTime();
  const extraPausedSecs =
    active.is_paused && active.paused_at
      ? Math.max(0, Math.round((endMs - Date.parse(active.paused_at)) / 1000))
      : 0;
  const totalPausedMs = ((active.accumulated_paused_seconds || 0) + extraPausedSecs) * 1000;
  const activeMs = Math.max(60000, endMs - startMs - totalPausedMs);
  const durationMinutes = Math.max(1, Math.round(activeMs / 60000));
  const startDateIst = isoToKolkataYmd(active.started_at);
  const endDateIst = isoToKolkataYmd(endedAtIso);

  const stopped: ConsultantTimesheetTimer = {
    ...active,
    ended_at: endedAtIso,
    paused_at: null,
    is_paused: false,
    accumulated_paused_seconds: Math.round(totalPausedMs / 1000),
    is_active: false,
    updated_at: endedAtIso,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_timers')
      .update({ ended_at: endedAtIso, is_active: false, updated_at: endedAtIso })
      .eq('id', active.id)
      .eq('tenant_id', actorTenant)
      .eq('is_active', true)
      .select('*')
      .single();
    if (error) throw new TimesheetError(error.message, 500);
    Object.assign(stopped, data);
  } else {
    const idx = store.consultantTimesheetTimers.findIndex((t) => t.id === active.id);
    if (idx >= 0) {
      store.consultantTimesheetTimers[idx] = stopped;
      store.persist();
    }
  }

  return {
    timer: stopped,
    started_at: active.started_at,
    ended_at: endedAtIso,
    activity_date: startDateIst,
    start_time_ist: isoToKolkataHm(active.started_at),
    end_time_ist: isoToKolkataHm(endedAtIso),
    duration_minutes: durationMinutes,
    crosses_midnight: endDateIst > startDateIst,
  };
}

// ============================================================================
// DAILY TIMESHEET SUBMISSION & MANAGEMENT APPROVAL
// ============================================================================

const DAILY_SUBMISSION_PAGE_SIZE = 100;
const MAX_DAILY_SUBMISSION_ENTRIES = 1000;

async function fetchAllEntriesForDailySubmission(
  actor: UserProfile,
  reportingDate: string,
  actorTenant: string
): Promise<ConsultantTimesheetEntry[]> {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const collected: ConsultantTimesheetEntry[] = [];
    let offset = 0;

    while (true) {
      let q = db
        .from('consultant_timesheet_entries')
        .select(TIMESHEET_ENTRY_COLUMNS)
        .eq('tenant_id', actorTenant)
        .eq('consultant_user_id', actor.id)
        .eq('activity_date', reportingDate)
        .order('activity_date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + DAILY_SUBMISSION_PAGE_SIZE - 1);

      if (actor.institute_id) {
        q = q.or(`institute_id.is.null,institute_id.eq.${actor.institute_id}`);
      }

      const { data, error } = await q;
      if (error) throw new TimesheetError(error.message, 500);
      const batch = (data || []) as ConsultantTimesheetEntry[];
      collected.push(...batch);

      if (collected.length > MAX_DAILY_SUBMISSION_ENTRIES) {
        throw new TimesheetError(
          `Daily submission limit exceeded (${MAX_DAILY_SUBMISSION_ENTRIES} activities max per day). Please contact an administrator.`,
          422
        );
      }

      if (batch.length < DAILY_SUBMISSION_PAGE_SIZE) break;
      offset += DAILY_SUBMISSION_PAGE_SIZE;
    }

    return collected;
  }

  const matched = (store.consultantTimesheetEntries || [])
    .filter((e) => {
      if (e.tenant_id !== actorTenant) return false;
      if (e.consultant_user_id !== actor.id) return false;
      if (e.activity_date !== reportingDate) return false;
      if (actor.institute_id && e.institute_id && e.institute_id !== actor.institute_id) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.activity_date !== a.activity_date) return b.activity_date.localeCompare(a.activity_date);
      if (b.created_at !== a.created_at) return b.created_at.localeCompare(a.created_at);
      return a.id.localeCompare(b.id);
    });

  if (matched.length > MAX_DAILY_SUBMISSION_ENTRIES) {
    throw new TimesheetError(
      `Daily submission limit exceeded (${MAX_DAILY_SUBMISSION_ENTRIES} activities max per day). Please contact an administrator.`,
      422
    );
  }

  return matched;
}

export async function submitDailyTimesheet(
  actor: UserProfile,
  params: { reporting_date?: string; idempotency_key?: string } = {}
): Promise<{
  submission: ConsultantTimesheetSubmission;
  submittedEntryIds: string[];
  draftCountWarning: number;
}> {
  if (!hasPermission(actor, 'timesheet:submit_own') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: You do not have permission to submit timesheets.', 403);
  }

  const actorTenant = tenantId(actor);
  const reportingDate = (params.reporting_date || getKolkataTodayYmd()).trim();
  if (!isValidYmd(reportingDate)) {
    throw new TimesheetError('Invalid reporting date. Expected YYYY-MM-DD.', 400);
  }

  // Idempotency check
  if (params.idempotency_key) {
    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data: existingSub } = await db
        .from('consultant_timesheet_submissions')
        .select(TIMESHEET_SUBMISSION_COLUMNS)
        .eq('tenant_id', actorTenant)
        .eq('consultant_user_id', actor.id)
        .eq('idempotency_key', params.idempotency_key)
        .maybeSingle();
      if (existingSub) {
        return {
          submission: existingSub as ConsultantTimesheetSubmission,
          submittedEntryIds: [],
          draftCountWarning: 0,
        };
      }
    } else {
      const existingSub = (store.consultantTimesheetSubmissions || []).find(
        (s) =>
          s.tenant_id === actorTenant &&
          s.consultant_user_id === actor.id &&
          s.idempotency_key === params.idempotency_key
      );
      if (existingSub) {
        return {
          submission: existingSub,
          submittedEntryIds: [],
          draftCountWarning: 0,
        };
      }
    }
  }

  const entries = await fetchAllEntriesForDailySubmission(actor, reportingDate, actorTenant);

  const draftCountWarning = entries.filter((e) => e.status === 'DRAFT').length;
  const eligible = entries.filter((e) => e.status === 'SAVED');

  if (eligible.length === 0) {
    throw new TimesheetError(
      draftCountWarning > 0
        ? 'No saved activities to submit. Convert your draft activities to Saved first.'
        : 'No eligible saved activities found for this date.',
      400
    );
  }

  const totalMinutes = eligible.reduce((sum, e) => sum + (e.duration_minutes || 0), 0);
  const now = new Date().toISOString();
  const submission: ConsultantTimesheetSubmission = {
    id: randomUUID(),
    tenant_id: actorTenant,
    consultant_user_id: actor.id,
    consultant_name: actor.full_name,
    reporting_date: reportingDate,
    status: 'SUBMITTED',
    total_entries: eligible.length,
    total_minutes: totalMinutes,
    submitted_at: now,
    reviewed_at: null,
    reviewed_by: null,
    reviewed_by_name: null,
    return_reason: null,
    idempotency_key: params.idempotency_key || null,
    created_at: now,
    updated_at: now,
  };

  const eligibleIds = eligible.map((e) => e.id);

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: subRow, error: subErr } = await db
      .from('consultant_timesheet_submissions')
      .insert({
        id: submission.id,
        tenant_id: submission.tenant_id,
        consultant_user_id: submission.consultant_user_id,
        reporting_date: submission.reporting_date,
        status: submission.status,
        total_entries: submission.total_entries,
        total_minutes: submission.total_minutes,
        submitted_at: submission.submitted_at,
        idempotency_key: submission.idempotency_key,
        created_at: submission.created_at,
        updated_at: submission.updated_at,
      })
      .select(TIMESHEET_SUBMISSION_COLUMNS)
      .single();
    if (subErr) throw new TimesheetError(subErr.message, 500);

    const { error: updErr } = await db
      .from('consultant_timesheet_entries')
      .update({
        status: 'SUBMITTED',
        submission_id: submission.id,
        submitted_at: now,
        updated_at: now,
      })
      .in('id', eligibleIds)
      .eq('tenant_id', actorTenant)
      .eq('consultant_user_id', actor.id)
      .eq('status', 'SAVED');

    if (updErr) throw new TimesheetError(updErr.message, 500);
    Object.assign(submission, subRow);
  } else {
    store.consultantTimesheetSubmissions.unshift(submission);
    for (const entry of store.consultantTimesheetEntries) {
      if (eligibleIds.includes(entry.id) && entry.status === 'SAVED') {
        entry.status = 'SUBMITTED';
        entry.submission_id = submission.id;
        entry.submitted_at = now;
        entry.updated_at = now;
      }
    }
    store.persist();
  }

  await recordTimesheetAudit({
    tenant_id: actorTenant,
    submission_id: submission.id,
    action: 'SUBMIT_DAILY_TIMESHEET',
    new_values: { reporting_date: reportingDate, entry_ids: eligibleIds, total_minutes: totalMinutes },
    actor,
  });

  return { submission, submittedEntryIds: eligibleIds, draftCountWarning };
}

export async function reviewTimesheetSubmission(
  actor: UserProfile,
  params: {
    submission_id: string;
    action: 'APPROVE' | 'RETURN';
    return_reason?: string;
  }
): Promise<ConsultantTimesheetSubmission> {
  if (!hasPermission(actor, 'timesheet:approve') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: Only authorized management can approve or return timesheets.', 403);
  }

  const actorTenant = tenantId(actor);
  const returnReason = (params.return_reason || '').trim();
  if (params.action === 'RETURN' && !returnReason) {
    throw new TimesheetError('A reason is required when returning a timesheet for correction.', 400);
  }

  let submission: ConsultantTimesheetSubmission | null = null;
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('consultant_timesheet_submissions')
      .select(TIMESHEET_SUBMISSION_COLUMNS)
      .eq('id', params.submission_id)
      .eq('tenant_id', actorTenant)
      .maybeSingle();
    if (error) throw new TimesheetError(error.message, 500);
    submission = data as ConsultantTimesheetSubmission | null;
  } else {
    submission =
      (store.consultantTimesheetSubmissions || []).find(
        (s) => s.id === params.submission_id && s.tenant_id === actorTenant
      ) || null;
  }

  if (!submission) {
    throw new TimesheetError('Timesheet submission not found.', 404);
  }

  if (submission.status === 'APPROVED') {
    throw new TimesheetError('This timesheet submission is already approved and locked.', 409);
  }

  const now = new Date().toISOString();
  const nextStatus = params.action === 'APPROVE' ? 'APPROVED' : 'RETURNED';

  const updatedSub: ConsultantTimesheetSubmission = {
    ...submission,
    status: nextStatus,
    reviewed_at: now,
    reviewed_by: actor.id,
    reviewed_by_name: actor.full_name,
    return_reason: params.action === 'RETURN' ? returnReason : null,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { error: subErr } = await db
      .from('consultant_timesheet_submissions')
      .update({
        status: nextStatus,
        reviewed_at: now,
        reviewed_by: actor.id,
        reviewed_by_name: actor.full_name,
        return_reason: updatedSub.return_reason,
        updated_at: now,
      })
      .eq('id', submission.id)
      .eq('tenant_id', actorTenant);
    if (subErr) throw new TimesheetError(subErr.message, 500);

    const entryPatch =
      params.action === 'APPROVE'
        ? {
            status: 'APPROVED',
            approved_at: now,
            approved_by: actor.id,
            approved_by_name: actor.full_name,
            updated_at: now,
          }
        : {
            status: 'RETURNED',
            returned_at: now,
            returned_by: actor.id,
            return_reason: returnReason,
            updated_at: now,
          };

    const { error: entErr } = await db
      .from('consultant_timesheet_entries')
      .update(entryPatch)
      .eq('submission_id', submission.id)
      .eq('tenant_id', actorTenant)
      .eq('status', 'SUBMITTED');
    if (entErr) throw new TimesheetError(entErr.message, 500);
  } else {
    const sIdx = store.consultantTimesheetSubmissions.findIndex((s) => s.id === submission!.id);
    if (sIdx >= 0) store.consultantTimesheetSubmissions[sIdx] = updatedSub;
    for (const entry of store.consultantTimesheetEntries) {
      if (entry.submission_id === submission.id && entry.status === 'SUBMITTED') {
        if (params.action === 'APPROVE') {
          entry.status = 'APPROVED';
          entry.approved_at = now;
          entry.approved_by = actor.id;
          entry.approved_by_name = actor.full_name;
        } else {
          entry.status = 'RETURNED';
          entry.returned_at = now;
          entry.returned_by = actor.id;
          entry.return_reason = returnReason;
        }
        entry.updated_at = now;
      }
    }
    store.persist();
  }

  // Notify consultant in-app on Return for Correction
  if (params.action === 'RETURN') {
    store.notifications.unshift({
      id: randomUUID(),
      tenant_id: actorTenant,
      user_id: submission.consultant_user_id,
      title: 'Timesheet Returned for Correction',
      message: `Your timesheet for ${submission.reporting_date} was returned by ${actor.full_name}: ${returnReason}`,
      type: 'warning',
      category: 'general',
      is_read: false,
      action_url: `/consultant/timesheet?date=${submission.reporting_date}`,
      created_at: now,
    });
    store.persist();
  }

  await recordTimesheetAudit({
    tenant_id: actorTenant,
    submission_id: submission.id,
    action: params.action === 'APPROVE' ? 'APPROVE_TIMESHEET' : 'RETURN_TIMESHEET',
    old_values: { status: submission.status },
    new_values: { status: nextStatus, return_reason: updatedSub.return_reason },
    actor,
    reason: params.action === 'RETURN' ? returnReason : null,
  });

  return updatedSub;
}

// ============================================================================
// SINGLE-SOURCE AGGREGATION FOR CONSULTANT DASHBOARD, REPORTS & MANAGEMENT
// ============================================================================

export function aggregateEntriesByStatus(entries: ConsultantTimesheetEntry[]) {
  let draftMinutes = 0;
  let savedMinutes = 0;
  let submittedMinutes = 0;
  let approvedMinutes = 0;
  let returnedMinutes = 0;
  let draftCount = 0;
  let savedCount = 0;
  let submittedCount = 0;
  let approvedCount = 0;
  let returnedCount = 0;

  const studentSet = new Set<string>();
  const activityMap = new Map<
    TimesheetActivityType,
    {
      activity_type: TimesheetActivityType;
      label: string;
      total_minutes: number;
      entry_count: number;
      consultants: Set<string>;
      students: Set<string>;
    }
  >();

  for (const e of entries) {
    const mins = Math.max(0, Number(e.duration_minutes) || 0);
    switch (e.status) {
      case 'DRAFT':
        draftMinutes += mins;
        draftCount += 1;
        break;
      case 'SAVED':
        savedMinutes += mins;
        savedCount += 1;
        break;
      case 'SUBMITTED':
        submittedMinutes += mins;
        submittedCount += 1;
        break;
      case 'APPROVED':
        approvedMinutes += mins;
        approvedCount += 1;
        break;
      case 'RETURNED':
        returnedMinutes += mins;
        returnedCount += 1;
        break;
    }

    // Only non-draft entries count toward finalized/provisional hours & activity breakdown
    if (isNonDraftStatus(e.status)) {
      if (e.student_id) studentSet.add(e.student_id);
      const bucket = activityMap.get(e.activity_type) || {
        activity_type: e.activity_type,
        label: getActivityTypeLabel(e.activity_type),
        total_minutes: 0,
        entry_count: 0,
        consultants: new Set<string>(),
        students: new Set<string>(),
      };
      bucket.total_minutes += mins;
      bucket.entry_count += 1;
      bucket.consultants.add(e.consultant_user_id);
      if (e.student_id) bucket.students.add(e.student_id);
      activityMap.set(e.activity_type, bucket);
    }
  }

  const finalizedMinutes = savedMinutes + submittedMinutes + approvedMinutes + returnedMinutes;
  const finalizedCount = savedCount + submittedCount + approvedCount + returnedCount;

  return {
    draftMinutes,
    savedMinutes,
    submittedMinutes,
    approvedMinutes,
    returnedMinutes,
    finalizedMinutes,
    pendingApprovalMinutes: savedMinutes + submittedMinutes + returnedMinutes,
    draftCount,
    savedCount,
    submittedCount,
    approvedCount,
    returnedCount,
    finalizedCount,
    studentsSupported: studentSet.size,
    activityBreakdown: Array.from(activityMap.values())
      .map((b) => ({
        activity_type: b.activity_type,
        label: b.label,
        total_minutes: b.total_minutes,
        entry_count: b.entry_count,
        consultant_count: b.consultants.size,
        student_count: b.students.size,
      }))
      .sort((a, b) => b.total_minutes - a.total_minutes),
  };
}

export async function getConsultantDashboardSummary(
  actor: UserProfile,
  reportingDate?: string
) {
  const todayYmd = reportingDate && isValidYmd(reportingDate) ? reportingDate : getKolkataTodayYmd();
  const weekBounds = resolveKolkataDateRange('this_week', undefined, undefined);
  const monthBounds = resolveKolkataDateRange('this_month', undefined, undefined);

  const monthFrom = monthBounds.from!;
  const weekFrom = weekBounds.from!;
  const earliestFrom = monthFrom < weekFrom ? monthFrom : weekFrom;
  const latestTo = monthBounds.to! > weekBounds.to! ? monthBounds.to! : weekBounds.to!;

  const { entries } = await listTimesheetEntries(actor, {
    consultantUserId: actor.id,
    from: earliestFrom,
    to: latestTo > todayYmd ? latestTo : todayYmd,
    page: 1,
    pageSize: 2000,
  });

  const todayEntries = entries.filter((e) => e.activity_date === todayYmd);
  const weekEntries = entries.filter(
    (e) => e.activity_date >= weekBounds.from! && e.activity_date <= weekBounds.to!
  );
  const monthEntries = entries.filter(
    (e) => e.activity_date >= monthBounds.from! && e.activity_date <= monthBounds.to!
  );

  const todayAgg = aggregateEntriesByStatus(todayEntries);
  const weekAgg = aggregateEntriesByStatus(weekEntries);
  const monthAgg = aggregateEntriesByStatus(monthEntries);

  const targetMinutes = resolveConsultantTargetMinutes(actor.consultant_shift);
  const loggedMinutes = todayAgg.finalizedMinutes;
  const remainingMinutes =
    targetMinutes !== null ? Math.max(targetMinutes - loggedMinutes, 0) : null;
  const overtimeMinutes =
    targetMinutes !== null && loggedMinutes > targetMinutes
      ? loggedMinutes - targetMinutes
      : 0;
  const utilizationPct =
    targetMinutes !== null && targetMinutes > 0
      ? Number(((loggedMinutes / targetMinutes) * 100).toFixed(2))
      : null;

  // Today's Highlights from actual non-draft entries
  const resolvedTicketIds = new Set<string>();
  let mocksCompleted = 0;
  let resumesReviewed = 0;
  for (const e of todayEntries) {
    if (!isNonDraftStatus(e.status)) continue;
    if (e.ticket_id && (e.work_status === 'Resolved' || e.work_status === 'Completed')) {
      resolvedTicketIds.add(e.ticket_id);
    }
    if (e.activity_type === 'MOCK_INTERVIEWS' && e.work_status === 'Completed') {
      mocksCompleted += 1;
    }
    if (e.activity_type === 'RESUME_REVIEW' && e.work_status === 'Completed') {
      resumesReviewed += 1;
    }
  }

  return {
    reportingDate: todayYmd,
    weekRange: weekBounds,
    monthRange: monthBounds,
    cards: {
      targetMinutes,
      todayMinutes: loggedMinutes,
      remainingMinutes,
      overtimeMinutes,
      utilizationPct,
      weekMinutes: weekAgg.finalizedMinutes,
      monthMinutes: monthAgg.finalizedMinutes,
      todayActivities: todayAgg.finalizedCount,
      studentsSupportedToday: todayAgg.studentsSupported,
      pendingDraftCount: todayAgg.draftCount,
    },
    highlights: {
      studentsSupported: todayAgg.studentsSupported,
      ticketsResolved: resolvedTicketIds.size,
      mocksCompleted,
      resumesReviewed,
    },
    today: {
      ...todayAgg,
      entries: todayEntries,
    },
    week: weekAgg,
    month: monthAgg,
  };
}

export async function getTimesheetReports(
  actor: UserProfile,
  params: { date?: string; from?: string; to?: string; consultantUserId?: string } = {}
) {
  const isManager = hasPermission(actor, 'timesheet:read_team') || actor.role === 'super_admin';
  const targetConsultantId = isManager ? params.consultantUserId || actor.id : actor.id;
  const todayYmd = params.date && isValidYmd(params.date) ? params.date : getKolkataTodayYmd();

  // Anchor Monday..Sunday week on todayYmd
  const [ay, am, ad] = todayYmd.split('-').map(Number);
  const anchorUtc = new Date(Date.UTC(ay, am - 1, ad));
  const dayOfWeek = anchorUtc.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monUtc = new Date(Date.UTC(ay, am - 1, ad + diffToMon));
  const sunUtc = new Date(Date.UTC(ay, am - 1, ad + diffToMon + 6));
  const weekFrom = monUtc.toISOString().slice(0, 10);
  const weekTo = sunUtc.toISOString().slice(0, 10);

  // Anchor calendar month on todayYmd unless explicit from/to provided
  const monthStart = `${String(ay).padStart(4, '0')}-${String(am).padStart(2, '0')}-01`;
  const lastDayOfMonth = new Date(Date.UTC(ay, am, 0)).getUTCDate();
  const monthEnd = `${String(ay).padStart(4, '0')}-${String(am).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;

  const customFrom = params.from && isValidYmd(params.from) ? params.from : monthStart;
  const customTo = params.to && isValidYmd(params.to) ? params.to : monthEnd;
  const earliest = customFrom < weekFrom ? customFrom : weekFrom;
  const latest = customTo > weekTo ? customTo : weekTo;

  const { entries } = await listTimesheetEntries(actor, {
    consultantUserId: targetConsultantId,
    from: earliest,
    to: latest,
    page: 1,
    pageSize: 5000,
  });

  const dailyEntries = entries.filter((e) => e.activity_date === todayYmd);
  const weekEntries = entries.filter(
    (e) => e.activity_date >= weekFrom && e.activity_date <= weekTo
  );
  const monthEntries = entries.filter(
    (e) => e.activity_date >= customFrom && e.activity_date <= customTo
  );

  // Weekly day-by-day (Mon..Sun)
  const dailyMap = new Map<string, ConsultantTimesheetEntry[]>();
  for (const e of weekEntries) {
    const arr = dailyMap.get(e.activity_date) || [];
    arr.push(e);
    dailyMap.set(e.activity_date, arr);
  }
  const weeklyDays: Array<{
    date: string;
    finalizedMinutes: number;
    savedMinutes: number;
    submittedMinutes: number;
    approvedMinutes: number;
    entries: number;
    studentsSupported: number;
  }> = [];
  const [wy, wm, wd] = weekFrom.split('-').map(Number);
  for (let i = 0; i < 7; i++) {
    const dYmd = new Date(Date.UTC(wy, wm - 1, wd + i)).toISOString().slice(0, 10);
    const dayAgg = aggregateEntriesByStatus(dailyMap.get(dYmd) || []);
    weeklyDays.push({
      date: dYmd,
      finalizedMinutes: dayAgg.finalizedMinutes,
      savedMinutes: dayAgg.savedMinutes,
      submittedMinutes: dayAgg.submittedMinutes,
      approvedMinutes: dayAgg.approvedMinutes,
      entries: dayAgg.finalizedCount,
      studentsSupported: dayAgg.studentsSupported,
    });
  }

  // Monthly day-by-day, week-wise comparison, student & ticket support hours
  const monthDailyMap = new Map<string, ConsultantTimesheetEntry[]>();
  const studentMinutesMap = new Map<string, { student_id: string; student_name: string; minutes: number; entries: number }>();
  let ticketRelatedMinutes = 0;
  for (const e of monthEntries) {
    const arr = monthDailyMap.get(e.activity_date) || [];
    arr.push(e);
    monthDailyMap.set(e.activity_date, arr);
    if (!isNonDraftStatus(e.status)) continue;
    if (e.ticket_id || e.is_ticket_linked) {
      ticketRelatedMinutes += e.duration_minutes || 0;
    }
    if (e.student_id) {
      const cur = studentMinutesMap.get(e.student_id) || {
        student_id: e.student_id,
        student_name: e.student_name || e.student_id,
        minutes: 0,
        entries: 0,
      };
      cur.minutes += e.duration_minutes || 0;
      cur.entries += 1;
      studentMinutesMap.set(e.student_id, cur);
    }
  }

  const monthlyDailyBreakdown: Array<{
    date: string;
    dayOfMonth: number;
    weekday: number;
    entries: number;
    studentsSupported: number;
    finalizedMinutes: number;
    approvedMinutes: number;
    submittedMinutes: number;
    approvalStatus: string;
  }> = [];
  const weekBuckets = new Map<number, { weekLabel: string; minutes: number; approvedMinutes: number; entries: number }>();
  let workingDaysInMonth = 0;

  for (let d = 1; d <= lastDayOfMonth; d++) {
    const dDate = new Date(Date.UTC(ay, am - 1, d));
    const dYmd = dDate.toISOString().slice(0, 10);
    const weekday = dDate.getUTCDay(); // 0=Sun..6=Sat
    if (weekday >= 1 && weekday <= 5) workingDaysInMonth += 1;

    const dayEntries = monthDailyMap.get(dYmd) || [];
    const dayAgg = aggregateEntriesByStatus(dayEntries);
    const approvalStatus =
      dayAgg.finalizedCount === 0
        ? 'NONE'
        : dayAgg.approvedCount === dayAgg.finalizedCount
        ? 'APPROVED'
        : dayAgg.returnedCount > 0
        ? 'RETURNED'
        : dayAgg.submittedCount > 0
        ? 'SUBMITTED'
        : 'SAVED';

    monthlyDailyBreakdown.push({
      date: dYmd,
      dayOfMonth: d,
      weekday,
      entries: dayAgg.finalizedCount,
      studentsSupported: dayAgg.studentsSupported,
      finalizedMinutes: dayAgg.finalizedMinutes,
      approvedMinutes: dayAgg.approvedMinutes,
      submittedMinutes: dayAgg.submittedMinutes,
      approvalStatus,
    });

    const weekNum = Math.ceil(d / 7);
    const wb = weekBuckets.get(weekNum) || {
      weekLabel: `Week ${weekNum}`,
      minutes: 0,
      approvedMinutes: 0,
      entries: 0,
    };
    wb.minutes += dayAgg.finalizedMinutes;
    wb.approvedMinutes += dayAgg.approvedMinutes;
    wb.entries += dayAgg.finalizedCount;
    weekBuckets.set(weekNum, wb);
  }

  const dailyAgg = aggregateEntriesByStatus(dailyEntries);
  const weekAgg = aggregateEntriesByStatus(weekEntries);
  const monthAgg = aggregateEntriesByStatus(monthEntries);

  const dailyTargetMinutes = resolveConsultantTargetMinutes(actor.consultant_shift);
  const weeklyTargetMinutes = dailyTargetMinutes !== null ? dailyTargetMinutes * 5 : null;
  const weeklyRemainingMinutes =
    weeklyTargetMinutes !== null ? Math.max(weeklyTargetMinutes - weekAgg.finalizedMinutes, 0) : null;
  const weeklyUtilizationPct =
    weeklyTargetMinutes !== null && weeklyTargetMinutes > 0
      ? Number(((weekAgg.finalizedMinutes / weeklyTargetMinutes) * 100).toFixed(2))
      : null;

  const monthlyTargetMinutes =
    dailyTargetMinutes !== null ? dailyTargetMinutes * workingDaysInMonth : null;
  const monthlyUtilizationPct =
    monthlyTargetMinutes !== null && monthlyTargetMinutes > 0
      ? Number(((monthAgg.finalizedMinutes / monthlyTargetMinutes) * 100).toFixed(2))
      : null;

  return {
    daily: {
      date: todayYmd,
      consultantName: actor.full_name,
      targetMinutes: dailyTargetMinutes,
      ...dailyAgg,
    },
    weekly: {
      from: weekFrom,
      to: weekTo,
      targetMinutes: weeklyTargetMinutes,
      remainingMinutes: weeklyRemainingMinutes,
      utilizationPct: weeklyUtilizationPct,
      daysWithEntries: weeklyDays.filter((d) => d.entries > 0).length,
      dailyBreakdown: weeklyDays,
      ...weekAgg,
    },
    monthly: {
      from: customFrom,
      to: customTo,
      year: ay,
      month: am,
      workingDaysInMonth,
      targetMinutes: monthlyTargetMinutes,
      utilizationPct: monthlyUtilizationPct,
      ticketRelatedMinutes,
      dailyBreakdown: monthlyDailyBreakdown,
      weekWiseComparison: Array.from(weekBuckets.values()),
      studentSupport: Array.from(studentMinutesMap.values()).sort((a, b) => b.minutes - a.minutes),
      ...monthAgg,
    },
  };
}

// ============================================================================
// MANAGEMENT TEAM TIMESHEETS & ANALYTICS
// ============================================================================

export async function listTeamSubmissions(
  actor: UserProfile,
  filters: { status?: string; consultantUserId?: string; from?: string; to?: string } = {}
) {
  if (!hasPermission(actor, 'timesheet:read_team') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: Management access required.', 403);
  }
  const actorTenant = tenantId(actor);
  let submissions: ConsultantTimesheetSubmission[] = [];

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('consultant_timesheet_submissions')
      .select(TIMESHEET_SUBMISSION_COLUMNS)
      .eq('tenant_id', actorTenant)
      .order('reporting_date', { ascending: false })
      .order('submitted_at', { ascending: false });
    if (filters.status && filters.status !== 'All') q = q.eq('status', filters.status);
    if (filters.consultantUserId && filters.consultantUserId !== 'All') {
      q = q.eq('consultant_user_id', filters.consultantUserId);
    }
    if (filters.from && isValidYmd(filters.from)) q = q.gte('reporting_date', filters.from);
    if (filters.to && isValidYmd(filters.to)) q = q.lte('reporting_date', filters.to);
    const { data, error } = await q;
    if (error) throw new TimesheetError(error.message, 500);
    submissions = (data || []) as ConsultantTimesheetSubmission[];
  } else {
    submissions = (store.consultantTimesheetSubmissions || []).filter((s) => {
      if (s.tenant_id !== actorTenant) return false;
      if (filters.status && filters.status !== 'All' && s.status !== filters.status) return false;
      if (filters.consultantUserId && filters.consultantUserId !== 'All' && s.consultant_user_id !== filters.consultantUserId) return false;
      if (filters.from && isValidYmd(filters.from) && s.reporting_date < filters.from) return false;
      if (filters.to && isValidYmd(filters.to) && s.reporting_date > filters.to) return false;
      return true;
    });
  }

  return submissions;
}

export async function getManagementTimesheetAnalytics(
  actor: UserProfile,
  filters: {
    preset?: string;
    from?: string;
    to?: string;
    consultantUserId?: string;
    activityType?: string;
    studentId?: string;
    courseId?: string;
    instituteId?: string;
    status?: string;
    expectedWorkingDays?: string[]; // optional YYYY-MM-DD override
  } = {}
) {
  if (!hasPermission(actor, 'timesheet:read_team') && actor.role !== 'super_admin') {
    throw new TimesheetError('Forbidden: Management access required.', 403);
  }
  const actorTenant = tenantId(actor);
  const todayYmd = getKolkataTodayYmd();
  const weekBounds = resolveTimesheetDateRange('this_week', undefined, undefined);
  const monthBounds = resolveTimesheetDateRange('this_month', undefined, undefined);
  const filterRange = resolveTimesheetDateRange(
    filters.preset || 'this_month',
    filters.from,
    filters.to
  );

  const queryFrom = [monthBounds.from!, weekBounds.from!, filterRange.from || monthBounds.from!].sort()[0];
  const queryTo = [monthBounds.to!, weekBounds.to!, filterRange.to || monthBounds.to!, todayYmd].sort().reverse()[0];

  const { entries: allEntries } = await listTimesheetEntries(actor, {
    from: queryFrom,
    to: queryTo,
    page: 1,
    pageSize: 10000,
  });

  const filteredEntries = allEntries.filter((e) => {
    if (filterRange.from && e.activity_date < filterRange.from) return false;
    if (filterRange.to && e.activity_date > filterRange.to) return false;
    if (filters.consultantUserId && filters.consultantUserId !== 'All' && e.consultant_user_id !== filters.consultantUserId) return false;
    if (filters.activityType && filters.activityType !== 'All' && e.activity_type !== filters.activityType) return false;
    if (filters.studentId && filters.studentId !== 'All' && e.student_id !== filters.studentId) return false;
    if (filters.courseId && filters.courseId !== 'All' && e.course_id !== filters.courseId) return false;
    if (filters.instituteId && filters.instituteId !== 'All' && e.institute_id !== filters.instituteId) return false;
    if (filters.status && filters.status !== 'All' && e.status !== filters.status) return false;
    return true;
  });

  const nonDraftFiltered = filteredEntries.filter((e) => isNonDraftStatus(e.status));

  // Top KPI cards (authoritative single-source totals)
  const todayEntries = allEntries.filter((e) => e.activity_date === todayYmd && isNonDraftStatus(e.status));
  const weekEntries = allEntries.filter(
    (e) => e.activity_date >= weekBounds.from! && e.activity_date <= weekBounds.to! && isNonDraftStatus(e.status)
  );
  const monthEntries = allEntries.filter(
    (e) => e.activity_date >= monthBounds.from! && e.activity_date <= monthBounds.to! && isNonDraftStatus(e.status)
  );

  const submissions = await listTeamSubmissions(actor, {});
  const pendingApprovalCount = submissions.filter((s) => s.status === 'SUBMITTED').length;

  // Load active consultants in tenant
  let consultants: Array<{ id: string; full_name: string; email: string }> = [];
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data } = await db
      .from('profiles')
      .select('id, full_name, email')
      .eq('role', 'consultant')
      .eq('is_active', true);
    consultants = (data || []) as any[];
  } else {
    consultants = (store.users || [])
      .filter((u) => u.role === 'consultant' && u.is_active !== false && tenantId(u) === actorTenant)
      .map((u) => ({ id: u.id, full_name: u.full_name, email: u.email }));
  }

  // Missing timesheets: check expected working days (Mon-Fri up to today within this_week, or custom expectedWorkingDays)
  const expectedDays = filters.expectedWorkingDays?.length
    ? filters.expectedWorkingDays
    : (() => {
        const out: string[] = [];
        const [sy, sm, sd] = weekBounds.from!.split('-').map(Number);
        for (let i = 0; i < 5; i++) {
          const dYmd = new Date(Date.UTC(sy, sm - 1, sd + i)).toISOString().slice(0, 10);
          if (dYmd <= todayYmd) out.push(dYmd);
        }
        return out;
      })();

  const missingTimesheets: Array<{
    consultant_user_id: string;
    consultant_name: string;
    missing_dates: string[];
  }> = [];

  for (const c of consultants) {
    const cSubmittedOrSavedDates = new Set(
      allEntries
        .filter((e) => e.consultant_user_id === c.id && isNonDraftStatus(e.status))
        .map((e) => e.activity_date)
    );
    const missing = expectedDays.filter((d) => !cSubmittedOrSavedDates.has(d));
    if (missing.length > 0) {
      missingTimesheets.push({
        consultant_user_id: c.id,
        consultant_name: c.full_name,
        missing_dates: missing,
      });
    }
  }

  // Consultant-wise report
  const consultantWise = consultants.map((c) => {
    const cToday = todayEntries.filter((e) => e.consultant_user_id === c.id);
    const cWeek = weekEntries.filter((e) => e.consultant_user_id === c.id);
    const cMonth = monthEntries.filter((e) => e.consultant_user_id === c.id);
    const cFiltered = nonDraftFiltered.filter((e) => e.consultant_user_id === c.id);
    const cStudents = new Set(cFiltered.map((e) => e.student_id).filter(Boolean));
    const cSubs = submissions.filter((s) => s.consultant_user_id === c.id);
    const latestSub = cSubs[0];
    return {
      consultant_user_id: c.id,
      consultant_name: c.full_name,
      today_minutes: cToday.reduce((s, e) => s + e.duration_minutes, 0),
      week_minutes: cWeek.reduce((s, e) => s + e.duration_minutes, 0),
      month_minutes: cMonth.reduce((s, e) => s + e.duration_minutes, 0),
      filtered_minutes: cFiltered.reduce((s, e) => s + e.duration_minutes, 0),
      activities_count: cFiltered.length,
      students_supported: cStudents.size,
      approval_status: latestSub?.status || 'NONE',
    };
  });

  // Activity-wise report
  const filteredAgg = aggregateEntriesByStatus(filteredEntries);

  // Student-wise support
  const studentWise = nonDraftFiltered
    .filter((e) => e.student_id)
    .map((e) => ({
      entry_id: e.id,
      student_id: e.student_id!,
      student_name: e.student_name || e.student_id!,
      course_name: e.course_name || '—',
      consultant_name: e.consultant_name,
      activity_type: e.activity_type,
      activity_label: getActivityTypeLabel(e.activity_type),
      ticket_number: e.ticket_number || '—',
      duration_minutes: e.duration_minutes,
      status: e.status,
      activity_date: e.activity_date,
    }));

  // Ticket-wise hours
  const ticketMap = new Map<
    string,
    {
      ticket_id: string;
      ticket_number: string;
      student_name: string;
      consultant_name: string;
      issue_category: string;
      time_spent_minutes: number;
      ticket_status: string;
    }
  >();
  for (const e of nonDraftFiltered) {
    if (!e.ticket_id) continue;
    const cur = ticketMap.get(e.ticket_id) || {
      ticket_id: e.ticket_id,
      ticket_number: e.ticket_number || e.ticket_id,
      student_name: e.student_name || '—',
      consultant_name: e.consultant_name,
      issue_category: getActivityTypeLabel(e.activity_type),
      time_spent_minutes: 0,
      ticket_status: e.work_status || 'In Progress',
    };
    cur.time_spent_minutes += e.duration_minutes;
    ticketMap.set(e.ticket_id, cur);
  }

  // Daily trend chart data
  const dailyTrendMap = new Map<string, { date: string; saved: number; submitted: number; approved: number; total: number }>();
  for (const e of nonDraftFiltered) {
    const cur = dailyTrendMap.get(e.activity_date) || {
      date: e.activity_date,
      saved: 0,
      submitted: 0,
      approved: 0,
      total: 0,
    };
    if (e.status === 'SAVED' || e.status === 'RETURNED') cur.saved += e.duration_minutes;
    if (e.status === 'SUBMITTED') cur.submitted += e.duration_minutes;
    if (e.status === 'APPROVED') cur.approved += e.duration_minutes;
    cur.total += e.duration_minutes;
    dailyTrendMap.set(e.activity_date, cur);
  }

  return {
    cards: {
      totalHoursTodayMinutes: todayEntries.reduce((s, e) => s + e.duration_minutes, 0),
      totalHoursWeekMinutes: weekEntries.reduce((s, e) => s + e.duration_minutes, 0),
      totalHoursMonthMinutes: monthEntries.reduce((s, e) => s + e.duration_minutes, 0),
      activeConsultants: new Set(nonDraftFiltered.map((e) => e.consultant_user_id)).size,
      activitiesCompleted: nonDraftFiltered.length,
      studentsSupported: filteredAgg.studentsSupported,
      pendingTimesheetApprovals: pendingApprovalCount,
      consultantsMissingTimesheets: missingTimesheets.length,
    },
    statusTotals: {
      savedMinutes: filteredAgg.savedMinutes,
      submittedMinutes: filteredAgg.submittedMinutes,
      approvedMinutes: filteredAgg.approvedMinutes,
      returnedMinutes: filteredAgg.returnedMinutes,
      finalizedMinutes: filteredAgg.finalizedMinutes,
    },
    reports: {
      consultantWise,
      activityWise: filteredAgg.activityBreakdown,
      studentWise,
      ticketWise: Array.from(ticketMap.values()).sort((a, b) => b.time_spent_minutes - a.time_spent_minutes),
      missingTimesheets,
      approvalReport: submissions.map((s) => ({
        id: s.id,
        consultant_user_id: s.consultant_user_id,
        consultant_name: s.consultant_name || s.consultant_user_id,
        reporting_date: s.reporting_date,
        total_entries: s.total_entries,
        total_minutes: s.total_minutes,
        submitted_at: s.submitted_at,
        status: s.status,
        reviewed_by_name: s.reviewed_by_name || null,
        reviewed_at: s.reviewed_at || null,
        return_reason: s.return_reason || null,
      })),
    },
    charts: {
      dailyTrend: Array.from(dailyTrendMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      activityDistribution: filteredAgg.activityBreakdown,
      consultantComparison: consultantWise.map((c) => ({
        consultant_name: c.consultant_name,
        minutes: c.filtered_minutes,
      })),
      statusComparison: [
        { status: 'Saved', minutes: filteredAgg.savedMinutes },
        { status: 'Submitted', minutes: filteredAgg.submittedMinutes },
        { status: 'Approved', minutes: filteredAgg.approvedMinutes },
      ],
    },
    entries: filteredEntries,
  };
}
