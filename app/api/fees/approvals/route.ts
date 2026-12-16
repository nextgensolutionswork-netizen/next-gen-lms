import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import {
  getFeeApprovalFilterOptions,
  normalizePaymentStatusFilter,
  queryFeeApprovalPayments,
  type PaymentSortField,
  type SortDirection,
} from '@/lib/services/fee-approvals-query-service';
import type { PaymentDatePreset } from '@/lib/utils/kolkata-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseOptionalNumber(val: string | null): number | undefined {
  if (val === null || val.trim() === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function parseSortBy(val: string | null): PaymentSortField {
  if (val === 'student_name' || val === 'amount_paid' || val === 'payment_date' || val === 'created_at') {
    return val;
  }
  return 'payment_date';
}

function parseSortDir(val: string | null): SortDirection {
  return val === 'asc' ? 'asc' : 'desc';
}

function parseDatePreset(val: string | null): PaymentDatePreset {
  if (
    val === 'today' ||
    val === 'this_week' ||
    val === 'this_month' ||
    val === 'last_month' ||
    val === 'custom'
  ) {
    return val;
  }
  return 'all';
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['counsellor', 'accountant', 'admin', 'super_admin'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Fee approval access required.' },
        { status: 403 }
      );
    }

    const sp = request.nextUrl.searchParams;
    const includeOptions = sp.get('includeOptions') === 'true' || sp.get('options') === 'true';
    const rawLimit = parseOptionalNumber(sp.get('pageSize') ?? sp.get('limit')) ?? 25;
    const limit = Math.min(Math.max(Math.floor(rawLimit), 1), 100);
    const rawPage = parseOptionalNumber(sp.get('page'));
    const rawOffset = parseOptionalNumber(sp.get('offset'));
    const offset =
      rawOffset !== undefined
        ? Math.max(0, Math.floor(rawOffset))
        : rawPage !== undefined && rawPage > 0
          ? (Math.floor(rawPage) - 1) * limit
          : 0;

    const includeEmailParam = sp.get('includeEmailDeliveries');
    const includeExternalSapParam = sp.get('includeExternalSap');

    const params = {
      studentQuery: sp.get('student') || undefined,
      phoneQuery: sp.get('phone') || undefined,
      globalSearch: sp.get('q') || undefined,
      amountExact: parseOptionalNumber(sp.get('amountExact')),
      amountMin: parseOptionalNumber(sp.get('amountMin')),
      amountMax: parseOptionalNumber(sp.get('amountMax')),
      datePreset: parseDatePreset(sp.get('datePreset')),
      dateFrom: sp.get('dateFrom') || undefined,
      dateTo: sp.get('dateTo') || undefined,
      accountHolder: sp.get('accountHolder') || undefined,
      counsellor: sp.get('counsellor') || undefined,
      institute: sp.get('institute') || undefined,
      status: normalizePaymentStatusFilter(sp.get('status')),
      sortBy: parseSortBy(sp.get('sortBy')),
      sortDir: parseSortDir(sp.get('sortDir')),
      limit,
      offset,
      ...(includeEmailParam !== null ? { includeEmailDeliveries: includeEmailParam === 'true' } : {}),
      ...(includeExternalSapParam !== null ? { includeExternalSap: includeExternalSapParam === 'true' } : {}),
    };

    const [result, options] = await Promise.all([
      queryFeeApprovalPayments(actor, params),
      includeOptions ? getFeeApprovalFilterOptions(actor) : Promise.resolve(undefined),
    ]);

    return NextResponse.json(
      {
        success: true,
        ...result,
        ...(options ? { options } : {}),
      },
      {
        headers: {
          'Cache-Control': 'private, no-store, max-age=0',
        },
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load fee approvals.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden')
        ? 403
        : 500;
    return NextResponse.json(
      { success: false, error: message },
      { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  }
}
