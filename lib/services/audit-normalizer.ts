import { AuditLog } from '@/types';

export interface AuditFieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

const REDACTED_KEY_PATTERN = /(password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization|cookie|session[_-]?sig|cvv|pin)/i;
const BANK_ACCOUNT_KEY_PATTERN = /(our_bank_account_id|bank_account_number|account_number|account_no|iban|card_number)/i;
const PHONE_KEY_PATTERN = /^(phone|mobile|student_phone|contact_number|whatsapp)$/i;

function maskPartialDigits(raw: string, visibleTail = 4): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (trimmed.includes('••••')) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length <= visibleTail) return trimmed;
  const tail = digits.slice(-visibleTail);
  return `•••• •••• ${tail}`;
}

/**
 * Recursively redacts secrets/tokens and masks bank account / phone numbers in audit payloads.
 */
export function maskSensitiveAuditData<T>(value: T, depth = 0): T {
  if (value === null || value === undefined || depth > 8) return value;
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveAuditData(item, depth + 1)) as unknown as T;
  }
  if (typeof value !== 'object') return value;

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (REDACTED_KEY_PATTERN.test(k)) {
      out[k] = v === null || v === undefined || v === '' ? v : '[REDACTED]';
    } else if (BANK_ACCOUNT_KEY_PATTERN.test(k) && typeof v === 'string') {
      out[k] = maskPartialDigits(v, 4);
    } else if (PHONE_KEY_PATTERN.test(k) && typeof v === 'string') {
      out[k] = maskPartialDigits(v, 4);
    } else if (v && typeof v === 'object') {
      out[k] = maskSensitiveAuditData(v, depth + 1);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

const WRAPPER_KEYS = new Set([
  'tenant_id',
  'institute_id',
  'institute_name',
  'actor_id',
  'user_name',
  'user_email',
  'user_role',
  'old_value',
  'new_value',
  'metadata',
]);

function extractSnapshotFromPayload(payload: Record<string, any>): Record<string, any> | null {
  const snapshot: Record<string, any> = {};
  let hasKeys = false;
  for (const [k, v] of Object.entries(payload)) {
    if (WRAPPER_KEYS.has(k)) continue;
    snapshot[k] = v;
    hasKeys = true;
  }
  return hasKeys ? snapshot : null;
}

/**
 * Normalizes a raw Supabase `public.audit_logs` row or in-memory `AuditLog` into a consistent,
 * masked `AuditLog` object for API responses, UI rendering, and CSV export.
 */
export function normalizeAuditLogRow(row: any): AuditLog & {
  user_email?: string | null;
  institute_id?: string | null;
  institute_name?: string | null;
  source?: string;
} {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : null;
  const rawEmail = typeof row?.user_email === 'string' ? row.user_email.trim() : '';
  const hasRealEmail = rawEmail.includes('@') && !rawEmail.endsWith('@lms.internal');

  const userName =
    row?.user_name ||
    payload?.user_name ||
    payload?.actor_name ||
    payload?.updated_by_name ||
    payload?.verified_by_name ||
    payload?.recorded_by_name ||
    (!hasRealEmail && rawEmail ? rawEmail : null) ||
    (hasRealEmail ? rawEmail : null) ||
    'System';

  const userRole =
    row?.user_role ||
    payload?.user_role ||
    payload?.actor_role ||
    payload?.updated_by_role ||
    payload?.recorded_by_role ||
    'system';

  const tenantId =
    row?.tenant_id ||
    payload?.tenant_id ||
    payload?.metadata?.tenant_id ||
    'default';

  const instituteId =
    row?.institute_id ||
    payload?.institute_id ||
    payload?.metadata?.institute_id ||
    null;

  const instituteName =
    row?.institute_name ||
    payload?.institute_name ||
    payload?.metadata?.institute_name ||
    null;

  let oldValue = row?.old_value !== undefined ? row.old_value : payload?.old_value ?? null;
  let newValue = row?.new_value !== undefined ? row.new_value : payload?.new_value;

  if (newValue === undefined && payload) {
    newValue = extractSnapshotFromPayload(payload) ?? payload.metadata ?? null;
  }

  oldValue = oldValue !== null && oldValue !== undefined ? maskSensitiveAuditData(oldValue) : null;
  newValue = newValue !== null && newValue !== undefined ? maskSensitiveAuditData(newValue) : null;

  return {
    id: String(row?.id || ''),
    tenant_id: tenantId,
    institute_id: instituteId,
    institute_name: instituteName,
    user_id: String(row?.user_id || payload?.actor_id || 'system'),
    user_name: String(userName),
    user_email: hasRealEmail ? rawEmail : payload?.user_email || null,
    user_role: String(userRole),
    action: String(row?.action || ''),
    module: String(row?.module || ''),
    record_id: String(row?.record_id || ''),
    old_value: oldValue,
    new_value: newValue,
    ip_address: row?.ip_address || null,
    created_at: String(row?.created_at || new Date().toISOString()),
    source: row?.source || 'audit_logs',
  };
}

function formatDiffValue(val: any): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'string') return val.trim() === '' ? '""' : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function humanizeFieldLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Computes field-by-field Before/After differences for the Audit Trail detail modal.
 */
