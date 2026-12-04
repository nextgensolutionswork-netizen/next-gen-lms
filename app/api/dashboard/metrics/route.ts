import { NextRequest, NextResponse } from 'next/server';
import { getLeads } from '@/lib/services/crm-service';
import { canAccessInstituteRecord, isActorUnrestrictedInstitute, resolveAuthorizedInstituteFilter } from '@/lib/auth/tenant';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { store } from '@/lib/services/data-store';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { resolveCounsellorTeamMembers } from '@/lib/auth/admission-access';
import {
  DashboardPeriod,
  DateRange,
  validateDateRange,
  getPeriodDateBoundaries,
  formatDisplayDateRange,
} from '@/lib/utils/dashboard-metrics';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import { getInstituteTimezone } from '@/lib/utils/schedule-date';
import { maskBankAccountFieldsForRole } from '@/lib/utils/bank-autofill';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
    const rawInstituteParam = searchParams.get('institute_id') || 'All';
    const authorizedInstitutes = resolveAuthorizedInstituteFilter(actor, rawInstituteParam);
    const instituteId =
      authorizedInstitutes === null
        ? rawInstituteParam
        : authorizedInstitutes.length === 1
        ? authorizedInstitutes[0]
        : 'All';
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

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const scopedSnapshot = await paymentTransaction(
      actor,
      () => visibleWorkflowSnapshot(actor, teamMembers),
      true,
      true
    );

    // Reconcile data stores
    store.reconcileDualLedgers();

    // Hydrate authoritative courses, batches, batch_students, expenses, and job_openings when live Supabase is enabled
    let liveCourses = store.courses || [];
    let liveBatches = store.batches || [];
    let liveBatchStudents: any[] = (store as any).batchStudents || [];
    let liveExpenses = store.expenses || [];
    let liveJobOpenings = store.jobOpenings || [];
    const unavailableModules: string[] = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [coursesRes, batchesRes, batchStudentsRes, expensesRes, jobsRes] = await Promise.all([
        db.from('courses').select('*'),
        db.from('batches').select('*'),
        db.from('batch_students').select('batch_id, student_id, status'),
        db.from('expenses').select('*').eq('tenant_id', actor.tenant_id || 'default'),
        db.from('job_openings').select('*'),
      ]);
      // Critical financial & catalog queries must fail loudly (never silently return 0)
      if (coursesRes.error) {
        console.error('[DashboardMetricsAPI] courses query failed:', coursesRes.error.message);
        throw new Error('Database unavailable: Failed to load courses.');
      }
      if (expensesRes.error) {
        console.error('[DashboardMetricsAPI] expenses query failed:', expensesRes.error.message);
        throw new Error('Database unavailable: Failed to load expenses.');
      }
      if (Array.isArray(coursesRes.data) && coursesRes.data.length > 0) liveCourses = coursesRes.data as any[];
      liveExpenses = (expensesRes.data || []) as any[];

      // Non-critical operational modules degrade gracefully without breaking financial dashboard
      if (batchesRes.error) {
        console.error('[DashboardMetricsAPI] batches query failed:', batchesRes.error.message);
        unavailableModules.push('batches');
        liveBatches = [];
      } else {
        liveBatches = (batchesRes.data || []) as any[];
      }

      if (batchStudentsRes.error) {
        console.error('[DashboardMetricsAPI] batch_students query failed:', batchStudentsRes.error.message);
        liveBatchStudents = [];
      } else {
        liveBatchStudents = (batchStudentsRes.data || []) as any[];
      }

      if (jobsRes.error) {
        console.error('[DashboardMetricsAPI] job_openings query failed:', jobsRes.error.message);
        unavailableModules.push('job_openings');
        liveJobOpenings = [];
      } else {
        liveJobOpenings = (jobsRes.data || []) as any[];
      }
    }

    const tenantId = actor.tenant_id;
    const filterTenant = <T extends Record<string, any>>(records: readonly T[]): T[] => {
      if (!tenantId) return [];
      return records.filter((r) => r.tenant_id === tenantId) as T[];
    };

    const scopeJobsByTenantAndInstitute = (jobs: readonly any[]): any[] =>
      jobs.filter((j) => {
        if (j.tenant_id && tenantId && j.tenant_id !== tenantId) return false;
        if (j.institute_id && !canAccessInstituteRecord(actor, { tenant_id: j.tenant_id || tenantId, institute_id: j.institute_id })) {
          return false;
        }
        return true;
      });

    let leads: any[] = [];
    if (['super_admin', 'admin', 'counsellor_lead', 'counsellor'].includes(actor.role)) {
      try {
        leads = await getLeads({}, actor);
      } catch (leadErr: any) {
        console.error('[DashboardMetricsAPI] leads query failed:', leadErr?.message || leadErr);
        unavailableModules.push('leads');
      }
    }

    const canViewInstitutionalExpenses = ['super_admin', 'admin', 'accountant'].includes(actor.role);
    const stuInstMap = new Map((scopedSnapshot.students || []).map((s: any) => [s.id, s.institute_id]));
    const admInstMap = new Map((scopedSnapshot.admissions || []).map((a: any) => [a.id, a.institute_id]));
    const payInstMap = new Map(
      [...(scopedSnapshot.studentPayments || []), ...(scopedSnapshot.payments || [])].map((p: any) => [
        p.id,
        p.institute_id ||
          (p.student_id ? stuInstMap.get(p.student_id) : undefined) ||
          (p.enrollment_id ? admInstMap.get(p.enrollment_id) : undefined),
      ])
    );
    const filterInstRecords = <T extends Record<string, any>>(rows: readonly T[]): T[] => {
      if (isActorUnrestrictedInstitute(actor)) return [...rows];
      if (authorizedInstitutes === null) return [...rows];
      if (authorizedInstitutes.length === 0) return [];
      return rows.filter((r) => {
        const resolvedInst =
          r.institute_id ||
          (r.student_id ? stuInstMap.get(r.student_id) : undefined) ||
          (r.enrollment_id ? admInstMap.get(r.enrollment_id) : undefined) ||
          (r.admission_id ? admInstMap.get(r.admission_id) : undefined) ||
          (r.payment_id ? payInstMap.get(r.payment_id) : undefined);
        return Boolean(resolvedInst && authorizedInstitutes.includes(resolvedInst));
      });
    };

    const aggregated = computeExecutiveDashboardMetrics({
      period,
      customRange,
      courseId,
      instituteId,
      tenantId: tenantId || 'default',
      timeZone,
      courses: liveCourses,
      students: filterInstRecords(scopedSnapshot.students || []),
      admissions: filterInstRecords(scopedSnapshot.admissions || []),
      feeAccounts: filterInstRecords(scopedSnapshot.feeAccounts || []),
      payments: filterInstRecords(scopedSnapshot.payments || []),
      studentPayments: filterInstRecords(scopedSnapshot.studentPayments || []),
      studentFees: filterInstRecords(scopedSnapshot.studentFees || []),
      receipts: filterInstRecords(scopedSnapshot.receipts || []),
      studentRefunds: filterInstRecords((scopedSnapshot as any).studentRefunds || store.studentRefunds || []),
      expenses: canViewInstitutionalExpenses ? filterTenant(liveExpenses) : [],
      leads,
      batches: liveBatches,
      batchStudents: liveBatchStudents,
      sapAllocations: filterInstRecords(store.sapAllocations || []),
      jobOpenings: scopeJobsByTenantAndInstitute(liveJobOpenings),
    });

    const boundaries = getPeriodDateBoundaries(period, customRange, new Date(), timeZone);

    return NextResponse.json(
      {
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
          ...(canViewInstitutionalExpenses
            ? {
                expenses: {
                  periodExpenses: aggregated.periodExpenses,
                  count: aggregated.periodExpensesList.length,
                },
                netOperatingBalance: aggregated.netOperatingBalance,
              }
            : {}),
          outstandingFees: {
            totalOutstanding: aggregated.totalOutstanding,
            pendingAmountInPeriod: aggregated.pendingAmountInPeriod,
            pendingAccountsCount: aggregated.pendingAccounts.length,
          },
          paymentApproval: aggregated.paymentApprovalMetrics,
          enrollment: aggregated.enrollmentMetrics,
          admissionCohorts: aggregated.admissionCohorts,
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
            totalCourses: aggregated.totalCourses,
            activeBatches: unavailableModules.includes('batches') ? null : aggregated.activeBatches,
            upcomingDemos: unavailableModules.includes('leads') ? null : aggregated.upcomingDemos,
            activeJobOpenings: unavailableModules.includes('job_openings') ? null : aggregated.activeJobOpenings,
          },
        },
        unavailableModules,
        courses: liveCourses.map((c: any) => ({ id: c.id, course_name: c.course_name })),
        recentVerifiedCollections: aggregated.recentVerifiedCollections.map((rec: any) =>
          maskBankAccountFieldsForRole(rec, actor.role)
        ),
        recentAdmissions: aggregated.periodAdmissions.slice(0, 5),
        ...(canViewInstitutionalExpenses
          ? { recentExpenses: aggregated.periodExpensesList.slice(0, 5) }
          : {}),
      },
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
