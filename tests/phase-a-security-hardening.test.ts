import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { store } from '@/lib/services/data-store';
import { middleware } from '@/middleware';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { canAccessStudent, resolveStudentScope } from '@/lib/auth/admission-access';
import { createSignedUrl, verifySignedUrlToken, validateFile } from '@/lib/services/storage-service';
import { GET as signedUrlGet, POST as signedUrlPost } from '@/app/api/storage/signed-url/route';
import { POST as uploadPost } from '@/app/api/upload/route';
import { POST as syncMeetingPost, GET as syncMeetingGet } from '@/app/api/attendance/sync-meeting/route';
import { POST as conferenceCreatePost } from '@/app/api/conference/create-meeting/route';
import { POST as createOrderPost } from '@/app/api/payments/create-order/route';
import { POST as verifyPaymentPost } from '@/app/api/payments/verify/route';
import { POST as razorpayWebhookPost } from '@/app/api/webhooks/razorpay/route';
import { POST as googleMeetWebhookPost } from '@/app/api/webhooks/google-meet/route';
import { POST as telecrmWebhookPost } from '@/app/api/webhooks/telecrm/route';
import { POST as bulkPreviewPost } from '@/app/api/bulk-import/preview/route';
import { GET as bulkTemplateGet } from '@/app/api/bulk-import/template/route';
import { GET as coursesGet } from '@/app/api/academics/courses/route';
import { GET as studentsListGet } from '@/app/api/students/route';
import { GET as studentByIdGet } from '@/app/api/students/[id]/route';
import { GET as usersGet, PATCH as usersPatch } from '@/app/api/users/route';
import { POST as usersResetPwdPost } from '@/app/api/users/reset-password/route';
import { GET as crmLeadsGet } from '@/app/api/crm/leads/route';
import { GET as admissionsGet } from '@/app/api/admissions/route';
import { GET as feesPaymentsGet } from '@/app/api/fees/payments/route';
import { GET as dashboardMetricsGet } from '@/app/api/dashboard/metrics/route';
import { GET as settingsGet } from '@/app/api/settings/route';
import { GET as placementJobsGet } from '@/app/api/placement/jobs/route';
import { POST as quizzesSubmitPost } from '@/app/api/quizzes/submit/route';
import { getSafeRedirectUrl } from '@/lib/auth/rbac';
import type { UserProfile, UserRole } from '@/types';

