import { createAdminClient } from '@/lib/supabase/admin';
import { canActorAccessInstitute } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { resolveAuthoritativeServerFeeAmount } from '@/lib/services/sap-pricing-service';
import type { UserProfile } from '@/types';

export interface CanonicalCustomerMatch {
  matchType: 'training_student' | 'server_only';
  customerId: string | null;
  studentId: string | null;
  customerCode: string;
  fullName: string;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  instituteId: string | null;
  instituteName: string | null;
  lmsId: string | null;
  admissionNumber: string | null;
  courseName: string | null;
  activeServersCount: number;
  pendingServersCount: number;
  expiredServersCount: number;
}

export function normalizePhoneDigits(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    return digits.slice(-10);
  }
  return digits;
}

export function normalizeEmailValue(email?: string | null): string {
  return String(email || '').trim().toLowerCase();
}

export async function identifyServerCustomer(
  actor: UserProfile,
  query: string
): Promise<CanonicalCustomerMatch[]> {
  if (!isLiveSupabaseEnabled()) return [];
  const trimmed = String(query || '').trim();
  if (!trimmed) return [];

  const db = createAdminClient();
  const tenant = tenantId(actor);
  const normDigits = normalizePhoneDigits(trimmed);
  const normEmail = normalizeEmailValue(trimmed);
  const qLower = trimmed.toLowerCase();

  const [studentsRes, customersRes, allocsRes] = await Promise.all([
    db
      .from('students')
      .select(
        'id, tenant_id, institute_id, institute_name, full_name, phone, alternate_phone, email, student_code, student_unique_id, admission_number, course_id'
      )
      .eq('tenant_id', tenant),
    db
      .from('sap_server_customers')
      .select('*')
      .eq('tenant_id', tenant),
    db
      .from('sap_server_allocations')
      .select('id, student_id, customer_id, status, valid_to, institute_id')
      .eq('tenant_id', tenant),
  ]);

  const allocs = allocsRes.data || [];
  const todayStr = new Date().toISOString().slice(0, 10);

  const countAllocs = (studentId: string | null, customerId: string | null) => {
    const mine = allocs.filter(
      (a: any) =>
        (studentId && a.student_id === studentId) ||
        (customerId && a.customer_id === customerId)
    );
    const active = mine.filter(
      (a: any) =>
        a.status === 'Active' && (!a.valid_to || String(a.valid_to) >= todayStr)
    ).length;
    const pending = mine.filter((a: any) => a.status === 'Pending Allocation').length;
    const expired = mine.filter(
      (a: any) =>
        a.status === 'Expired' ||
        (a.status === 'Active' && a.valid_to && String(a.valid_to) < todayStr)
    ).length;
    return { active, pending, expired };
  };

  const results: CanonicalCustomerMatch[] = [];
  const matchedStudentIds = new Set<string>();

  for (const c of customersRes.data || []) {
    if (!canActorAccessInstitute(actor, c.institute_id)) continue;
    const hit =
      (normDigits &&
        (c.mobile_normalized === normDigits ||
          c.alternate_mobile_normalized === normDigits ||
          String(c.mobile_normalized || '').includes(normDigits))) ||
      (normEmail && String(c.email_normalized || '').includes(normEmail)) ||
      String(c.full_name || '').toLowerCase().includes(qLower) ||
      String(c.customer_code || '').toLowerCase().includes(qLower);
    if (!hit) continue;

    if (c.student_id) matchedStudentIds.add(c.student_id);
    const counts = countAllocs(c.student_id || null, c.id);
    results.push({
      matchType: c.customer_type === 'training_student' ? 'training_student' : 'server_only',
      customerId: c.id,
      studentId: c.student_id || null,
      customerCode: c.customer_code,
      fullName: c.full_name,
      mobile: c.mobile,
      alternateMobile: c.alternate_mobile || null,
      email: c.email || null,
      instituteId: c.institute_id || null,
      instituteName: c.institute_name || null,
      lmsId: null,
      admissionNumber: null,
      courseName: null,
      activeServersCount: counts.active,
      pendingServersCount: counts.pending,
      expiredServersCount: counts.expired,
    });
  }

  for (const s of studentsRes.data || []) {
    if (matchedStudentIds.has(s.id)) continue;
    if (!canActorAccessInstitute(actor, s.institute_id)) continue;
    const sPhone = normalizePhoneDigits(s.phone);
    const sAlt = normalizePhoneDigits(s.alternate_phone);
    const sEmail = normalizeEmailValue(s.email);
    const hit =
      (normDigits &&
        ((sPhone && (sPhone === normDigits || sPhone.includes(normDigits))) ||
          (sAlt && (sAlt === normDigits || sAlt.includes(normDigits))))) ||
      (normEmail && sEmail.includes(normEmail)) ||
      String(s.full_name || '').toLowerCase().includes(qLower) ||
      String(s.student_code || '').toLowerCase().includes(qLower) ||
      String(s.student_unique_id || '').toLowerCase().includes(qLower) ||
      String(s.admission_number || '').toLowerCase().includes(qLower);

    if (!hit) continue;
    const counts = countAllocs(s.id, null);
    results.push({
      matchType: 'training_student',
      customerId: null,
      studentId: s.id,
      customerCode: s.student_unique_id || s.student_code || s.admission_number || s.id.slice(0, 8),
      fullName: s.full_name,
      mobile: s.phone || '',
      alternateMobile: s.alternate_phone || null,
      email: s.email || null,
      instituteId: s.institute_id || null,
      instituteName: s.institute_name || null,
      lmsId: s.student_unique_id || s.student_code || null,
      admissionNumber: s.admission_number || null,
      courseName: null,
      activeServersCount: counts.active,
      pendingServersCount: counts.pending,
      expiredServersCount: counts.expired,
    });
  }

  return results.slice(0, 25);
}

