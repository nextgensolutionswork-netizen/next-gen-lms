import { randomUUID } from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { STAFF_LEAVE_COLUMNS, STAFF_LEAVE_OVERLAP_COLUMNS } from '@/lib/db/projections';
import { tenantId } from '@/lib/auth/tenant';
import { hasPermission, isUserActive } from '@/lib/auth/rbac';
import { getKolkataTodayYmd, isValidYmd } from '@/lib/utils/kolkata-date';
import { recordAuditLog } from '@/lib/services/audit-service';
import type {
  HalfDaySession,
  LeaveStatus,
  LeaveType,
  NotificationItem,
  StaffLeaveRequest,
  UserProfile,
} from '@/types';

export class LeaveError extends Error {
  public statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'LeaveError';
    this.statusCode = statusCode;
  }
}

const VALID_LEAVE_TYPES: LeaveType[] = ['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'];
const VALID_HALF_DAY_SESSIONS: HalfDaySession[] = ['FIRST_HALF', 'SECOND_HALF'];

// Per-request mutex to prevent concurrent approval/rejection/cancellation races
const activeLocks = new Set<string>();
const activeEmployeeApplyLocks = new Set<string>();

function acquireLeaveLock(leaveId: string) {
  if (activeLocks.has(leaveId)) {
    throw new LeaveError('Concurrent modification in progress for this leave request.', 409);
  }
  activeLocks.add(leaveId);
}

function releaseLeaveLock(leaveId: string) {
  activeLocks.delete(leaveId);
}

function acquireEmployeeApplyLock(employeeId: string) {
  if (activeEmployeeApplyLocks.has(employeeId)) {
    throw new LeaveError('Concurrent leave application in progress. Please wait.', 409);
  }
  activeEmployeeApplyLocks.add(employeeId);
}

function releaseEmployeeApplyLock(employeeId: string) {
  activeEmployeeApplyLocks.delete(employeeId);
}

function assertStaffAccess(actor: UserProfile, permission: Parameters<typeof hasPermission>[1]) {
  if (!isUserActive(actor) || actor.role === 'student' || !hasPermission(actor, permission)) {
    throw new LeaveError('Forbidden: You do not have permission for this leave operation.', 403);
  }
}

function assertApproverScope(actor: UserProfile, leave: StaffLeaveRequest) {
  const actorTenant = tenantId(actor);
  if (leave.tenant_id !== actorTenant) {
    throw new LeaveError('Leave request not found.', 404);
  }
  if (actor.role !== 'super_admin' && actor.institute_id) {
    if (leave.institute_id && leave.institute_id !== actor.institute_id) {
      throw new LeaveError('Forbidden: Leave request belongs to another institute.', 403);
    }
  }
}

function getHolidayDatesSet(actorTenant: string, instituteId?: string | null): Set<string> {
  const set = new Set<string>();
  for (const h of store.holidays || []) {
    if (h.tenant_id !== actorTenant) continue;
    if (!h.institute_id || !instituteId || h.institute_id === instituteId) {
      set.add(h.holiday_date);
    }
  }
  return set;
}

/**
 * Calculates total leave days excluding applicable holidays and automatic Sunday Weekly Offs (weekday 0).
 * Monday through Saturday remain working days unless declared as holidays.
 */
export function calculateLeaveDuration(params: {
  tenantId: string;
  instituteId?: string | null;
  fromDate: string;
  toDate: string;
  isHalfDay: boolean;
  nonWorkingWeekdays?: number[]; // 0=Sun is always included as mandatory Weekly Off
}): { totalDays: number; excludedHolidays: string[] } {
  const { tenantId: tId, instituteId, fromDate, toDate, isHalfDay, nonWorkingWeekdays = [] } = params;

  if (!isValidYmd(fromDate) || !isValidYmd(toDate)) {
    throw new LeaveError('Valid from_date and to_date (YYYY-MM-DD) are required.', 400);
  }
  if (fromDate > toDate) {
    throw new LeaveError('from_date cannot be greater than to_date.', 400);
  }

  const holidaySet = getHolidayDatesSet(tId, instituteId);
  const nonWorkingSet = new Set([0, ...nonWorkingWeekdays]);

  if (isHalfDay) {
    if (fromDate !== toDate) {
      throw new LeaveError('Half-day leave must have the same from_date and to_date.', 400);
    }
    const [y, m, d] = fromDate.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (holidaySet.has(fromDate) || nonWorkingSet.has(weekday)) {
      throw new LeaveError('Selected half-day date is a holiday or Sunday Weekly Off.', 400);
    }
    return { totalDays: 0.5, excludedHolidays: [] };
  }

  const [sy, sm, sd] = fromDate.split('-').map(Number);
  const [ey, em, ed] = toDate.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  const dayMs = 86400000;

  let workingDays = 0;
  const excludedHolidays: string[] = [];

  for (let t = startUtc; t <= endUtc; t += dayMs) {
    const dt = new Date(t);
    const ymd = dt.toISOString().slice(0, 10);
    const weekday = dt.getUTCDay();
    if (holidaySet.has(ymd)) {
      excludedHolidays.push(ymd);
      continue;
    }
    if (nonWorkingSet.has(weekday)) {
      continue;
    }
    workingDays += 1;
  }

  if (workingDays <= 0) {
    throw new LeaveError('Leave period contains only holidays or non-working days.', 400);
  }

  return { totalDays: workingDays, excludedHolidays };
}

function datesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

async function dispatchLeaveNotification(params: {
  recipientIds: string[];
  title: string;
  message: string;
  link: string;
}) {
  try {
    const now = new Date().toISOString();
    const uniqueRecipients = Array.from(new Set(params.recipientIds));
    if (uniqueRecipients.length === 0) return;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      if (!Array.isArray(store.notifications)) store.notifications = [];
    for (const userId of uniqueRecipients) {
        const { data: existing } = await db
          .from('notifications')
          .select('id')
          .eq('user_id', userId)
          .eq('title', params.title)
          .eq('action_url', params.link)
          .maybeSingle();
        if (existing) continue;
        await db.from('notifications').insert({
          id: randomUUID(),
          user_id: userId,
          title: params.title,
          message: params.message,
          type: 'info',
          category: 'general',
          is_read: false,
          link: params.link,
          action_url: params.link,
          created_at: now,
        });
      }
      return;
    }

    if (!Array.isArray(store.notifications)) store.notifications = [];
    for (const userId of uniqueRecipients) {
      const exists = (store.notifications || []).some(
        (n) => n.user_id === userId && n.action_url === params.link && n.title === params.title && n.message === params.message
      );
      if (exists) continue;
      const item: NotificationItem = {
        id: randomUUID(),
        user_id: userId,
        title: params.title,
        message: params.message,
        type: 'info',
        category: 'general',
        is_read: false,
        action_url: params.link,
        created_at: now,
      };
      store.notifications.unshift(item);
    }
    store.persist();
  } catch (err) {
    console.warn('[leave-service] Notification dispatch failed:', err);
  }
}

async function getAuthorizedApproverIds(actorTenant: string, instituteId?: string | null): Promise<string[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data } = await db
        .from('profiles')
        .select('id, role, institute_id, is_active')
        .eq('tenant_id', actorTenant)
        .in('role', ['super_admin', 'admin'])
        .eq('is_active', true);
      return (data || [])
        .filter((u: any) => {
          if (u.role === 'super_admin') return true;
          return !u.institute_id || !instituteId || u.institute_id === instituteId;
        })
        .map((u: any) => String(u.id));
    } catch {
      return [];
    }
  }

  return (store.users || [])
    .filter((u) => {
      if (!isUserActive(u)) return false;
      if (tenantId(u) !== actorTenant) return false;
      if (u.role === 'super_admin') return true;
      if (u.role === 'admin') {
        return !u.institute_id || !instituteId || u.institute_id === instituteId;
      }
      return false;
    })
    .map((u) => u.id);
}

