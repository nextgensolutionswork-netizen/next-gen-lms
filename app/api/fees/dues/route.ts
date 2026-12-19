import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import {
  computeDuesPaymentKpis,
  getAllPaymentDues,
  type DuesPaymentKpis,
} from '@/lib/services/upcoming-dues-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function fetchLivePaymentKpis(actorTenant: string): Promise<DuesPaymentKpis | null> {
  if (!isLiveSupabaseEnabled()) return null;
  const admin = createAdminClient();
  const batchSize = 1000;
  const allRows: Array<{ amount?: number | string | null; status?: string | null; verification_status?: string | null }> = [];
  let offset = 0;

  while (true) {
    const { data, error } = await admin
      .from('payments')
      .select('amount,status,verification_status')
      .eq('tenant_id', actorTenant)
      .range(offset, offset + batchSize - 1);

    if (error) {
      throw new Error(`Failed to fetch payment KPIs: ${error.message}`);
    }
    if (!Array.isArray(data) || data.length === 0) break;
    allRows.push(...data);
    if (data.length < batchSize) break;
    offset += batchSize;
  }

  return computeDuesPaymentKpis(allRows);
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);

    // Enforce role authorization server-side
    const authorizedRoles = ['super_admin', 'admin', 'accountant', 'counsellor'];
    if (!authorizedRoles.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You do not possess authorization to view student payment due dates.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const scopeParam = searchParams.get('scope');
    const scope = scopeParam === 'next3days' ? 'next3days' : 'all';
    const search = searchParams.get('search') || undefined;
    const statusParam = searchParams.get('status');
    const statusFilter = (statusParam as any) || 'all';
    const courseId = searchParams.get('course_id') || undefined;
    const startDate = searchParams.get('start_date') || undefined;
    const endDate = searchParams.get('end_date') || undefined;
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('page_size') || '10', 10);

    const rawBaseDate =
      searchParams.get('base_date') ||
      searchParams.get('as_of') ||
      request.headers.get('x-reference-date') ||
      request.headers.get('x-base-date') ||
      undefined;

    let baseDate: Date | undefined = undefined;
    if (rawBaseDate) {
      const parsed = new Date(rawBaseDate);
      if (!isNaN(parsed.getTime())) {
        baseDate = parsed;
      }
    }

    const isFinanceRole = ['super_admin', 'admin', 'accountant'].includes(actor.role);
    const [result, livePaymentKpis] = await Promise.all([
      Promise.resolve(
        getAllPaymentDues(actor, {
          scope,
          search,
          statusFilter,
          courseId,
          startDate,
          endDate,
          page,
          pageSize,
          baseDate,
        })
      ),
      isFinanceRole ? fetchLivePaymentKpis(tenantId(actor) || 'default') : Promise.resolve(null),
    ]);

    if (livePaymentKpis && result.summary) {
      result.summary.pendingPaymentsAmount = livePaymentKpis.pendingPaymentsAmount;
      result.summary.pendingPaymentsCount = livePaymentKpis.pendingPaymentsCount;
      result.summary.verifiedCollectionsAmount = livePaymentKpis.verifiedCollectionsAmount;
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'private, no-cache, no-store, must-revalidate',
      },
    });
  } catch (error: any) {
    const message = error?.message || 'Failed to retrieve student payment due dates.';
    const status = message.startsWith('Unauthorized') ? 401 : /Forbidden|Access denied/i.test(message) ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
