import { normalizePaymentFields, actualPaymentDate } from '@/lib/services/payment-entry-rules';
import { authorizedLead } from '@/lib/services/lead-security';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import {
  createAdmissionWorkflow,
  CreateAdmissionInput,
  normalizeAdmissionTrainingMode,
} from '@/lib/services/admission-service';
import {
  validatePhoneNumber,
  validateAlternatePhoneNumber,
  detectPhoneValidationCountry,
} from '@/lib/utils/phone-validation';
import {
  ADMISSION_READ_ROLES,
  ADMISSION_WRITE_ROLES,
  assertAdmissionAccess,
  resolveAdmissionScope,
  resolveCounsellorTeamMembers,
  validateAdmissionRegistrationOwnership,
} from '@/lib/auth/admission-access';
import { validateCounsellorAssignment } from '@/lib/services/counsellor-service';
import { recordAuditLog } from '@/lib/services/audit-service';
import { canAccessInstituteRecord, getActorAllowedInstitutes, isActorUnrestrictedInstitute, normalizeRequestedInstituteId, tenantId } from '@/lib/auth/tenant';
import {
  buildExcludedPaymentIdsForAdmissionDate,
  getEffectiveAdmissionDate,
  getEffectiveAdmissionMonth,
  unifyDualLedgerPayments,
} from '@/lib/utils/dashboard-metrics';
import { resolveValidatedReceivingBankAccount } from '@/lib/utils/bank-autofill';
import { store } from '@/lib/services/data-store';
import { idempotencyService } from '@/lib/services/idempotency-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  student_name: z.string().min(1),
  phone: z.string().min(1),
  email: z.string().email(),
  course_id: z.string().min(1),
  course_fee: z.number().finite().positive(),
  discount: z.number().finite().nonnegative().default(0),
  discount_reason: z.string().trim().max(500).optional(),
  collect_initial_payment: z.boolean().optional(),
  initial_payment_amount: z.number().finite().nonnegative().optional(),
  payment_mode: z.enum([
    'Cash',
    'UPI',
    'Credit Card',
    'Debit Card',
    'Net Banking',
    'Bank Transfer',
    'Cheque',
  ]).optional(),
  payment_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(
      (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
      'Invalid payment date'
    )
    .optional(),
  transaction_reference: z.string().trim().max(200).nullable().optional(),
  bank_upi_reference: z.string().trim().max(200).optional(),
  payment_proof_url: z
    .string()
    .max(4096)
    .refine(
      (v) => !v || v.startsWith('/api/fees/proof?path=') || /^https:\/\//i.test(v),
      'Attach valid payment proof'
    )
    .optional(),
  alternate_phone: z.string().trim().max(50).optional(),
  photo_url: z.string().max(4096).optional(),
  our_bank_profile_id: z.string().trim().max(200).optional(),
  our_bank_name: z.string().trim().max(200).optional(),
  our_bank_account_name: z.string().trim().max(200).optional(),
  our_bank_account_id: z.string().trim().max(100).optional(),
  our_upi_details: z.string().trim().max(200).optional(),
  idempotency_key: z.string().trim().max(200).optional(),
  payment_plan: z.string().optional(),
  counsellor_id: z.string().optional(),
}).passthrough();

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_READ_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission access required.');
    }

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

    const snapshot = await paymentTransaction(
      actor,
      () => {
        const visible = visibleWorkflowSnapshot(actor, teamMembers);
        const userNameById = new Map(
          (store.users || []).filter((u) => u.full_name).map((u) => [u.id, u.full_name])
        );
        const unifiedPayments = unifyDualLedgerPayments(
          visible.payments || [],
          visible.studentPayments || [],
          {
            students: visible.students || [],
            courses: store.courses || [],
            studentFees: visible.studentFees || [],
            feeAccounts: visible.feeAccounts || [],
            receipts: visible.receipts || [],
            refunds: store.studentRefunds || [],
          }
        );
        const excludedPaymentIds = buildExcludedPaymentIdsForAdmissionDate(
          store.studentRefunds || [],
          visible.receipts || []
        );
        visible.admissions = (visible.admissions || []).map((adm: any) => {
          const effDate = getEffectiveAdmissionDate(adm, unifiedPayments, {
            excludedPaymentIds,
            feeAccounts: visible.feeAccounts || [],
            studentFees: visible.studentFees || [],
          });
          const effMonth = getEffectiveAdmissionMonth(adm, unifiedPayments, {
            excludedPaymentIds,
            feeAccounts: visible.feeAccounts || [],
            studentFees: visible.studentFees || [],
          });
          return {
            ...adm,
            effective_admission_date: effDate || adm.admission_date,
            admission_month: effMonth || undefined,
            counsellor_name:
              adm.counsellor_name?.trim() ||
              (adm.counsellor_id ? userNameById.get(adm.counsellor_id) : undefined) ||
              undefined,
          };
        });
        return visible;
      },
      true,
      true
    );

    return NextResponse.json(
      { success: true, snapshot, admissions: snapshot.admissions || [] },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Admission access denied.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden') || message.includes('Access denied')
        ? 403
        : /database|unavailable|failed to retrieve|bootstrap/i.test(message)
          ? 503
          : 500;
    return NextResponse.json(
      { success: false, error: message },
      { status }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_WRITE_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission registration requires counsellor access.');
    }

    let input: CreateAdmissionInput | undefined;
    let targetTenant = 'default';
    let authorizedLeadRecord: Awaited<ReturnType<typeof authorizedLead>> | undefined;
    try {
      input = schema.parse(normalizePaymentFields(await request.json())) as unknown as CreateAdmissionInput;
      targetTenant = actor.tenant_id || 'default';

      if (input.lead_id) {
        authorizedLeadRecord = await authorizedLead(input.lead_id, actor);
      }

      // Phase 1 Fail-Closed Containment: Do not allow snapshot-only admissions when normalized course master is missing in PostgreSQL
      if (isLiveSupabaseEnabled()) {
        const adminDb = createAdminClient();
        const { data: courseRow, error: courseErr } = await adminDb
          .from('courses')
          .select('id')
          .eq('id', input.course_id)
          .maybeSingle();
        if (courseErr) {
          throw new Error(`Authoritative course verification failed: ${courseErr.message}`);
        }
        if (!courseRow) {
          throw new Error('Selected course is unavailable in the authoritative database. Admission cannot be saved without a valid course master record.');
        }
      }

      const phoneCountry = detectPhoneValidationCountry(
        input.phone,
        (input as any).phone_country_code || (input as any).country_code
      );
      const phoneCheck = validatePhoneNumber(phoneCountry, input.phone, 'Phone number', true);
      if (!phoneCheck.isValid) {
        throw new Error(phoneCheck.error || 'Please enter a valid phone number.');
      }
      if (phoneCheck.normalized) {
        input.phone = phoneCheck.normalized;
      }
      if (input.alternate_phone && input.alternate_phone.trim()) {
        const explicitAltCountry =
          (input as any).alternate_phone_country_code || (input as any).alt_phone_country_code;
        const altCheck = explicitAltCountry
          ? validatePhoneNumber(
              detectPhoneValidationCountry(input.alternate_phone, explicitAltCountry),
              input.alternate_phone,
              'Alternate mobile number',
              false
            )
          : validateAlternatePhoneNumber(input.alternate_phone, 'Alternate mobile number');
        if (!altCheck.isValid) {
          throw new Error(altCheck.error || 'Please enter a valid alternate mobile number.');
        }
        if (altCheck.normalized) {
          input.alternate_phone = altCheck.normalized;
        }
      }
      input.training_mode = normalizeAdmissionTrainingMode(input.training_mode);
      if (!input.admission_date || !input.admission_date.trim()) {
        input.admission_date =
          input.collect_initial_payment && input.payment_date
            ? input.payment_date
            : actualPaymentDate();
      }
      const courseFeeNum = Number(input.course_fee);
      const discountNum = Number(input.discount) || 0;
      if (discountNum > courseFeeNum) {
        throw new Error(`Invalid discount: Discount (₹${discountNum}) cannot exceed the course fee (₹${courseFeeNum}).`);
      }
      if (discountNum * 100 > courseFeeNum * 20) {
        const maxDiscount = Math.floor(courseFeeNum * 20) / 100;
        throw new Error(
          `Invalid discount: Manual Course Fee discount cannot exceed 20% (₹${maxDiscount.toLocaleString('en-IN')}). No role-based override above 20% is permitted.`
        );
      }
      if (discountNum > 0 && !(input.discount_reason || '').trim()) {
        throw new Error('Discount reason is mandatory whenever a non-zero Course Fee discount is entered.');
      }
      if (input.initial_payment_amount && input.initial_payment_amount > 0) {
        const mode = input.payment_mode || 'UPI';
        if (mode !== 'Cash' && !/^[0-9]{5}$/.test((input.transaction_reference ?? '').trim())) {
          throw new Error('Please enter exactly 5 digits.');
        }
      }

      // Check idempotency only after input validations succeed
      if (input.idempotency_key) {
        const existing = await idempotencyService.acquireAsync(input.idempotency_key, actor.id, targetTenant, input, 'admission_create');
        if (existing.isExisting && existing.result) {
          return NextResponse.json(existing.result);
        }
      }
    } catch (valErr) {
      if (input?.idempotency_key) {
        await idempotencyService.failAsync(input.idempotency_key, actor.id, targetTenant, 'admission_create');
      }
      throw valErr;
    }

    // Resolve verified team members for counsellor_lead
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

    let responsePayload: Record<string, unknown>;
    try {
      // Enforce strict registration ownership: carry forward CRM lead's counsellor_id when omitted
      const effectiveRequestedCounsellorId =
        input.counsellor_id?.trim() || authorizedLeadRecord?.counsellor_id || undefined;
      const { counsellor_id: assignedCounsellorId, counsellor_name: assignedCounsellorName } =
        validateAdmissionRegistrationOwnership(actor, effectiveRequestedCounsellorId, store.users, teamMembers);

      const rawInputInst = input.institute_id?.trim() || null;
      const rawLeadInst = authorizedLeadRecord?.institute_id?.trim() || null;
      const canonInst = (v?: string | null) => {
        const clean = (v ?? '').trim();
        if (!clean) return null;
        return (normalizeRequestedInstituteId(clean) || clean).trim().toLowerCase();
      };
      if (rawInputInst && rawLeadInst && canonInst(rawInputInst) !== canonInst(rawLeadInst)) {
        throw new Error('Conflict: Selected institute does not match the linked CRM lead institute.');
      }

      const actorAllowedInsts = getActorAllowedInstitutes(actor);
      const actorIsUnrestricted = isActorUnrestrictedInstitute(actor);
      const enforceActorInst = !actorIsUnrestricted && (isLiveSupabaseEnabled() || actorAllowedInsts.length > 0);
      if (enforceActorInst) {
        if (actorAllowedInsts.length === 0) {
          throw new Error('Forbidden: You are not authorized to register admissions for the specified institute.');
        }
        if (!rawInputInst && !rawLeadInst && actorAllowedInsts.length > 1) {
          throw new Error('Ambiguous institute: Multiple institutes are assigned to your account. Please select a specific institute.');
        }
      }

      const targetInstituteId =
        rawInputInst ??
        rawLeadInst ??
        (!actorIsUnrestricted && actorAllowedInsts.length === 1 ? actorAllowedInsts[0] : actor.institute_id);

      if (enforceActorInst && targetInstituteId) {
        const okInst = actorAllowedInsts.some((id) => canonInst(id) === canonInst(targetInstituteId));
        if (!okInst) {
          throw new Error('Forbidden: You are not authorized to register admissions for the specified institute.');
        }
      }

      if (input.initial_payment_amount && input.initial_payment_amount > 0 && (input.payment_mode || 'UPI') !== 'Cash') {
        if (typeof input.our_bank_profile_id === 'string') {
          const validatedBank = resolveValidatedReceivingBankAccount({
            paymentMode: input.payment_mode || 'UPI',
            our_bank_profile_id: input.our_bank_profile_id,
            our_bank_name: input.our_bank_name,
            our_bank_account_name: input.our_bank_account_name,
            our_bank_account_id: input.our_bank_account_id,
            our_upi_details: input.our_upi_details,
            studentInstituteId: targetInstituteId || undefined,
            tenantId: targetTenant,
            actorAllowedInstitutes: actorIsUnrestricted ? null : actorAllowedInsts,
            requireSelection: true,
          });
          if (validatedBank) {
            Object.assign(input, validatedBank);
          }
        }
      }

      const data = await paymentTransaction(actor, async () => {
        const result = await createAdmissionWorkflow(
          {
            ...input,
            counsellor_id: assignedCounsellorId,
            counsellor_name: assignedCounsellorName,
            institute_id: targetInstituteId ?? undefined,
            institute_name: input.institute_name ?? authorizedLeadRecord?.institute_name ?? undefined,
          },
          actor.id,
          true
        );
        return { result, snapshot: visibleWorkflowSnapshot(actor, teamMembers) };
      });

      responsePayload = { success: true, ...data };
      if (input.idempotency_key) {
        await idempotencyService.completeAsync(input.idempotency_key, actor.id, targetTenant, responsePayload, 'admission_create');
      }
    } catch (txErr) {
      if (input?.idempotency_key) {
        await idempotencyService.failAsync(input.idempotency_key, actor.id, targetTenant, 'admission_create');
      }
      throw txErr;
    }

    emitSyncEvent('admissions', 'created', {
      entity_id: (responsePayload as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });
    emitSyncEvent('onboarding', 'created', {
      entity_id: (responsePayload as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });

    return NextResponse.json(responsePayload);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Admission failed.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status:
          message.startsWith('Unauthorized') && !message.startsWith('Unauthorized discount:')
            ? 401
            : message.startsWith('Forbidden')
            ? 403
            : message.startsWith('Conflict:')
            ? 409
            : message.startsWith('Database failure:') || message.startsWith('Payment database unavailable:')
            ? 500
            : (error as any)?.statusCode || 400,
      }
    );
  }
}

