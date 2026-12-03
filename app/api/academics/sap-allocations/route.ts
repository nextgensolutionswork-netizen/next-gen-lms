import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { recordAuditLog } from '@/lib/services/audit-service';
import { store } from '@/lib/services/data-store';
import {
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  confirmSapSystemProvisioning,
} from '@/lib/services/sap-entitlement-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import type { SapServerAllocation, Student } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const confirmSchema = z.object({
  action: z.literal('confirm_provisioning'),
  allocationId: z.string().min(1),
  sap_provisioned_confirmed: z.literal(true),
  provisioning_reference: z.string().trim().min(3).max(200),
  activation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const revealSchema = z.object({
  action: z.literal('reveal_credentials'),
  allocationId: z.string().min(1),
});

const postSchema = z.discriminatedUnion('action', [confirmSchema, revealSchema]);

function sanitizeAllocationListRow(alloc: SapServerAllocation): SapServerAllocation {
  return {
    ...alloc,
    sap_password: '',
    sap_user_id: alloc.status !== 'Pending Allocation' ? alloc.sap_user_id : 'PENDING',
  };
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'trainer', 'student'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: SAP allocation access requires authorized staff or student role.' },
        { status: 403 }
      );
    }

    let allocations: SapServerAllocation[] = [...(store.sapAllocations || [])];
    let students: Student[] = [...(store.students || [])];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [allocRes, stuRes] = await Promise.all([
        db.from('sap_server_allocations').select('*').order('created_at', { ascending: false }),
        db.from('students').select('id, user_id, tenant_id, institute_id'),
      ]);
      if (allocRes.error) {
        return NextResponse.json({ success: false, error: 'Failed to load SAP allocations.' }, { status: 500 });
      }
      allocations = (allocRes.data || []) as SapServerAllocation[];
      if (!stuRes.error && Array.isArray(stuRes.data)) {
        students = stuRes.data as Student[];
      }
    }

    const studentsById = new Map(students.map((s) => [s.id, s]));
    const visible = allocations
      .filter((alloc) => canActorAccessSapAllocation(actor, alloc, studentsById.get(alloc.student_id)))
      .map(sanitizeAllocationListRow);

    return NextResponse.json(
      { success: true, allocations: visible },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unauthorized';
    const status = msg.startsWith('Unauthorized') ? 401 : 403;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: CSRF origin validation failed.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const actor = await authenticatePaymentRequest(request);
    const raw = await request.json();
    const parsed = postSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid SAP allocation request.' },
        { status: 400 }
      );
    }

    if (parsed.data.action === 'reveal_credentials') {
      if (!['super_admin', 'admin', 'trainer', 'student'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Role is not permitted to retrieve SAP credentials.' },
          { status: 403 }
        );
      }

      const { allocationId } = parsed.data;
      let alloc: SapServerAllocation | undefined;
      let studentRecord: Student | undefined;

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: dbAlloc, error: fetchErr } = await db
          .from('sap_server_allocations')
          .select('*')
          .eq('id', allocationId)
          .maybeSingle();
        if (fetchErr || !dbAlloc) {
          return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
        }
        alloc = dbAlloc as SapServerAllocation;

        if (actor.role === 'student') {
          const { data: dbStu } = await db
            .from('students')
            .select('id, user_id, tenant_id, institute_id')
            .eq('id', alloc.student_id)
            .maybeSingle();
          studentRecord = (dbStu || undefined) as Student | undefined;
        }
      } else {
        alloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
        if (alloc && actor.role === 'student') {
          studentRecord = (store.students || []).find((s) => s.id === alloc!.student_id);
        }
      }

      if (!alloc) {
        return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
      }

      if (!canActorRevealSapCredentials(actor, alloc, studentRecord)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Allocation is not provisioned/active or actor lacks tenant/institute/student ownership.',
          },
          { status: 403 }
        );
      }

      const auditEntry = {
        user_id: actor.id,
        user_name: actor.full_name || actor.email || 'Authenticated User',
        user_role: actor.role,
        action: 'SAP_CREDENTIALS_ACCESSED',
        module: 'ACADEMICS',
        record_id: alloc.id,
        tenant_id: alloc.tenant_id || 'default',
        new_value: {
          access_type: 'API_REVEAL',
          student_id: alloc.student_id,
          sap_user_id: alloc.sap_user_id,
          institute_id: alloc.institute_id || null,
          status: alloc.status,
          provisioning_status: alloc.provisioning_status,
        },
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { error: auditErr } = await db.from('audit_logs').insert(auditEntry);
        if (auditErr) {
          return NextResponse.json(
            { success: false, error: 'Audit logging failed; credential retrieval denied.' },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      } else {
        await recordAuditLog(auditEntry);
      }

      return NextResponse.json(
        {
          success: true,
          sap_user_id: alloc.sap_user_id,
          sap_password: alloc.sap_password,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!['super_admin', 'admin', 'trainer'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorized SAP administrators or trainers can confirm SAP provisioning.' },
        { status: 403 }
      );
    }

    const { allocationId, provisioning_reference, activation_date } = parsed.data;
    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data: dbAlloc, error: fetchErr } = await db
        .from('sap_server_allocations')
        .select('*')
        .eq('id', allocationId)
        .maybeSingle();
      if (fetchErr || !dbAlloc) {
        return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
      }
      const typedAlloc = dbAlloc as SapServerAllocation;
      if (!canActorAccessSapAllocation(actor, typedAlloc)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP provisioning confirmation denied.' },
          { status: 403 }
        );
      }
      const existingIdx = (store.sapAllocations || []).findIndex((a) => a.id === allocationId);
      if (existingIdx >= 0) {
        store.sapAllocations[existingIdx] = typedAlloc;
      } else {
        store.sapAllocations.push(typedAlloc);
      }
    } else {
      const localAlloc = (store.sapAllocations || []).find((a) => a.id === allocationId);
      if (!localAlloc) {
        return NextResponse.json({ success: false, error: 'SAP allocation not found.' }, { status: 404 });
      }
      if (!canActorAccessSapAllocation(actor, localAlloc)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-tenant or cross-institute SAP provisioning confirmation denied.' },
          { status: 403 }
        );
      }
    }

    const updated = confirmSapSystemProvisioning(allocationId, actor.id, {
      sapProvisionedConfirmed: true,
      provisioningReference: provisioning_reference,
      activationDateYmd: activation_date,
    });

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { error: saveErr } = await db
        .from('sap_server_allocations')
        .update({
          sap_user_id: updated.sap_user_id,
          sap_password: updated.sap_password,
          provisioning_status: updated.provisioning_status,
          sap_provisioned_at: updated.sap_provisioned_at,
          provisioning_reference: updated.provisioning_reference,
          activated_at: updated.activated_at,
          valid_from: updated.valid_from || null,
          valid_to: updated.valid_to || null,
          status: updated.status,
          complimentary_consumed: updated.complimentary_consumed,
          allocated_by: updated.allocated_by,
          updated_at: updated.updated_at,
        })
        .eq('id', updated.id);
      if (saveErr) {
        return NextResponse.json({ success: false, error: 'Failed to persist SAP provisioning confirmation.' }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      allocation: sanitizeAllocationListRow(updated),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'SAP allocation operation failed.';
    const status = msg.startsWith('Unauthorized') ? 401 : msg.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
