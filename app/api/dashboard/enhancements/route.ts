import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { resolveCounsellorTeamMembers } from '@/lib/auth/admission-access';
import { CRM_ROLES } from '@/lib/auth/lead-access';
import { getLeads } from '@/lib/services/crm-service';
import { store } from '@/lib/services/data-store';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { getUpcomingPaymentDues } from '@/lib/services/upcoming-dues-service';
import { computeDashboardEnhancements } from '@/lib/services/dashboard-enhancements-service';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';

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
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const db = isLiveSupabaseEnabled() ? createAdminClient() : null;

    const [scopedSnapshot, coursesRes, leads] = await Promise.all([
      paymentTransaction(actor, () => visibleWorkflowSnapshot(actor, teamMembers), true, true),
      db ? db.from('courses').select('*') : Promise.resolve({ data: null, error: null }),
      CRM_ROLES.includes(actor.role)
        ? getLeads({}, actor).catch(() => [] as any[])
        : Promise.resolve([] as any[]),
    ]);

    let duesRes: { dues: any[]; asOfDate: string } = { dues: [], asOfDate: '' };
    try {
      duesRes = getUpcomingPaymentDues(actor);
    } catch {
      duesRes = { dues: [], asOfDate: '' };
    }

    store.reconcileDualLedgers();
    const liveCourses =
      Array.isArray(coursesRes.data) && coursesRes.data.length > 0
        ? (coursesRes.data as any[])
        : store.courses || [];

    const enhancements = computeDashboardEnhancements({
      courses: liveCourses,
      students: scopedSnapshot.students || [],
      admissions: scopedSnapshot.admissions || [],
      feeAccounts: scopedSnapshot.feeAccounts || [],
      payments: scopedSnapshot.payments || [],
      studentPayments: scopedSnapshot.studentPayments || [],
      studentFees: scopedSnapshot.studentFees || [],
      receipts: scopedSnapshot.receipts || [],
      leads,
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

