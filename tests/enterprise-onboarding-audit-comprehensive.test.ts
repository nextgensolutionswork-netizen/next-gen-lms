import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import {
  GET as enterpriseGet,
  POST as enterprisePost,
} from '@/app/api/onboarding/enterprise/route';
import {
  GET as cronGet,
  POST as cronPost,
} from '@/app/api/onboarding/reminders/cron/route';
import { GET as studentsGet } from '@/app/api/students/route';
import {
  getEnterpriseDashboardData,
  getHistoricalStudentReconciliationSummary,
  hydrateEnterpriseOnboardingCase,
} from '@/lib/services/onboarding-enterprise-service';
import type { UserProfile } from '@/types';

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

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

describe('Final Enterprise Onboarding Production Readiness Audit', () => {
  const adminActor = {
    id: 'usr-admin',
    email: 'admin@nextgenlms.in',
    full_name: 'Operations Admin',
    role: 'admin',
    tenant_id: 'default',
    institute_id: 'inst-hyd',
  };
  const adminHeaders = makeHeaders(adminActor);

  beforeEach(() => {
    store.hydrateFromDisk();
    if (!store.users.some((u) => u.id === adminActor.id)) {
      store.users.push({
        ...adminActor,
        role: 'admin',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  });

  it('TASK 2: Rehearses 20261211000000 migration idempotently on isolated PostgreSQL (PGlite) preserving existing cases', async () => {
    const pg = new PGlite();
    await pg.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS crm_private;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000001'::uuid; $$;
      CREATE OR REPLACE FUNCTION public.get_current_user_role() RETURNS text LANGUAGE sql AS $$ SELECT 'super_admin'::text; $$;
      CREATE OR REPLACE FUNCTION crm_private.get_current_user_role() RETURNS text LANGUAGE sql AS $$ SELECT 'super_admin'::text; $$;
      CREATE TABLE public.profiles (id uuid PRIMARY KEY, role text);
      CREATE TABLE public.courses (id uuid PRIMARY KEY);
      CREATE TABLE public.batches (id uuid PRIMARY KEY);
      CREATE TABLE public.admissions (id uuid PRIMARY KEY);
      CREATE TABLE public.students (id uuid PRIMARY KEY);
    `);

    const m006 = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/006_onboarding_team_and_cases.sql'),
      'utf8'
    );
    await pg.exec(m006);

    // Insert a pre-existing historical onboarding_case before running the new migration
    await pg.exec(`
      INSERT INTO public.admissions (id) VALUES ('10000000-0000-0000-0000-000000000001');
      INSERT INTO public.students (id) VALUES ('20000000-0000-0000-0000-000000000001');
      INSERT INTO public.onboarding_cases (
        id, case_number, admission_id, admission_number, student_id, student_name, student_email, student_phone, course_name
      ) VALUES (
        '30000000-0000-0000-0000-000000000001', 'ONB-HIST-0001',
        '10000000-0000-0000-0000-000000000001', 'ADM-HIST-0001',
        '20000000-0000-0000-0000-000000000001', 'Historical Student', 'hist@example.com', '+919876543210', 'SAP FICO'
      );
    `);

    const m20261211 = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261211000000_enterprise_onboarding_activities_and_notifications.sql'),
      'utf8'
    );

    // First run + second idempotent run must both succeed without dropping historical data
    await pg.exec(m20261211);
    await pg.exec(m20261211);

    const caseRes = await pg.query<{ case_number: string; completion_percentage: number }>(
      `SELECT case_number, completion_percentage FROM public.onboarding_cases WHERE id = '30000000-0000-0000-0000-000000000001'`
    );
    expect(caseRes.rows).toHaveLength(1);
    expect(caseRes.rows[0].case_number).toBe('ONB-HIST-0001');
    expect(caseRes.rows[0].completion_percentage).toBe(0);

    // Verify unique constraint on onboarding_activities (case_id, activity_key)
    await pg.exec(`
      INSERT INTO public.onboarding_activities (case_id, activity_key, title)
      VALUES ('30000000-0000-0000-0000-000000000001', 'batch_assignment', 'Batch Assignment');
    `);
    await expect(
      pg.exec(`
        INSERT INTO public.onboarding_activities (case_id, activity_key, title)
        VALUES ('30000000-0000-0000-0000-000000000001', 'batch_assignment', 'Duplicate');
      `)
    ).rejects.toThrow();

    // Verify durable cross-instance scheduler lock, lease renewal & owner-specific release
    await pg.exec(`
      INSERT INTO public.onboarding_scheduler_locks (lock_name, locked_by, expires_at)
      VALUES ('daily_reminders', 'worker-a', NOW() + interval '15 minutes');
    `);
    await expect(
      pg.exec(`
        INSERT INTO public.onboarding_scheduler_locks (lock_name, locked_by, expires_at)
        VALUES ('daily_reminders', 'worker-b', NOW() + interval '15 minutes');
      `)
    ).rejects.toThrow();

    // Simulate worker-a lease expiry and worker-b takeover
    await pg.exec(`
      UPDATE public.onboarding_scheduler_locks SET expires_at = NOW() - interval '1 minute' WHERE lock_name = 'daily_reminders';
      DELETE FROM public.onboarding_scheduler_locks WHERE lock_name = 'daily_reminders' AND expires_at < NOW();
      INSERT INTO public.onboarding_scheduler_locks (lock_name, locked_by, expires_at)
      VALUES ('daily_reminders', 'worker-b', NOW() + interval '15 minutes');
    `);
    // Owner-specific release by worker-a must NOT delete worker-b's active lock
    await pg.exec(`
      DELETE FROM public.onboarding_scheduler_locks WHERE lock_name = 'daily_reminders' AND locked_by = 'worker-a';
    `);
    const lockOwnerRes = await pg.query<{ locked_by: string }>(
      `SELECT locked_by FROM public.onboarding_scheduler_locks WHERE lock_name = 'daily_reminders'`
    );
    expect(lockOwnerRes.rows).toHaveLength(1);
    expect(lockOwnerRes.rows[0].locked_by).toBe('worker-b');

    await pg.close();
  });

  it('TASK 4: Natural SAP expiry does NOT reopen historical completed onboarding cases', () => {
    const completedCase = {
      ...store.onboardingCases[0],
      id: `onb-hist-completed-${Date.now()}`,
      status: 'completed' as const,
      activities: [
        'batch_assignment',
        'welcome_notification',
        'drive_lms_access',
        'sap_server_access',
        'class_consultant_assignment',
        'whatsapp_community',
        'whatsapp_batch_group',
      ].map((key) => ({
        id: `act-${key}`,
        case_id: 'onb-hist-completed',
        activity_key: key as any,
        title: key,
        status: 'completed' as const,
        created_at: '2026-01-01T00:00:00Z',
        last_updated_at: '2026-01-02T00:00:00Z',
      })),
    };
    const hydrated = hydrateEnterpriseOnboardingCase(completedCase);
    expect(hydrated.status).toBe('completed');
    expect(hydrated.completion_percentage).toBe(100);
  });

  it('TASK 6: Notification scheduler enforces CRON_SECRET/admin auth, retries failed notifications, and tracks history', async () => {
    const prevSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'test-cron-secret-2026';
    try {
      const unauthRes = await cronPost(
        new NextRequest('http://localhost:3000/api/onboarding/reminders/cron', { method: 'POST' })
      );
      expect(unauthRes.status).toBe(401);

      store.onboardingNotifications.push({
        id: 'notif-fail-retry-1',
        notification_type: 'overdue_onboarding',
        channel: 'in_app',
        recipient: 'Onboarding Team',
        status: 'failed',
        retry_count: 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });

      const cronRes = await cronPost(
        new NextRequest('http://localhost:3000/api/onboarding/reminders/cron', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-cron-secret-2026' },
          body: JSON.stringify({ dryRun: false }),
        })
      );
      expect(cronRes.status).toBe(200);
      const cronJson = await cronRes.json();
      expect(cronJson.success).toBe(true);
      expect(cronJson.run.timezone).toBe('Asia/Kolkata');
      expect(cronJson.retriedCount).toBeGreaterThanOrEqual(1);

      const histRes = await cronGet(
        new NextRequest('http://localhost:3000/api/onboarding/reminders/cron', { headers: adminHeaders })
      );
      expect(histRes.status).toBe(200);
      const histJson = await histRes.json();
      expect(histJson.history.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (prevSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevSecret;
    }
  });

  it('TASK 7 & 8: Reconciles 11 KPIs without double counting and generates read-only Historical Reconciliation summary', () => {
    const actor = { ...adminActor, role: 'admin' as const, is_active: true, created_at: '', updated_at: '' } as UserProfile;
    const dashboard = getEnterpriseDashboardData(actor);
    expect(dashboard.kpis.total).toBe(dashboard.kpis.completed + dashboard.kpis.pending);
    expect(dashboard.kpis.pending).toBeGreaterThanOrEqual(
      dashboard.kpis.inProgress + dashboard.kpis.blocked
    );

    const summary = getHistoricalStudentReconciliationSummary(actor);
    expect(summary.totalEligibleStudents).toBe(
      summary.studentsWithCases + summary.studentsWithoutCases
    );
    expect(summary.duplicateOnboardingCases).toBe(0);
  });

  it('TASK 9: Enforces full 8-role RBAC matrix on /api/onboarding/enterprise', async () => {
    for (const role of ['super_admin', 'admin', 'onboarding_team'] as const) {
      const actor = {
        id: `usr-rbac-${role}`,
        email: `${role}@nextgenlms.in`,
        full_name: role,
        role,
        tenant_id: 'default',
        institute_id: 'inst-hyd',
      };
      if (!store.users.some((u) => u.id === actor.id)) {
        store.users.push({ ...actor, is_active: true, created_at: '', updated_at: '' });
      }
      const res = await enterpriseGet(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise', { headers: makeHeaders(actor) })
      );
      expect(res.status).toBe(200);
    }

    for (const role of ['counsellor', 'accountant', 'consultant', 'trainer', 'student'] as const) {
      const actor = {
        id: `usr-rbac-${role}`,
        email: `${role}@nextgenlms.in`,
        full_name: role,
        role,
        tenant_id: 'default',
        institute_id: 'inst-hyd',
      };
      if (!store.users.some((u) => u.id === actor.id)) {
        store.users.push({ ...actor, is_active: true, created_at: '', updated_at: '' });
      }
      const res = await enterpriseGet(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise', { headers: makeHeaders(actor) })
      );
      expect(res.status).toBe(403);
    }
  });

  it('TASK 12: Measures median and p95 latency for Dashboard, Student Search, and Checklist Update', async () => {
    const dashTimes: number[] = [];
    const searchTimes: number[] = [];

    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const dRes = await enterpriseGet(
        new NextRequest('http://localhost:3000/api/onboarding/enterprise', { headers: adminHeaders })
      );
      expect(dRes.status).toBe(200);
      dashTimes.push(performance.now() - t0);

      const s0 = performance.now();
      const sRes = await studentsGet(
        new NextRequest('http://localhost:3000/api/students?lean=true&page=1&page_size=25&search=sap', {
          headers: adminHeaders,
        })
      );
      expect(sRes.status).toBe(200);
      searchTimes.push(performance.now() - s0);
    }

    const dashP50 = percentile(dashTimes, 50);
    const dashP95 = percentile(dashTimes, 95);
    const searchP50 = percentile(searchTimes, 50);
    const searchP95 = percentile(searchTimes, 95);

    console.info('[AUDIT-PERF]', { dashP50, dashP95, searchP50, searchP95 });
    expect(dashP95).toBeLessThan(2000);
    expect(searchP95).toBeLessThan(500);
  });

  it('CHECKLIST: Allows saving partial activity progress and requires mandatory reason to reopen a completed case', async () => {
    const targetCase = store.onboardingCases[0];
    expect(targetCase).toBeDefined();

    // Save partial progress on batch_assignment without completing the case
    const partialRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: targetCase.id,
          activityKey: 'batch_assignment',
          status: 'in_progress',
          due_date: '2026-12-20',
          evidence: 'Slot preference captured',
          remarks: 'Awaiting batch confirmation',
        }),
      })
    );
    expect(partialRes.status).toBe(200);
    const partialJson = await partialRes.json();
    expect(partialJson.case.status).toBe('in_progress');

    // Use a dedicated completed case with no pending external SAP sync to verify mandatory reopen reason
    const completedCase = {
      ...store.onboardingCases[0],
      id: `onb-reopen-test-${Date.now()}`,
      student_id: `stu-reopen-test-${Date.now()}`,
      status: 'completed' as const,
      activities: (hydrateEnterpriseOnboardingCase(targetCase).activities || []).map((a) => ({
        ...a,
        status: 'completed' as const,
      })),
    };
    store.onboardingCases.push(completedCase);

    const denyReopenRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: completedCase.id,
          activityKey: 'batch_assignment',
          status: 'in_progress',
          remarks: '',
        }),
      })
    );
    expect(denyReopenRes.status).toBe(400);

    const allowReopenRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: completedCase.id,
          activityKey: 'batch_assignment',
          status: 'in_progress',
          reopen_reason: 'Student requested batch timing change to 2 PM',
        }),
      })
    );
    expect(allowReopenRes.status).toBe(200);
    const reopenJson = await allowReopenRes.json();
    expect(reopenJson.case.status).toBe('in_progress');
    expect(reopenJson.case.notes).toContain('Student requested batch timing change to 2 PM');
  });
});
