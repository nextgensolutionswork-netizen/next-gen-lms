import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import {
  bulkAssignHistoricalOnboarding,
  dispatchOnboardingAndServerReminders,
  getEnterpriseDashboardData,
  getHistoricalStudentReconciliationRegister,
  getHistoricalStudentReconciliationReport,
  getHistoricalStudentReconciliationSummary,
  getServerRenewalRegister,
  hydrateAuthoritativeSapAndOnboarding,
  hydrateEnterpriseOnboardingCase,
  queryEnterpriseAdmissionsRegister,
  queryEnterpriseRegisterCases,
  sendEnterpriseWelcomeKit,
  sendSapAccessDetailsNotification,
  suggestWhatsAppBatchGroup,
  updateEnterpriseActivity,
  updateHistoricalVerification,
} from '@/lib/services/onboarding-enterprise-service';
import { store } from '@/lib/services/data-store';
import { canAccessCourse, canAccessOnboardingCase, canActorAccessInstitute } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { filterBatchesByCourseAndInstitute } from '@/lib/utils/batch-slots';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { isEffectiveActiveSapStatus } from '@/lib/utils/sap-server-status';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import {
  createOrGetServerCustomer,
  createServerOnlyAllocation,
  identifyServerCustomer,
} from '@/lib/services/sap-server-customer-service';
import type { EnterpriseOnboardingActivityKey, OnboardingActivityStatus, OnboardingCase, SapServerAllocation } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SUMMARY_CACHE_TTL_MS = 10_000;
const summaryCache = new Map<string, { expiresAt: number; kpis: Record<string, number> }>();
const inFlightSummary = new Map<string, Promise<Record<string, number>>>();

const updateActivitySchema = z.object({
  action: z.literal('update_activity'),
  caseId: z.string().min(1),
  activityKey: z.enum([
    'batch_assignment',
    'welcome_notification',
    'drive_lms_access',
    'sap_server_access',
    'class_consultant_assignment',
    'whatsapp_community',
    'whatsapp_batch_group',
  ]),
  status: z.enum(['pending', 'in_progress', 'completed', 'blocked', 'not_applicable']),
  remarks: z.string().max(1000).optional(),
  blocking_reason: z.string().max(500).optional(),
  reopen_reason: z.string().max(500).optional(),
  evidence: z.string().max(500).optional(),
  due_date: z.string().max(30).optional(),
  assigned_staff_id: z.string().optional(),
  batch_id: z.string().optional(),
  consultant_id: z.string().optional(),
  drive_access_granted: z.boolean().optional(),
  lms_account_created: z.boolean().optional(),
  lms_access_enabled: z.boolean().optional(),
  learning_material_access: z.boolean().optional(),
  access_confirmed: z.boolean().optional(),
  community_name: z.string().max(200).optional(),
  community_invite_link: z.string().max(500).optional(),
  invitation_sent_date: z.string().max(30).optional(),
  membership_confirmed: z.boolean().optional(),
  group_name: z.string().max(200).optional(),
  group_invite_link: z.string().max(500).optional(),
});

const sendWelcomeSchema = z.object({
  action: z.literal('send_welcome_kit'),
  caseId: z.string().min(1),
  resend: z.boolean().optional(),
});

const dispatchRemindersSchema = z.object({
  action: z.literal('dispatch_reminders'),
  dryRun: z.boolean().optional(),
});

const updateHistoricalVerificationSchema = z.object({
  action: z.literal('update_historical_verification'),
  caseId: z.string().min(1),
  verification_status: z.enum([
    'Not Verified',
    'Verification In Progress',
    'Verified',
    'Missing Information',
    'Action Required',
    'Blocked',
    'Not Applicable',
  ]),
  priority: z.enum(['Critical', 'High', 'Normal', 'Low']).optional(),
  priority_reason: z.string().max(500).optional(),
  evidence: z.string().max(500).optional(),
  previous_value: z.string().max(500).optional(),
  proposed_value: z.string().max(500).optional(),
  remarks: z.string().max(1000).optional(),
});

const bulkAssignHistoricalSchema = z.object({
  action: z.literal('bulk_assign_historical'),
  caseIds: z.array(z.string().min(1)).min(1),
  assignedStaffId: z.string().min(1),
  reason: z.string().max(500).optional(),
});

const sendServerAccessDetailsSchema = z.object({
  action: z.literal('send_server_access_details'),
  allocationId: z.string().min(1),
  resend: z.boolean().optional(),
});