export async function applyForLeave(
  actor: UserProfile,
  input: {
    leave_type: LeaveType;
    from_date: string;
    to_date: string;
    is_half_day?: boolean;
    half_day_session?: HalfDaySession | null;
    reason: string;
    non_working_weekdays?: number[];
  }
): Promise<StaffLeaveRequest> {
  assertStaffAccess(actor, 'leaves:apply');
  store.hydrateFromDisk();

  const actorTenant = tenantId(actor);
  const actorInstitute = actor.institute_id ?? null;

  acquireEmployeeApplyLock(actor.id);
  try {

  if (!VALID_LEAVE_TYPES.includes(input.leave_type)) {
    throw new LeaveError('Valid leave_type is required.', 400);
  }
  const reason = (input.reason || '').trim();
  if (!reason) {
    throw new LeaveError('Leave reason is required.', 400);
  }

  const isHalfDay = Boolean(input.is_half_day);
  let halfDaySession: HalfDaySession | null = null;
  if (isHalfDay) {
    if (!input.half_day_session || !VALID_HALF_DAY_SESSIONS.includes(input.half_day_session)) {
      throw new LeaveError('half_day_session (FIRST_HALF or SECOND_HALF) is required for half-day leave.', 400);
    }
    halfDaySession = input.half_day_session;
  }

  const { totalDays } = calculateLeaveDuration({
    tenantId: actorTenant,
    instituteId: actorInstitute,
    fromDate: input.from_date,
    toDate: input.to_date,
    isHalfDay,
    nonWorkingWeekdays: input.non_working_weekdays,
  });

  // Check duplicates and overlapping PENDING or APPROVED applications
  let activeLeaves: StaffLeaveRequest[] = [];
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('staff_leave_requests')
      .select(STAFF_LEAVE_OVERLAP_COLUMNS)
      .eq('tenant_id', actorTenant)
      .eq('employee_id', actor.id)
      .in('status', ['PENDING', 'APPROVED']);
    if (error) throw new LeaveError(error.message, 500);
    activeLeaves = (data || []) as StaffLeaveRequest[];
  } else {
    activeLeaves = (store.staffLeaveRequests || []).filter(
      (l) =>
        l.tenant_id === actorTenant &&
        l.employee_id === actor.id &&
        (l.status === 'PENDING' || l.status === 'APPROVED')
    );
  }

  for (const existing of activeLeaves) {
    if (!datesOverlap(input.from_date, input.to_date, existing.from_date, existing.to_date)) {
      continue;
    }
    if (
      existing.from_date === input.from_date &&
      existing.to_date === input.to_date &&
      existing.is_half_day === isHalfDay &&
      existing.half_day_session === halfDaySession
    ) {
      throw new LeaveError('A duplicate leave application already exists for these dates.', 409);
    }
    if (isHalfDay && existing.is_half_day && existing.half_day_session !== halfDaySession) {
      // Allow complementary half-day sessions (FIRST_HALF + SECOND_HALF) on the same day
      continue;
    }
    throw new LeaveError(
      `Overlapping ${existing.status.toLowerCase()} leave exists (${existing.from_date} to ${existing.to_date}).`,
      409
    );
  }

  const now = new Date().toISOString();
  const record: StaffLeaveRequest = {
    id: randomUUID(),
    tenant_id: actorTenant,
    institute_id: actorInstitute,
    employee_id: actor.id,
    employee_name: actor.full_name,
    employee_role: actor.role,
    leave_type: input.leave_type,
    from_date: input.from_date,
    to_date: input.to_date,
    is_half_day: isHalfDay,
    half_day_session: halfDaySession,
    total_days: totalDays,
    reason,
    status: 'PENDING',
    reviewed_by: null,
    reviewed_by_name: null,
    reviewed_at: null,
    review_remarks: null,
    cancelled_at: null,
    cancellation_reason: null,
    created_at: now,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { error } = await db.from('staff_leave_requests').insert(record);
    if (error) {
      if (error.code === '23505') {
        throw new LeaveError('An overlapping or duplicate leave application already exists.', 409);
      }
      throw new LeaveError(error.message, 500);
    }
  } else {
    if (!Array.isArray(store.staffLeaveRequests)) store.staffLeaveRequests = [];
    store.staffLeaveRequests.unshift(record);
    store.persist();
  }

  const approverIds = (await getAuthorizedApproverIds(actorTenant, actorInstitute)).filter(
    (id) => id !== actor.id
  );
  await dispatchLeaveNotification({
    recipientIds: approverIds,
    title: 'New Leave Application',
    message: `${actor.full_name} has applied for ${record.total_days} day(s) of leave from ${record.from_date} to ${record.to_date}.`,
    link: `/admin/leaves?id=${record.id}`,
  });

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'LEAVE_APPLIED',
    module: 'LeaveManagement',
    record_id: record.id,
    new_value: {
      leave_type: record.leave_type,
      from_date: record.from_date,
      to_date: record.to_date,
      total_days: record.total_days,
      status: record.status,
      tenant_id: record.tenant_id,
      institute_id: record.institute_id,
    },
  });

  return record;
  } finally {
    releaseEmployeeApplyLock(actor.id);
  }
}

export async function listOwnLeaves(
  actor: UserProfile,
  filters: { status?: string; page?: number; pageSize?: number } = {}
) {
  assertStaffAccess(actor, 'leaves:read_own');
  const actorTenant = tenantId(actor);
  const page = Math.max(1, Number(filters.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(filters.pageSize || 25)));
  const start = (page - 1) * pageSize;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('staff_leave_requests')
      .select(STAFF_LEAVE_COLUMNS, { count: 'exact' })
      .eq('tenant_id', actorTenant)
      .eq('employee_id', actor.id)
      .order('created_at', { ascending: false })
      .range(start, start + pageSize - 1);
    if (filters.status && filters.status !== 'ALL') {
      q = q.eq('status', filters.status);
    }
    const { data, count, error } = await q;
    if (error) throw new LeaveError(error.message, 500);
    const totalItems = count ?? 0;
    return {
      leaves: (data || []) as StaffLeaveRequest[],
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
      },
    };
  }

  store.hydrateFromDisk();
  const matched = (store.staffLeaveRequests || [])
    .filter((l) => {
      if (l.tenant_id !== actorTenant || l.employee_id !== actor.id) return false;
      if (filters.status && filters.status !== 'ALL' && l.status !== filters.status) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  return {
    leaves: matched.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      totalItems: matched.length,
      totalPages: Math.max(1, Math.ceil(matched.length / pageSize)),
    },
  };
}

export async function getLeaveById(actor: UserProfile, id: string): Promise<StaffLeaveRequest> {
  assertStaffAccess(actor, 'leaves:read_own');
  const actorTenant = tenantId(actor);

  let leave: StaffLeaveRequest | null = null;
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('staff_leave_requests')
      .select(STAFF_LEAVE_COLUMNS)
      .eq('id', id)
      .eq('tenant_id', actorTenant)
      .maybeSingle();
    if (error) throw new LeaveError(error.message, 500);
    leave = (data as StaffLeaveRequest | null) || null;
  } else {
    store.hydrateFromDisk();
    leave =
      (store.staffLeaveRequests || []).find((l) => l.id === id && l.tenant_id === actorTenant) ||
      null;
  }

  if (!leave) {
    throw new LeaveError('Leave request not found.', 404);
  }

  if (leave.employee_id === actor.id) {
    return leave;
  }

  if (!hasPermission(actor, 'leaves:read_team')) {
    throw new LeaveError('Forbidden: You cannot view another staff member’s leave request.', 403);
  }
  assertApproverScope(actor, leave);
  return leave;
}

