import { randomUUID } from 'crypto';
import { store } from '@/lib/services/data-store';
import { tenantId } from '@/lib/auth/tenant';
import { hasPermission } from '@/lib/auth/rbac';
import { isValidYmd } from '@/lib/utils/kolkata-date';
import { resolveActiveInstitute } from '@/lib/services/institute-service';
import { recordAuditLog } from '@/lib/services/audit-service';
import type { HolidayCategory, HolidayRecord, NotificationItem, UserProfile } from '@/types';

export class HolidayError extends Error {
  public statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'HolidayError';
    this.statusCode = statusCode;
  }
}

export interface HolidayListFilters {
  year?: number;
  month?: number;
  institute_id?: string;
  include_weekly_offs?: boolean;
}

export function isSundayYmd(ymd: string): boolean {
  if (!isValidYmd(ymd)) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

/**
 * Generates recurring Sunday Weekly Off entries dynamically for the requested year/month
 * without storing individual Sunday rows in the database.
 */
export function generateSundayWeeklyOffs(params: {
  tenantId: string;
  year: number;
  month?: number;
  existingHolidayDates?: Set<string>;
}): HolidayRecord[] {
  const { tenantId: tId, year, month, existingHolidayDates = new Set() } = params;
  if (!Number.isFinite(year) || year < 1970 || year > 2100) return [];

  const startMonth = month && month >= 1 && month <= 12 ? month : 1;
  const endMonth = month && month >= 1 && month <= 12 ? month : 12;
  const out: HolidayRecord[] = [];
  const now = new Date().toISOString();

  for (let m = startMonth; m <= endMonth; m++) {
    const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(Date.UTC(year, m - 1, d));
      if (dt.getUTCDay() !== 0) continue;
      const ymd = dt.toISOString().slice(0, 10);
      if (existingHolidayDates.has(ymd)) continue;
      out.push({
        id: `weekly-off-${ymd}`,
        tenant_id: tId,
        institute_id: null,
        institute_name: 'All Institutes',
        name: 'Weekly Off',
        holiday_date: ymd,
        category: 'WEEKLY_OFF',
        description: 'Recurring Sunday Weekly Off',
        created_by: 'system',
        created_by_name: 'System',
        created_at: now,
        updated_at: now,
      });
    }
  }
  return out;
}

export interface HolidayInput {
  name: string;
  holiday_date: string;
  category?: HolidayCategory;
  description?: string | null;
  institute_id?: string | null;
}

export interface HolidayLeaveImpact {
  affectedPendingCount: number;
  affectedApprovedCount: number;
  warning: string | null;
}

export function checkHolidayLeaveImpact(
  actorTenant: string,
  holidayDate: string,
  instituteId?: string | null
): HolidayLeaveImpact {
  const overlapping = (store.staffLeaveRequests || []).filter((l) => {
    if (l.tenant_id !== actorTenant) return false;
    if (l.status !== 'PENDING' && l.status !== 'APPROVED') return false;
    if (instituteId && l.institute_id && l.institute_id !== instituteId) return false;
    return l.from_date <= holidayDate && holidayDate <= l.to_date;
  });
  const affectedPendingCount = overlapping.filter((l) => l.status === 'PENDING').length;
  const affectedApprovedCount = overlapping.filter((l) => l.status === 'APPROVED').length;
  const total = affectedPendingCount + affectedApprovedCount;
  return {
    affectedPendingCount,
    affectedApprovedCount,
    warning:
      total > 0
        ? `${affectedApprovedCount} approved and ${affectedPendingCount} pending leave application(s) overlap ${holidayDate}. Historical approved leave records will not be silently modified.`
        : null,
  };
}

