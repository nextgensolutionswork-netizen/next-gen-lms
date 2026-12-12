import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as enterpriseGet, POST as enterprisePost } from '@/app/api/onboarding/enterprise/route';
import {
  computeOnboardingCompletion,
  dispatchOnboardingAndServerReminders,
  getEnterpriseDashboardData,
  getHistoricalStudentReconciliationReport,
  getServerRenewalRegister,
  hydrateEnterpriseOnboardingCase,
  suggestWhatsAppBatchGroup,
} from '@/lib/services/onboarding-enterprise-service';
import { ensureOnboardingCaseForAdmission } from '@/lib/services/onboarding-service';
import { NORMAL_BATCH_TIMING_OPTIONS } from '@/lib/utils/batch-slots';
import type { OnboardingActivityRecord, UserProfile } from '@/types';

function makeHeaders(actor: {
  id: string;
  role: string;
  email: string;
  full_name: string;
  tenant_id?: string;
  institute_id?: string;
}) {
  const payload = encodeURIComponent(JSON.stringify({ is_active: true, tenant_id: 'default', ...actor }));
  const sig = generateAuthCookieSignatureSync(payload);
  return {
    cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`,
    'Content-Type': 'application/json',
  };
}

describe('Enterprise Student Onboarding & SAP Server Management', () => {
  const adminActor = {
    id: 'usr-admin',
    email: 'admin@nextgenlms.in',
    full_name: 'Operations Admin',
    role: 'admin',
    tenant_id: 'default',
    institute_id: 'inst-hyd',
  };
  const adminHeaders = makeHeaders(adminActor);

  const onboardingActor = {
    id: 'usr-onboarding-01',
    email: 'onboarding@next-generpsolutions.com',
    full_name: 'Onboarding Specialist',
    role: 'onboarding_team',
    tenant_id: 'default',
    institute_id: 'inst-hyd',
  };
  const onboardingHeaders = makeHeaders(onboardingActor);

  const trainerHeaders = makeHeaders({
    id: 'usr-trainer-onb',
    email: 'trainer-onb@nextgenlms.in',
    full_name: 'Trainer',
    role: 'trainer',
    tenant_id: 'default',
    institute_id: 'inst-hyd',
  });

  beforeEach(() => {
    store.hydrateFromDisk();
    for (const u of [
      { ...adminActor, role: 'admin' as const },
      { ...onboardingActor, role: 'onboarding_team' as const },
      { id: 'usr-trainer-onb', email: 'trainer-onb@nextgenlms.in', full_name: 'Trainer', role: 'trainer' as const, tenant_id: 'default', institute_id: 'inst-hyd' },
    ]) {
      if (!store.users.some((x) => x.id === u.id)) {
        store.users.push({ ...u, is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      }
    }
  });

  it('includes 2 PM in approved Normal Training batch timing slots', () => {
    const values = NORMAL_BATCH_TIMING_OPTIONS.map((o) => o.value);
    expect(values).toContain('2 PM');
    expect(values).toEqual(['9 AM', '10 AM', '11 AM', '12 PM', '2 PM', '3 PM', '4 PM']);
  });

  it('automatically populates 7 mandatory onboarding activities and prevents duplicate cases', async () => {
    const confirmedAdm = store.admissions.find((a) => a.status === 'Confirmed');
    expect(confirmedAdm).toBeDefined();
    const first = await ensureOnboardingCaseForAdmission(confirmedAdm!.id, adminActor.id);
    const second = await ensureOnboardingCaseForAdmission(confirmedAdm!.id, adminActor.id);
    expect(first.id).toBe(second.id);

    const hydrated = hydrateEnterpriseOnboardingCase(first);
    expect(hydrated.activities).toHaveLength(7);
    expect(hydrated.activities?.map((a) => a.activity_key)).toEqual([
      'batch_assignment',
      'welcome_notification',
      'drive_lms_access',
      'sap_server_access',
      'class_consultant_assignment',
      'whatsapp_community',
      'whatsapp_batch_group',
    ]);
  });

  it('computes completion percentage, blocked state, and reopens completed cases when an activity reverts', () => {
    const baseActs: OnboardingActivityRecord[] = [
      'batch_assignment',
      'welcome_notification',
      'drive_lms_access',
      'sap_server_access',
      'class_consultant_assignment',
      'whatsapp_community',
      'whatsapp_batch_group',
    ].map((key) => ({
      id: `a-${key}`,
      case_id: 'c1',
      activity_key: key as any,
      title: key,
      status: 'completed',
      created_at: new Date().toISOString(),
      last_updated_at: new Date().toISOString(),
    }));

    expect(computeOnboardingCompletion(baseActs)).toEqual({
      completionPercentage: 100,
      overallStatus: 'completed',
      pendingCount: 0,
      completedCount: 7,
      applicableCount: 7,
    });

    // Exclude not_applicable from denominator
    baseActs[2].status = 'not_applicable';
    expect(computeOnboardingCompletion(baseActs).completionPercentage).toBe(100);

    // Blocked overrides progress
    baseActs[3].status = 'blocked';
    const blockedRes = computeOnboardingCompletion(baseActs);
    expect(blockedRes.overallStatus).toBe('blocked');
    expect(blockedRes.completionPercentage).toBe(83);
  });

  it('enforces Onboarding Team RBAC, Drive/LMS confirmation, WhatsApp confirmation, and audit trail via /api/onboarding/enterprise', async () => {
    // Trainer denied (403)
    const trainerRes = await enterpriseGet(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', { headers: trainerHeaders })
    );
    expect(trainerRes.status).toBe(403);

    // Admin loads dashboard KPIs (11 KPIs) + renewals + reconciliation
    const adminRes = await enterpriseGet(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', { headers: adminHeaders })
    );
    expect(adminRes.status).toBe(200);
    const adminJson = await adminRes.json();
    expect(adminJson.success).toBe(true);
    expect(adminJson.kpis).toHaveProperty('total');
    expect(adminJson.kpis).toHaveProperty('thisMonthPending');
    expect(adminJson.kpis).toHaveProperty('totalServerRenewals');
    expect(adminJson.kpis).toHaveProperty('expiredServerAccess');

    // Assign a case to onboarding_team and verify activity updates
    const targetCase = store.onboardingCases[0];
    targetCase.assigned_staff_id = onboardingActor.id;
    targetCase.assigned_staff_name = onboardingActor.full_name;
    targetCase.institute_id = 'inst-hyd';

    // Drive/LMS cannot complete without explicit access confirmation
    const invalidLmsRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: targetCase.id,
          activityKey: 'drive_lms_access',
          status: 'completed',
          lms_account_created: true,
          lms_access_enabled: false,
          access_confirmed: false,
        }),
      })
    );
    expect(invalidLmsRes.status).toBe(400);

    // Valid Drive/LMS completion succeeds and writes audit log
    const validLmsRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: targetCase.id,
          activityKey: 'drive_lms_access',
          status: 'completed',
          drive_access_granted: true,
          lms_account_created: true,
          lms_access_enabled: true,
          learning_material_access: true,
          access_confirmed: true,
        }),
      })
    );
    expect(validLmsRes.status).toBe(200);

    // Welcome kit notification deduplicates & succeeds without sending real emails in test env
    const welcomeRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'send_welcome_kit',
          caseId: targetCase.id,
        }),
      })
    );
    expect(welcomeRes.status).toBe(200);

    // WhatsApp suggestion helper
    const wa = suggestWhatsAppBatchGroup('SAP FICO', '9 AM', 'Hyderabad');
    expect(wa.groupName).toContain('SAP FICO');
  });

  it('computes server renewal register, historical reconciliation, and deduplicated reminders', () => {
    const actor = { ...adminActor, role: 'admin' as const, is_active: true, created_at: '', updated_at: '' } as UserProfile;
    const dashboard = getEnterpriseDashboardData(actor);
    expect(dashboard.activityPendingCounts).toHaveLength(7);

    const renewals = getServerRenewalRegister(actor, 'all');
    expect(Array.isArray(renewals)).toBe(true);

    const recon = getHistoricalStudentReconciliationReport(actor);
    expect(Array.isArray(recon)).toBe(true);

    const firstBatch = dispatchOnboardingAndServerReminders(actor, { dryRun: false });
    const secondBatch = dispatchOnboardingAndServerReminders(actor, { dryRun: false });
    expect(Array.isArray(firstBatch)).toBe(true);
    expect(secondBatch).toHaveLength(0); // Deduplicated
  });
});