export async function listTeamLeaves(
  actor: UserProfile,
  filters: {
    status?: string;
    leave_type?: string;
    employee_id?: string;
    institute_id?: string;
    from_date?: string;
    to_date?: string;
    page?: number;
    pageSize?: number;
  } = {}
) {
  assertStaffAccess(actor, 'leaves:read_team');
  const actorTenant = tenantId(actor);
  const page = Math.max(1, Number(filters.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(filters.pageSize || 25)));
  const start = (page - 1) * pageSize;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('staff_leave_requests')
      .select(STAFF_LEAVE_COLUMNS, { count: 'exact' })
      .eq('tenant_id', actorTenant)
      .order('created_at', { ascending: false })
      .range(start, start + pageSize - 1);

    if (actor.role !== 'super_admin' && actor.institute_id) {
      q = q.or(`institute_id.is.null,institute_id.eq.${actor.institute_id}`);
    }
    if (filters.institute_id && filters.institute_id !== 'ALL') {
      q = q.eq('institute_id', filters.institute_id);
    }
    if (filters.status && filters.status !== 'ALL') q = q.eq('status', filters.status);
    if (filters.leave_type && filters.leave_type !== 'ALL') q = q.eq('leave_type', filters.leave_type);
    if (filters.employee_id) q = q.eq('employee_id', filters.employee_id);
    if (filters.from_date) q = q.gte('to_date', filters.from_date);
    if (filters.to_date) q = q.lte('from_date', filters.to_date);

    const { data, count, error } = await q;
    if (error) throw new LeaveError(error.message, 500);
    const totalItems = count ?? 0;
    return {
      leaves: (data || []) as StaffLeaveRequest[],
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
      },
    };
  }

  store.hydrateFromDisk();
  const matched = (store.staffLeaveRequests || [])
    .filter((l) => {
      if (l.tenant_id !== actorTenant) return false;
      if (actor.role !== 'super_admin' && actor.institute_id) {
        if (l.institute_id && l.institute_id !== actor.institute_id) return false;
      }
      if (filters.institute_id && filters.institute_id !== 'ALL' && l.institute_id !== filters.institute_id) {
        return false;
      }
      if (filters.status && filters.status !== 'ALL' && l.status !== filters.status) return false;
      if (filters.leave_type && filters.leave_type !== 'ALL' && l.leave_type !== filters.leave_type) return false;
      if (filters.employee_id && l.employee_id !== filters.employee_id) return false;
      if (filters.from_date && l.to_date < filters.from_date) return false;
      if (filters.to_date && l.from_date > filters.to_date) return false;
      return true;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  return {
    leaves: matched.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      totalItems: matched.length,
      totalPages: Math.max(1, Math.ceil(matched.length / pageSize)),
    },
  };
}

export async function approveLeave(
  actor: UserProfile,
  id: string,
  remarks?: string | null
): Promise<StaffLeaveRequest> {
  assertStaffAccess(actor, 'leaves:approve');
  store.hydrateFromDisk();

  acquireLeaveLock(id);
  try {
    const actorTenant = tenantId(actor);
    const now = new Date().toISOString();
    let leave: StaffLeaveRequest | null = null;
    let idx = -1;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .select(STAFF_LEAVE_COLUMNS)
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      leave = (data as StaffLeaveRequest | null) || null;
    } else {
      idx = (store.staffLeaveRequests || []).findIndex(
        (l) => l.id === id && l.tenant_id === actorTenant
      );
      leave = idx >= 0 ? store.staffLeaveRequests[idx] : null;
    }

    if (!leave) {
      throw new LeaveError('Leave request not found.', 404);
    }

    assertApproverScope(actor, leave);

    if (leave.employee_id === actor.id) {
      throw new LeaveError('Forbidden: You cannot approve your own leave application.', 403);
    }
    if (leave.status !== 'PENDING') {
      throw new LeaveError(`Conflict: Cannot approve a leave request with status ${leave.status}.`, 409);
    }

    const prevStatus: LeaveStatus = leave.status;
    let updated: StaffLeaveRequest;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .update({
          status: 'APPROVED',
          reviewed_by: actor.id,
          reviewed_by_name: actor.full_name,
          reviewed_at: now,
          review_remarks: remarks?.trim() || null,
          updated_at: now,
        })
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .eq('status', 'PENDING')
        .select(STAFF_LEAVE_COLUMNS)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      if (!data) {
        throw new LeaveError('Conflict: Leave request has already been processed.', 409);
      }
      updated = data as StaffLeaveRequest;
    } else {
      updated = {
        ...leave,
        status: 'APPROVED',
        reviewed_by: actor.id,
        reviewed_by_name: actor.full_name,
        reviewed_at: now,
        review_remarks: remarks?.trim() || null,
        updated_at: now,
      };
      store.staffLeaveRequests[idx] = updated;
      store.persist();
    }

    await dispatchLeaveNotification({
      recipientIds: [updated.employee_id],
      title: 'Leave Approved',
      message: `Your leave application from ${updated.from_date} to ${updated.to_date} has been approved by ${actor.full_name}.`,
      link: `/staff/leaves?id=${updated.id}`,
    });

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'LEAVE_APPROVED',
      module: 'LeaveManagement',
      record_id: updated.id,
      old_value: { status: prevStatus },
      new_value: {
        status: updated.status,
        reviewed_by: actor.id,
        review_remarks: updated.review_remarks,
        tenant_id: updated.tenant_id,
        institute_id: updated.institute_id,
      },
    });

    return updated;
  } finally {
    releaseLeaveLock(id);
  }
}