export async function createOrGetServerCustomer(
  actor: UserProfile,
  input: {
    fullName: string;
    mobile: string;
    alternateMobile?: string;
    email?: string;
    instituteId?: string;
    instituteName?: string;
    preferredModule?: string;
    notes?: string;
    studentId?: string;
  }
) {
  const db = createAdminClient();
  const tenant = tenantId(actor);
  const fullName = String(input.fullName || '').trim();
  const mobile = String(input.mobile || '').trim();
  const mobileNorm = normalizePhoneDigits(mobile);
  const altNorm = normalizePhoneDigits(input.alternateMobile);
  const emailNorm = normalizeEmailValue(input.email);

  if (!fullName || !mobileNorm) {
    throw new Error('Customer full name and valid mobile number are required.');
  }

  const instituteId = input.instituteId || actor.institute_id || 'inst-myerp-hub';
  if (!canActorAccessInstitute(actor, instituteId)) {
    throw new Error('Forbidden: Unauthorized institute scope.');
  }

  // 1. Check canonical students table first to prevent duplicating an enrolled student
  let linkedStudentId: string | null = input.studentId || null;
  if (!linkedStudentId) {
    const { data: students } = await db
      .from('students')
      .select('id, full_name, phone, alternate_phone, email, institute_id, institute_name')
      .eq('tenant_id', tenant);
    const matchedStudent = (students || []).find((s: any) => {
      const p = normalizePhoneDigits(s.phone);
      const a = normalizePhoneDigits(s.alternate_phone);
      const e = normalizeEmailValue(s.email);
      return (
        (mobileNorm && (p === mobileNorm || a === mobileNorm)) ||
        (emailNorm && e === emailNorm)
      );
    });
    if (matchedStudent) {
      linkedStudentId = matchedStudent.id;
    }
  }

  // 2. Check existing sap_server_customers by student_id, mobile_normalized, or email_normalized
  const { data: existingCustomers } = await db
    .from('sap_server_customers')
    .select('*')
    .eq('tenant_id', tenant);

  const existing = (existingCustomers || []).find(
    (c: any) =>
      (linkedStudentId && c.student_id === linkedStudentId) ||
      (mobileNorm &&
        (c.mobile_normalized === mobileNorm || c.alternate_mobile_normalized === mobileNorm)) ||
      (emailNorm && c.email_normalized === emailNorm)
  );

  if (existing) {
    return { customer: existing, reused: true };
  }

  const customerCode = `SRV-${new Date().getUTCFullYear()}-${String(
    (existingCustomers || []).length + 1
  ).padStart(4, '0')}`;

  const { data: inserted, error } = await db
    .from('sap_server_customers')
    .insert({
      tenant_id: tenant,
      institute_id: instituteId,
      institute_name: input.instituteName || null,
      customer_code: customerCode,
      customer_type: linkedStudentId ? 'training_student' : 'server_only',
      student_id: linkedStudentId,
      full_name: fullName,
      mobile,
      mobile_normalized: mobileNorm,
      alternate_mobile: input.alternateMobile?.trim() || null,
      alternate_mobile_normalized: altNorm || null,
      email: input.email?.trim() || null,
      email_normalized: emailNorm || null,
      preferred_module: input.preferredModule || null,
      source: linkedStudentId ? 'linked_training_student' : 'direct_server_purchase',
      notes: input.notes?.trim() || null,
      created_by: actor.id,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw new Error(error?.message || 'Failed to create canonical server customer.');
  }

  return { customer: inserted, reused: false };
}

export async function createServerOnlyAllocation(
  actor: UserProfile,
  input: {
    customerId?: string;
    studentId?: string;
    fullName: string;
    mobile: string;
    alternateMobile?: string;
    email?: string;
    instituteId?: string;
    instituteName?: string;
    systemId: string;
    sapModule?: string;
    clientNumber?: string;
    validityMonths: 1 | 3 | 6 | 12;
    paymentVerified?: boolean;
    paymentReference?: string;
    remarks?: string;
  }
) {
  const db = createAdminClient();
  const tenant = tenantId(actor);

  const { customer } = await createOrGetServerCustomer(actor, {
    fullName: input.fullName,
    mobile: input.mobile,
    alternateMobile: input.alternateMobile,
    email: input.email,
    instituteId: input.instituteId,
    instituteName: input.instituteName,
    preferredModule: input.sapModule,
    studentId: input.studentId,
  });

  const { data: system, error: sysErr } = await db
    .from('sap_server_systems')
    .select('*')
    .eq('id', input.systemId)
    .single();

  if (sysErr || !system) {
    throw new Error('Selected SAP server system was not found.');
  }

  const serverType = String(system.server_type || 'SAP ECC').includes('S/4')
    ? 'SAP S/4HANA'
    : 'SAP ECC';
  const serverTypeCode = serverType === 'SAP S/4HANA' ? 'SAP_S4HANA' : 'SAP_ECC';

  const authoritativeAmount = await resolveAuthoritativeServerFeeAmount(
    tenant,
    serverTypeCode,
    input.validityMonths
  );

  const customerType = customer.student_id ? 'training_student' : 'server_only';
  const admissionNumber =
    customerType === 'server_only' ? customer.customer_code : `STU-${customer.customer_code}`;

  const { data: alloc, error: allocErr } = await db
    .from('sap_server_allocations')
    .insert({
      tenant_id: tenant,
      institute_id: customer.institute_id || actor.institute_id || 'inst-myerp-hub',
      institute_name: customer.institute_name || null,
      student_id: customer.student_id || null,
      customer_id: customer.id,
      customer_type: customerType,
      student_name: customer.full_name,
      customer_mobile: customer.mobile,
      customer_email: customer.email,
      admission_number: admissionNumber,
      course_name: customerType === 'server_only' ? 'SAP Server Access Only' : 'SAP Training',
      system_id: system.id,
      system_name: system.system_name,
      server_host: system.server_host,
      sid: system.sid,
      instance_number: system.instance_number,
      client_number: input.clientNumber || system.default_client || (serverType === 'SAP S/4HANA' ? '800' : '100'),
      sap_module: input.sapModule || system.sap_module || null,
      sap_user_id: `PENDING_${customer.customer_code}_${system.sid}`.slice(0, 32),
      sap_password: 'PENDING_PROVISIONING',
      server_type: serverType,
      is_complimentary: false,
      entitlement_amount: authoritativeAmount,
      entitlement_months: input.validityMonths,
      validity_package: `${input.validityMonths} Month${input.validityMonths > 1 ? 's' : ''}`,
      payment_verified: Boolean(input.paymentVerified),
      payment_amount: authoritativeAmount,
      provisioning_status: 'pending_provisioning',
      provisioning_reference: input.paymentReference?.trim() || null,
      status: 'Pending Allocation',
      assigned_staff_id: actor.id,
      assigned_staff_name: actor.full_name,
      allocated_by: actor.id,
      remarks: input.remarks?.trim() || null,
    })
    .select('*')
    .single();

  if (allocErr || !alloc) {
    throw new Error(allocErr?.message || 'Failed to create SAP server allocation.');
  }

  return { customer, allocation: alloc, pricing: { amount: authoritativeAmount } };
}