export function computeAuditFieldDiffs(oldValue: any, newValue: any): AuditFieldDiff[] {
  const oldObj = oldValue && typeof oldValue === 'object' && !Array.isArray(oldValue) ? oldValue : null;
  const newObj = newValue && typeof newValue === 'object' && !Array.isArray(newValue) ? newValue : null;

  if (!oldObj && !newObj) {
    if (oldValue === null && newValue === null) return [];
    const beforeStr = formatDiffValue(oldValue);
    const afterStr = formatDiffValue(newValue);
    return [
      {
        field: 'value',
        label: 'Value',
        before: beforeStr,
        after: afterStr,
        changed: beforeStr !== afterStr,
      },
    ];
  }

  const keys = Array.from(
    new Set([
      ...(oldObj ? Object.keys(oldObj) : []),
      ...(newObj ? Object.keys(newObj) : []),
    ])
  );

  const diffs: AuditFieldDiff[] = keys.map((key) => {
    const rawBefore = oldObj ? oldObj[key] : undefined;
    const rawAfter = newObj ? newObj[key] : undefined;
    const before = rawBefore === undefined ? '—' : formatDiffValue(rawBefore);
    const after = rawAfter === undefined ? '—' : formatDiffValue(rawAfter);
    return {
      field: key,
      label: humanizeFieldLabel(key),
      before,
      after,
      changed: oldObj !== null ? before !== after : rawAfter !== undefined,
    };
  });

  // Sort changed fields first when comparing Before & After
  return diffs.sort((a, b) => Number(b.changed) - Number(a.changed));
}

const FORMULA_INJECTION_PREFIX = /^[\s\u0000-\u001F]*[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell with RFC 4180 quoting and OWASP CSV formula injection protection.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);

  if (FORMULA_INJECTION_PREFIX.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  if (/[",\n\r]/.test(escaped)) {
    return `"${escaped}"`;
  }
  return escaped;
}

export function formatIstTimestamp(dateString?: string | null): string {
  if (!dateString) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(dateString)) + ' IST';
  } catch {
    return String(dateString);
  }
}

/**
 * Builds a complete, masked, CSV-injection-safe audit export string.
 */
export function buildAuditCsv(logs: ReturnType<typeof normalizeAuditLogRow>[]): string {
  const headers = [
    'ID',
    'Timestamp (IST)',
    'Created At (UTC)',
    'Action',
    'Module',
    'Record ID',
    'User Name',
    'User Email',
    'User Role',
    'Institute',
    'Tenant ID',
    'IP Address',
    'Old Value',
    'New Value',
  ];

  const rows = logs.map((log) =>
    [
      log.id,
      formatIstTimestamp(log.created_at),
      log.created_at,
      log.action,
      log.module,
      log.record_id,
      log.user_name,
      log.user_email || '',
      log.user_role,
      log.institute_name || log.institute_id || '',
      log.tenant_id || 'default',
      log.ip_address || '',
      log.old_value ? JSON.stringify(log.old_value) : '',
      log.new_value ? JSON.stringify(log.new_value) : '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
