import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  calculateServerFeeAmount,
  getSapServerTypeLabel,
  SAP_SERVER_VALIDITY_OPTIONS,
  validateServerValidityMonths,
  type SapServerTypeCode,
  type SapServerValidityMonths,
} from '@/lib/utils/payment-categories';

export interface SapServerPricingRecord {
  id?: string;
  tenant_id: string;
  server_type: SapServerTypeCode;
  validity_months: SapServerValidityMonths;
  amount: number;
  currency: string;
  is_active: boolean;
}

/**
 * Resolves the authoritative SAP Server Fee amount from the centralized
 * `sap_server_pricing_master` table in Supabase when live DB is enabled,
 * and validates against the canonical pricing matrix.
 */
export async function resolveAuthoritativeServerFeeAmount(
  tenant: string,
  serverType: SapServerTypeCode,
  validityMonths: number
): Promise<number> {
  const validatedMonths = validateServerValidityMonths(serverType, validityMonths);
  const canonicalAmount = calculateServerFeeAmount(serverType, validatedMonths);

  if (!isLiveSupabaseEnabled()) {
    return canonicalAmount;
  }

  const normalizedTenant = (tenant || 'default').trim() || 'default';
  try {
    const db = createAdminClient();
    const { data, error } = await db
      .from('sap_server_pricing_master')
      .select('id, tenant_id, server_type, validity_months, amount, currency, is_active')
      .eq('is_active', true)
      .eq('server_type', serverType)
      .eq('validity_months', validatedMonths)
      .in('tenant_id', normalizedTenant === 'default' ? ['default'] : [normalizedTenant, 'default']);

    if (error) {
      throw new Error(`Failed to verify SAP server pricing master: ${error.message}`);
    }

    const rows = (data || []) as SapServerPricingRecord[];
    const matched =
      rows.find((r) => r.tenant_id === normalizedTenant) ||
      rows.find((r) => r.tenant_id === 'default');

    if (!matched) {
      throw new Error(
        `No active SAP server pricing found for ${getSapServerTypeLabel(serverType)} (${validatedMonths} months).`
      );
    }

    const dbAmount = Number(matched.amount);
    if (!Number.isFinite(dbAmount) || dbAmount <= 0) {
      throw new Error('Configured SAP server pricing amount is invalid.');
    }
    return dbAmount;
  } catch (err: any) {
    // If table doesn't exist yet during a rolling deploy, fail-closed on invalid validity
    // but allow canonical fallback only if explicitly missing relation.
    const msg = String(err?.message || '');
    if (msg.includes('sap_server_pricing_master') && msg.includes('does not exist')) {
      return canonicalAmount;
    }
    throw err;
  }
}

export async function listActiveSapServerPricing(
  tenant = 'default'
): Promise<SapServerPricingRecord[]> {
  const fallback: SapServerPricingRecord[] = (['SAP_ECC', 'SAP_S4HANA'] as const).flatMap((server_type) =>
    SAP_SERVER_VALIDITY_OPTIONS.map((validity_months) => ({
      tenant_id: tenant,
      server_type,
      validity_months,
      amount: calculateServerFeeAmount(server_type, validity_months),
      currency: 'INR',
      is_active: true,
    }))
  );

  if (!isLiveSupabaseEnabled()) {
    return fallback;
  }

  const normalizedTenant = (tenant || 'default').trim() || 'default';
  const db = createAdminClient();
  const { data, error } = await db
    .from('sap_server_pricing_master')
    .select('id, tenant_id, server_type, validity_months, amount, currency, is_active')
    .eq('is_active', true)
    .in('tenant_id', normalizedTenant === 'default' ? ['default'] : [normalizedTenant, 'default']);

  if (error || !Array.isArray(data) || data.length === 0) {
    return fallback;
  }

  const rows = data as SapServerPricingRecord[];
  const byKey = new Map<string, SapServerPricingRecord>();
  for (const row of rows) {
    const key = `${row.server_type}::${row.validity_months}`;
    const existing = byKey.get(key);
    if (!existing || row.tenant_id === normalizedTenant) {
      byKey.set(key, { ...row, amount: Number(row.amount) });
    }
  }
  return Array.from(byKey.values());
}
