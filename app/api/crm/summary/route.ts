import { NextRequest, NextResponse } from 'next/server';
import { canAccessInstituteRecord } from '@/lib/auth/tenant';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { getLeads, getLeadAdmission, classifyLeadConversion } from '@/lib/services/crm-service';
import { resolveLeadScope } from '@/lib/services/lead-security';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import {
  buildExcludedPaymentIdsForAdmissionDate,
  getEffectiveAdmissionDate,
  getEffectiveAdmissionMonth,
  summarizeAdmissionsByCounsellorAndInstitute,
  unifyDualLedgerPayments,
} from '@/lib/utils/dashboard-metrics';

export async function GET(request: NextRequest) {
  try {
    const scope = await resolveLeadScope(await authenticatePaymentRequest(request));
    const leads = await getLeads(Object.fromEntries(request.nextUrl.searchParams), scope.actor);
    let users: any[] = store.users.filter(u => u.tenant_id === scope.actor.tenant_id && (!scope.creatorIds || scope.creatorIds.includes(u.id)));
    if (!['super_admin'].includes(scope.actor.role) && !scope.actor.tenant_wide_access) {
      users = users.filter((u) => canAccessInstituteRecord(scope.actor, u));
    }
    users = users.map(u => ({ id: u.id, full_name: u.full_name }));
    let teams: { id: string; name: string; memberIds: string[] }[] = [];
    let admissions = store.admissions.filter((a) => canAccessInstituteRecord(scope.actor, a));
    let paymentsList: any[] = (store.payments || []).filter((p) => canAccessInstituteRecord(scope.actor, p));
    let studentPaymentsList: any[] = (store.studentPayments || []).filter((p) => canAccessInstituteRecord(scope.actor, p));
    let receiptsList: any[] = (store.receipts || []).filter((r) => canAccessInstituteRecord(scope.actor, r));
    const refundsList: any[] = store.studentRefunds || [];
    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      let q = db.from('profiles').select('id,full_name,tenant_id,institute_id,allowed_institutes,tenant_wide_access').eq('tenant_id', scope.actor.tenant_id!);
      if (scope.creatorIds) q = q.in('id', scope.creatorIds);
      const [result, admResult, payResult, stPayResult, recResult] = await Promise.all([
        q,
        db.from('admissions').select('*').eq('tenant_id', scope.actor.tenant_id!),
        db.from('payments').select('*').eq('tenant_id', scope.actor.tenant_id!),
        db.from('student_payments').select('*').eq('tenant_id', scope.actor.tenant_id!),
        db.from('receipts').select('*').eq('tenant_id', scope.actor.tenant_id!),
      ]);
      if (result.error) throw new Error('CRM staff lookup unavailable.');
      if (admResult.error) throw new Error('CRM admissions lookup unavailable.');
      users = (result.data || [])
        .filter((u: any) => scope.actor.role === 'super_admin' || scope.actor.tenant_wide_access || canAccessInstituteRecord(scope.actor, u))
        .map((u: any) => ({ id: u.id, full_name: u.full_name }));
      admissions = (admResult.data || []).filter((a: any) => canAccessInstituteRecord(scope.actor, a));
      paymentsList = (payResult.data || []).filter((p: any) => canAccessInstituteRecord(scope.actor, p));
      studentPaymentsList = (stPayResult.data || []).filter((p: any) => canAccessInstituteRecord(scope.actor, p));
      receiptsList = (recResult.data || []).filter((r: any) => canAccessInstituteRecord(scope.actor, r));
      if (scope.actor.role !== 'counsellor') {
        let tq = db.from('crm_teams').select('id,name,leader_id').eq('tenant_id', scope.actor.tenant_id!);
        if (scope.creatorIds) tq = tq.eq('leader_id', scope.actor.id);
        const tr = await tq;
        if (tr.error) throw new Error('CRM teams unavailable.');
        if (tr.data?.length) {
          const mr = await db.from('crm_team_members').select('team_id,member_id').eq('tenant_id', scope.actor.tenant_id!).in('team_id', tr.data.map(t => t.id));
          if (mr.error) throw new Error('CRM teams unavailable.');
          teams = tr.data.map(t => ({ id: t.id, name: t.name, memberIds: [...new Set([t.leader_id, ...(mr.data || []).filter(m => m.team_id === t.id).map(m => m.member_id)])] }));
        }
      }
    }
    const unifiedPayments = unifyDualLedgerPayments(paymentsList, studentPaymentsList, {
      receipts: receiptsList,
      refunds: refundsList,
    });
    const excludedPaymentIds = buildExcludedPaymentIdsForAdmissionDate(refundsList, receiptsList);
    const fromParam = request.nextUrl.searchParams.get('from') || '';
    const toParam = request.nextUrl.searchParams.get('to') || '';
    const instituteParam = request.nextUrl.searchParams.get('institute_id') || '';
    const effectiveAdmissions = admissions
      .filter((a: any) => !instituteParam || instituteParam === 'All' || a.institute_id === instituteParam || a.institute_name === instituteParam)
      .map((a: any) => ({
        ...a,
        effective_admission_date: getEffectiveAdmissionDate(a, unifiedPayments, { excludedPaymentIds }) || a.admission_date,
        admission_month: getEffectiveAdmissionMonth(a, unifiedPayments, { excludedPaymentIds }) || undefined,
      }))
      .filter((a: any) => {
        const eff = a.effective_admission_date;
        if (!eff) return !fromParam && !toParam;
        if (fromParam && eff < fromParam) return false;
        if (toParam && eff > toParam) return false;
        return true;
      });
    const admissionCohorts = summarizeAdmissionsByCounsellorAndInstitute(
      effectiveAdmissions,
      unifiedPayments,
      { excludedPaymentIds }
    );
    const cohortByCounsellor = new Map(admissionCohorts.byCounsellor.map((c) => [c.key, c]));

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
      const uCohort = cohortByCounsellor.get(u.id);
      return {
        ...u,
        total: uLeads.length,
        converted: uConverted,
        activeConversions: uActive,
        historicalConversions: uHistorical,
        cancelledConversions: uCancelled,
        integrityErrors: uIntegrity,
        admissionsCount: uCohort?.admissionsCount || 0,
        admissionMonthBreakdown: uCohort?.monthBreakdown || {},
      };
    });
    return NextResponse.json({ success: true, users, teams, performance, admissionCohorts, metrics: {
      total: leads.length, new: leads.filter(l => l.stage === 'New').length,
      followups: leads.filter(l => Boolean(l.follow_up_date)).length,
      pending: leads.filter(l => !['Converted', 'Enrolled', 'Lost', 'Not Interested'].includes(l.stage)).length,
      converted,
      activeConversions,
      historicalConversions,
      cancelledConversions,
      integrityErrors,
      conversionRate: leads.length ? Math.round(converted / leads.length * 100) : 0,
      activeAdmissionRatio: leads.length ? Math.round(activeConversions / leads.length * 100) : 0,
    } }, { headers: { 'Cache-Control': 'private, no-store' } });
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