const createServerCustomerSchema = z.object({
  action: z.literal('create_server_customer'),
  fullName: z.string().min(2).max(160),
  mobile: z.string().min(7).max(24),
  alternateMobile: z.string().max(24).optional(),
  email: z.string().email().optional().or(z.literal('')),
  instituteId: z.string().optional(),
  instituteName: z.string().optional(),
  preferredModule: z.string().optional(),
  notes: z.string().max(500).optional(),
});

const createServerOnlyAllocationSchema = z.object({
  action: z.literal('create_server_only_allocation'),
  customerId: z.string().optional(),
  studentId: z.string().optional(),
  fullName: z.string().min(2).max(160),
  mobile: z.string().min(7).max(24),
  alternateMobile: z.string().max(24).optional(),
  email: z.string().email().optional().or(z.literal('')),
  instituteId: z.string().optional(),
  instituteName: z.string().optional(),
  systemId: z.string().min(1),
  sapModule: z.string().optional(),
  clientNumber: z.string().max(10).optional(),
  validityMonths: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]),
  paymentVerified: z.boolean().optional(),
  paymentReference: z.string().max(120).optional(),
  remarks: z.string().max(500).optional(),
});

const postSchema = z.discriminatedUnion('action', [
  updateActivitySchema,
  sendWelcomeSchema,
  dispatchRemindersSchema,
  updateHistoricalVerificationSchema,
  bulkAssignHistoricalSchema,
  sendServerAccessDetailsSchema,
  createServerCustomerSchema,
  createServerOnlyAllocationSchema,
]);

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'onboarding_team'],
      requiredPermission: 'onboarding:read',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { user } = auth;
    const { searchParams } = request.nextUrl;
    const caseId = searchParams.get('caseId');
    const viewParam = searchParams.get('view') || undefined;
    const renewalFilter = searchParams.get('renewalFilter') || 'all';
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    const instituteId = searchParams.get('instituteId') || undefined;
    const employeeId = searchParams.get('employeeId') || undefined;
    const courseId = searchParams.get('courseId') || undefined;
    const dateFrom = searchParams.get('dateFrom') || undefined;
    const dateTo = searchParams.get('dateTo') || undefined;

    if ((dateFrom && !dateRegex.test(dateFrom)) || (dateTo && !dateRegex.test(dateTo))) {
      return NextResponse.json({ success: false, error: 'Invalid date filter format. Expected YYYY-MM-DD.' }, { status: 400 });
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return NextResponse.json({ success: false, error: 'Invalid date range: dateFrom cannot be after dateTo.' }, { status: 400 });
    }
    if (instituteId && instituteId !== 'All' && !canActorAccessInstitute(user, instituteId)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Unauthorized institute scope filter.' }, { status: 403 });
    }

    if (viewParam === 'customers' && searchParams.has('q')) {
      const matches = await identifyServerCustomer(user, searchParams.get('q') || '');
      return NextResponse.json({ success: true, customers: matches });
    }

    // TASK 4: Lightweight summaryOnly=1 path (bypasses paymentTransaction & full-store hydration)
    if (searchParams.get('summaryOnly') === '1' && isLiveSupabaseEnabled()) {
      const tenant = tenantId(user);
      const cacheKey = `${tenant}:${user.id}:${user.role}:${user.institute_id || 'all'}:${instituteId || 'all'}`;
      const cached = summaryCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return NextResponse.json({ success: true, kpis: cached.kpis, cached: true });
      }
      let pending = inFlightSummary.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const db = createAdminClient();
          let casesQ = db
            .from('onboarding_cases')
            .select('id, status, due_date, institute_id, assigned_staff_id, consultant_id, course_id, tenant_id, admission_date, created_at')
            .eq('tenant_id', tenant);
          let allocsQ = db
            .from('sap_server_allocations')
            .select('id, status, valid_to, institute_id, tenant_id, student_id, customer_id, admission_number, renewal_count, activated_at')
            .eq('tenant_id', tenant);
          let renewalsQ = db
            .from('sap_server_renewal_history')
            .select('id, event_type, institute_id')
            .eq('tenant_id', tenant);
          if (instituteId && instituteId !== 'All') {
            casesQ = casesQ.eq('institute_id', instituteId);
            allocsQ = allocsQ.eq('institute_id', instituteId);
            renewalsQ = renewalsQ.eq('institute_id', instituteId);
          }
          const [casesRes, allocsRes, renewalsRes] = await Promise.all([casesQ, allocsQ, renewalsQ]);
          if (casesRes.error) throw new Error(casesRes.error.message);
          if (allocsRes.error) throw new Error(allocsRes.error.message);

          const todayStr = getTodayInInstituteTimezone();
          const currentMonth = todayStr.slice(0, 7);
          const visibleCases = (casesRes.data || []).filter((c: any) => canAccessOnboardingCase(user, c));
          const visibleAllocs = (allocsRes.data || []).filter((a: any) => canActorAccessInstitute(user, a.institute_id));

          const completed = visibleCases.filter((c: any) => c.status === 'completed').length;
          const blocked = visibleCases.filter((c: any) => c.status === 'blocked').length;
          const inProgress = visibleCases.filter((c: any) => c.status === 'in_progress').length;
          const pendingCount = visibleCases.filter((c: any) => c.status !== 'completed').length;
          const unassigned = visibleCases.filter((c: any) => c.status !== 'completed' && !c.assigned_staff_id).length;
          const overdue = visibleCases.filter((c: any) => c.status !== 'completed' && c.due_date && c.due_date < todayStr).length;
          const thisMonthPending = visibleCases.filter(
            (c: any) => c.status !== 'completed' && String(c.admission_date || c.created_at || '').startsWith(currentMonth)
          ).length;

          const pendingServerActivations = visibleAllocs.filter((a: any) => a.status === 'Pending Allocation').length;
          const activeServers = visibleAllocs.filter(
            (a: any) =>
              a.status !== 'Pending Allocation' &&
              isEffectiveActiveSapStatus(a.status) &&
              (!a.valid_to || a.valid_to >= todayStr)
          ).length;
          const expiredServerAccess = visibleAllocs.filter(
            (a: any) =>
              a.status !== 'Pending Allocation' &&
              (a.status === 'Expired' || (isEffectiveActiveSapStatus(a.status) && a.valid_to && a.valid_to < todayStr))
          ).length;
          const in30Days = new Date(`${todayStr}T00:00:00Z`);
          in30Days.setUTCDate(in30Days.getUTCDate() + 30);
          const in30Str = in30Days.toISOString().slice(0, 10);
          const upcomingServerRenewals = visibleAllocs.filter(
            (a: any) =>
              a.status !== 'Pending Allocation' &&
              isEffectiveActiveSapStatus(a.status) &&
              a.valid_to &&
              a.valid_to >= todayStr &&
              a.valid_to <= in30Str
          ).length;
          const renewalEventsCount = Array.isArray(renewalsRes?.data)
            ? renewalsRes.data.filter(
                (r: any) =>
                  (r.event_type === 'renewal' || r.event_type === 'extension') &&
                  canActorAccessInstitute(user, r.institute_id)
              ).length
            : 0;
          const allocRenewalCount = visibleAllocs.reduce((sum: number, a: any) => sum + Number(a.renewal_count || 0), 0);
          const uniqueServerCustomers = new Set(
            visibleAllocs.map((a: any) => a.customer_id || a.student_id || a.admission_number || a.id)
          ).size;

          const kpis = {
            total: visibleCases.length,
            completed,
            pending: pendingCount,
            inProgress,
            blocked,
            unassigned,
            overdue,
            thisMonthPending,
            uniqueServerCustomers,
            totalServerSubscriptions: visibleAllocs.length,
            totalServerRenewals: Math.max(renewalEventsCount, allocRenewalCount),
            activeServers,
            pendingServerActivations,
            upcomingServerRenewals,
            expiredServerAccess,
          };
          summaryCache.set(cacheKey, { expiresAt: Date.now() + SUMMARY_CACHE_TTL_MS, kpis });
          return kpis;
        })().finally(() => {
          inFlightSummary.delete(cacheKey);
        });
        inFlightSummary.set(cacheKey, pending);
      }
      const kpis = await pending;
      return NextResponse.json({ success: true, kpis });
    }

    // TASK 5 & 6: Live Supabase fast path bypassing paymentTransaction & fee_workflow_state
    if (isLiveSupabaseEnabled()) {
      const tenant = tenantId(user);
      const db = createAdminClient();

      if (caseId) {
        const [caseRes, notifRes, auditRes, batchRes, staffRes] = await Promise.all([
          db.from('onboarding_cases').select('*').eq('id', caseId).maybeSingle(),
          db.from('onboarding_notifications').select('*').eq('case_id', caseId).order('created_at', { ascending: false }),
          db.from('onboarding_audit_logs').select('*').eq('case_id', caseId).order('timestamp', { ascending: false }),
          db.from('batches').select('id, batch_name, course_id, start_time, training_mode'),
          db.from('profiles').select('id, full_name, role, is_active, institute_id, allowed_institutes, assigned_course_ids').eq('tenant_id', tenant).eq('is_active', true),
        ]);
        if (caseRes.error) throw new Error(caseRes.error.message);
        const raw = caseRes.data as OnboardingCase | null;
        if (!raw) {
          return NextResponse.json({ success: false, error: 'Onboarding case not found.' }, { status: 404 });
        }
        if (!canAccessOnboardingCase(user, raw)) {
          return NextResponse.json({ success: false, error: 'Forbidden: Access denied to this onboarding case.' }, { status: 403 });
        }
        const allocsRes = await db.from('sap_server_allocations').select('*').eq('student_id', raw.student_id);
        const sapAllocations = ((allocsRes.data || []) as SapServerAllocation[]).map((a) => ({ ...a, sap_password: '' }));
        const hydrated = hydrateEnterpriseOnboardingCase(raw);
        const availableBatches = filterBatchesByCourseAndInstitute((batchRes.data || []) as any, hydrated.course_id, hydrated.institute_id).map((b: any) => ({
          id: b.id,
          name: b.batch_name,
          course_id: b.course_id,
          timing: b.start_time || undefined,
          is_personal_training: /personal\s+training/i.test(b.batch_name || ''),
        }));
        const staffRows = (staffRes.data || []) as any[];
        const availableConsultants = staffRows
          .filter((u) => (u.role === 'consultant' || u.role === 'trainer') && canActorAccessInstitute(u, hydrated.institute_id) && canAccessCourse(u, hydrated.course_id))
          .map((u) => ({ id: u.id, name: u.full_name, role: u.role }));
        const onboardingStaff = staffRows
          .filter((u) => u.role === 'onboarding_team' || u.role === 'admin' || u.role === 'super_admin')
          .map((u) => ({ id: u.id, name: u.full_name }));
        return NextResponse.json({
          success: true,
          case: hydrated,
          notifications: notifRes.data || [],
          sapAllocations,
          auditEvents: auditRes.data || [],
          suggestedWhatsApp: suggestWhatsAppBatchGroup(hydrated.course_name, hydrated.batch_name, hydrated.institute_name),
          availableBatches,
          availableConsultants,
          onboardingStaff,
        });
      }

      const needAdmissions = !viewParam || viewParam === 'admissions' || viewParam === 'reconciliation';
      const needNotifications = !viewParam || viewParam === 'overview' || viewParam === 'admissions' || viewParam === 'activities';

      const [sysRes, allocRes, casesRes, notifRes, batchRes, courseRes, instRes, profileRes, admRes, stuRes, srvCustRes, srvHistRes] = await Promise.all([
        db.from('sap_server_systems').select('*').eq('is_active', true),
        db.from('sap_server_allocations').select('id, tenant_id, institute_id, institute_name, student_id, customer_id, customer_type, customer_mobile, customer_email, sap_module, validity_package, renewal_count, payment_verified, payment_amount, remarks, enrollment_id, student_name, admission_number, course_id, course_name, system_id, system_name, server_host, sid, instance_number, client_number, sap_user_id, server_type, is_complimentary, entitlement_amount, entitlement_months, entitlement_key, complimentary_consumed, activated_at, applied_payment_ids, provisioning_status, sap_provisioned_at, provisioning_reference, valid_from, valid_to, status, allocated_by, created_at, updated_at').eq('tenant_id', tenant).order('created_at', { ascending: false }),
        db.from('onboarding_cases').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }),
        needNotifications ? db.from('onboarding_notifications').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
        db.from('batches').select('id, batch_name, course_id, start_time, training_mode'),
        db.from('courses').select('id, course_name, course_code'),
        db.from('institutes').select('id, name').eq('tenant_id', tenant),
        db.from('profiles').select('id, full_name, role, is_active, institute_id, allowed_institutes, assigned_course_ids, tenant_id').eq('tenant_id', tenant),
        needAdmissions ? db.from('admissions').select('id, admission_number, admission_date, student_name, phone, email, course_id, training_mode, batch_id, institute_id, institute_name, counsellor_id, counsellor_name, status, tenant_id, created_at').eq('tenant_id', tenant).order('admission_date', { ascending: false }).order('id', { ascending: true }) : Promise.resolve({ data: null, error: null }),
        needAdmissions ? db.from('students').select('id, user_id, student_code, admission_id, admission_number, full_name, email, phone, course_id, batch_id, institute_id, institute_name, status, tenant_id, created_at').eq('tenant_id', tenant) : Promise.resolve({ data: null, error: null }),
        db.from('sap_server_customers').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }),
        db.from('sap_server_renewal_history').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(200),
      ]);

      if (casesRes.error) throw new Error(`Authoritative onboarding cases unavailable: ${casesRes.error.message}`);
      if (allocRes.error) throw new Error(`Authoritative SAP allocations unavailable: ${allocRes.error.message}`);

      store.sapSystems = (sysRes.data || []) as any;
      store.sapAllocations = ((allocRes.data || []) as any[]).map((a) => ({ ...a, sap_password: '' }));
      store.onboardingCases = (casesRes.data || []) as OnboardingCase[];
      if (Array.isArray(notifRes.data)) store.onboardingNotifications = notifRes.data as any;
      if (Array.isArray(batchRes.data)) store.batches = batchRes.data as any;
      if (Array.isArray(courseRes.data)) store.courses = courseRes.data as any;
      if (Array.isArray(instRes.data)) store.institutes = instRes.data as any;
      if (Array.isArray(profileRes.data)) store.users = profileRes.data as any;
      if (Array.isArray(admRes.data)) store.admissions = admRes.data as any;
      if (Array.isArray(stuRes.data)) store.students = stuRes.data as any;

      const regPage = Math.max(1, Number(searchParams.get('registerPage') || 1));
      const regPageSize = [25, 50, 100].includes(Number(searchParams.get('registerPageSize'))) ? Number(searchParams.get('registerPageSize')) : 25;
      const admPage = Math.max(1, Number(searchParams.get('admissionsPage') || 1));
      const admPageSize = [25, 50, 100].includes(Number(searchParams.get('admissionsPageSize'))) ? Number(searchParams.get('admissionsPageSize')) : 25;

      // DB-level count/limit/offset query evidence for Register & Admissions
      let dbRegisterTotal: number | null = null;
      let dbAdmissionsTotal: number | null = null;
      if (viewParam === 'register') {
        let regDbQ = db.from('onboarding_cases').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant);
        if (instituteId && instituteId !== 'All') regDbQ = regDbQ.eq('institute_id', instituteId);
        if (courseId && courseId !== 'All') regDbQ = regDbQ.eq('course_id', courseId);
        const regCountRes = await regDbQ;
        dbRegisterTotal = regCountRes.count ?? null;
      } else if (viewParam === 'admissions') {
        let admDbQ = db.from('admissions').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant);
        if (instituteId && instituteId !== 'All') admDbQ = admDbQ.eq('institute_id', instituteId);
        if (courseId && courseId !== 'All') admDbQ = admDbQ.eq('course_id', courseId);
        const admCountRes = await admDbQ;
        dbAdmissionsTotal = admCountRes.count ?? null;
      }

      const dashboard = getEnterpriseDashboardData(user, { instituteId, employeeId, courseId, dateFrom, dateTo });
      const registerPagination = queryEnterpriseRegisterCases(dashboard.cases, {
        page: regPage,
        pageSize: regPageSize,
        search: searchParams.get('search') || undefined,
        instituteId,
        courseId,
        trainingType: searchParams.get('trainingType') || undefined,
        batchId: searchParams.get('batchId') || undefined,
        admissionMonth: searchParams.get('admissionMonth') || undefined,
        dateFrom,
        dateTo,
        counsellorId: searchParams.get('counsellorId') || undefined,
        staffId: searchParams.get('staffId') || undefined,
        consultantId: searchParams.get('consultantId') || undefined,
        status: searchParams.get('status') || undefined,
        activityKey: searchParams.get('activityKey') || undefined,
        serverStatus: searchParams.get('serverStatus') || undefined,
        sortBy: (searchParams.get('sortBy') as any) || 'oldest_pending',
      });
      const renewals = getServerRenewalRegister(user, renewalFilter);
      const admissionsRegister = needAdmissions
        ? queryEnterpriseAdmissionsRegister(user, {
            page: admPage,
            pageSize: admPageSize,
            search: searchParams.get('admissionsSearch') || searchParams.get('search') || undefined,
            instituteId,
            courseId,
            trainingType: searchParams.get('trainingType') || undefined,
            batchId: searchParams.get('batchId') || undefined,
            serverStatus: searchParams.get('serverStatus') || undefined,
          })
        : { items: [], total: 0, page: admPage, pageSize: admPageSize, totalPages: 1 };

      const includeRecon = !viewParam || viewParam === 'reconciliation' || searchParams.get('includeReconciliation') === '1';
      const reconciliation = includeRecon ? getHistoricalStudentReconciliationReport(user) : [];
      const reconciliationSummary = includeRecon ? getHistoricalStudentReconciliationSummary(user) : undefined;
      const historicalReconciliation = includeRecon ? getHistoricalStudentReconciliationRegister(user) : undefined;

      return NextResponse.json({
        success: true,
        ...dashboard,
        registerPagination,
        admissionsRegister: admissionsRegister.items,
        admissionsPagination: {
          total: admissionsRegister.total,
          page: admissionsRegister.page,
          pageSize: admissionsRegister.pageSize,
          totalPages: admissionsRegister.totalPages,
        },
        queryEvidence: {
          view: viewParam || 'all',
          dbRegisterTotal,
          dbAdmissionsTotal,
          registerOffset: (regPage - 1) * regPageSize,
          registerLimit: regPageSize,
          admissionsOffset: (admPage - 1) * admPageSize,
          admissionsLimit: admPageSize,
        },
        sapSystems: (store.sapSystems || []).filter((s: any) => s.is_active !== false),
        sapAllocations: (store.sapAllocations || []).map((a) => ({ ...a, sap_password: '' })),
        serverCustomers: Array.isArray(srvCustRes?.data) ? srvCustRes.data : [],
        serverRenewalHistory: Array.isArray(srvHistRes?.data) ? srvHistRes.data : [],
        renewals,
        reconciliation,
        reconciliationSummary,
        historicalReconciliation,
        notifications: (store.onboardingNotifications || []).slice(0, 50),
        filtersMeta: {
          institutes: (store.institutes || []).map((i) => ({ id: i.id, name: i.name })),
          courses: (store.courses || []).map((c) => ({ id: c.id, name: c.course_name })),
          batches: (store.batches || []).map((b) => ({
            id: b.id,
            name: b.batch_name,
            course_id: b.course_id,
            institute_id: (b as any).institute_id || null,
          })),
          consultants: (store.users || [])
            .filter((u) => (u.role === 'consultant' || u.role === 'trainer') && u.is_active !== false)
            .map((u) => ({
              id: u.id,
              name: u.full_name,
              role: u.role,
              assigned_course_ids: u.assigned_course_ids || [],
            })),
          counsellors: (store.users || [])
            .filter((u) => (u.role === 'counsellor' || u.role === 'counsellor_lead') && u.is_active !== false)
            .map((u) => ({ id: u.id, name: u.full_name })),
          onboardingStaff: (store.users || [])
            .filter((u) => (u.role === 'onboarding_team' || u.role === 'admin' || u.role === 'super_admin') && u.is_active !== false)
            .map((u) => ({ id: u.id, name: u.full_name })),
        },
      });
    }

    return await paymentTransaction(
      user,
      async () => {
        await hydrateAuthoritativeSapAndOnboarding(tenantId(user));
        if (caseId) {
          const raw = store.onboardingCases.find((c) => c.id === caseId);
          if (!raw) {
            return NextResponse.json({ success: false, error: 'Onboarding case not found.' }, { status: 404 });
          }
          if (!canAccessOnboardingCase(user, raw)) {
            return NextResponse.json(
              { success: false, error: 'Forbidden: Access denied to this onboarding case.' },
              { status: 403 }
            );
          }
          const hydrated = hydrateEnterpriseOnboardingCase(raw);
          const notifications = (store.onboardingNotifications || []).filter((n) => n.case_id === raw.id);
          const sapAllocations = (store.sapAllocations || []).filter((a) => a.student_id === raw.student_id);
          const auditEvents = (store.onboardingAuditLogs || []).filter((l) => l.case_id === raw.id);
          const suggestedWhatsApp = suggestWhatsAppBatchGroup(
            hydrated.course_name,
            hydrated.batch_name,
            hydrated.institute_name
          );
          const availableBatches = filterBatchesByCourseAndInstitute(
            store.batches || [],
            hydrated.course_id,
            hydrated.institute_id
          ).map((b) => ({
            id: b.id,
            name: b.batch_name,
            course_id: b.course_id,
            timing: b.start_time || undefined,
            is_personal_training: /personal\s+training/i.test(b.batch_name || ''),
          }));
          const availableConsultants = (store.users || [])
            .filter(
              (u) =>
                (u.role === 'consultant' || u.role === 'trainer') &&
                u.is_active !== false &&
                canActorAccessInstitute(u, hydrated.institute_id) &&
                canAccessCourse(u, hydrated.course_id)
            )
            .map((u) => ({
              id: u.id,
              name: u.full_name,
              role: u.role,
            }));
          const onboardingStaff = (store.users || [])
            .filter(
              (u) =>
                (u.role === 'onboarding_team' || u.role === 'admin' || u.role === 'super_admin') &&
                u.is_active !== false
            )
            .map((u) => ({ id: u.id, name: u.full_name }));
          return NextResponse.json({
            success: true,
            case: hydrated,
            notifications,
            sapAllocations,
            auditEvents,
            suggestedWhatsApp,
            availableBatches,
            availableConsultants,
            onboardingStaff,
          });
        }

        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        const instituteId = searchParams.get('instituteId') || undefined;
        const employeeId = searchParams.get('employeeId') || undefined;
        const courseId = searchParams.get('courseId') || undefined;
        const dateFrom = searchParams.get('dateFrom') || undefined;
        const dateTo = searchParams.get('dateTo') || undefined;

        if ((dateFrom && !dateRegex.test(dateFrom)) || (dateTo && !dateRegex.test(dateTo))) {
          return NextResponse.json({ success: false, error: 'Invalid date filter format. Expected YYYY-MM-DD.' }, { status: 400 });
        }
        if (dateFrom && dateTo && dateFrom > dateTo) {
          return NextResponse.json({ success: false, error: 'Invalid date range: dateFrom cannot be after dateTo.' }, { status: 400 });
        }
        if (instituteId && instituteId !== 'All' && !canActorAccessInstitute(user, instituteId)) {
          return NextResponse.json({ success: false, error: 'Forbidden: Unauthorized institute scope filter.' }, { status: 403 });
        }

        const dashboard = getEnterpriseDashboardData(user, { instituteId, employeeId, courseId, dateFrom, dateTo });
        if (searchParams.get('summaryOnly') === '1') {
          return NextResponse.json({
            success: true,
            kpis: dashboard.kpis,
          });
        }
        const registerPagination = queryEnterpriseRegisterCases(dashboard.cases, {
          page: Number(searchParams.get('registerPage') || 1),
          pageSize: Number(searchParams.get('registerPageSize') || 25),
          search: searchParams.get('search') || undefined,
          instituteId,
          courseId,
          trainingType: searchParams.get('trainingType') || undefined,
          batchId: searchParams.get('batchId') || undefined,
          admissionMonth: searchParams.get('admissionMonth') || undefined,
          dateFrom,
          dateTo,
          counsellorId: searchParams.get('counsellorId') || undefined,
          staffId: searchParams.get('staffId') || undefined,
          consultantId: searchParams.get('consultantId') || undefined,
          status: searchParams.get('status') || undefined,
          activityKey: searchParams.get('activityKey') || undefined,
          serverStatus: searchParams.get('serverStatus') || undefined,
          sortBy: (searchParams.get('sortBy') as any) || 'oldest_pending',
        });
        const renewals = getServerRenewalRegister(user, renewalFilter);
        const admissionsRegister = queryEnterpriseAdmissionsRegister(user, {
          page: Number(searchParams.get('admissionsPage') || 1),
          pageSize: Number(searchParams.get('admissionsPageSize') || 25),
          search: searchParams.get('admissionsSearch') || searchParams.get('search') || undefined,
          instituteId,
          courseId,
          trainingType: searchParams.get('trainingType') || undefined,
          batchId: searchParams.get('batchId') || undefined,
          serverStatus: searchParams.get('serverStatus') || undefined,
        });
        const reconciliation = getHistoricalStudentReconciliationReport(user);
        const reconciliationSummary = getHistoricalStudentReconciliationSummary(user);
        const historicalReconciliation = getHistoricalStudentReconciliationRegister(user);
        const notifications = (store.onboardingNotifications || []).slice(0, 50);

        return NextResponse.json({
          success: true,
          ...dashboard,
          registerPagination,
          admissionsRegister: admissionsRegister.items,
          admissionsPagination: {
            total: admissionsRegister.total,
            page: admissionsRegister.page,
            pageSize: admissionsRegister.pageSize,
            totalPages: admissionsRegister.totalPages,
          },
          sapSystems: (store.sapSystems || []).filter((s: any) => s.is_active !== false),
          sapAllocations: (store.sapAllocations || []).map((a) => ({ ...a, sap_password: '' })),
          renewals,
          reconciliation,
          reconciliationSummary,
          historicalReconciliation,
          notifications,
          filtersMeta: {
            institutes: (store.institutes || []).map((i) => ({ id: i.id, name: i.name })),
            courses: (store.courses || []).map((c) => ({ id: c.id, name: c.course_name })),
            batches: (store.batches || []).map((b) => ({
              id: b.id,
              name: b.batch_name,
              course_id: b.course_id,
              institute_id: (b as any).institute_id || null,
            })),
            consultants: (store.users || [])
              .filter((u) => (u.role === 'consultant' || u.role === 'trainer') && u.is_active !== false)
              .map((u) => ({
                id: u.id,
                name: u.full_name,
                role: u.role,
                assigned_course_ids: u.assigned_course_ids || [],
              })),
            counsellors: (store.users || [])
              .filter((u) => (u.role === 'counsellor' || u.role === 'counsellor_lead') && u.is_active !== false)
              .map((u) => ({ id: u.id, name: u.full_name })),
            onboardingStaff: (store.users || [])
              .filter((u) => (u.role === 'onboarding_team' || u.role === 'admin' || u.role === 'super_admin') && u.is_active !== false)
              .map((u) => ({ id: u.id, name: u.full_name })),
          },
        });
      },
      true
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to load enterprise onboarding data.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: CSRF origin validation failed.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'onboarding_team'],
      requiredPermission: 'onboarding:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { user } = auth;
    const raw = await request.json().catch(() => ({}));
    const parsed = postSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid onboarding request payload.' },
        { status: 400 }
      );
    }

    return await paymentTransaction(user, async () => {
      summaryCache.clear();
      await hydrateAuthoritativeSapAndOnboarding(tenantId(user));
      if (parsed.data.action === 'update_activity') {
        const updated = await updateEnterpriseActivity(
          parsed.data.caseId,
          parsed.data.activityKey as EnterpriseOnboardingActivityKey,
          {
            ...parsed.data,
            status: parsed.data.status as OnboardingActivityStatus,
          },
          user
        );
        return NextResponse.json({ success: true, case: updated });
      }

      if (parsed.data.action === 'send_welcome_kit') {
        const result = await sendEnterpriseWelcomeKit(parsed.data.caseId, user, {
          resend: parsed.data.resend,
        });
        return NextResponse.json({
          success: result.notification.status !== 'failed',
          ...result,
          ...(result.notification.status === 'failed'
            ? { error: result.notification.last_error || 'Failed to deliver welcome kit.' }
            : {}),
        });
      }

      if (parsed.data.action === 'update_historical_verification') {
        const updated = await updateHistoricalVerification(parsed.data, user);
        return NextResponse.json({ success: true, case: updated });
      }

      if (parsed.data.action === 'bulk_assign_historical') {
        const result = await bulkAssignHistoricalOnboarding(parsed.data, user);
        return NextResponse.json({ success: true, ...result });
      }

      if (parsed.data.action === 'send_server_access_details') {
        const result = await sendSapAccessDetailsNotification({
          actor: user,
          allocationId: parsed.data.allocationId,
          resend: parsed.data.resend,
        });
        return NextResponse.json({
          success: result.notification.status !== 'failed',
          ...result,
          ...(result.notification.status === 'failed'
            ? { error: result.notification.last_error || 'Failed to deliver SAP access details.' }
            : {}),
        });
      }

      if (parsed.data.action === 'create_server_customer') {
        const result = await createOrGetServerCustomer(user, parsed.data);
        return NextResponse.json({ success: true, ...result });
      }

      if (parsed.data.action === 'create_server_only_allocation') {
        const result = await createServerOnlyAllocation(user, parsed.data);
        return NextResponse.json({ success: true, ...result });
      }

      const reminders = dispatchOnboardingAndServerReminders(user, {
        dryRun: parsed.data.dryRun,
      });
      return NextResponse.json({ success: true, count: reminders.length, reminders });
    });
  } catch (error: any) {
    const msg = error?.message || 'Enterprise onboarding operation failed.';
    const status = msg.startsWith('Forbidden') ? 403 : msg.includes('not found') ? 404 : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
