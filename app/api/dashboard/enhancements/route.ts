import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { loadDashboardRelationalData } from '@/lib/services/dashboard-data-loader';
import { getUpcomingPaymentDues } from '@/lib/services/upcoming-dues-service';
import { computeDashboardEnhancements, type DashboardEnhancementsPayload } from '@/lib/services/dashboard-enhancements-service';
import type { DashboardPeriod, DateRange } from '@/lib/utils/dashboard-metrics';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  canManageWantsToRejoin,
  listRejoinCases,
} from '@/lib/services/student-revoke-rejoin-service';
import {
  getCachedDashboardEnhancements,
  setCachedDashboardEnhancements,
} from '@/lib/services/dashboard-cache';
import type { StudentAccessRejoinCase } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SUMMARY_PREVIEW_LIMIT = 10;

function trimEnhancementsForSummary(
  data: DashboardEnhancementsPayload,
  limit = SUMMARY_PREVIEW_LIMIT
): DashboardEnhancementsPayload {
  return {
    ...data,
    feeFollowupDays: data.feeFollowupDays.map((box) => ({
      ...box,
      items: box.items.slice(0, limit),
    })),
    courseWiseEnrollments: data.courseWiseEnrollments.map((bucket) => ({
      ...bucket,
      items: bucket.items.slice(0, limit),
    })),
    leadSummary: {
      ...data.leadSummary,
      allLeads: data.leadSummary.allLeads.slice(0, limit),
      thisMonthEnrollments: data.leadSummary.thisMonthEnrollments.slice(0, limit),
      pendingToConvert: data.leadSummary.pendingToConvert.slice(0, limit),
    },
    financialSummary: {
      ...data.financialSummary,
      thisMonthCollectionCount:
        data.financialSummary.thisMonthCollectionCount ?? data.financialSummary.thisMonthCollectionItems.length,
      thisMonthCollectionItems: data.financialSummary.thisMonthCollectionItems.slice(0, limit),
      thisMonthOutstandingCount:
        data.financialSummary.thisMonthOutstandingCount ?? data.financialSummary.thisMonthOutstandingItems.length,
      thisMonthOutstandingItems: data.financialSummary.thisMonthOutstandingItems.slice(0, limit),
      totalOutstandingCount:
        data.financialSummary.totalOutstandingCount ?? data.financialSummary.totalOutstandingItems.length,
      totalOutstandingItems: data.financialSummary.totalOutstandingItems.slice(0, limit),
    },
    hardBalance: {
      ...data.hardBalance,
      activeItems: data.hardBalance.activeItems.slice(0, limit),
      wantsToRejoinItems: data.hardBalance.wantsToRejoinItems.slice(0, limit),
      closedItems: data.hardBalance.closedItems.slice(0, limit),
    },
    salesVisualizations: {
      ...data.salesVisualizations,
      moduleWiseEnrollments: data.salesVisualizations.moduleWiseEnrollments.map((slice) => ({
        ...slice,
        items: slice.items.slice(0, limit),
      })),
      below5000Outstanding: data.salesVisualizations.below5000Outstanding.slice(0, limit),
    },
    rejectedAdmissions: data.rejectedAdmissions
      ? {
          ...data.rejectedAdmissions,
          items: data.rejectedAdmissions.items.slice(0, limit),
        }
      : undefined,
  };
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);

    if (actor.role === 'student') {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Students are not authorized to view executive dashboard metrics.',
        },
        { status: 403 }
      );
    }

    const authorizedRoles = [
      'super_admin',
      'admin',
      'accountant',
      'counsellor',
      'counsellor_lead',
      'onboarding_team',
    ];
    if (!authorizedRoles.includes(actor.role)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Insufficient privileges to view dashboard enhancements.',
        },
        { status: 403 }
      );
    }

    const url = new URL(request.url);
    const fullMode = url.searchParams.get('full') === 'true';
    const rawPeriod = url.searchParams.get('period') || 'month';
    const period: DashboardPeriod = (['today', 'week', 'month', 'last_month', 'all', 'custom'].includes(rawPeriod)
      ? rawPeriod
      : 'month') as DashboardPeriod;
    const startDate = url.searchParams.get('start_date') || '';
    const endDate = url.searchParams.get('end_date') || '';
    const customRange: DateRange | null =
      period === 'custom' && startDate && endDate ? { startDate, endDate } : null;
    const liveMode = isLiveSupabaseEnabled() && !process.env.VITEST;
    const cacheKey = `${actor.tenant_id || 'default'}:${actor.id}:${actor.role}:${period}:${startDate}:${endDate}:${fullMode ? 'full' : 'summary'}`;
    if (liveMode) {
      const cachedPayload = getCachedDashboardEnhancements(cacheKey);
      if (cachedPayload) {
        return NextResponse.json(cachedPayload, {
          headers: {
            'Cache-Control': 'private, no-cache, no-store, must-revalidate',
          },
        });
      }
    }

    const timeZone = getInstituteTimezone();
    const [dashboardData, rejoinCases] = await Promise.all([
      loadDashboardRelationalData(actor, {
        includeCourses: true,
        includeLeads: true,
      }),
      canManageWantsToRejoin(actor.role)
        ? listRejoinCases(actor, { view: 'wants_to_rejoin' }).catch(() => [] as StudentAccessRejoinCase[])
        : Promise.resolve([] as StudentAccessRejoinCase[]),
    ]);

    let duesRes: { dues: any[]; asOfDate: string } = { dues: [], asOfDate: '' };
    try {
      duesRes = getUpcomingPaymentDues(actor);
    } catch {
      duesRes = { dues: [], asOfDate: '' };
    }

    const computed = computeDashboardEnhancements({
      courses: dashboardData.courses,
      students: dashboardData.students,
      admissions: dashboardData.admissions,
      feeAccounts: dashboardData.feeAccounts,
      payments: dashboardData.payments,
      studentPayments: dashboardData.studentPayments,
      studentFees: dashboardData.studentFees,
      receipts: dashboardData.receipts,
      leads: dashboardData.leads,
      upcomingDues: duesRes.dues || [],
      rejoinCases,
      period,
      customRange,
      timeZone,
    });

    const enhancements = fullMode ? computed : trimEnhancementsForSummary(computed);
    const responsePayload = {
      success: true,
      summaryMode: !fullMode,
      data: enhancements,
    };

    if (liveMode) {
      setCachedDashboardEnhancements(cacheKey, responsePayload);
    }

    return NextResponse.json(
      responsePayload,
      {
        headers: {
          'Cache-Control': 'private, no-cache, no-store, must-revalidate',
        },
      }
    );
  } catch (error: any) {
    const message = error?.message || 'Failed to load dashboard enhancements.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden')
        ? 403
        : /database|unavailable|failed to load|bootstrap/i.test(message)
          ? 503
          : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