function makeActor(overrides: Partial<UserProfile> & { role: UserRole }): UserProfile {
  return {
    id: overrides.id || `usr-${overrides.role}-phase-a`,
    email: overrides.email || `${overrides.role}@phase-a.test`,
    full_name: overrides.full_name || `${overrides.role} Test`,
    role: overrides.role,
    is_active: overrides.is_active ?? true,
    tenant_id: overrides.tenant_id || 'default',
    institute_id: overrides.institute_id,
    allowed_institutes: overrides.allowed_institutes || [],
    tenant_wide_access: overrides.tenant_wide_access ?? false,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function makeSignedReq(
  url: string,
  actor?: UserProfile | null,
  init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: any; headers?: Record<string, string> } = {}
): NextRequest {
  const headers: Record<string, string> = {
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    'Content-Type': 'application/json',
    ...(init.headers || {}),
  };

  const req = new NextRequest(new URL(url, 'http://localhost:3000'), {
    method: init.method || 'GET',
    headers,
    body: init.body !== undefined ? (typeof init.body === 'string' ? init.body : JSON.stringify(init.body)) : undefined,
  });

  if (actor) {
    if (!store.users.some((u) => u.id === actor.id)) {
      store.users.push(actor);
    }
    const payload = encodeURIComponent(
      JSON.stringify({
        id: actor.id,
        email: actor.email,
        full_name: actor.full_name,
        role: actor.role,
        is_active: actor.is_active,
        tenant_id: actor.tenant_id,
        institute_id: actor.institute_id,
        allowed_institutes: actor.allowed_institutes,
        tenant_wide_access: actor.tenant_wide_access,
      })
    );
    req.cookies.set('next_gen_auth_user', payload);
    req.cookies.set('next_gen_auth_user_sig', generateAuthCookieSignatureSync(payload));
  }

  return req;
}

describe('Phase A Security & Isolation Regression Suite (Enterprise Audit 2026-12-04)', () => {
  beforeEach(() => {
    store.hydrateFromDisk();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('AUD-002: middleware blocks unauthenticated /api/storage/signed-url and storage signing fails closed without STORAGE_SIGNING_SECRET in prod', async () => {
    const mwRes = await middleware(makeSignedReq('http://localhost:3000/api/storage/signed-url?bucket=receipts&path=secret.pdf', null));
    expect(mwRes.status).toBe(401);

    const routeGetRes = await signedUrlGet(makeSignedReq('http://localhost:3000/api/storage/signed-url?bucket=receipts&path=secret.pdf', null));
    expect(routeGetRes.status).toBe(401);

    const routePostRes = await signedUrlPost(
      makeSignedReq('http://localhost:3000/api/storage/signed-url', null, {
        method: 'POST',
        body: { bucket: 'receipts', path: 'secret.pdf' },
      })
    );
    expect(routePostRes.status).toBe(401);

    // Non-test environment without STORAGE_SIGNING_SECRET must fail closed
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('STORAGE_SIGNING_SECRET', '');
    await expect(createSignedUrl('receipts', 'REC-1.pdf', 300)).rejects.toThrow(/STORAGE_SIGNING_SECRET/i);
    expect(verifySignedUrlToken('receipts', 'REC-1.pdf', Math.floor(Date.now() / 1000) + 300, '0'.repeat(64))).toBe(false);
  });

  it('AUD-002 & AUD-019: storage signed-url enforces path safety + bucket role/student ownership and upload enforces MIME+extension parity & bucket RBAC', async () => {
    const student = store.students[0];
    const studentActor = makeActor({
      id: student.user_id || 'usr-stu-01',
      email: student.email,
      role: 'student',
      institute_id: student.institute_id || 'inst-myerp-hub',
    });

    // Student cannot sign arbitrary paths or traversal paths
    const traversalRes = await signedUrlPost(
      makeSignedReq('http://localhost:3000/api/storage/signed-url', studentActor, {
        method: 'POST',
        body: { bucket: 'receipts', path: '../../etc/passwd' },
      })
    );
    expect(traversalRes.status).toBe(400);

    const otherReceiptRes = await signedUrlPost(
      makeSignedReq('http://localhost:3000/api/storage/signed-url', studentActor, {
        method: 'POST',
        body: { bucket: 'receipts', path: 'other-student/REC-OTHER-999.pdf' },
      })
    );
    expect(otherReceiptRes.status).toBe(403);

    // Student cannot upload into receipts bucket via /api/upload
    const fd = new FormData();
    fd.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'fake-receipt.pdf');
    fd.append('bucket', 'receipts');
    const uploadReq = makeSignedReq('http://localhost:3000/api/upload', studentActor, { method: 'POST' });
    // Replace request cleanly with FormData
    const formReq = new NextRequest(new URL('http://localhost:3000/api/upload'), {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        cookie: uploadReq.headers.get('cookie') || '',
      },
      body: fd,
    });
    const payload = encodeURIComponent(JSON.stringify({ ...studentActor }));
    formReq.cookies.set('next_gen_auth_user', payload);
    formReq.cookies.set('next_gen_auth_user_sig', generateAuthCookieSignatureSync(payload));

    const upRes = await uploadPost(formReq);
    expect(upRes.status).toBe(403);

    // Extension vs MIME mismatch (.exe disguised as application/pdf) must fail validation
    const mimeMismatch = validateFile({ name: 'malware.exe', size: 1024, type: 'application/pdf' }, 'assignments');
    expect(mimeMismatch.valid).toBe(false);
  });

  it('AUD-005 & AUD-016: visibleWorkflowSnapshot strips financial ledgers from non-finance roles & canAccessStudent fails closed on empty onboardingStudentIds', async () => {
    for (const nonFinanceRole of ['trainer', 'support', 'placement_coordinator'] as UserRole[]) {
      const actor = makeActor({ role: nonFinanceRole, institute_id: 'inst-myerp-hub' });
      const snap = visibleWorkflowSnapshot(actor);
      expect(snap.payments).toEqual([]);
      expect(snap.studentPayments).toEqual([]);
      expect(snap.feeAccounts).toEqual([]);
      expect(snap.studentFees).toEqual([]);
      expect(snap.receipts).toEqual([]);
      expect(snap.studentFinancialLedgers).toEqual([]);
      expect(snap.installments).toEqual([]);
    }

    const onboarder = makeActor({ role: 'onboarding_team', id: 'usr-onboard-unassigned', institute_id: 'inst-myerp-hub' });
    const emptyScope = await resolveStudentScope(onboarder, undefined, new Set());
    expect(canAccessStudent(emptyScope, store.students[0])).toBe(false);

    // /api/students and /api/students/[id] omit financial objects for trainer
    const trainer = makeActor({ role: 'trainer', institute_id: 'inst-myerp-hub' });
    const sListRes = await studentsListGet(makeSignedReq('http://localhost:3000/api/students', trainer));
    expect(sListRes.status).toBe(200);
    const sListJson = await sListRes.json();
    expect(sListJson.snapshot.payments).toEqual([]);
    expect(sListJson.snapshot.feeAccounts).toEqual([]);

    const targetStudent = store.students[0];
    const sDetailRes = await studentByIdGet(
      makeSignedReq(`http://localhost:3000/api/students/${targetStudent.id}`, trainer),
      { params: Promise.resolve({ id: targetStudent.id }) }
    );
    if (sDetailRes.status === 200) {
      const sDetailJson = await sDetailRes.json();
      expect(sDetailJson.payments).toEqual([]);
      expect(sDetailJson.receipts).toEqual([]);
      expect(sDetailJson.feeAccount).toBeNull();
    }
  });

  it('AUD-008: app/portal/page.tsx never falls back to store.studentFees[0] on offline payment submit', () => {
    const portalSource = fs.readFileSync(path.join(process.cwd(), 'app', 'portal', 'page.tsx'), 'utf8');
    expect(portalSource).not.toContain('(store.studentFees || [])[0]');
  });

  it('AUD-006, AUD-007, AUD-021: protected API routes reject unauthenticated callers cleanly in handlers (defense-in-depth)', async () => {
    expect((await syncMeetingPost(makeSignedReq('http://localhost:3000/api/attendance/sync-meeting', null, { method: 'POST', body: { meetingId: 'm1', provider: 'Zoom' } }))).status).toBe(401);
    expect((await syncMeetingGet(makeSignedReq('http://localhost:3000/api/attendance/sync-meeting', null))).status).toBe(401);
    expect((await conferenceCreatePost(makeSignedReq('http://localhost:3000/api/conference/create-meeting', null, { method: 'POST', body: { topic: 'SAP', sessionDate: '2026-12-10', startTime: '10:00', endTime: '11:00' } }))).status).toBe(401);
    expect((await createOrderPost(makeSignedReq('http://localhost:3000/api/payments/create-order', null, { method: 'POST', body: { amount: 1, student_id: 'stu-01', course_id: 'c1', fee_account_id: 'fa-1' } }))).status).toBe(401);
    expect((await bulkPreviewPost(makeSignedReq('http://localhost:3000/api/bulk-import/preview', null, { method: 'POST', body: { entityType: 'students', csvContent: 'name\nA' } }))).status).toBe(401);
    expect((await bulkTemplateGet(makeSignedReq('http://localhost:3000/api/bulk-import/template?entity=students', null))).status).toBe(401);
    expect((await coursesGet(makeSignedReq('http://localhost:3000/api/academics/courses', null))).status).toBe(401);
  });

  it('AUD-007: /api/payments/create-order rejects cross-student requests & tampered/over-balance amounts; /api/payments/verify rejects tampered client amounts', async () => {
    const stu1 = store.students[0];
    const stu2 = store.students[1] || { ...stu1, id: 'stu-other-02', user_id: 'usr-other-02', email: 'other@test.local' };
    const stu1Actor = makeActor({ id: stu1.user_id || 'usr-student-01', email: stu1.email, role: 'student' });

    const crossStuRes = await createOrderPost(
      makeSignedReq('http://localhost:3000/api/payments/create-order', stu1Actor, {
        method: 'POST',
        body: {
          amount: 1000,
          student_id: stu2.id === stu1.id ? 'other-student-id-999' : stu2.id,
          course_id: stu1.course_id,
          fee_account_id: store.feeAccounts[0]?.id || 'fa-01',
        },
      })
    );
    expect(crossStuRes.status).toBe(403);

    // Tampered tiny/forged amount verification compared against authoritative order amount
    const order = await createOrderPost(
      makeSignedReq('http://localhost:3000/api/payments/create-order', stu1Actor, {
        method: 'POST',
        body: {
          amount: 5000,
          student_id: stu1.id,
          course_id: stu1.course_id,
          fee_account_id: store.feeAccounts.find((f) => f.student_id === stu1.id)?.id || store.feeAccounts[0].id,
        },
      })
    );
    expect(order.status).toBe(200);
    const { order: createdOrder } = await order.json();

    const forgedAmtVerify = await verifyPaymentPost(
      makeSignedReq('http://localhost:3000/api/payments/verify', stu1Actor, {
        method: 'POST',
        body: {
          order_id: createdOrder.order_id,
          payment_id: `pay_tampered_${Date.now()}`,
          signature: 'test_signature',
          student_id: stu1.id,
          course_id: stu1.course_id,
          fee_account_id: store.feeAccounts.find((f) => f.student_id === stu1.id)?.id || store.feeAccounts[0].id,
          amount: 1, // Tampered down from 5000!
        },
      })
    );
    expect(forgedAmtVerify.status).toBe(400);
  });

  it('AUD-014: Webhooks fail closed when secrets are unconfigured in production/non-test runtimes and reject ?secret= query param', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('RAZORPAY_KEY_ID', '');
    vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', '');
    vi.stubEnv('GOOGLE_MEET_WEBHOOK_TOKEN', '');
    vi.stubEnv('TELECRM_WEBHOOK_SECRET', 'prod-secret-xyz');

    const rzpRes = await razorpayWebhookPost(
      makeSignedReq('http://localhost:3000/api/webhooks/razorpay', null, {
        method: 'POST',
        body: { event: 'payment.captured' },
      })
    );
    expect([401, 503]).toContain(rzpRes.status);

    const gmeetRes = await googleMeetWebhookPost(
      makeSignedReq('http://localhost:3000/api/webhooks/google-meet', null, {
        method: 'POST',
        body: { event_type: 'attendance_report' },
      })
    );
    expect([401, 503]).toContain(gmeetRes.status);

    // Query-string secret must be rejected even if matching configured secret
    const teleRes = await telecrmWebhookPost(
      makeSignedReq('http://localhost:3000/api/webhooks/telecrm?secret=prod-secret-xyz', null, {
        method: 'POST',
        body: { full_name: 'Query Leak Test', phone: '9876543210' },
      })
    );
    expect(teleRes.status).toBe(401);
  });

  it('AUD-009 & AUD-015: Multi-institute (inst-myerp-hub vs inst-nextgen) and Cross-tenant (tenant-b) isolation across CRM, Admissions, Students, Fees, Users, Dashboard', async () => {
    const nextGenAdmin = makeActor({
      id: 'usr-admin-nextgen',
      email: 'admin.nextgen@test.local',
      role: 'admin',
      tenant_id: 'default',
      institute_id: 'inst-nextgen',
      allowed_institutes: ['inst-nextgen'],
      tenant_wide_access: false,
    });
    const tenantBAdmin = makeActor({
      id: 'usr-admin-tenant-b',
      email: 'admin.b@tenantb.test',
      role: 'admin',
      tenant_id: 'tenant-b',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
      tenant_wide_access: true,
    });

    // Ensure Hub records exist in store
    if (store.leads[0]) store.leads[0].institute_id = 'inst-myerp-hub';
    if (store.admissions[0]) store.admissions[0].institute_id = 'inst-myerp-hub';
    if (store.students[0]) store.students[0].institute_id = 'inst-myerp-hub';
    if (store.feeAccounts[0]) (store.feeAccounts[0] as any).institute_id = 'inst-myerp-hub';

    // NextGen-only admin must NOT receive MyERP Hub records even if passing ?institute_id=inst-myerp-hub
    const crmRes = await crmLeadsGet(makeSignedReq('http://localhost:3000/api/crm/leads?institute_id=inst-myerp-hub', nextGenAdmin));
    expect(crmRes.status).toBe(200);
    const crmJson = await crmRes.json();
    expect((crmJson.leads || []).some((l: any) => l.institute_id === 'inst-myerp-hub')).toBe(false);

    const admRes = await admissionsGet(makeSignedReq('http://localhost:3000/api/admissions', nextGenAdmin));
    expect(admRes.status).toBe(200);
    const admJson = await admRes.json();
    expect((admJson.admissions || []).some((a: any) => a.institute_id === 'inst-myerp-hub')).toBe(false);

    const stuRes = await studentsListGet(makeSignedReq('http://localhost:3000/api/students?institute_id=inst-myerp-hub', nextGenAdmin));
    expect(stuRes.status).toBe(200);
    const stuJson = await stuRes.json();
    expect((stuJson.students || []).some((s: any) => s.institute_id === 'inst-myerp-hub')).toBe(false);

    const feeRes = await feesPaymentsGet(makeSignedReq('http://localhost:3000/api/fees/payments', nextGenAdmin));
    expect(feeRes.status).toBe(200);
    const feeJson = await feeRes.json();
    expect((feeJson.snapshot?.admissions || []).some((a: any) => a.institute_id === 'inst-myerp-hub')).toBe(false);

    // Tenant B admin cannot see or modify Tenant 'default' users
    const usersRes = await usersGet(makeSignedReq('http://localhost:3000/api/users', tenantBAdmin));
    expect(usersRes.status).toBe(200);
    const usersJson = await usersRes.json();
    expect((usersJson.users || []).some((u: any) => (u.tenant_id || 'default') === 'default')).toBe(false);

    const defaultTargetUser = store.users.find((u) => (u.tenant_id || 'default') === 'default' && u.role !== 'super_admin')!;
    const patchCrossTenant = await usersPatch(
      makeSignedReq('http://localhost:3000/api/users', tenantBAdmin, {
        method: 'PATCH',
        body: { id: defaultTargetUser.id, full_name: 'Hijacked Cross Tenant' },
      })
    );
    expect([403, 404]).toContain(patchCrossTenant.status);

    const resetCrossTenant = await usersResetPwdPost(
      makeSignedReq('http://localhost:3000/api/users/reset-password', tenantBAdmin, {
        method: 'POST',
        body: { user_id: defaultTargetUser.id, new_password: 'NewStrongPass#2026' },
      })
    );
    expect([403, 404]).toContain(resetCrossTenant.status);

    // Non-finance roles cannot read expense totals on /api/dashboard/metrics
    const counsellorLead = makeActor({ role: 'counsellor_lead', institute_id: 'inst-myerp-hub', allowed_institutes: ['inst-myerp-hub'] });
    const dashRes = await dashboardMetricsGet(makeSignedReq('http://localhost:3000/api/dashboard/metrics', counsellorLead));
    expect(dashRes.status).toBe(200);
    const dashJson = await dashRes.json();
    expect(dashJson.metrics.expenses).toBeUndefined();
  });

  it('AUD-013, AUD-018 & AUD-021: Enforces 10-role RBAC boundaries, deactivated user cutoff, and safe redirect fallback', async () => {
    // Unknown role must never default to /admin
    expect(getSafeRedirectUrl('unknown_role' as any)).toBe('/login');

    // Disabled user carrying valid signed cookie must be rejected by middleware and API auth
    const disabledAdmin = makeActor({
      id: 'usr-disabled-admin',
      role: 'admin',
      is_active: false,
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
    });
    const mwDisabled = await middleware(makeSignedReq('http://localhost:3000/dashboard', disabledAdmin));
    expect(mwDisabled.status).toBe(307);
    expect(mwDisabled.headers.get('location')).toContain('/login');
    const apiDisabled = await usersGet(makeSignedReq('http://localhost:3000/api/users', disabledAdmin));
    expect([401, 403]).toContain(apiDisabled.status);

    // Non-finance roles cannot view bank accounts / GSTIN via GET /api/settings
    for (const nonFinanceRole of ['trainer', 'support', 'placement_coordinator', 'student'] as UserRole[]) {
      const actor = makeActor({ role: nonFinanceRole, institute_id: 'inst-myerp-hub', allowed_institutes: ['inst-myerp-hub'] });
      const res = await settingsGet(makeSignedReq('http://localhost:3000/api/settings', actor));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.settings.gst_number).toBeUndefined();
      expect(data.settings.authorized_bank_accounts).toBeUndefined();
    }

    // Quizzes submit rejects non-students and prevents spoofing another student_id
    const accountant = makeActor({ role: 'accountant', institute_id: 'inst-myerp-hub' });
    const quizForbidden = await quizzesSubmitPost(
      makeSignedReq('http://localhost:3000/api/quizzes/submit', accountant, {
        method: 'POST',
        body: { quiz_id: 'q1', answers: {}, student_id: store.students[0]?.id },
      })
    );
    expect(quizForbidden.status).toBe(403);

    // Placement jobs denies non-placement finance/counsellor roles
    const jobsForbidden = await placementJobsGet(makeSignedReq('http://localhost:3000/api/placement/jobs', accountant));
    expect(jobsForbidden.status).toBe(403);
  });
});
