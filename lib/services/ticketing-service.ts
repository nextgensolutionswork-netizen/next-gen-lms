import { randomUUID } from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import type {
  DoubtCategory,
  DoubtMessage,
  DoubtPriority,
  DoubtStatus,
  DoubtStatusHistoryEntry,
  StudentDoubt,
  UserProfile,
} from '@/types';

export const CONSULTANT_TICKET_STATUSES: DoubtStatus[] = [
  'Open',
  'In Progress',
  'Waiting for Student',
  'Resolved',
  'Closed',
  'Reopened',
];

export const ALL_VALID_TICKET_STATUSES: DoubtStatus[] = [
  'Open',
  'Assigned',
  'In Progress',
  'Waiting for Student',
  'Resolved',
  'Closed',
  'Reopened',
];

export const TICKET_CATEGORIES: DoubtCategory[] = [
  'Academic Concept',
  'SAP Configuration',
  'Lab / Server Error',
  'Assignment Doubt',
  'General Query',
];

export const TICKET_PRIORITIES: DoubtPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

export interface TicketSummaryCounts {
  total: number;
  open: number;
  in_progress: number;
  waiting_for_student: number;
  resolved: number;
  closed: number;
  urgent: number;
  unread: number;
}

/**
 * Resolves all student IDs authorized for a consultant:
 * includes students from resolveConsultantStudentIds plus any student whose
 * student_dashboard_profiles.consultant_id matches actor.id.
 */
export async function getAuthorizedConsultantStudentIds(actor: UserProfile): Promise<Set<string>> {
  const actorTenant = tenantId(actor);
  if (actor.role !== 'consultant') {
    return resolveConsultantStudentIds(actor);
  }

  const ids = new Set<string>();
  if (isLiveSupabaseEnabled()) {
    try {
      // Single query replaces redundant resolveConsultantStudentIds() + duplicate
      // student_dashboard_profiles lookup: ticketing grants access to ALL students
      // assigned to this consultant within the consultant's tenant regardless of
      // onboarding_cases completion status.
      const db = createAdminClient();
      const { data } = await db
        .from('student_dashboard_profiles')
        .select('student_id')
        .eq('consultant_id', actor.id)
        .eq('tenant_id', actorTenant);
      if (Array.isArray(data)) {
        for (const row of data) {
          if (row?.student_id) ids.add(String(row.student_id));
        }
      }
      return ids;
    } catch (err) {
      console.warn('[ticketing-service] Failed to query student_dashboard_profiles:', err);
      return resolveConsultantStudentIds(actor);
    }
  }

  for (const profile of store.studentDashboardProfiles || []) {
    if (
      profile.consultant_id === actor.id &&
      tenantId(profile) === actorTenant &&
      profile.student_id
    ) {
      ids.add(String(profile.student_id));
    }
  }

  return ids;
}

/**
 * Resolves authoritative tenant IDs for a set of student IDs (local store first,
 * then live Supabase in chunks). Returns a map of `student_id -> tenant_id`.
 */
export async function resolveTicketTenantMap(
  studentIds: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(
    new Set(studentIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
  );
  const map = new Map<string, string>();
  if (uniqueIds.length === 0) return map;

  const missing: string[] = [];
  for (const sid of uniqueIds) {
    const localStudent = (store.students || []).find((s) => s && s.id === sid);
    if (localStudent) {
      map.set(sid, tenantId(localStudent));
    } else {
      missing.push(sid);
    }
  }

  if (missing.length > 0 && isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const CHUNK = 100;
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      const { data, error } = await db
        .from('students')
        .select('id, tenant_id')
        .in('id', chunk);
      if (error) {
        throw new Error('Failed to verify ticket tenant ownership.');
      }
      for (const row of data || []) {
        if (row?.id) {
          map.set(String(row.id), tenantId({ tenant_id: row.tenant_id || undefined }));
        }
      }
    }
  }

  return map;
}

export function canActorAccessTicket(
  actor: UserProfile,
  ticket: Pick<StudentDoubt, 'student_id' | 'assigned_to_id'> & { tenant_id?: string },
  authorizedStudentIds: Set<string>,
  ticketTenant?: string | null
): boolean {
  if (!actor || actor.is_active === false) {
    return false;
  }

  const actorTenant = tenantId(actor);

  // Resolve tenant from explicit argument, ticket record, or local store student record
  let resolvedTenant: string | null | undefined = ticketTenant;
  if (resolvedTenant === undefined) {
    if (ticket.tenant_id) {
      resolvedTenant = tenantId({ tenant_id: ticket.tenant_id });
    } else if (ticket.student_id) {
      const localStudent = (store.students || []).find((s) => s && s.id === ticket.student_id);
      if (localStudent) {
        resolvedTenant = tenantId(localStudent);
      }
    }
  }

  // Fail closed when tenant is explicitly unresolved (null) or belongs to another tenant
  if (resolvedTenant === null || (resolvedTenant !== undefined && resolvedTenant !== actorTenant)) {
    return false;
  }

  if (actor.role === 'super_admin' || actor.role === 'admin') {
    return true;
  }
  if (actor.role === 'consultant') {
    if (ticket.assigned_to_id && ticket.assigned_to_id === actor.id) {
      return true;
    }
    return Boolean(ticket.student_id && authorizedStudentIds.has(ticket.student_id));
  }
  return false;
}

