import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { tenantId } from '@/lib/auth/tenant';
import { addCalendarMonthsYmd } from '@/lib/utils/payment-categories';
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

export async function listExternalSapServers(
  targetTenant = 'default'
): Promise<ExternalSapServerRecord[]> {
  const byId = new Map<string, ExternalSapServerRecord>();

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('audit_logs')
      .select('id, record_id, payload, created_at')
      .eq('module', AUDIT_MODULE)
      .order('created_at', { ascending: true });

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const p = row.payload as ExternalSapServerRecord | null;
        if (!p || !p.id) continue;
        if ((p.tenant_id || 'default') !== targetTenant) continue;
        byId.set(p.id, p);
      }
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

  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function sanitizeExternalSapServerForList(
  rec: ExternalSapServerRecord
): ExternalSapServerRecord {
  return {
    ...rec,
    sap_password: '',
  };
}

async function persistExternalSapServerSnapshot(
  record: ExternalSapServerRecord,
  actor: UserProfile,
  action: string
): Promise<void> {
  const now = new Date().toISOString();
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { error } = await db.from('audit_logs').insert({
      id: crypto.randomUUID(),
      user_id: actor.id,
      user_email: actor.email || actor.full_name || 'staff@next-generpsolutions.com',
      module: AUDIT_MODULE,
      action,
      record_id: record.id,
      payload: record,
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
        record_id: record.id,
        new_value: record,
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
