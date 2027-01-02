import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { getLeads, getLeadAdmission, classifyLeadConversion } from '@/lib/services/crm-service';
import { resolveLeadScope } from '@/lib/services/lead-security';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import {
  filterConfirmedAdmissionsForPeriod,
  getCounsellorAdmissionsBreakdown,
  resolveConfirmedAdmissions,
} from '@/lib/services/admission-calculation-service';
import { DashboardPeriod, unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { getCachedCrmSummary, setCachedCrmSummary } from '@/lib/services/crm-summary-cache';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';

const POSTGREST_PAGE_SIZE = 1000;

async function fetchAllPaged(
  buildQuery: (from: number, to: number) => any
): Promise<{ data: any[]; error: any }> {
  const allRows: any[] = [];
  let from = 0;
  while (true) {
    const to = from + POSTGREST_PAGE_SIZE - 1;
    const res = await buildQuery(from, to);
    if (res?.error) return { data: [], error: res.error };
    const batch = Array.isArray(res?.data) ? res.data : [];
    allRows.push(...batch);
    if (batch.length < POSTGREST_PAGE_SIZE) break;
    from += POSTGREST_PAGE_SIZE;
  }
  return { data: allRows, error: null };
}

export async function GET(request: NextRequest) {
  try {
    const scope = await resolveLeadScope(await authenticatePaymentRequest(request));
    let leads: any[] = [];
    let users = store.users.filter(u => u.tenant_id === scope.actor.tenant_id && (!scope.creatorIds || scope.creatorIds.includes(u.id)))
      .map(u => ({ id: u.id, full_name: u.full_name }));
    let teams: { id: string; name: string; memberIds: string[] }[] = [];
    let admissions = store.admissions;
    let payments = store.payments || [];
    let studentPayments = store.studentPayments || [];
    let courses: any[] = (store.courses || []).map((c: any) => ({
      id: c.id,
      course_name: c.course_name,
      course_code: c.course_code,
      price: c.price,
      status: c.status,
      category: c.category,
    }));
    const rawPeriod = (request.nextUrl.searchParams.get('period') || 'all').toLowerCase();
    const period: DashboardPeriod = ['today', 'week', 'month', 'last_month', 'all'].includes(rawPeriod)
      ? (rawPeriod as DashboardPeriod)
      : 'all';
    const liveMode = isLiveSupabaseEnabled();
    const useSummaryCache = liveMode && !process.env.VITEST;
    const cacheKey = `${scope.actor.tenant_id || 'default'}:${scope.actor.id}:${scope.actor.role}:${period}`;
    if (useSummaryCache) {
      const cached = getCachedCrmSummary(cacheKey);
      if (cached) {
        return NextResponse.json(cached, { headers: { 'Cache-Control': 'private, no-store' } });
      }
    }
    if (liveMode) {
      const db = createAdminClient();
      const actorTenant = scope.actor.tenant_id!;
      const hasEmptyScope = Array.isArray(scope.creatorIds) && scope.creatorIds.length === 0;
      let q = db.from('profiles').select('id,full_name').eq('tenant_id', actorTenant);
      if (scope.creatorIds) {
        q = q.in('id', scope.creatorIds);
      }
      const leadsPromise = hasEmptyScope
        ? Promise.resolve({ data: [] as any[], error: null })
        : fetchAllPaged((from, to) => {
            let lq = db
              .from('leads')
              .select('id,tenant_id,counsellor_id,created_by,stage,follow_up_date,institute_id,created_at,canonical_phone,email,interested_course_id')
              .eq('tenant_id', actorTenant)
              .order('id', { ascending: true })
              .range(from, to);
            if (scope.creatorIds && scope.creatorIds.length > 0) {
              const quoted = scope.creatorIds.map((id) => `"${id}"`).join(',');
              lq = lq.or(`counsellor_id.in.(${quoted}),created_by.in.(${quoted})`);
            }
            return lq;
          });
      const admPromise = fetchAllPaged((from, to) =>
        db
          .from('admissions')
          .select('id,tenant_id,counsellor_id,status,admission_date,lead_id,email,course_id,phone,created_at')
          .eq('tenant_id', actorTenant)
          .order('id', { ascending: true })
          .range(from, to)
      );
      const payPromise = fetchAllPaged((from, to) =>
        db
          .from('payments')
          .select('id,tenant_id,student_id,amount,status,verification_status,payment_date,created_at')
          .eq('tenant_id', actorTenant)
          .order('id', { ascending: true })
          .range(from, to)
      );
      const coursesPromise = getCachedCourseRead('crm-summary-course-catalog', () =>
        db
          .from('courses')
          .select('id,course_name,course_code,price,status,category')
          .order('course_name', { ascending: true })
      );
      const [result, leadsResult, admResult, payResult, coursesResult] = await Promise.all([
        q,
        leadsPromise,
        admPromise,
        payPromise,
        coursesPromise,
      ]);
      if (result.error) throw new Error('CRM staff lookup unavailable.');
      if (leadsResult.error) throw new Error('CRM leads lookup unavailable.');
      if (admResult.error) throw new Error('CRM admissions lookup unavailable.');
      users = result.data || [];
      leads = (leadsResult.data || []) as any[];
      admissions = (admResult.data || []) as any[];
      payments = (payResult.data || []) as any[];
      if (!coursesResult.error && Array.isArray(coursesResult.data) && coursesResult.data.length > 0) {
        courses = coursesResult.data;
      }
      studentPayments = [];
      if (scope.actor.role !== 'counsellor') {
        let tq = db.from('crm_teams').select('id,name,leader_id').eq('tenant_id', actorTenant);
        if (scope.creatorIds) tq = tq.eq('leader_id', scope.actor.id);
        const tr = await tq;
        if (tr.error) throw new Error('CRM teams unavailable.');
        if (tr.data?.length) {
          const mr = await db.from('crm_team_members').select('team_id,member_id').eq('tenant_id', actorTenant).in('team_id', tr.data.map(t => t.id));
          if (mr.error) throw new Error('CRM teams unavailable.');
          teams = tr.data.map(t => ({ id: t.id, name: t.name, memberIds: [...new Set([t.leader_id, ...(mr.data || []).filter(m => m.team_id === t.id).map(m => m.member_id)])] }));
        }
      }
    } else {
      leads = await getLeads(Object.fromEntries(request.nextUrl.searchParams), scope.actor);
    }
    const unifiedPayments = unifyDualLedgerPayments(payments, studentPayments);
    const resolvedConfirmed = resolveConfirmedAdmissions(admissions, unifiedPayments);
    const periodConfirmed = filterConfirmedAdmissionsForPeriod(resolvedConfirmed, period);
    const counsellorBreakdown = getCounsellorAdmissionsBreakdown(resolvedConfirmed, period);
    const counsellorConfirmedMap = new Map(
      counsellorBreakdown.map((row) => [row.counsellorId, row.admissionsCount])
    );

    const leadClassifications = leads.map(l => ({ lead: l, ...classifyLeadConversion(l, admissions) }));
    const converted = leads.filter(l => ['Converted', 'Enrolled'].includes(l.stage)).length;
    const activeConversions = leadClassifications.filter(c => c.status === 'active').length;
    const historicalConversions = leadClassifications.filter(c => c.status === 'historical').length;
    const cancelledConversions = leadClassifications.filter(c => c.status === 'cancelled').length;
    const integrityErrors = leadClassifications.filter(c => c.status === 'integrity_error').length;
    const performance = users.map(u => {
      const uLeads = leads.filter(l => l.counsellor_id === u.id || (l.created_by === u.id && !l.counsellor_id));
      const uClassified = uLeads.map(l => ({ lead: l, ...classifyLeadConversion(l, admissions) }));
      const uConverted = uLeads.filter(l => ['Converted', 'Enrolled'].includes(l.stage)).length;
      const uActive = uClassified.filter(c => c.status === 'active').length;
      const uHistorical = uClassified.filter(c => c.status === 'historical').length;
      const uCancelled = uClassified.filter(c => c.status === 'cancelled').length;
      const uIntegrity = uClassified.filter(c => c.status === 'integrity_error').length;
      return {
        ...u,
        total: uLeads.length,
        converted: uConverted,
        confirmedAdmissions: counsellorConfirmedMap.get(u.id) ?? 0,
        activeConversions: uActive,
        historicalConversions: uHistorical,
        cancelledConversions: uCancelled,
        integrityErrors: uIntegrity,
      };
    });
    const responsePayload = { success: true, users, teams, courses, performance, metrics: {
      total: leads.length, new: leads.filter(l => l.stage === 'New').length,
      followups: leads.filter(l => Boolean(l.follow_up_date)).length,
      pending: leads.filter(l => !['Converted', 'Enrolled', 'Lost', 'Not Interested'].includes(l.stage)).length,
      converted,
      confirmedAdmissions: periodConfirmed.length,
      activeConversions,
      historicalConversions,
      cancelledConversions,
      integrityErrors,
      conversionRate: leads.length ? Math.round(converted / leads.length * 100) : 0,
      activeAdmissionRatio: leads.length ? Math.round(activeConversions / leads.length * 100) : 0,
    } };
    if (useSummaryCache) {
      setCachedCrmSummary(cacheKey, responsePayload);
    }
    return NextResponse.json(responsePayload, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CRM summary unavailable.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden')
        ? 403
        : /unavailable/i.test(message)
          ? 503
          : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
