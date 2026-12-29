import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { tenantId } from '@/lib/auth/tenant';
import { addCalendarMonthsYmd } from '@/lib/utils/payment-categories';
import { buildPhoneIlikePattern, matchesPhoneSearch } from '@/lib/utils/phone-validation';
import type { SapServerTypeCode } from '@/lib/utils/payment-categories';
import type { StudentPaymentRecord, UserProfile } from '@/types';

export interface ExternalSapServerRecord {
  id: string;
  payment_id: string;
  tenant_id: string;
  student_name: string;
  country_code: string;
  phone: string;
  email: string;
  server_type: SapServerTypeCode;
  system_id: string;
  system_name: string;
  server_host?: string | null;
  instance_number?: string | null;
  sid?: string | null;
  client_number: string;
  sap_user_id: string;
  sap_password: string;
  activation_date: string;
  validity_months: number;
  valid_to: string;
  provisioning_reference: string;
  course_fee: number;
  discount: number;
  discount_reason?: string | null;
  charges: number;
  net_payable: number;
  amount_paid: number;
  payment_mode: string;
  transaction_reference?: string | null;
  payment_date: string;
  payment_proof_url?: string | null;
  payment_notes?: string | null;
  our_bank_profile_id?: string | null;
  our_bank_name?: string | null;
  our_bank_account_name?: string | null;
  our_bank_account_id?: string | null;
  our_upi_details?: string | null;
  verification_status: 'Pending Verification' | 'Verified' | 'Rejected';
  status: 'Pending Finance Approval' | 'Active' | 'Rejected';
  is_renewal?: boolean;
  renewed_from_id?: string | null;
  receipt_number?: string | null;
  verified_by?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  verification_notes?: string | null;
  rejection_reason?: string | null;
  recorded_by: string;
  recorded_by_name: string;
  recorded_by_role: string;
  created_at: string;
  updated_at: string;
}

const AUDIT_MODULE = 'EXTERNAL_SAP_SERVER';
const POSTGREST_PAGE_SIZE = 1000;

export interface ExternalSapServerListParams {
  page?: number;
  limit?: number;
  search?: string;
  serverType?: string;
  status?: string;
  verificationStatus?: string;
}

export interface ExternalSapServerPaginatedResult {
  records: ExternalSapServerRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasPrev: boolean;
    hasNext: boolean;
  };
  summary: {
    total: number;
    active: number;
    pending: number;
    rejected: number;
    ecc: number;
    s4hana: number;
  };
}

function isRelationalExternalSapTableEnabled(): boolean {
  return process.env.USE_EXTERNAL_SAP_SERVERS_TABLE === 'true' && isLiveSupabaseEnabled();
}

