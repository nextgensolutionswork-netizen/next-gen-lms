import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { loadDashboardRelationalData } from '@/lib/services/dashboard-data-loader';
import { getUpcomingPaymentDues } from '@/lib/services/upcoming-dues-service';
import { computeDashboardEnhancements } from '@/lib/services/dashboard-enhancements-service';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

    const timeZone = getInstituteTimezone();
    const dashboardData = await loadDashboardRelationalData(actor, {
      includeCourses: true,
      includeLeads: true,
    });

    let duesRes: { dues: any[]; asOfDate: string } = { dues: [], asOfDate: '' };
    try {
      duesRes = getUpcomingPaymentDues(actor);
    } catch {
      duesRes = { dues: [], asOfDate: '' };
    }

    const enhancements = computeDashboardEnhancements({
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
      timeZone,
    });

    return NextResponse.json(
      {
        success: true,
        data: enhancements,
      },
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