export function extractModuleLabel(ticket: Pick<StudentDoubt, 'module_name' | 'sap_tcode'>): string {
  if (ticket.module_name && ticket.module_name.trim()) {
    return ticket.module_name.trim();
  }
  const raw = (ticket.sap_tcode || '').trim();
  if (!raw) return 'General';
  const parenIdx = raw.indexOf('(');
  if (parenIdx > 0) {
    return raw.slice(0, parenIdx).trim();
  }
  return raw;
}

export function isTicketUnreadForConsultant(ticket: StudentDoubt): boolean {
  if (ticket.status === 'Closed' || ticket.status === 'Resolved') {
    return false;
  }
  const readAt = ticket.consultant_read_at ? new Date(ticket.consultant_read_at).getTime() : 0;
  const updatedAt = ticket.updated_at ? new Date(ticket.updated_at).getTime() : 0;

  if (!readAt) {
    return true;
  }

  const messages = Array.isArray(ticket.messages) ? ticket.messages : [];
  const lastMsg = messages[messages.length - 1];
  if (lastMsg && lastMsg.sender_role === 'student') {
    const msgTime = new Date(lastMsg.created_at).getTime();
    if (msgTime > readAt) return true;
  }

  return (ticket.status === 'Open' || ticket.status === 'Reopened') && updatedAt > readAt;
}

export function normalizeTicketRecord(raw: any): StudentDoubt {
  const messages: DoubtMessage[] = Array.isArray(raw?.messages)
    ? [...raw.messages].sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      )
    : [];

  const statusHistory: DoubtStatusHistoryEntry[] = Array.isArray(raw?.status_history)
    ? [...raw.status_history].sort(
        (a, b) => new Date(a.changed_at).getTime() - new Date(b.changed_at).getTime()
      )
    : [];

  const normalized: StudentDoubt = {
    ...raw,
    course_id: raw?.course_id || '',
    course_name: raw?.course_name || 'SAP Professional Program',
    module_name: raw?.module_name || extractModuleLabel(raw),
    messages,
    status_history: statusHistory,
  };
  normalized.unread_for_consultant = isTicketUnreadForConsultant(normalized);
  return normalized;
}

export function computeTicketSummary(tickets: StudentDoubt[]): TicketSummaryCounts {
  let open = 0;
  let in_progress = 0;
  let waiting_for_student = 0;
  let resolved = 0;
  let closed = 0;
  let urgent = 0;
  let unread = 0;

  for (const t of tickets) {
    if (t.status === 'Open' || t.status === 'Assigned' || t.status === 'Reopened') {
      open += 1;
    } else if (t.status === 'In Progress') {
      in_progress += 1;
    } else if (t.status === 'Waiting for Student') {
      waiting_for_student += 1;
    } else if (t.status === 'Resolved') {
      resolved += 1;
    } else if (t.status === 'Closed') {
      closed += 1;
    }

    if (t.priority === 'Urgent') {
      urgent += 1;
    }
    if (isTicketUnreadForConsultant(t)) {
      unread += 1;
    }
  }

  return {
    total: tickets.length,
    open,
    in_progress,
    waiting_for_student,
    resolved,
    closed,
    urgent,
    unread,
  };
}

export async function createInAppNotification(params: {
  userId?: string | null;
  title: string;
  message: string;
  type?: 'Info' | 'Warning' | 'Success' | 'Urgent';
  link?: string;
}): Promise<void> {
  if (!params.userId) return;
  const now = new Date().toISOString();
  const id = randomUUID();

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { error } = await db.from('notifications').insert({
        id,
        user_id: params.userId,
        title: params.title,
        message: params.message,
        type: params.type || 'Info',
        is_read: false,
        link: params.link || null,
        action_url: params.link || null,
        category: 'Ticketing',
        created_at: now,
      });
      if (error) {
        console.warn('[ticketing-service] Failed to insert notification:', error.message);
      }
      return;
    } catch (err) {
      console.warn('[ticketing-service] Notification insert exception:', err);
      return;
    }
  }

  const localType =
    params.type === 'Success'
      ? 'success'
      : params.type === 'Warning' || params.type === 'Urgent'
      ? 'warning'
      : 'info';

  store.notifications.unshift({
    id,
    user_id: params.userId,
    title: params.title,
    message: params.message,
    type: localType,
    category: 'support',
    is_read: false,
    action_url: params.link,
    created_at: now,
  });
  store.persist();
}
