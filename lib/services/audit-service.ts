import { store } from './data-store';
import { AuditLog } from '@/types';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient as createBrowserClient } from '@supabase/supabase-js';
import { resolveSupabaseKey } from '@/lib/supabase/client';
import { normalizeAuditLogRow, maskSensitiveAuditData } from './audit-normalizer';
import type { AuditFacets } from './audit-query-service';

export interface AuditPageResponse {
  success: boolean;
  logs: ReturnType<typeof normalizeAuditLogRow>[];
  total: number;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  facets?: AuditFacets;
  source?: string;
}

function getAuditSupabaseClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey && !serviceKey.includes('mock') && !serviceKey.includes('placeholder')) {
    return createAdminClient();
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mock-sap-lms.supabase.co';
  const anonKey = resolveSupabaseKey(
    url,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  return createBrowserClient(url, anonKey);
}

export async function fetchAuditLogsPage(params: Record<string, string | number | boolean | undefined>): Promise<AuditPageResponse> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '' && v !== 'All') {
      qs.set(k, String(v));
    }
  }
  const res = await fetch(`/api/audit-logs?${qs.toString()}`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Failed to load audit logs (HTTP ${res.status})`);
  }
  return data as AuditPageResponse;
}

export async function getAuditLogs(): Promise<AuditLog[]> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/audit-logs?page=1&page_size=25', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.status === 403) {
      console.warn('Unauthorized audit trail access blocked by server RBAC.');
      return [];
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success || !Array.isArray(data.logs)) {
      throw new Error(data.error || `Failed to load authoritative audit logs (HTTP ${res.status})`);
    }
    return data.logs;
  }

  if (isLiveSupabaseEnabled() || isProductionEnvironment()) {
    const supabase = getAuditSupabaseClient();
    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, user_id, user_email, module, action, record_id, payload, ip_address, created_at')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.error('[audit-service] Supabase audit logs direct query failed:', error.message || error);
      throw new Error(`Failed to retrieve authoritative audit logs: ${error.message || error}`);
    }

    return Array.isArray(data) ? data.map(normalizeAuditLogRow) : [];
  }

  return [...(store.auditLogs || [])]
    .filter((l) => l.module?.toUpperCase() !== 'CRM')
    .map(normalizeAuditLogRow)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export async function recordAuditLog(
  data: Omit<AuditLog, 'id' | 'created_at'>
): Promise<AuditLog> {
  // 1. Client-Side Browser Path: Forward to authoritative POST /api/audit-logs
  if (typeof window !== 'undefined' && typeof window.location !== 'undefined') {
    try {
      const res = await fetch('/api/audit-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(data),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.log) {
          store.auditLogs.unshift(json.log);
          return json.log;
        }
      } else {
        const errJson = await res.json().catch(() => ({}));
        console.warn('[audit-service] Remote audit submission returned error:', res.status, errJson);
      }
    } catch (err) {
      console.warn('[audit-service] Client audit-logs remote fetch error, falling back to local store:', err);
    }
  }

  // 2. Server-Side Path: Atomic Local Storage & Database Mirror
  const log: AuditLog = {
    ...data,
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    created_at: new Date().toISOString(),
  };

  if (!Array.isArray(store.auditLogs)) store.auditLogs = [];
  store.auditLogs.unshift(log);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = getAuditSupabaseClient();
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(log.user_id || '');
      const user = (store.users || []).find((u) => u.id === log.user_id);
      const userEmail = user?.email || (log.user_id?.includes('@') ? log.user_id : `${log.user_id || 'system'}@lms.internal`);

      const { error: insertErr } = await supabase.from('audit_logs').insert({
        id: crypto.randomUUID(),
        user_id: isUUID ? log.user_id : null,
        user_email: userEmail,
        action: log.action,
        module: log.module,
        record_id: log.record_id,
        payload: maskSensitiveAuditData({
          tenant_id: log.tenant_id || 'default',
          actor_id: log.user_id,
          user_name: log.user_name,
          user_role: log.user_role,
          old_value: log.old_value ?? null,
          new_value: log.new_value ?? null,
        }),
        created_at: log.created_at,
      });
      if (insertErr) {
        console.warn('[audit-service] Supabase audit log insert failed, preserved locally:', {
          code: insertErr.code ?? null,
          message: insertErr.message ?? null,
          details: insertErr.details ?? null,
          hint: insertErr.hint ?? null,
          action: log.action,
          module: log.module,
        });
      }
    } catch (err) {
      console.warn('[audit-service] Supabase audit log insert warning, preserved locally:', err);
    }
  }

  return log;
}