export async function rejectLeave(
  actor: UserProfile,
  id: string,
  remarks: string
): Promise<StaffLeaveRequest> {
  assertStaffAccess(actor, 'leaves:reject');
  store.hydrateFromDisk();

  const cleanRemarks = (remarks || '').trim();
  if (!cleanRemarks) {
    throw new LeaveError('Rejection remarks are mandatory.', 400);
  }

  acquireLeaveLock(id);
  try {
    const actorTenant = tenantId(actor);
    const now = new Date().toISOString();
    let leave: StaffLeaveRequest | null = null;
    let idx = -1;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .select(STAFF_LEAVE_COLUMNS)
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      leave = (data as StaffLeaveRequest | null) || null;
    } else {
      idx = (store.staffLeaveRequests || []).findIndex(
        (l) => l.id === id && l.tenant_id === actorTenant
      );
      leave = idx >= 0 ? store.staffLeaveRequests[idx] : null;
    }

    if (!leave) {
      throw new LeaveError('Leave request not found.', 404);
    }

    assertApproverScope(actor, leave);

    if (leave.employee_id === actor.id) {
      throw new LeaveError('Forbidden: You cannot reject your own leave application.', 403);
    }
    if (leave.status !== 'PENDING') {
      throw new LeaveError(`Conflict: Cannot reject a leave request with status ${leave.status}.`, 409);
    }

    const prevStatus: LeaveStatus = leave.status;
    let updated: StaffLeaveRequest;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .update({
          status: 'REJECTED',
          reviewed_by: actor.id,
          reviewed_by_name: actor.full_name,
          reviewed_at: now,
          review_remarks: cleanRemarks,
          updated_at: now,
        })
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .eq('status', 'PENDING')
        .select(STAFF_LEAVE_COLUMNS)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      if (!data) {
        throw new LeaveError('Conflict: Leave request has already been processed.', 409);
      }
      updated = data as StaffLeaveRequest;
    } else {
      updated = {
        ...leave,
        status: 'REJECTED',
        reviewed_by: actor.id,
        reviewed_by_name: actor.full_name,
        reviewed_at: now,
        review_remarks: cleanRemarks,
        updated_at: now,
      };
      store.staffLeaveRequests[idx] = updated;
      store.persist();
    }

    await dispatchLeaveNotification({
      recipientIds: [updated.employee_id],
      title: 'Leave Application Rejected',
      message: `Your leave application from ${updated.from_date} to ${updated.to_date} has been rejected.`,
      link: `/staff/leaves?id=${updated.id}`,
    });

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'LEAVE_REJECTED',
      module: 'LeaveManagement',
      record_id: updated.id,
      old_value: { status: prevStatus },
      new_value: {
        status: updated.status,
        reviewed_by: actor.id,
        review_remarks: updated.review_remarks,
        tenant_id: updated.tenant_id,
        institute_id: updated.institute_id,
      },
    });

    return updated;
  } finally {
    releaseLeaveLock(id);
  }
}

