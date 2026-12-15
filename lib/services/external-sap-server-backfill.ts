import type { ExternalSapServerRecord } from '@/lib/services/external-sap-server-service';

export interface AuditLogEventInput {
  id: string;
  record_id?: string | null;
  action?: string | null;
  module?: string | null;
  payload?: unknown;
  new_value?: unknown;
  created_at?: string | null;
}

export interface BackfillDryRunReport {
  dryRun: boolean;
  totalEventsScanned: number;
  validEvents: number;
  invalidEvents: number;
  duplicateEventsCollapsed: number;
  uniqueServerRecords: number;
  eligibleForMigration: number;
  requiresManualReview: number;
  invalidEventIds: string[];
  manualReviewRecordIds: string[];
  reconstructedRecords: Array<Omit<ExternalSapServerRecord, 'sap_password'> & { canonical_phone: string; source_audit_id: string }>;
}

function normalizeLast10Digits(phone: unknown): string {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

/**
 * Reconstructs canonical external SAP server rows from historical audit_logs events
 * in an idempotent, non-destructive, dry-run-capable manner.
 * Never exposes plaintext sap_password in migration output.
 */
export function buildExternalSapServerBackfillPlan(
  events: readonly AuditLogEventInput[],
  options: { dryRun?: boolean; targetTenant?: string } = {}
): BackfillDryRunReport {
  const { dryRun = true, targetTenant } = options;
  const sorted = [...events].sort((a, b) => {
    const ta = new Date(a.created_at || 0).getTime();
    const tb = new Date(b.created_at || 0).getTime();
    return ta - tb;
  });

  let validEvents = 0;
  let invalidEvents = 0;
  let duplicateEventsCollapsed = 0;
  const invalidEventIds: string[] = [];
  const manualReviewRecordIds = new Set<string>();
  const byServerId = new Map<
    string,
    Omit<ExternalSapServerRecord, 'sap_password'> & { canonical_phone: string; source_audit_id: string }
  >();

  for (const ev of sorted) {
    if (ev.module && ev.module !== 'EXTERNAL_SAP_SERVER') continue;
    const raw = (ev.payload ?? ev.new_value) as Partial<ExternalSapServerRecord> | null | undefined;
    if (!raw || typeof raw !== 'object' || !raw.id || !raw.payment_id || !raw.server_type) {
      invalidEvents += 1;
      invalidEventIds.push(ev.id);
      continue;
    }

    const rowTenant = raw.tenant_id || 'default';
    if (targetTenant && rowTenant !== targetTenant) {
      continue;
    }

    validEvents += 1;
    const canonicalPhone = normalizeLast10Digits(raw.phone);
    if (canonicalPhone.length < 10 || !raw.student_name) {
      manualReviewRecordIds.add(raw.id);
    }

    const existing = byServerId.get(raw.id);
    if (existing) {
      duplicateEventsCollapsed += 1;
    }

    const { sap_password: _strippedPassword, ...withoutPassword } = raw as ExternalSapServerRecord;
    byServerId.set(raw.id, {
      ...withoutPassword,
      tenant_id: rowTenant,
      canonical_phone: canonicalPhone,
      source_audit_id: ev.id,
    });
  }

  const reconstructedRecords = Array.from(byServerId.values()).sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );

  return {
    dryRun,
    totalEventsScanned: sorted.length,
    validEvents,
    invalidEvents,
    duplicateEventsCollapsed,
    uniqueServerRecords: reconstructedRecords.length,
    eligibleForMigration: reconstructedRecords.length - manualReviewRecordIds.size,
    requiresManualReview: manualReviewRecordIds.size,
    invalidEventIds,
    manualReviewRecordIds: Array.from(manualReviewRecordIds),
    reconstructedRecords,
  };
}
