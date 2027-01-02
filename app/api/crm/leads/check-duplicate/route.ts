import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { requireCrmActor } from '@/lib/auth/lead-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { findDuplicateLeadByPhone } from '@/lib/utils/phone-validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    requireCrmActor(actor);

    const phone = request.nextUrl.searchParams.get('phone') || '';
    const countryCode = request.nextUrl.searchParams.get('country_code') || '+91';
    const excludeId = request.nextUrl.searchParams.get('exclude_id') || undefined;

    if (!phone.trim()) {
      return NextResponse.json({ success: true, exists: false });
    }

    const activeTenant = tenantId(actor);
    const allTenantLeads = isLiveSupabaseEnabled()
      ? ((
          await createAdminClient()
            .from('leads')
            .select('id, lead_code, full_name, phone, country_code, stage, counsellor_name, tenant_id')
            .eq('tenant_id', activeTenant)
            .limit(5000)
        ).data || store.leads)
      : store.leads;

    const dup = findDuplicateLeadByPhone(
      allTenantLeads as any[],
      phone,
      countryCode,
      excludeId,
      activeTenant
    );

    if (!dup) {
      return NextResponse.json({ success: true, exists: false });
    }

    return NextResponse.json({
      success: true,
      exists: true,
      duplicate: {
        id: dup.id,
        full_name: dup.full_name,
        stage: dup.stage,
        counsellor_name: dup.counsellor_name || null,
      },
    });
  } catch (err: any) {
    const message = err?.message || 'Failed to check duplicate lead.';
    const status = message.startsWith('Unauthorized') ? 401 : message.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