export async function cancelOwnLeave(
  actor: UserProfile,
  id: string,
  cancellationReason?: string | null
): Promise<StaffLeaveRequest> {
  assertStaffAccess(actor, 'leaves:cancel_own');
  store.hydrateFromDisk();

  acquireLeaveLock(id);
  try {
    const actorTenant = tenantId(actor);
    const now = new Date().toISOString();
    let leave: StaffLeaveRequest | null = null;
    let idx = -1;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .select(STAFF_LEAVE_COLUMNS)
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      leave = (data as StaffLeaveRequest | null) || null;
    } else {
      idx = (store.staffLeaveRequests || []).findIndex(
        (l) => l.id === id && l.tenant_id === actorTenant
      );
      leave = idx >= 0 ? store.staffLeaveRequests[idx] : null;
    }

    if (!leave) {
      throw new LeaveError('Leave request not found.', 404);
    }

    if (leave.employee_id !== actor.id) {
      throw new LeaveError('Forbidden: You can only cancel your own leave application.', 403);
    }
    if (leave.status !== 'PENDING') {
      throw new LeaveError(`Conflict: Cannot cancel a leave request with status ${leave.status}.`, 409);
    }

    const prevStatus: LeaveStatus = leave.status;
    let updated: StaffLeaveRequest;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('staff_leave_requests')
        .update({
          status: 'CANCELLED',
          cancelled_at: now,
          cancellation_reason: cancellationReason?.trim() || null,
          updated_at: now,
        })
        .eq('id', id)
        .eq('tenant_id', actorTenant)
        .eq('employee_id', actor.id)
        .eq('status', 'PENDING')
        .select(STAFF_LEAVE_COLUMNS)
        .maybeSingle();
      if (error) throw new LeaveError(error.message, 500);
      if (!data) {
        throw new LeaveError('Conflict: Leave request has already been processed.', 409);
      }
      updated = data as StaffLeaveRequest;
    } else {
      updated = {
        ...leave,
        status: 'CANCELLED',
        cancelled_at: now,
        cancellation_reason: cancellationReason?.trim() || null,
        updated_at: now,
      };
      store.staffLeaveRequests[idx] = updated;
      store.persist();
    }

    const approverIds = (await getAuthorizedApproverIds(actorTenant, updated.institute_id)).filter(
      (uid) => uid !== actor.id
    );
    await dispatchLeaveNotification({
      recipientIds: approverIds,
      title: 'Leave Application Cancelled',
      message: `${actor.full_name} has cancelled a pending leave application.`,
      link: `/admin/leaves?id=${updated.id}`,
    });

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name,
      user_role: actor.role,
      action: 'LEAVE_CANCELLED',
      module: 'LeaveManagement',
      record_id: updated.id,
      old_value: { status: prevStatus },
      new_value: {
        status: updated.status,
        cancellation_reason: updated.cancellation_reason,
        tenant_id: updated.tenant_id,
        institute_id: updated.institute_id,
      },
    });

    return updated;
  } finally {
    releaseLeaveLock(id);
  }
}

export async function getLeaveSummary(actor: UserProfile) {
  assertStaffAccess(actor, 'leaves:reports');
  const { leaves } = await listTeamLeaves(actor, { page: 1, pageSize: 10000 });
  const todayYmd = getKolkataTodayYmd();
  const monthPrefix = todayYmd.slice(0, 7);

  let pendingCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let cancelledCount = 0;
  let approvedThisMonth = 0;
  let rejectedThisMonth = 0;
  let totalApprovedDays = 0;
  const onLeaveTodayEmployees = new Set<string>();
  let upcomingApprovedCount = 0;

  for (const l of leaves) {
    if (l.status === 'PENDING') pendingCount += 1;
    else if (l.status === 'APPROVED') {
      approvedCount += 1;
      totalApprovedDays += l.total_days;
      if (l.from_date.startsWith(monthPrefix)) approvedThisMonth += 1;
      if (l.from_date <= todayYmd && l.to_date >= todayYmd) {
        onLeaveTodayEmployees.add(l.employee_id);
      }
      if (l.from_date > todayYmd) upcomingApprovedCount += 1;
    } else if (l.status === 'REJECTED') {
      rejectedCount += 1;
      if ((l.reviewed_at || l.created_at).startsWith(monthPrefix)) rejectedThisMonth += 1;
    } else if (l.status === 'CANCELLED') cancelledCount += 1;
  }

  return {
    totalRequests: leaves.length,
    pendingCount,
    approvedCount,
    rejectedCount,
    cancelledCount,
    approvedThisMonth,
    rejectedThisMonth,
    staffOnLeaveToday: onLeaveTodayEmployees.size,
    upcomingApprovedCount,
    totalApprovedDays,
  };
}

export interface LeaveReportFilters {
  institute_id?: string;
  employee_id?: string;
  role?: string;
  leave_type?: string;
  status?: string;
  from_date?: string;
  to_date?: string;
  month?: number;
  year?: number;
  reviewed_by?: string;
}

