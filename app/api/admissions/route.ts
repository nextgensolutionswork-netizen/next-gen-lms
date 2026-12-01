import { normalizePaymentFields } from '@/lib/services/payment-entry-rules';
import { authorizedLead } from '@/lib/services/lead-security';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { createAdmissionWorkflow, CreateAdmissionInput } from '@/lib/services/admission-service';
import { validatePhoneNumber, validateAlternatePhoneNumber } from '@/lib/utils/phone-validation';
import {
  ADMISSION_READ_ROLES,
  ADMISSION_WRITE_ROLES,
  resolveCounsellorTeamMembers,
  validateAdmissionRegistrationOwnership,
} from '@/lib/auth/admission-access';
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
  discount: z.number().finite().nonnegative(),
  collect_initial_payment: z.boolean().optional(),
  initial_payment_amount: z.number().finite().nonnegative().optional(),
  payment_mode: z.enum([
    'Cash',
    'UPI',
    'Card',
    'Other',
    'Payment Gateway',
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
      () => visibleWorkflowSnapshot(actor, teamMembers),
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

      const phoneCheck = validatePhoneNumber('IN', input.phone, 'Phone number', true);
      if (!phoneCheck.isValid) {
        throw new Error(phoneCheck.error || 'Please enter a valid phone number.');
      }
      if (input.alternate_phone && input.alternate_phone.trim()) {
        const altCheck = validateAlternatePhoneNumber(input.alternate_phone, 'Alternate mobile number');
        if (!altCheck.isValid) {
          throw new Error(altCheck.error || 'Please enter a valid alternate mobile number.');
        }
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
        idempotencyService.fail(input.idempotency_key, actor.id, targetTenant, 'admission_create');
      }
      throw valErr;
    }

    // Resolve verified team members for counsellor_lead
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

    // Enforce strict registration ownership: Counsellor must be assigned to themselves
    const { counsellor_id: assignedCounsellorId, counsellor_name: assignedCounsellorName } =
      validateAdmissionRegistrationOwnership(actor, input.counsellor_id, store.users, teamMembers);

    const data = await paymentTransaction(actor, async () => {
      const result = await createAdmissionWorkflow(
        {
          ...input,
          counsellor_id: assignedCounsellorId,
          counsellor_name: assignedCounsellorName,
          institute_id: input.institute_id ?? authorizedLeadRecord?.institute_id ?? undefined,
          institute_name: input.institute_name ?? authorizedLeadRecord?.institute_name ?? undefined,
        },
        actor.id,
        true
      );
      return { result, snapshot: visibleWorkflowSnapshot(actor, teamMembers) };
    });

    const responsePayload = { success: true, ...data };
    if (input.idempotency_key) {
      await idempotencyService.completeAsync(input.idempotency_key, actor.id, targetTenant, responsePayload, 'admission_create');
    }

    emitSyncEvent('admissions', 'created', {
      entity_id: (data as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });
    emitSyncEvent('onboarding', 'created', {
      entity_id: (data as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });

    return NextResponse.json(responsePayload);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Admission failed.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : (error as any)?.statusCode || 400,
      }
    );
  }
}
