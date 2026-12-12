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
import type { EnterpriseOnboardingActivityKey, OnboardingActivityStatus } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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

const postSchema = z.discriminatedUnion('action', [
  updateActivitySchema,
  sendWelcomeSchema,
  dispatchRemindersSchema,
  updateHistoricalVerificationSchema,
  bulkAssignHistoricalSchema,
  sendServerAccessDetailsSchema,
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
    const renewalFilter = searchParams.get('renewalFilter') || 'all';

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