export async function getLeaveReports(actor: UserProfile, filters: LeaveReportFilters = {}) {
  assertStaffAccess(actor, 'leaves:reports');
  const actorTenant = tenantId(actor);
  const todayYmd = getKolkataTodayYmd();

  // Fetch all authorized team leaves (excluding confidential reason/remarks from default report rows)
  let allLeaves: StaffLeaveRequest[] = [];
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('staff_leave_requests')
      .select('id, tenant_id, institute_id, employee_id, employee_name, employee_role, leave_type, from_date, to_date, is_half_day, half_day_session, total_days, status, reviewed_by, reviewed_by_name, reviewed_at, cancelled_at, created_at, updated_at')
      .eq('tenant_id', actorTenant)
      .order('from_date', { ascending: false });
    if (actor.role !== 'super_admin' && actor.institute_id) {
      q = q.or(`institute_id.is.null,institute_id.eq.${actor.institute_id}`);
    }
    const { data, error } = await q;
    if (error) throw new LeaveError(error.message, 500);
    allLeaves = (data || []) as StaffLeaveRequest[];
  } else {
    store.hydrateFromDisk();
    allLeaves = (store.staffLeaveRequests || []).filter((l) => {
      if (l.tenant_id !== actorTenant) return false;
      if (actor.role !== 'super_admin' && actor.institute_id) {
        if (l.institute_id && l.institute_id !== actor.institute_id) return false;
      }
      return true;
    });
  }

  const filtered = allLeaves.filter((l) => {
    if (filters.institute_id && filters.institute_id !== 'ALL' && l.institute_id !== filters.institute_id) return false;
    if (filters.employee_id && filters.employee_id !== 'ALL' && l.employee_id !== filters.employee_id) return false;
    if (filters.role && filters.role !== 'ALL' && l.employee_role !== filters.role) return false;
    if (filters.leave_type && filters.leave_type !== 'ALL' && l.leave_type !== filters.leave_type) return false;
    if (filters.status && filters.status !== 'ALL' && l.status !== filters.status) return false;
    if (filters.reviewed_by && filters.reviewed_by !== 'ALL' && l.reviewed_by !== filters.reviewed_by) return false;
    if (filters.from_date && l.to_date < filters.from_date) return false;
    if (filters.to_date && l.from_date > filters.to_date) return false;
    if (filters.year && Number(l.from_date.slice(0, 4)) !== filters.year) return false;
    if (filters.month && Number(l.from_date.slice(5, 7)) !== filters.month) return false;
    return true;
  });

  const employeeMap = new Map<string, { employee_id: string; employee_name: string; employee_role: string; applications: number; approvedDays: number; pendingCount: number }>();
  const instituteMap = new Map<string, { institute_id: string; applications: number; approvedDays: number }>();
  const roleMap = new Map<string, { role: string; applications: number; approvedDays: number }>();
  const monthlyMap = new Map<string, { month: string; applications: number; approvedDays: number }>();
  const yearlyMap = new Map<string, { year: string; applications: number; approvedDays: number }>();
  const typeMap = new Map<string, { leave_type: string; applications: number; approvedDays: number }>();

  let totalTurnaroundHours = 0;
  let decidedCount = 0;
  const onLeaveTodayEmployees = new Set<string>();
  let upcomingApprovedCount = 0;
  let pendingCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let cancelledCount = 0;
  let totalApprovedDays = 0;

  for (const l of filtered) {
    if (l.status === 'PENDING') pendingCount += 1;
    else if (l.status === 'APPROVED') {
      approvedCount += 1;
      totalApprovedDays += l.total_days;
      if (l.from_date <= todayYmd && l.to_date >= todayYmd) onLeaveTodayEmployees.add(l.employee_id);
      if (l.from_date > todayYmd) upcomingApprovedCount += 1;
    } else if (l.status === 'REJECTED') rejectedCount += 1;
    else if (l.status === 'CANCELLED') cancelledCount += 1;

    const appDays = l.status === 'APPROVED' ? l.total_days : 0;

    const emp = employeeMap.get(l.employee_id) || {
      employee_id: l.employee_id,
      employee_name: l.employee_name,
      employee_role: l.employee_role,
      applications: 0,
      approvedDays: 0,
      pendingCount: 0,
    };
    emp.applications += 1;
    emp.approvedDays += appDays;
    if (l.status === 'PENDING') emp.pendingCount += 1;
    employeeMap.set(l.employee_id, emp);

    const instKey = l.institute_id || 'ALL';
    const inst = instituteMap.get(instKey) || { institute_id: instKey, applications: 0, approvedDays: 0 };
    inst.applications += 1;
    inst.approvedDays += appDays;
    instituteMap.set(instKey, inst);

    const rEntry = roleMap.get(l.employee_role) || { role: l.employee_role, applications: 0, approvedDays: 0 };
    rEntry.applications += 1;
    rEntry.approvedDays += appDays;
    roleMap.set(l.employee_role, rEntry);

    // Monthly allocation uses leave from_date YYYY-MM
    const ym = l.from_date.slice(0, 7);
    const mEntry = monthlyMap.get(ym) || { month: ym, applications: 0, approvedDays: 0 };
    mEntry.applications += 1;
    mEntry.approvedDays += appDays;
    monthlyMap.set(ym, mEntry);

    const yr = l.from_date.slice(0, 4);
    const yEntry = yearlyMap.get(yr) || { year: yr, applications: 0, approvedDays: 0 };
    yEntry.applications += 1;
    yEntry.approvedDays += appDays;
    yearlyMap.set(yr, yEntry);

    const tEntry = typeMap.get(l.leave_type) || { leave_type: l.leave_type, applications: 0, approvedDays: 0 };
    tEntry.applications += 1;
    tEntry.approvedDays += appDays;
    typeMap.set(l.leave_type, tEntry);

    if ((l.status === 'APPROVED' || l.status === 'REJECTED') && l.reviewed_at) {
      const hrs = Math.max(0, (Date.parse(l.reviewed_at) - Date.parse(l.created_at)) / 3600000);
      totalTurnaroundHours += hrs;
      decidedCount += 1;
    }
  }

  // Redact confidential reason & review_remarks from report register rows
  const sanitizedRows = filtered.map((l) => {
    const turnaroundHours =
      (l.status === 'APPROVED' || l.status === 'REJECTED') && l.reviewed_at
        ? Number(((Date.parse(l.reviewed_at) - Date.parse(l.created_at)) / 3600000).toFixed(1))
        : null;
    return {
      id: l.id,
      employee_id: l.employee_id,
      employee_name: l.employee_name,
      employee_role: l.employee_role,
      institute_id: l.institute_id || 'All Institutes',
      leave_type: l.leave_type,
      applied_date: l.created_at.slice(0, 10),
      from_date: l.from_date,
      to_date: l.to_date,
      total_days: l.total_days,
      duration_type: l.is_half_day ? 'Half Day' : 'Full Day',
      half_day_session: l.half_day_session || '—',
      status: l.status,
      decision_maker: l.reviewed_by_name || '—',
      decision_date: l.reviewed_at ? l.reviewed_at.slice(0, 10) : '—',
      turnaround_hours: turnaroundHours,
    };
  });

  return {
    summary: {
      totalRequests: filtered.length,
      pendingCount,
      approvedCount,
      rejectedCount,
      cancelledCount,
      totalApprovedDays,
      staffOnLeaveToday: onLeaveTodayEmployees.size,
      upcomingApprovedCount,
      avgTurnaroundHours: decidedCount > 0 ? Number((totalTurnaroundHours / decidedCount).toFixed(1)) : 0,
      monthlyAllocationRule: 'from_date',
    },
    employeeSummary: Array.from(employeeMap.values()).sort((a, b) => b.approvedDays - a.approvedDays),
    instituteSummary: Array.from(instituteMap.values()),
    roleSummary: Array.from(roleMap.values()),
    monthlySummary: Array.from(monthlyMap.values()).sort((a, b) => b.month.localeCompare(a.month)),
    yearlySummary: Array.from(yearlyMap.values()).sort((a, b) => b.year.localeCompare(a.year)),
    leaveTypeSummary: Array.from(typeMap.values()),
    rows: sanitizedRows,
  };
}