function dispatchHolidayNotification(params: {
  actorTenant: string;
  instituteId?: string | null;
  title: string;
  message: string;
  link: string;
}) {
  try {
    const now = new Date().toISOString();
    const recipients = (store.users || []).filter((u) => {
      if (u.is_active === false || u.role === 'student') return false;
      if ((u.tenant_id || 'default') !== params.actorTenant) return false;
      if (params.instituteId && u.institute_id && u.institute_id !== params.instituteId) return false;
      return true;
    });
    if (!Array.isArray(store.notifications)) store.notifications = [];
    for (const u of recipients) {
      const exists = (store.notifications || []).some(
        (n) => n.user_id === u.id && n.title === params.title && n.message === params.message
      );
      if (exists) continue;
      const item: NotificationItem = {
        id: randomUUID(),
        user_id: u.id,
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
    console.warn('[holiday-service] Notification dispatch failed:', err);
  }
}

function ensureHolidaysCollection(): HolidayRecord[] {
  if (!Array.isArray(store.holidays)) {
    store.holidays = [];
  }
  return store.holidays;
}

function assertReadAccess(actor: UserProfile) {
  if (!actor || actor.role === 'student' || !hasPermission(actor, 'holidays:read')) {
    throw new HolidayError('Forbidden: You do not have permission to view the Holiday Calendar.', 403);
  }
}

function assertSuperAdminWriteAccess(actor: UserProfile) {
  if (!actor || actor.role !== 'super_admin' || !hasPermission(actor, 'holidays:write')) {
    throw new HolidayError('Forbidden: Only Super Admin can manage Holiday Calendar records.', 403);
  }
}

export async function listHolidays(
  actor: UserProfile,
  filters: HolidayListFilters = {}
): Promise<HolidayRecord[]> {
  assertReadAccess(actor);
  store.hydrateFromDisk();
  const holidaysList = ensureHolidaysCollection();
  const actorTenant = tenantId(actor);

  const items = holidaysList.filter((h) => {
    if (h.tenant_id !== actorTenant) return false;

    // Institute scoping for non-Super Admin users bound to a specific institute
    if (actor.role !== 'super_admin' && actor.institute_id) {
      if (h.institute_id && h.institute_id !== actor.institute_id) return false;
    }

    if (filters.institute_id && filters.institute_id !== 'ALL') {
      if (h.institute_id && h.institute_id !== filters.institute_id) return false;
    }

    if (filters.year) {
      const y = Number(h.holiday_date.slice(0, 4));
      if (y !== filters.year) return false;
    }
    if (filters.month) {
      const m = Number(h.holiday_date.slice(5, 7));
      if (m !== filters.month) return false;
    }
    return true;
  });

  if (filters.include_weekly_offs !== false && filters.year) {
    const existingDates = new Set(items.map((h) => h.holiday_date));
    const sundays = generateSundayWeeklyOffs({
      tenantId: actorTenant,
      year: filters.year,
      month: filters.month,
      existingHolidayDates: existingDates,
    });
    return [...items, ...sundays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
  }

  return [...items].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
}

export async function createHoliday(
  actor: UserProfile,
  input: HolidayInput
): Promise<HolidayRecord> {
  assertSuperAdminWriteAccess(actor);
  store.hydrateFromDisk();
  const holidaysList = ensureHolidaysCollection();
  const actorTenant = tenantId(actor);

  const name = (input.name || '').trim();
  if (!name) {
    throw new HolidayError('Holiday name is required.', 400);
  }
  const holidayDate = (input.holiday_date || '').trim();
  if (!isValidYmd(holidayDate)) {
    throw new HolidayError('Valid holiday date (YYYY-MM-DD) is required.', 400);
  }

  let instituteId: string | null = null;
  let instituteName: string | null = 'All Institutes';
  if (input.institute_id && input.institute_id !== 'ALL') {
    try {
      const resolved = resolveActiveInstitute({ institute_id: input.institute_id });
      instituteId = resolved.institute_id;
      instituteName = resolved.institute_name;
    } catch (err: any) {
      throw new HolidayError(err?.message || 'Invalid institute selected.', 400);
    }
  }

  const duplicate = (store.holidays || []).find(
    (h) =>
      h.tenant_id === actorTenant &&
      (h.institute_id || null) === instituteId &&
      h.holiday_date === holidayDate &&
      h.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    throw new HolidayError(
      `A holiday named "${name}" already exists on ${holidayDate} for ${instituteName}.`,
      409
    );
  }

  const now = new Date().toISOString();
  const category: HolidayCategory =
    input.category === 'FESTIVAL' || input.category === 'WEEKLY_OFF' ? input.category : 'COMPANY';
  const record: HolidayRecord = {
    id: randomUUID(),
    tenant_id: actorTenant,
    institute_id: instituteId,
    institute_name: instituteName,
    name,
    holiday_date: holidayDate,
    category,
    description: input.description?.trim() || null,
    created_by: actor.id,
    created_by_name: actor.full_name,
    created_at: now,
    updated_at: now,
  };

  holidaysList.push(record);
  if (!store.persistSync()) {
    const rollbackIdx = holidaysList.findIndex((h) => h.id === record.id);
    if (rollbackIdx >= 0) holidaysList.splice(rollbackIdx, 1);
    throw new HolidayError('Failed to persist holiday record to storage.', 500);
  }

  dispatchHolidayNotification({
    actorTenant,
    instituteId,
    title: 'New Holiday Announced',
    message: `${record.name} has been added to the Holiday Calendar for ${record.holiday_date}.`,
    link: `/holidays?date=${record.holiday_date}`,
  });

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'HOLIDAY_CREATED',
    module: 'Settings',
    record_id: record.id,
    new_value: record,
  });

  return record;
}

export async function updateHoliday(
  actor: UserProfile,
  id: string,
  updates: Partial<HolidayInput>
): Promise<HolidayRecord> {
  assertSuperAdminWriteAccess(actor);
  if (id.startsWith('weekly-off-')) {
    throw new HolidayError('Automatic Sunday Weekly Off cannot be edited.', 400);
  }
  store.hydrateFromDisk();
  const holidaysList = ensureHolidaysCollection();
  const actorTenant = tenantId(actor);

  const idx = holidaysList.findIndex(
    (h) => h.id === id && h.tenant_id === actorTenant
  );
  if (idx < 0) {
    throw new HolidayError('Holiday record not found.', 404);
  }

  const existing = store.holidays[idx];
  const previous = { ...existing };

  const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
  if (!nextName) {
    throw new HolidayError('Holiday name is required.', 400);
  }

  const nextDate =
    updates.holiday_date !== undefined ? updates.holiday_date.trim() : existing.holiday_date;
  if (!isValidYmd(nextDate)) {
    throw new HolidayError('Valid holiday date (YYYY-MM-DD) is required.', 400);
  }

  let nextInstId = existing.institute_id ?? null;
  let nextInstName = existing.institute_name ?? 'All Institutes';
  if (updates.institute_id !== undefined) {
    if (!updates.institute_id || updates.institute_id === 'ALL') {
      nextInstId = null;
      nextInstName = 'All Institutes';
    } else {
      try {
        const resolved = resolveActiveInstitute({ institute_id: updates.institute_id });
        nextInstId = resolved.institute_id;
        nextInstName = resolved.institute_name;
      } catch (err: any) {
        throw new HolidayError(err?.message || 'Invalid institute selected.', 400);
      }
    }
  }

  const duplicate = (store.holidays || []).find(
    (h) =>
      h.id !== id &&
      h.tenant_id === actorTenant &&
      (h.institute_id || null) === nextInstId &&
      h.holiday_date === nextDate &&
      h.name.trim().toLowerCase() === nextName.toLowerCase()
  );
  if (duplicate) {
    throw new HolidayError(
      `A holiday named "${nextName}" already exists on ${nextDate} for ${nextInstName}.`,
      409
    );
  }

  const updated: HolidayRecord = {
    ...existing,
    name: nextName,
    holiday_date: nextDate,
    category:
      updates.category === 'COMPANY' ||
      updates.category === 'FESTIVAL' ||
      updates.category === 'WEEKLY_OFF'
        ? updates.category
        : existing.category || 'COMPANY',
    description:
      updates.description !== undefined
        ? updates.description?.trim() || null
        : existing.description,
    institute_id: nextInstId,
    institute_name: nextInstName,
    updated_at: new Date().toISOString(),
  };

  store.holidays[idx] = updated;
  if (!store.persistSync()) {
    store.holidays[idx] = previous;
    throw new HolidayError('Failed to persist updated holiday record to storage.', 500);
  }

  dispatchHolidayNotification({
    actorTenant,
    instituteId: updated.institute_id,
    title: 'Holiday Calendar Updated',
    message: `Details for ${updated.name} have been updated.`,
    link: `/holidays?date=${updated.holiday_date}`,
  });

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'HOLIDAY_UPDATED',
    module: 'Settings',
    record_id: updated.id,
    old_value: previous,
    new_value: updated,
  });

  return updated;
}

export async function deleteHoliday(
  actor: UserProfile,
  id: string
): Promise<HolidayRecord> {
  assertSuperAdminWriteAccess(actor);
  if (id.startsWith('weekly-off-')) {
    throw new HolidayError('Automatic Sunday Weekly Off cannot be deleted.', 400);
  }
  store.hydrateFromDisk();
  const holidaysList = ensureHolidaysCollection();
  const actorTenant = tenantId(actor);

  const idx = holidaysList.findIndex(
    (h) => h.id === id && h.tenant_id === actorTenant
  );
  if (idx < 0) {
    throw new HolidayError('Holiday record not found.', 404);
  }

  const [removed] = store.holidays.splice(idx, 1);
  if (!store.persistSync()) {
    store.holidays.splice(idx, 0, removed);
    throw new HolidayError('Failed to persist holiday deletion to storage.', 500);
  }

  dispatchHolidayNotification({
    actorTenant,
    instituteId: removed.institute_id,
    title: 'Holiday Calendar Updated',
    message: `${removed.name} has been removed from the Holiday Calendar.`,
    link: '/holidays',
  });

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'HOLIDAY_DELETED',
    module: 'Settings',
    record_id: removed.id,
    old_value: removed,
  });

  return removed;
}