const assignCounsellorSchema = z.object({
  admission_id: z.string().min(1),
  counsellor_id: z.string().min(1),
});

export async function PATCH(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'counsellor_lead'].includes(actor.role)) {
      throw new Error('Forbidden: Only administrators or counsellor leads can assign admission counsellors.');
    }

    const { admission_id, counsellor_id } = assignCounsellorSchema.parse(await request.json());
    const targetTenant = tenantId(actor);
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const scope = await resolveAdmissionScope(actor, teamMembers);

    const data = await paymentTransaction(actor, async () => {
      const admission = (store.admissions || []).find(
        (a) => a.id === admission_id && tenantId(a) === targetTenant
      );
      if (!admission) {
        throw new Error('Admission record not found.');
      }
      assertAdmissionAccess(scope, admission);

      if (actor.role === 'counsellor_lead') {
        const allowedIds = new Set([actor.id, ...(teamMembers || [])]);
        if (!allowedIds.has(counsellor_id)) {
          throw new Error('Forbidden: Sales Leads can only assign admissions to themselves or verified team members.');
        }
      }

      const assigned = validateCounsellorAssignment(counsellor_id, store.users || [], targetTenant);

      if (isLiveSupabaseEnabled()) {
        const adminDb = createAdminClient();
        const { error: dbErr } = await adminDb
          .from('admissions')
          .update({
            counsellor_id: assigned.id,
            counsellor_name: assigned.full_name,
            updated_at: new Date().toISOString(),
          })
          .eq('id', admission.id)
          .eq('tenant_id', targetTenant);
        if (dbErr) {
          throw new Error(`Failed to update admission counsellor in database: ${dbErr.message}`);
        }
      }

      const oldValues = {
        counsellor_id: admission.counsellor_id ?? null,
        counsellor_name: admission.counsellor_name ?? null,
      };
      admission.counsellor_id = assigned.id;
      admission.counsellor_name = assigned.full_name;
      admission.updated_at = new Date().toISOString();

      for (const stu of store.students || []) {
        if (stu.admission_id === admission.id) {
          stu.counsellor_id = assigned.id;
          stu.counsellor_name = assigned.full_name;
        }
      }
      for (const fa of store.feeAccounts || []) {
        if (fa.admission_id === admission.id) {
          (fa as any).counsellor_id = assigned.id;
        }
      }
      for (const sf of store.studentFees || []) {
        if (sf.enrollment_id === admission.id || sf.admission_number === admission.admission_number) {
          sf.counsellor_id = assigned.id;
          sf.counsellor_name = assigned.full_name;
        }
      }

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action: 'ADMISSION_COUNSELLOR_ASSIGNED',
        module: 'ADMISSIONS',
        record_id: admission.id,
        old_value: oldValues,
        new_value: { counsellor_id: assigned.id, counsellor_name: assigned.full_name },
      });

      return { admission, snapshot: visibleWorkflowSnapshot(actor, teamMembers) };
    });

    emitSyncEvent('admissions', 'updated', {
      entity_id: admission_id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });

    return NextResponse.json({ success: true, ...data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Counsellor assignment failed.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : message.includes('not found')
          ? 404
          : 400,
      }
    );
  }
}