export async function getApprovedLeaveCalendar(
  actor: UserProfile,
  filters: {
    from_date?: string;
    to_date?: string;
    institute_id?: string;
    employee_id?: string;
    role?: string;
  } = {}
) {
  assertStaffAccess(actor, 'leaves:read_own');
  const actorTenant = tenantId(actor);
  const isApprover = actor.role === 'super_admin' || actor.role === 'admin';

  let rows: StaffLeaveRequest[] = [];
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('staff_leave_requests')
      .select('id, employee_id, employee_name, employee_role, leave_type, from_date, to_date, is_half_day, half_day_session, total_days, institute_id')
      .eq('tenant_id', actorTenant)
      .eq('status', 'APPROVED')
      .order('from_date', { ascending: true });
    if (!isApprover) {
      q = q.eq('employee_id', actor.id);
    } else {
      if (actor.role !== 'super_admin' && actor.institute_id) {
        q = q.or(`institute_id.is.null,institute_id.eq.${actor.institute_id}`);
      }
      if (filters.employee_id && filters.employee_id !== 'ALL') {
        q = q.eq('employee_id', filters.employee_id);
      }
      if (filters.role && filters.role !== 'ALL') {
        q = q.eq('employee_role', filters.role);
      }
    }
    if (filters.institute_id && filters.institute_id !== 'ALL') {
      q = q.eq('institute_id', filters.institute_id);
    }
    if (filters.from_date) q = q.gte('to_date', filters.from_date);
    if (filters.to_date) q = q.lte('from_date', filters.to_date);
    const { data, error } = await q;
    if (error) throw new LeaveError(error.message, 500);
    rows = (data || []) as StaffLeaveRequest[];
  } else {
    store.hydrateFromDisk();
    rows = (store.staffLeaveRequests || [])
      .filter((l) => {
        if (l.tenant_id !== actorTenant) return false;
        if (l.status !== 'APPROVED') return false;
        if (!isApprover && l.employee_id !== actor.id) return false;
        if (isApprover && actor.role !== 'super_admin' && actor.institute_id) {
          if (l.institute_id && l.institute_id !== actor.institute_id) return false;
        }
        if (isApprover && filters.employee_id && filters.employee_id !== 'ALL' && l.employee_id !== filters.employee_id) {
          return false;
        }
        if (isApprover && filters.role && filters.role !== 'ALL' && l.employee_role !== filters.role) {
          return false;
        }
        if (filters.institute_id && filters.institute_id !== 'ALL' && l.institute_id !== filters.institute_id) {
          return false;
        }
        if (filters.from_date && l.to_date < filters.from_date) return false;
        if (filters.to_date && l.from_date > filters.to_date) return false;
        return true;
      })
      .sort((a, b) => a.from_date.localeCompare(b.from_date));
  }

  return rows.map((l) => ({
    id: l.id,
    employee_id: l.employee_id,
    employee_name: l.employee_name,
    employee_role: l.employee_role,
    leave_type: l.leave_type,
    from_date: l.from_date,
    to_date: l.to_date,
    is_half_day: l.is_half_day,
    half_day_session: l.half_day_session,
    total_days: l.total_days,
    institute_id: l.institute_id,
    is_own: l.employee_id === actor.id,
  }));
}
