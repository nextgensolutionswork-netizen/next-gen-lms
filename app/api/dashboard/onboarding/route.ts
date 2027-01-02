import { NextRequest, NextResponse } from 'next/server';
import { ONBOARDING_CASE_WORKFLOW_COLUMNS, SAP_ALLOCATION_LIST_COLUMNS } from '@/lib/db/projections';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { listExternalSapServers } from '@/lib/services/external-sap-server-service';
import { normalizeOnboardingChecklist } from '@/lib/services/onboarding-service';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import { listRejoinCases } from '@/lib/services/student-revoke-rejoin-service';
import type { OnboardingCase, OnboardingChecklistKey, SapServerAllocation } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['onboarding_team', 'admin', 'super_admin'] as const;

const CHECKLIST_ITEMS: Array<{ key: OnboardingChecklistKey; label: string }> = [
  { key: 'batch_allocation', label: 'Batch Assignment' },
  { key: 'welcome_notification', label: 'Welcome Notification' },
  { key: 'lms_account_activation', label: 'Drive / LMS Access' },
  { key: 'server_access', label: 'Server Access' },
  { key: 'class_consultant_assignment', label: 'Class & Consultant Assignment' },
  { key: 'whatsapp_community', label: 'WhatsApp Community' },
  { key: 'whatsapp_group', label: 'WhatsApp Group' },
];

function getKolkataTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getPeriodCutoffYmd(period: string): string | null {
  const today = getKolkataTodayYmd();
  if (period === 'today') return today;
  const [y, m, d] = today.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (period === 'week') {
    const day = utc.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    return new Date(utc.getTime() + diff * 86400000).toISOString().slice(0, 10);
  }
  if (period === 'month') {
    return `${today.slice(0, 7)}-01`;
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor) || 'default';
    const { searchParams } = req.nextUrl;

    const period = searchParams.get('period') || 'all';
    const courseFilter = searchParams.get('course_id') || 'All';
    const trainingTypeFilter = searchParams.get('training_type') || 'All';

    let cases: OnboardingCase[] = [];
    let allocations: SapServerAllocation[] = [];
    let coursesList: Array<{ id: string; course_name: string }> = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [caseRes, allocRes, courseRes] = await Promise.all([
        db
          .from('onboarding_cases')
          .select(ONBOARDING_CASE_WORKFLOW_COLUMNS)
          .eq('tenant_id', actorTenant)
          .order('created_at', { ascending: false }),
        db
          .from('sap_server_allocations')
          .select(SAP_ALLOCATION_LIST_COLUMNS)
          .eq('tenant_id', actorTenant),
        getCachedCourseRead('course-list:name-asc', () =>
          db.from('courses').select('id, course_name').order('course_name', { ascending: true })
        ),
      ]);
      cases = (caseRes.data || []) as unknown as OnboardingCase[];
      allocations = (allocRes.data || []) as unknown as SapServerAllocation[];
      coursesList = (courseRes.data || []) as Array<{ id: string; course_name: string }>;
      const caseStudentIds = Array.from(new Set(cases.map((c) => c.student_id).filter(Boolean)));
      if (caseStudentIds.length > 0) {
        const { data: stuRows } = await db
          .from('students')
          .select('id, full_name, contact_id')
          .in('id', caseStudentIds);
        const stuList = Array.isArray(stuRows) ? stuRows : [];
        const stuById = new Map<string, any>(stuList.map((s: any) => [String(s.id), s]));
        const contactIds = Array.from(
          new Set(stuList.map((s: any) => s.contact_id).filter(Boolean))
        ) as string[];
        const contactNameById = new Map<string, string>();
        if (contactIds.length > 0) {
          const { data: cRows } = await db
            .from('contacts')
            .select('id, full_name')
            .in('id', contactIds);
          for (const ct of cRows || []) {
            if (ct?.id && ct?.full_name) contactNameById.set(String(ct.id), String(ct.full_name));
          }
        }
        cases = cases.map((c) => {
          const stu = c.student_id ? stuById.get(String(c.student_id)) : undefined;
          const liveName =
            (stu?.contact_id ? contactNameById.get(String(stu.contact_id)) : undefined) ||
            stu?.full_name ||
            c.student_name ||
            'Student';
          return { ...c, student_name: liveName };
        });
      }
    } else {
      cases = (store.onboardingCases || []).filter(
        (c) => (c.tenant_id || 'default') === actorTenant
      );
      allocations = (store.sapAllocations || []).filter(
        (a) => ((a as any).tenant_id || 'default') === actorTenant
      );
      coursesList = (store.courses || []).map((c) => ({
        id: c.id,
        course_name: c.course_name,
      }));
    }

    const [externalServers, revokedCases] = await Promise.all([
      listExternalSapServers(actorTenant).catch(() => []),
      listRejoinCases(actor, { view: 'pending_checklist_removal' }).catch(() => []),
    ]);

    const cutoffYmd = getPeriodCutoffYmd(period);
    const filteredCases = cases.filter((c) => {
      if (cutoffYmd) {
        const cYmd = (c.created_at || '').slice(0, 10);
        if (!cYmd || cYmd < cutoffYmd) return false;
      }
      if (courseFilter !== 'All' && c.course_id !== courseFilter) {
        return false;
      }
      if (trainingTypeFilter !== 'All') {
        const isPersonal =
          (c as any).training_type === 'Personal Training' ||
          (c.course_name || '').toLowerCase().includes('personal');
        const label = isPersonal ? 'Personal Training' : 'Normal Training';
        if (label !== trainingTypeFilter) return false;
      }
      return true;
    });

    const totalCases = filteredCases.length;
    const pendingCases = filteredCases.filter((c) => c.status === 'pending').length;
    const inProgressCases = filteredCases.filter((c) => c.status === 'in_progress').length;
    const completedCases = filteredCases.filter((c) => c.status === 'completed').length;

    let personalTrainingCount = 0;
    let normalTrainingCount = 0;
    const checklistCompletedCounts: Record<string, number> = {};
    for (const item of CHECKLIST_ITEMS) {
      checklistCompletedCounts[item.key] = 0;
    }

    const enrichedCases = filteredCases.map((c) => {
      const isPersonal =
        (c as any).training_type === 'Personal Training' ||
        (c.course_name || '').toLowerCase().includes('personal');
      if (isPersonal) personalTrainingCount += 1;
      else normalTrainingCount += 1;

      const normalized = normalizeOnboardingChecklist(c.checklist as any);
      let doneSteps = 0;
      for (const item of CHECKLIST_ITEMS) {
        if (normalized[item.key]?.completed) {
          doneSteps += 1;
          checklistCompletedCounts[item.key] += 1;
        }
      }
      return {
        id: c.id,
        student_name: c.student_name,
        course_name: c.course_name,
        training_type: isPersonal ? 'Personal Training' : 'Normal Training',
        status:
          c.status === 'completed'
            ? 'Completed'
            : c.status === 'in_progress'
            ? 'In Progress'
            : c.status === 'blocked'
            ? 'Blocked'
            : 'Pending',
        rawStatus: c.status,
        completedSteps: doneSteps,
        totalSteps: CHECKLIST_ITEMS.length,
        created_at: c.created_at,
      };
    });

    const statusDistribution = [
      {
        status: 'Pending',
        count: pendingCases,
        percentage: totalCases > 0 ? Math.round((pendingCases / totalCases) * 100) : 0,
      },
      {
        status: 'In Progress',
        count: inProgressCases,
        percentage: totalCases > 0 ? Math.round((inProgressCases / totalCases) * 100) : 0,
      },
      {
        status: 'Completed',
        count: completedCases,
        percentage: totalCases > 0 ? Math.round((completedCases / totalCases) * 100) : 0,
      },
    ];

    const checklistProgress = CHECKLIST_ITEMS.map((item) => {
      const done = checklistCompletedCounts[item.key] || 0;
      return {
        key: item.key,
        label: item.label,
        completedCount: done,
        totalCount: totalCases,
        percentage: totalCases > 0 ? Math.round((done / totalCases) * 100) : 0,
      };
    });

    const todayYmd = getKolkataTodayYmd();
    const in7DaysYmd = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const activeSapAllocations = allocations.filter(
      (a) => a.status === 'Active' || a.status === 'Active – Complimentary'
    ).length;
    const expiringSoonSapCount = allocations.filter((a) => {
      if (a.status !== 'Active' && a.status !== 'Active – Complimentary') return false;
      const exp = (a.valid_to || '').slice(0, 10);
      return exp >= todayYmd && exp <= in7DaysYmd;
    }).length;
    const pendingSapAllocations = allocations.filter(
      (a) => a.status === 'Pending Allocation'
    ).length;

    const externalServersSummary = {
      total: externalServers.length,
      pendingFinance: externalServers.filter((e) => e.status === 'Pending Finance Approval').length,
      active: externalServers.filter((e) => e.status === 'Active').length,
      rejected: externalServers.filter((e) => e.status === 'Rejected').length,
    };

    const pendingQueue = enrichedCases
      .filter((c) => c.rawStatus !== 'completed')
      .slice(0, 8);

    return NextResponse.json({
      success: true,
      filters: {
        courses: coursesList,
      },
      kpis: {
        totalCases,
        pendingCases,
        inProgressCases,
        completedCases,
        personalTrainingCount,
        normalTrainingCount,
        activeSapAllocations,
        pendingSapAllocations,
        expiringSoonSapCount,
        pendingExternalServers: externalServersSummary.pendingFinance,
      },
      statusDistribution,
      checklistProgress,
      externalServersSummary,
      pendingQueue,
      revokedChecklistCount: revokedCases.length,
      revokedChecklistCases: revokedCases.slice(0, 8).map((r) => ({
        id: r.id,
        student_id: r.student_id,
        student_name: r.student_name || 'Student',
        admission_number: r.admission_number || '—',
        course_name: r.course_name || '—',
        revoked_at: r.revoked_at || r.created_at || '',
        planned_rejoin_date: r.planned_rejoin_date || null,
      })),
    });
  } catch (err: any) {
    console.error('[API /dashboard/onboarding] GET error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load onboarding dashboard.' },
      { status: 500 }
    );
  }
}
