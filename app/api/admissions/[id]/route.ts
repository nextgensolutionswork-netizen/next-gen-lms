import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  ADMISSION_READ_ROLES,
  resolveAdmissionScope,
  assertAdmissionAccess,
} from '@/lib/auth/admission-access';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import type { Admission } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_READ_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission access required.');
    }

    const rawId = (await params)?.id;
    if (!rawId || !rawId.trim()) {
      return NextResponse.json(
        { success: false, error: 'Admission ID or admission number is required' },
        { status: 400 }
      );
    }

    const cleanId = rawId.trim();

    // 1. Check in-memory / persistent store
    let admission = store.admissions.find(
      (a) =>
        a.id.toLowerCase() === cleanId.toLowerCase() ||
        a.admission_number.toLowerCase() === cleanId.toLowerCase() ||
        a.student_unique_id?.toLowerCase() === cleanId.toLowerCase()
    );

    // 2. Check Supabase safely if live database enabled (prevents .or() DSL injection and UUID cast errors)
    if (!admission && isLiveSupabaseEnabled()) {
      try {
        const supabase = createAdminClient();
        const actorTenant = tenantId(actor);
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
        const safeCode = /^[a-zA-Z0-9_-]{1,100}$/.test(cleanId) ? cleanId : null;

        if (isUuid) {
          const { data } = await supabase
            .from('admissions')
            .select('*')
            .eq('tenant_id', actorTenant)
            .eq('id', cleanId)
            .maybeSingle();
          if (data) admission = data as Admission;
        } else if (safeCode) {
          const { data } = await supabase
            .from('admissions')
            .select('*')
            .eq('tenant_id', actorTenant)
            .ilike('admission_number', safeCode)
            .maybeSingle();
          if (data) admission = data as Admission;
        }
      } catch (err) {
        console.warn('[AdmissionsGetById] Database query failed:', err);
      }
    }

    if (!admission) {
      return NextResponse.json(
        { success: false, error: `Admission "${cleanId}" not found in institutional records.` },
        { status: 404 }
      );
    }

    // Role-based authorization assertion
    const scope = await resolveAdmissionScope(actor);
    assertAdmissionAccess(scope, admission);

    return NextResponse.json(
      { success: true, admission },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Admission access denied.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : 500,
      }
    );
  }
}