export async function listExternalSapServers(
  targetTenant = 'default'
): Promise<ExternalSapServerRecord[]> {
  if (isRelationalExternalSapTableEnabled()) {
    const db = createAdminClient();
    const allRows: ExternalSapServerRecord[] = [];
    let from = 0;
    while (true) {
      const to = from + POSTGREST_PAGE_SIZE - 1;
      const { data, error } = await db
        .from('external_sap_servers')
        .select('*')
        .eq('tenant_id', targetTenant)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to);

      if (error) {
        throw new Error(error.message || 'Failed to load external SAP servers.');
      }
      const batch = (data || []) as ExternalSapServerRecord[];
      allRows.push(...batch.map((r) => ({ ...r, sap_password: '' })));
      if (batch.length < POSTGREST_PAGE_SIZE) break;
      from += POSTGREST_PAGE_SIZE;
    }
    return allRows;
  }

  const byId = new Map<string, ExternalSapServerRecord>();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    let from = 0;
    while (true) {
      const to = from + POSTGREST_PAGE_SIZE - 1;
      const { data, error } = await db
        .from('audit_logs')
        .select('id, record_id, payload, created_at')
        .eq('module', AUDIT_MODULE)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);

      if (error || !Array.isArray(data)) break;
      for (const row of data) {
        const p = row.payload as ExternalSapServerRecord | null;
        if (!p || !p.id) continue;
        if ((p.tenant_id || 'default') !== targetTenant) continue;
        byId.set(p.id, p);
      }
      if (data.length < POSTGREST_PAGE_SIZE) break;
      from += POSTGREST_PAGE_SIZE;
    }
  } else {
    for (const log of store.auditLogs || []) {
      if ((log as any).module !== AUDIT_MODULE) continue;
      const p = (log as any).new_value as ExternalSapServerRecord | null;
      if (!p || !p.id) continue;
      if ((p.tenant_id || 'default') !== targetTenant) continue;
      byId.set(p.id, p);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const diff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

export async function listExternalSapServersPaginated(
  targetTenant = 'default',
  params: ExternalSapServerListParams = {}
): Promise<ExternalSapServerPaginatedResult> {
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const rawLimit = Math.floor(Number(params.limit) || 25);
  const limit = Math.min(50, Math.max(1, rawLimit));
  const search = (params.search || '').trim().toLowerCase();
  const serverType = (params.serverType || '').trim();
  const status = (params.status || '').trim();
  const verificationStatus = (params.verificationStatus || '').trim();

  if (isRelationalExternalSapTableEnabled()) {
    const db = createAdminClient();
    let q = db
      .from('external_sap_servers')
      .select(
        'id, payment_id, tenant_id, student_name, country_code, phone, email, server_type, system_id, system_name, server_host, instance_number, sid, client_number, sap_user_id, activation_date, validity_months, valid_to, provisioning_reference, course_fee, discount, discount_reason, charges, net_payable, amount_paid, payment_mode, transaction_reference, payment_date, payment_proof_url, payment_notes, our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id, our_upi_details, verification_status, status, is_renewal, renewed_from_id, receipt_number, verified_by, verified_by_name, verified_at, verification_notes, rejection_reason, recorded_by, recorded_by_name, recorded_by_role, created_at, updated_at',
        { count: 'exact' }
      )
      .eq('tenant_id', targetTenant);

    if (serverType && serverType !== 'All') q = q.eq('server_type', serverType);
    if (status && status !== 'All') q = q.eq('status', status);
    if (verificationStatus && verificationStatus !== 'All') {
      q = q.eq('verification_status', verificationStatus);
    }
    if (search) {
      const orClauses = [
        `student_name.ilike.%${search}%`,
        `phone.ilike.%${search}%`,
        `email.ilike.%${search}%`,
        `sap_user_id.ilike.%${search}%`,
      ];
      const phonePattern = buildPhoneIlikePattern(search);
      if (phonePattern) {
        orClauses.push(`phone.ilike.%${phonePattern}%`);
      }
      q = q.or(orClauses.join(','));
    }

    const from = (page - 1) * limit;
    const to = from + limit - 1;
    const { data, count, error } = await q
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to);

    if (error) {
      throw new Error(error.message || 'Failed to query external SAP servers.');
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pageRecords = ((data || []) as ExternalSapServerRecord[]).map(sanitizeExternalSapServerForList);

    return {
      records: pageRecords,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasPrev: page > 1,
        hasNext: page < totalPages,
      },
      summary: {
        total,
        active: pageRecords.filter((r) => r.status === 'Active').length,
        pending: pageRecords.filter((r) => r.status === 'Pending Finance Approval').length,
        rejected: pageRecords.filter((r) => r.status === 'Rejected').length,
        ecc: pageRecords.filter((r) => r.server_type === 'SAP_ECC').length,
        s4hana: pageRecords.filter((r) => r.server_type === 'SAP_S4HANA').length,
      },
    };
  }

  const all = (await listExternalSapServers(targetTenant)).map(sanitizeExternalSapServerForList);
  const summary = {
    total: all.length,
    active: all.filter((r) => r.status === 'Active').length,
    pending: all.filter((r) => r.status === 'Pending Finance Approval').length,
    rejected: all.filter((r) => r.status === 'Rejected').length,
    ecc: all.filter((r) => r.server_type === 'SAP_ECC').length,
    s4hana: all.filter((r) => r.server_type === 'SAP_S4HANA').length,
  };

  const filtered = all.filter((r) => {
    if (serverType && serverType !== 'All' && r.server_type !== serverType) return false;
    if (status && status !== 'All' && r.status !== status) return false;
    if (verificationStatus && verificationStatus !== 'All' && r.verification_status !== verificationStatus) {
      return false;
    }
    if (search) {
      const hay = `${r.student_name} ${r.phone} ${r.email} ${r.sap_user_id} ${r.system_name}`.toLowerCase();
      if (!hay.includes(search) && !matchesPhoneSearch(r.phone, search)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;

  return {
    records: filtered.slice(start, start + limit),
    pagination: {
      page: safePage,
      limit,
      total,
      totalPages,
      hasPrev: safePage > 1,
      hasNext: safePage < totalPages,
    },
    summary,
  };
}

export function sanitizeExternalSapServerForList(
  rec: ExternalSapServerRecord
): ExternalSapServerRecord {
  return {
    ...rec,
    sap_password: '',
  };
}

/** Maps an ExternalSapServerRecord to the relational public.external_sap_servers schema without plaintext passwords. */
export function toRelationalExternalSapServerRow(
  record: ExternalSapServerRecord,
  sourceAuditId?: string | null
): Record<string, any> {
  const canonicalPhone = String(record.phone || '').replace(/\D/g, '').slice(-10);
  return {
    id: record.id,
    payment_id: record.payment_id,
    tenant_id: record.tenant_id || 'default',
    student_name: record.student_name,
    country_code: record.country_code || '+91',
    phone: record.phone,
    canonical_phone: canonicalPhone,
    email: record.email,
    server_type: record.server_type,
    system_id: record.system_id,
    system_name: record.system_name,
    server_host: record.server_host ?? null,
    instance_number: record.instance_number ?? null,
    sid: record.sid ?? null,
    client_number: record.client_number,
    sap_user_id: record.sap_user_id,
    activation_date: record.activation_date,
    validity_months: record.validity_months,
    valid_to: record.valid_to,
    provisioning_reference: record.provisioning_reference || '',
    course_fee: record.course_fee,
    discount: record.discount ?? 0,
    discount_reason: record.discount_reason ?? null,
    charges: record.charges ?? 0,
    net_payable: record.net_payable,
    amount_paid: record.amount_paid,
    payment_mode: record.payment_mode,
    transaction_reference: record.transaction_reference ?? null,
    payment_date: record.payment_date,
    payment_proof_url: record.payment_proof_url ?? null,
    payment_notes: record.payment_notes ?? null,
    our_bank_profile_id: record.our_bank_profile_id ?? null,
    our_bank_name: record.our_bank_name ?? null,
    our_bank_account_name: record.our_bank_account_name ?? null,
    our_bank_account_id: record.our_bank_account_id ?? null,
    our_upi_details: record.our_upi_details ?? null,
    verification_status: record.verification_status,
    status: record.status,
    is_renewal: Boolean(record.is_renewal),
    renewed_from_id: record.renewed_from_id ?? null,
    receipt_number: record.receipt_number ?? null,
    verified_by: record.verified_by ?? null,
    verified_by_name: record.verified_by_name ?? null,
    verified_at: record.verified_at ?? null,
    verification_notes: record.verification_notes ?? null,
    rejection_reason: record.rejection_reason ?? null,
    recorded_by: record.recorded_by,
    recorded_by_name: record.recorded_by_name,
    recorded_by_role: record.recorded_by_role,
    source_audit_id: sourceAuditId ?? null,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

async function persistExternalSapServerSnapshot(
  record: ExternalSapServerRecord,
  actor: UserProfile,
  action: string
): Promise<void> {
  const now = new Date().toISOString();
  const sanitizedRecord: ExternalSapServerRecord = { ...record, sap_password: '' };
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const auditId = crypto.randomUUID();
    const actorEmail = actor.email || actor.full_name || 'staff@next-generpsolutions.com';

    if (isRelationalExternalSapTableEnabled()) {
      const relationalRow = toRelationalExternalSapServerRow(sanitizedRecord, auditId);
      const { error: rpcErr } = await db.rpc('upsert_external_sap_server_with_audit', {
        p_row: relationalRow,
        p_audit_id: auditId,
        p_actor_id: actor.id,
        p_actor_email: actorEmail,
        p_action: action,
        p_payload: sanitizedRecord,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'Failed to persist relational external SAP server record atomically.');
      }
      return;
    }

    const { error } = await db.from('audit_logs').insert({
      id: auditId,
      user_id: actor.id,
      user_email: actorEmail,
      module: AUDIT_MODULE,
      action,
      record_id: sanitizedRecord.id,
      payload: sanitizedRecord,
      created_at: now,
    });
    if (error) {
      throw new Error(error.message || 'Failed to persist external SAP server record.');
    }
  } else {
    store.auditLogs = [
      ...(store.auditLogs || []),
      {
        id: crypto.randomUUID(),
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action,
        module: AUDIT_MODULE,
        record_id: sanitizedRecord.id,
        new_value: sanitizedRecord,
        created_at: now,
      } as any,
    ];
    store.persistSync();
  }
}

export async function createExternalSapServer(
  input: Omit<
    ExternalSapServerRecord,
    | 'id'
    | 'payment_id'
    | 'tenant_id'
    | 'valid_to'
    | 'net_payable'
    | 'verification_status'
    | 'status'
    | 'recorded_by'
    | 'recorded_by_name'
    | 'recorded_by_role'
    | 'created_at'
    | 'updated_at'
  >,
  actor: UserProfile
): Promise<ExternalSapServerRecord> {
  const activeTenant = tenantId(actor);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const validTo = addCalendarMonthsYmd(input.activation_date, input.validity_months);
  const netPayable = Math.max(0, Number(input.course_fee || 0) - Number(input.discount || 0) + Number(input.charges || 0));

  let isRenewal = Boolean(input.is_renewal);
  let renewedFromId = input.renewed_from_id || null;
  if (!isRenewal) {
    const incomingDigits = String(input.phone || '').replace(/\D/g, '').slice(-10);
    if (incomingDigits.length >= 10) {
      const existingList = await listExternalSapServers(activeTenant);
      const matched = existingList.find(
        (r) => String(r.phone || '').replace(/\D/g, '').slice(-10) === incomingDigits && r.status !== 'Rejected'
      ) || existingList.find(
        (r) => String(r.phone || '').replace(/\D/g, '').slice(-10) === incomingDigits
      );
      if (matched) {
        isRenewal = true;
        renewedFromId = matched.id;
      }
    }
  }

  const record: ExternalSapServerRecord = {
    ...input,
    is_renewal: isRenewal,
    renewed_from_id: renewedFromId,
    id,
    payment_id: `ext-pay-${id}`,
    tenant_id: activeTenant,
    valid_to: validTo,
    net_payable: netPayable,
    verification_status: 'Pending Verification',
    status: 'Pending Finance Approval',
    recorded_by: actor.id,
    recorded_by_name: actor.full_name || actor.email || 'Onboarding Staff',
    recorded_by_role: actor.role,
    created_at: now,
    updated_at: now,
  };

  await persistExternalSapServerSnapshot(record, actor, 'EXTERNAL_SERVER_RECORD_CREATED');
  return record;
}

export function toApprovalPaymentRecord(rec: ExternalSapServerRecord): StudentPaymentRecord {
  const isVerified = rec.verification_status === 'Verified';
  const isRejected = rec.verification_status === 'Rejected';
  return {
    id: rec.payment_id,
    tenant_id: rec.tenant_id,
    student_id: rec.id,
    student_name: `${rec.student_name} (${rec.is_renewal ? 'External Server Renewal' : 'External Server'})`,
    student_phone: `${rec.country_code || '+91'} ${rec.phone}`.trim(),
    admission_number: rec.provisioning_reference,
    counsellor_id: rec.recorded_by,
    counsellor_name: rec.recorded_by_name,
    payment_category: 'SERVER_FEE',
    fee_category: `External SAP Server (${rec.server_type === 'SAP_ECC' ? 'ECC' : 'S/4HANA'} · ${rec.validity_months}m)`,
    server_type: rec.server_type,
    server_validity_months: rec.validity_months,
    server_start_date: rec.activation_date,
    server_expiry_date: rec.valid_to,
    amount_paid: rec.amount_paid,
    payment_mode: rec.payment_mode as any,
    transaction_reference: rec.transaction_reference || undefined,
    payment_date: rec.payment_date,
    payment_proof_url: rec.payment_proof_url || undefined,
    notes: rec.payment_notes || undefined,
    our_bank_profile_id: rec.our_bank_profile_id || undefined,
    our_bank_name: rec.our_bank_name || undefined,
    our_bank_account_name: rec.our_bank_account_name || undefined,
    our_bank_account_id: rec.our_bank_account_id || undefined,
    our_upi_details: rec.our_upi_details || undefined,
    recorded_by: rec.recorded_by,
    recorded_by_name: rec.recorded_by_name,
    recorded_by_role: rec.recorded_by_role,
    verification_status: rec.verification_status,
    status: isVerified ? 'Success' : isRejected ? 'Failed' : 'Pending Approval',
    receipt_number: rec.receipt_number || undefined,
    verified_by: rec.verified_by || undefined,
    verified_by_name: rec.verified_by_name || undefined,
    verified_at: rec.verified_at || undefined,
    rejection_reason: rec.rejection_reason || undefined,
    created_at: rec.created_at,
    updated_at: rec.updated_at,
  } as StudentPaymentRecord;
}

export async function approveExternalSapServerPayment(
  paymentId: string,
  actor: UserProfile,
  notes?: string
): Promise<StudentPaymentRecord> {
  const activeTenant = tenantId(actor);
  const all = await listExternalSapServers(activeTenant);
  const target = all.find((r) => r.payment_id === paymentId);
  if (!target) {
    throw new Error('External SAP server payment record not found.');
  }
  if (target.recorded_by === actor.id && !['admin', 'super_admin'].includes(actor.role)) {
    throw new Error('Separation of duties violation: Payment recorder cannot verify their own entry.');
  }
  if (target.verification_status === 'Verified') {
    return toApprovalPaymentRecord(target);
  }

  const now = new Date().toISOString();
  const receiptNum = `EXT-RCPT-${new Date().getFullYear()}-${String(all.filter((r) => r.receipt_number).length + 1).padStart(4, '0')}`;
  const updated: ExternalSapServerRecord = {
    ...target,
    verification_status: 'Verified',
    status: 'Active',
    receipt_number: receiptNum,
    verified_by: actor.id,
    verified_by_name: actor.full_name || actor.email || 'Accountant',
    verified_at: now,
    verification_notes: notes?.trim() || null,
    updated_at: now,
  };

  await persistExternalSapServerSnapshot(updated, actor, 'EXTERNAL_SERVER_PAYMENT_APPROVED');
  return toApprovalPaymentRecord(updated);
}

export async function rejectExternalSapServerPayment(
  paymentId: string,
  actor: UserProfile,
  reason: string
): Promise<StudentPaymentRecord> {
  const activeTenant = tenantId(actor);
  const all = await listExternalSapServers(activeTenant);
  const target = all.find((r) => r.payment_id === paymentId);
  if (!target) {
    throw new Error('External SAP server payment record not found.');
  }
  const now = new Date().toISOString();
  const updated: ExternalSapServerRecord = {
    ...target,
    verification_status: 'Rejected',
    status: 'Rejected',
    rejection_reason: reason.trim(),
    verified_by: actor.id,
    verified_by_name: actor.full_name || actor.email || 'Accountant',
    verified_at: now,
    updated_at: now,
  };

  await persistExternalSapServerSnapshot(updated, actor, 'EXTERNAL_SERVER_PAYMENT_REJECTED');
  return toApprovalPaymentRecord(updated);
}
