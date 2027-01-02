import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as telecrmPost } from '@/app/api/webhooks/telecrm/route';
import * as auditService from '@/lib/services/audit-service';
import * as crmService from '@/lib/services/crm-service';
import * as dbModule from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import type { Course, UserProfile } from '@/types';

describe('MST-024 — TeleCRM Bound Integration Tenant Context', () => {
  const SYNTHETIC_SECRET = 'mst024-synthetic-webhook-secret';
  const origSecret = process.env.TELECRM_WEBHOOK_SECRET;
  const origTenant = process.env.TELECRM_TENANT_ID;
  const now = new Date().toISOString();

  let savedUsers: UserProfile[];
  let savedCourses: Course[];

  const counsellorAlpha: UserProfile = {
    id: 'mst024-counsellor-alpha',
    email: 'ca@mst024.local',
    full_name: 'Counsellor Alpha',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const counsellorBeta: UserProfile = {
    id: 'mst024-counsellor-beta',
    email: 'cb@mst024.local',
    full_name: 'Counsellor Beta',
    role: 'counsellor',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const courseBeta = {
    id: 'mst024-course-beta',
    tenant_id: 'tenant-beta',
    course_code: 'BETA-101',
    course_name: 'Beta Course',
    status: 'Published',
    created_at: now,
    updated_at: now,
  } as unknown as Course & { tenant_id?: string };

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    savedCourses = [...store.courses];
    store.users = [counsellorBeta, counsellorAlpha];
    store.courses = [courseBeta];
    process.env.TELECRM_WEBHOOK_SECRET = SYNTHETIC_SECRET;
    process.env.TELECRM_TENANT_ID = 'tenant-alpha';
    vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
  });

  afterEach(() => {
    store.users = savedUsers;
    store.courses = savedCourses;
    if (origSecret === undefined) delete process.env.TELECRM_WEBHOOK_SECRET;
    else process.env.TELECRM_WEBHOOK_SECRET = origSecret;
    if (origTenant === undefined) delete process.env.TELECRM_TENANT_ID;
    else process.env.TELECRM_TENANT_ID = origTenant;
  });

  const post = (body: unknown, extraHeaders: Record<string, string> = {}) =>
    telecrmPost(
      new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telecrm-secret': SYNTHETIC_SECRET,
          ...extraHeaders,
        },
        body: JSON.stringify(body),
      })
    );

  it('fails closed with 503 in production-like environment when TELECRM_TENANT_ID is unset', async () => {
    vi.spyOn(dbModule, 'isProductionEnvironment').mockReturnValue(true);
    delete process.env.TELECRM_TENANT_ID;
    const leadSpy = vi.spyOn(crmService, 'createLead');

    const res = await post({ phone: '9876543210', full_name: 'Prod Test' });
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(leadSpy).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when TELECRM_TENANT_ID has invalid format', async () => {
    process.env.TELECRM_TENANT_ID = 'bad tenant! / id';
    const leadSpy = vi.spyOn(crmService, 'createLead');

    const res = await post({ phone: '9876543210', full_name: 'Invalid Tenant' });
    expect(res.status).toBe(503);
    expect(leadSpy).not.toHaveBeenCalled();
  });

  it('rejects cross-tenant payload body, nested lead, and x-tenant-id header mismatches with 403', async () => {
    const leadSpy = vi.spyOn(crmService, 'createLead');

    expect((await post({ phone: '9876543210', tenant_id: 'tenant-beta' })).status).toBe(403);
    expect((await post({ lead: { phone: '9876543210', tenant_id: 'tenant-beta' } })).status).toBe(403);
    expect((await post({ phone: '9876543210' }, { 'x-tenant-id': 'tenant-beta' })).status).toBe(403);

    expect(leadSpy).not.toHaveBeenCalled();
  });

  it('binds actor, lead, counsellor assignment, and course matching strictly to TELECRM_TENANT_ID', async () => {
    const leadSpy = vi
      .spyOn(crmService, 'createLead')
      .mockResolvedValue({ id: 'lead-alpha-1', is_duplicate_prevented: false } as any);

    const res = await post({
      phone: '9876543210',
      full_name: 'Alpha Lead',
      counsellor_id: counsellorBeta.id,
      course_id: courseBeta.id,
    });
    expect(res.status).toBe(200);
    expect(leadSpy).toHaveBeenCalledTimes(1);

    const [leadData, actor] = leadSpy.mock.calls[0];
    expect(actor?.tenant_id).toBe('tenant-alpha');
    expect(leadData.tenant_id).toBe('tenant-alpha');
    // Even though counsellorBeta appeared first AND was requested, only tenant-alpha counsellor is eligible
    expect(leadData.counsellor_id).toBe(counsellorAlpha.id);
    // Course belonging to tenant-beta must NOT be matched into tenant-alpha lead
    expect(leadData.interested_course_id).toBeUndefined();
  });

  it('rejects array JSON payloads with 400 and no-store', async () => {
    const res = await post(['bad']);
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });
});
