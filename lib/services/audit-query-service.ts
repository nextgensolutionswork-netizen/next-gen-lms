import { store } from '@/lib/services/data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { getLeads } from '@/lib/services/crm-service';
import { tenantId } from '@/lib/auth/tenant';
import { UserProfile } from '@/types';
import { normalizeAuditLogRow } from './audit-normalizer';

export interface AuditQueryFilters {
  page?: number;
  pageSize?: number;
  sort?: 'newest' | 'oldest';
  module?: string;
  action?: string;
  user?: string;
  role?: string;
  instituteId?: string;
  recordId?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  includeFacets?: boolean;
  includeUnified?: boolean;
}

export interface AuditFacets {
  modules: string[];
  actions: string[];
  roles: string[];
  institutes: { id: string; name: string }[];
  users: string[];
}

export interface AuditQueryResult {
  logs: ReturnType<typeof normalizeAuditLogRow>[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  facets?: AuditFacets;
  source: 'supabase' | 'local_test_store';
}

function getServiceRoleClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || serviceKey.includes('mock') || serviceKey.includes('placeholder')) {
    throw new Error('Supabase service role key is not configured for authoritative audit trail queries.');
  }
  return createAdminClient();
}

function toIstRangeIso(dateStr: string, bound: 'start' | 'end'): string | null {
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const suffix = bound === 'start' ? 'T00:00:00.000+05:30' : 'T23:59:59.999+05:30';
  const parsed = new Date(`${trimmed}${suffix}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function sanitizePostgrestFilterTerm(term: string): string {
  return term
    .replace(/[,()*%\\;'":|&!=<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function applySupabaseAuditFilters(query: any, filters: AuditQueryFilters, authUser: UserProfile) {
  let q = query;

  // Tenant isolation for non-super-admin
  const actorTenant = tenantId(authUser);
  if (authUser.role !== 'super_admin' && actorTenant && actorTenant !== 'default') {
    q = q.eq('payload->>tenant_id', actorTenant);
  }

  if (filters.module && filters.module !== 'All') {
    q = q.ilike('module', filters.module.trim());
  }

  if (filters.action && filters.action !== 'All') {
    q = q.eq('action', filters.action.trim());
  }

  if (filters.instituteId && filters.instituteId !== 'All') {
    q = q.eq('payload->>institute_id', filters.instituteId.trim());
  }

  if (filters.recordId && filters.recordId.trim()) {
    q = q.ilike('record_id', `%${sanitizePostgrestFilterTerm(filters.recordId)}%`);
  }

  if (filters.user && filters.user !== 'All') {
    const safeUser = sanitizePostgrestFilterTerm(filters.user);
    if (safeUser) {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(safeUser)) {
        q = q.eq('user_id', safeUser);
      } else {
        q = q.or(`user_email.ilike.%${safeUser}%,payload->>user_name.ilike.%${safeUser}%`);
      }
    }
  }

  if (filters.role && filters.role !== 'All') {
    const safeRole = sanitizePostgrestFilterTerm(filters.role);
    if (safeRole) {
      q = q.or(
        `payload->>user_role.eq.${safeRole},payload->>updated_by_role.eq.${safeRole},payload->>recorded_by_role.eq.${safeRole}`
      );
    }
  }

  if (filters.startDate) {
    const startIso = toIstRangeIso(filters.startDate, 'start');
    if (startIso) q = q.gte('created_at', startIso);
  }

  if (filters.endDate) {
    const endIso = toIstRangeIso(filters.endDate, 'end');
    if (endIso) q = q.lte('created_at', endIso);
  }

  if (filters.search && filters.search.trim()) {
    const term = sanitizePostgrestFilterTerm(filters.search);
    if (term) {
      q = q.or(
        [
          `action.ilike.%${term}%`,
          `module.ilike.%${term}%`,
          `record_id.ilike.%${term}%`,
          `user_email.ilike.%${term}%`,
          `payload->>user_name.ilike.%${term}%`,
          `payload->>student_name.ilike.%${term}%`,
          `payload->>student_unique_id.ilike.%${term}%`,
        ].join(',')
      );
    }
  }

  return q;
}

async function fetchAuditFacets(supabase: any): Promise<AuditFacets> {
  // Fetch lightweight projection of recent rows (up to 1000) for distinct filter facets
  const { data } = await supabase
    .from('audit_logs')
    .select('module, action, user_email, payload')
    .order('created_at', { ascending: false })
    .limit(1000);

  const modules = new Set<string>();
  const actions = new Set<string>();
  const roles = new Set<string>();
  const users = new Set<string>();
  const institutesMap = new Map<string, string>();

  for (const row of data || []) {
    if (row.module) modules.add(String(row.module));
    if (row.action) actions.add(String(row.action));
    const p = row.payload && typeof row.payload === 'object' ? row.payload : null;
    const r = p?.user_role || p?.updated_by_role || p?.recorded_by_role;
    if (r) roles.add(String(r));
    const uName =
      p?.user_name ||
      p?.actor_name ||
      p?.updated_by_name ||
      p?.recorded_by_name ||
      row.user_email;
    if (uName) users.add(String(uName));
    if (p?.institute_id) {
      institutesMap.set(String(p.institute_id), String(p.institute_name || p.institute_id));
    }
  }

  return {
    modules: Array.from(modules).sort((a, b) => a.localeCompare(b)),
    actions: Array.from(actions).sort((a, b) => a.localeCompare(b)),
    roles: Array.from(roles).sort((a, b) => a.localeCompare(b)),
    institutes: Array.from(institutesMap.entries()).map(([id, name]) => ({ id, name })),
    users: Array.from(users).sort((a, b) => a.localeCompare(b)),
  };
}

async function fetchUnifiedSpecializedEvents(
  supabase: any,
  recordId?: string
): Promise<ReturnType<typeof normalizeAuditLogRow>[]> {
  const results: ReturnType<typeof normalizeAuditLogRow>[] = [];
  const tables: Array<{
    table: string;
    select: string;
    map: (r: any) => any;
  }> = [
    {
      table: 'payment_workflow_events',
      select: 'id, payment_id, event_type, actor_id, actor_name, actor_role, previous_state, new_state, reason, remarks, created_at',
      map: (r) => ({
        id: `pwe-${r.id}`,
        user_id: r.actor_id,
        user_email: r.actor_name,
        user_name: r.actor_name,
        user_role: r.actor_role,
        module: 'Payment Approvals',
        action: r.event_type,
        record_id: r.payment_id,
        old_value: r.previous_state,
        new_value: { ...(r.new_state || {}), reason: r.reason, remarks: r.remarks },
        created_at: r.created_at,
        source: 'payment_workflow_events',
      }),
    },
    {
      table: 'batch_transfer_audits',
      select: '*',
      map: (r) => ({
        id: `bta-${r.id}`,
        user_id: r.transferred_by || r.actor_id,
        user_name: r.transferred_by_name || 'Staff',
        user_role: 'admin',
        module: 'BATCHES',
        action: 'BATCH_TRANSFER',
        record_id: r.student_id || r.id,
        old_value: r.from_batch_id ? { batch_id: r.from_batch_id } : null,
        new_value: { batch_id: r.to_batch_id, reason: r.reason },
        created_at: r.created_at,
        source: 'batch_transfer_audits',
      }),
    },
    {
      table: 'onboarding_audit_logs',
      select: '*',
      map: (r) => ({
        id: `oal-${r.id}`,
        user_id: r.actor_id || r.user_id,
        user_name: r.actor_name || 'Onboarding Team',
        user_role: r.actor_role || 'onboarding_team',
        module: 'ONBOARDING',
        action: r.action || 'ONBOARDING_EVENT',
        record_id: r.student_id || r.record_id || r.id,
        old_value: r.old_value ?? null,
        new_value: r.new_value ?? r.details ?? null,
        created_at: r.created_at,
        source: 'onboarding_audit_logs',
      }),
    },
  ];

  for (const spec of tables) {
    try {
      let q = supabase.from(spec.table).select(spec.select).order('created_at', { ascending: false }).limit(50);
      if (recordId && spec.table === 'payment_workflow_events') {
        q = q.eq('payment_id', recordId);
      }
      const { data, error } = await q;
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          results.push(normalizeAuditLogRow(spec.map(row)));
        }
      }
    } catch {
      // Specialized table may not exist in all environments yet; ignore safely.
    }
  }
  return results;
}

/**
 * Authoritative Audit Trail query:
 * - In production / live Supabase: strictly queries PostgreSQL `public.audit_logs` via service role
 *   after RBAC verification. Never falls back to hardcoded demo data.
 * - In Vitest / offline test mode: queries `store.auditLogs` with identical filter/pagination semantics.
 */
export async function queryAuditLogs(
  filters: AuditQueryFilters,
  authUser: UserProfile
): Promise<AuditQueryResult> {
  const pageSize = Math.min(100, Math.max(1, Number(filters.pageSize) || 25));
  const requestedPage = Math.max(1, Number(filters.page) || 1);
  const ascending = filters.sort === 'oldest';

  if (isLiveSupabaseEnabled() || isProductionEnvironment()) {
    const supabase = getServiceRoleClient();

    let countAndDataQuery = supabase
      .from('audit_logs')
      .select('id, user_id, user_email, module, action, record_id, payload, ip_address, created_at', {
        count: 'exact',
      });

    countAndDataQuery = applySupabaseAuditFilters(countAndDataQuery, filters, authUser);
    countAndDataQuery = countAndDataQuery.order('created_at', { ascending });

    const offset = (requestedPage - 1) * pageSize;
    const { data, error, count } = await countAndDataQuery.range(offset, offset + pageSize - 1);

    if (error) {
      const rawMessage = String(error.message || 'Database error');
      const isHtmlUpstream = /<!doctype html|<html/i.test(rawMessage);
      throw new Error(
        isHtmlUpstream
          ? 'Audit search query was rejected by upstream security filtering. Please refine your search terms.'
          : `Authoritative audit query failed: ${rawMessage}`
      );
    }

    let normalized = (data || []).map(normalizeAuditLogRow);
    const total = typeof count === 'number' ? count : normalized.length;

    if (filters.includeUnified && filters.recordId) {
      const specialized = await fetchUnifiedSpecializedEvents(supabase, filters.recordId);
      const seenKeys = new Set(
        normalized.map((l) => `${l.record_id}::${l.action}::${new Date(l.created_at).toISOString().slice(0, 16)}`)
      );
      for (const item of specialized) {
        const key = `${item.record_id}::${item.action}::${new Date(item.created_at).toISOString().slice(0, 16)}`;
        if (!seenKeys.has(key)) {
          normalized.push(item);
          seenKeys.add(key);
        }
      }
      normalized.sort((a, b) =>
        ascending
          ? new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          : new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
    }

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const facets = filters.includeFacets ? await fetchAuditFacets(supabase) : undefined;

    return {
      logs: normalized,
      total,
      page: Math.min(requestedPage, totalPages),
      pageSize,
      totalPages,
      facets,
      source: 'supabase',
    };
  }

  // Offline / Vitest local store mode ONLY
  store.hydrateFromDisk();
  const allowedLeadIds = new Set((await getLeads({}, authUser)).map((l) => l.id));
  const actorTenant = tenantId(authUser);

  let allLogs = (store.auditLogs || [])
    .filter((l) => l.module?.toUpperCase() !== 'CRM' || allowedLeadIds.has(l.record_id))
    .filter((l) => authUser.role === 'super_admin' || !actorTenant || actorTenant === 'default' || tenantId(l) === actorTenant)
    .map(normalizeAuditLogRow);

  // Apply filters
  if (filters.module && filters.module !== 'All') {
    const modUpper = filters.module.trim().toUpperCase();
    allLogs = allLogs.filter((l) => l.module?.toUpperCase() === modUpper);
  }
  if (filters.action && filters.action !== 'All') {
    const act = filters.action.trim();
    allLogs = allLogs.filter((l) => l.action === act);
  }
  if (filters.role && filters.role !== 'All') {
    const r = filters.role.trim().toLowerCase();
    allLogs = allLogs.filter((l) => l.user_role?.toLowerCase() === r);
  }
  if (filters.instituteId && filters.instituteId !== 'All') {
    allLogs = allLogs.filter((l) => l.institute_id === filters.instituteId);
  }
  if (filters.user && filters.user !== 'All') {
    const uq = filters.user.trim().toLowerCase();
    allLogs = allLogs.filter(
      (l) =>
        l.user_id?.toLowerCase() === uq ||
        l.user_name?.toLowerCase().includes(uq) ||
        (l.user_email || '').toLowerCase().includes(uq)
    );
  }
  if (filters.recordId && filters.recordId.trim()) {
    const rq = filters.recordId.trim().toLowerCase();
    allLogs = allLogs.filter((l) => l.record_id?.toLowerCase().includes(rq));
  }
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    allLogs = allLogs.filter(
      (l) =>
        l.action?.toLowerCase().includes(q) ||
        l.module?.toLowerCase().includes(q) ||
        l.record_id?.toLowerCase().includes(q) ||
        l.user_name?.toLowerCase().includes(q) ||
        (l.user_email || '').toLowerCase().includes(q) ||
        JSON.stringify(l.new_value ?? '').toLowerCase().includes(q)
    );
  }
  if (filters.startDate) {
    const startIso = toIstRangeIso(filters.startDate, 'start');
    if (startIso) {
      const startMs = new Date(startIso).getTime();
      allLogs = allLogs.filter((l) => new Date(l.created_at).getTime() >= startMs);
    }
  }
  if (filters.endDate) {
    const endIso = toIstRangeIso(filters.endDate, 'end');
    if (endIso) {
      const endMs = new Date(endIso).getTime();
      allLogs = allLogs.filter((l) => new Date(l.created_at).getTime() <= endMs);
    }
  }

  allLogs.sort((a, b) =>
    ascending
      ? new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      : new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  const total = allLogs.length;
  const hasExplicitPaging = filters.page !== undefined || filters.pageSize !== undefined;
  const effectivePageSize = hasExplicitPaging ? pageSize : Math.max(1, total);
  const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));
  const safePage = Math.min(requestedPage, totalPages);
  const startIdx = (safePage - 1) * effectivePageSize;
  const pagedLogs = hasExplicitPaging ? allLogs.slice(startIdx, startIdx + effectivePageSize) : allLogs;

  const facets: AuditFacets | undefined = filters.includeFacets
    ? {
        modules: Array.from(new Set(allLogs.map((l) => l.module).filter(Boolean))).sort(),
        actions: Array.from(new Set(allLogs.map((l) => l.action).filter(Boolean))).sort(),
        roles: Array.from(new Set(allLogs.map((l) => l.user_role).filter(Boolean))).sort(),
        institutes: [],
        users: Array.from(new Set(allLogs.map((l) => l.user_name).filter(Boolean))).sort(),
      }
    : undefined;

  return {
    logs: pagedLogs,
    total,
    page: safePage,
    pageSize: effectivePageSize,
    totalPages,
    facets,
    source: 'local_test_store',
  };
}

/**
 * Fetches ALL matching audit logs in 1,000-row batches for authoritative CSV export.
 */
export async function queryAllAuditLogsForExport(
  filters: AuditQueryFilters,
  authUser: UserProfile,
  maxRows = 50000
): Promise<ReturnType<typeof normalizeAuditLogRow>[]> {
  if (!isLiveSupabaseEnabled() && !isProductionEnvironment()) {
    const res = await queryAuditLogs({ ...filters, page: undefined, pageSize: undefined }, authUser);
    return res.logs.slice(0, maxRows);
  }

  const supabase = getServiceRoleClient();
  const ascending = filters.sort === 'oldest';
  const batchSize = 1000;
  const collected: ReturnType<typeof normalizeAuditLogRow>[] = [];
  let offset = 0;

  while (collected.length < maxRows) {
    let q = supabase
      .from('audit_logs')
      .select('id, user_id, user_email, module, action, record_id, payload, ip_address, created_at');
    q = applySupabaseAuditFilters(q, filters, authUser);
    q = q.order('created_at', { ascending }).range(offset, offset + batchSize - 1);

    const { data, error } = await q;
    if (error) {
      throw new Error(`Audit export query failed: ${error.message || 'Database error'}`);
    }
    if (!data || data.length === 0) break;

    for (const row of data) {
      collected.push(normalizeAuditLogRow(row));
      if (collected.length >= maxRows) break;
    }

    if (data.length < batchSize) break;
    offset += batchSize;
  }

  return collected;
}
