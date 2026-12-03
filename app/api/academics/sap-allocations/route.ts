import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { store } from '@/lib/services/data-store';
import {
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  confirmSapSystemProvisioning,
} from '@/lib/services/sap-entitlement-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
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

function sanitizeAllocationForActor(
  actor: Awaited<ReturnType<typeof authenticatePaymentRequest>>,
  alloc: SapServerAllocation,
  studentRecord?: Student | null
): SapServerAllocation {
  const canReveal = canActorRevealSapCredentials(actor, alloc, studentRecord);
  return {
    ...alloc,
    sap_password: canReveal ? alloc.sap_password : '',
    sap_user_id: canReveal || alloc.status !== 'Pending Allocation' ? alloc.sap_user_id : 'PENDING',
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
      .map((alloc) => sanitizeAllocationForActor(actor, alloc, studentsById.get(alloc.student_id)));

    return NextResponse.json({ success: true, allocations: visible });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unauthorized';
    const status = msg.startsWith('Unauthorized') ? 401 : 403;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'trainer'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only authorized SAP administrators or trainers can confirm SAP provisioning.' },
        { status: 403 }
      );
    }

    const raw = await request.json();
    const parsed = confirmSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid provisioning confirmation payload.' },
        { status: 400 }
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
      allocation: sanitizeAllocationForActor(actor, updated),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'SAP provisioning confirmation failed.';
    const status = msg.startsWith('Unauthorized') ? 401 : msg.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
