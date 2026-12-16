import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { loadDashboardRelationalData } from '@/lib/services/dashboard-data-loader';
import {
  DashboardPeriod,
  DateRange,
  validateDateRange,
  getPeriodDateBoundaries,
  formatDisplayDateRange,
} from '@/lib/utils/dashboard-metrics';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import { getInstitutes } from '@/lib/services/institute-service';
import { getUpcomingPaymentDues } from '@/lib/services/upcoming-dues-service';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DASHBOARD_METRICS_CACHE_TTL_MS = 15_000;
const dashboardMetricsCache = new Map<string, { payload: any; expiresAt: number }>();

function safeAmount(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);

    // Role-based access control (RBAC):
    // Students must never view executive financial & operations metrics
    if (actor.role === 'student') {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Students are not authorized to view financial and executive dashboard metrics.',
        },
        { status: 403 }
      );
    }

    const authorizedRoles = ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead', 'onboarding_team'];
    if (!authorizedRoles.includes(actor.role)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Insufficient privileges to view executive dashboard metrics.',
        },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const rawPeriod = (searchParams.get('period') || 'month').toLowerCase();
    const period: DashboardPeriod = ['today', 'week', 'month', 'last_month', 'all', 'custom'].includes(rawPeriod)
      ? (rawPeriod as DashboardPeriod)
      : 'month';

    const startDate = searchParams.get('start_date') || undefined;
    const endDate = searchParams.get('end_date') || undefined;
    const courseId = searchParams.get('course_id') || 'All';
    const instituteId = searchParams.get('institute_id') || 'All';
    const timeZone = getInstituteTimezone();

    let customRange: DateRange | null = null;

    if (period === 'custom' || (startDate && endDate)) {
      const validation = validateDateRange(startDate, endDate);
      if (!validation.isValid) {
        return NextResponse.json(
          {
            success: false,
            error: validation.error || 'Invalid date range provided.',
          },
          { status: 400 }
        );
      }
      customRange = {
        startDate: startDate!,
        endDate: endDate!,
      };
    }

    const liveMode = isLiveSupabaseEnabled() && !process.env.VITEST;
    const cacheKey = `${actor.tenant_id || 'default'}:${actor.id}:${actor.role}:${period}:${startDate || ''}:${endDate || ''}:${courseId}:${instituteId}`;
    if (liveMode) {
      const cached = dashboardMetricsCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return NextResponse.json(cached.payload, {
          headers: {
            'Cache-Control': 'private, no-cache, no-store, must-revalidate',
          },
        });
      }
    }

    const dashboardData = await loadDashboardRelationalData(actor, {
      includeCourses: true,
      includeBatches: true,
      includeExpenses: true,
      includeJobs: true,
      includeSapAllocations: true,
      includeLeads: true,
    });

    const tenantId = actor.tenant_id;
    const filterTenant = <T extends Record<string, any>>(records: readonly T[]): T[] => {
      if (!tenantId) return records as T[];
      return records.filter((r) => !r.tenant_id || r.tenant_id === tenantId) as T[];
    };

    const liveInstitutes = getInstitutes();
    const {
      courses: liveCourses,
      batches: liveBatches,
      batchStudents: liveBatchStudents,
      expenses: liveExpenses,
      jobOpenings: liveJobOpenings,
      sapAllocations: liveSapAllocations,
      leads,
      unavailableModules,
    } = dashboardData;

    const aggregated = computeExecutiveDashboardMetrics({
      period,
      customRange,
      courseId,
      instituteId,
      tenantId: tenantId || 'default',
      timeZone,
      institutes: liveInstitutes,
      courses: liveCourses,
      students: dashboardData.students,
      admissions: dashboardData.admissions,
      feeAccounts: dashboardData.feeAccounts,
      payments: dashboardData.payments,
      studentPayments: dashboardData.studentPayments,
      studentFees: dashboardData.studentFees,
      receipts: dashboardData.receipts,
      expenses: filterTenant(liveExpenses),
      leads,
      batches: liveBatches,
      batchStudents: liveBatchStudents,
      sapAllocations: liveSapAllocations,
      jobOpenings: liveJobOpenings,
    });

    const boundaries = getPeriodDateBoundaries(period, customRange, new Date(), timeZone);

    let upcomingDues: any[] = [];
    let totalUpcomingDueAmount = 0;
    if (['super_admin', 'admin', 'accountant', 'counsellor'].includes(actor.role)) {
      try {
        const duesRes = getUpcomingPaymentDues(actor);
        upcomingDues = duesRes.dues || [];
        totalUpcomingDueAmount = upcomingDues.reduce((sum, d) => sum + safeAmount(d.due_amount), 0);
      } catch {
        upcomingDues = [];
        totalUpcomingDueAmount = 0;
      }
    }

    const responsePayload = {
        success: true,
        period,
        dateRange: {
          startDate: boundaries.startDate || customRange?.startDate,
          endDate: boundaries.endDate || customRange?.endDate,
          formattedLabel:
            period === 'custom' && customRange
              ? formatDisplayDateRange(customRange.startDate, customRange.endDate)
              : undefined,
        },
        timeZone,
        metrics: {
          collections: {
            periodCollections: aggregated.periodCollections,
            transactionCount: aggregated.periodApprovedPayments.length,
          },
          instituteBreakdown: aggregated.instituteBreakdown,
          instituteTotalCollections: aggregated.instituteTotalCollections,
          instituteTotalAdmissions: aggregated.instituteTotalAdmissions,
          monthlyAdmissionsBreakdown: aggregated.monthlyAdmissionsBreakdown,
          counsellorAdmissionsBreakdown: aggregated.counsellorAdmissionsBreakdown,
          expenses: {
            periodExpenses: aggregated.periodExpenses,
            count: aggregated.periodExpensesList.length,
          },
          netOperatingBalance: aggregated.netOperatingBalance,
          outstandingFees: {
            totalOutstanding: aggregated.totalOutstanding,
            pendingAmountInPeriod: aggregated.pendingAmountInPeriod,
            pendingAccountsCount: aggregated.pendingAccounts.length,
          },
          paymentApproval: aggregated.paymentApprovalMetrics,
          enrollment: aggregated.enrollmentMetrics,
          leads: {
            totalLeads: aggregated.totalLeads,
            convertedLeads: aggregated.convertedLeads,
            conversionRate: aggregated.conversionRate,
          },
          courseBreakdown: aggregated.courseBreakdown,
          sapServerMetrics: aggregated.sapServerMetrics,
          lifetime: {
            totalStudents: aggregated.totalStudents,
            activeStudents: aggregated.activeStudents,
            inactiveStudents: aggregated.inactiveStudents,
            completedStudents: aggregated.completedStudents,
            totalCourses: aggregated.totalCourses,
            activeBatches: unavailableModules.includes('batches') ? null : aggregated.activeBatches,
            upcomingDemos: unavailableModules.includes('leads') ? null : aggregated.upcomingDemos,
            activeJobOpenings: unavailableModules.includes('job_openings') ? null : aggregated.activeJobOpenings,
          },
        },
        unavailableModules,
        courses: liveCourses.map((c: any) => ({ id: c.id, course_name: c.course_name })),
        recentVerifiedCollections: aggregated.recentVerifiedCollections,
        recentAdmissions: aggregated.periodAdmissions.slice(0, 5),
        recentExpenses: aggregated.periodExpensesList.slice(0, 5),
        upcomingDues,
        totalUpcomingDueAmount,
    };
    if (liveMode) {
      if (dashboardMetricsCache.size > 200) dashboardMetricsCache.clear();
      dashboardMetricsCache.set(cacheKey, { payload: responsePayload, expiresAt: Date.now() + DASHBOARD_METRICS_CACHE_TTL_MS });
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
    const message = error?.message || 'Failed to calculate dashboard metrics.';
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
