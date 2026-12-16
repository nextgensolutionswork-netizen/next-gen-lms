import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getCrmLeads } from '@/app/api/crm/leads/route';
import { GET as getCrmSummary } from '@/app/api/crm/summary/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';

function makeGetRequest(url: string, user: { id: string; email: string; role: string; tenant_id?: string; full_name?: string }) {
  const req = new NextRequest(url, { method: 'GET' });
  const payload = JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    tenant_id: user.tenant_id || 'tenant-p04',
    is_active: true,
    full_name: user.full_name || 'User',
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

describe('P0.4: CRM Leads Pagination, Reconciliation & Security', () => {
  const tenant = 'tenant-p04';
  const admin = { id: 'adm-p04', email: 'adm@p04.test', role: 'admin', tenant_id: tenant, full_name: 'Admin P04', is_active: true };
  const counsellor1 = { id: 'cns-p04-1', email: 'cns1@p04.test', role: 'counsellor', tenant_id: tenant, full_name: 'Counsellor 1', is_active: true };
  const counsellor2 = { id: 'cns-p04-2', email: 'cns2@p04.test', role: 'counsellor', tenant_id: tenant, full_name: 'Counsellor 2', is_active: true };
  const student = { id: 'stu-p04', email: 'stu@p04.test', role: 'student', tenant_id: tenant, full_name: 'Student P04', is_active: true };
  const accountant = { id: 'acc-p04', email: 'acc@p04.test', role: 'accountant', tenant_id: tenant, full_name: 'Accountant P04', is_active: true };
  const trainer = { id: 'trn-p04', email: 'trn@p04.test', role: 'trainer', tenant_id: tenant, full_name: 'Trainer P04', is_active: true };
  const onboarding = { id: 'onb-p04', email: 'onb@p04.test', role: 'onboarding_team', tenant_id: tenant, full_name: 'Onboarding P04', is_active: true };
  const placement = { id: 'plc-p04', email: 'plc@p04.test', role: 'placement_coordinator', tenant_id: tenant, full_name: 'Placement P04', is_active: true };

  beforeEach(() => {
    store.users = [admin, counsellor1, counsellor2, student, accountant, trainer, onboarding, placement] as any[];
    store.admissions = [];
    const leads: any[] = [];
    for (let i = 1; i <= 125; i++) {
      const isConverted = i <= 25;
      const isCns1 = i <= 60;
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      leads.push({
        id: `lead-p04-${String(i).padStart(3, '0')}`,
        lead_code: `LD-${String(i).padStart(4, '0')}`,
        full_name: isCns1 ? `Aarav Lead ${i}` : `Priya Lead ${i}`,
        email: `lead${i}@p04.test`,
        phone: `90000${String(i).padStart(5, '0')}`,
        stage: isConverted ? 'Converted' : 'New',
        counsellor_id: isCns1 ? counsellor1.id : counsellor2.id,
        created_by: isCns1 ? counsellor1.id : counsellor2.id,
        institute_id: isCns1 ? 'inst-hyd' : 'inst-blr',
        lead_source: 'Website',
        training_preference: 'Online',
        interested_course_id: store.courses[0]?.id || 'crs-1',
        tenant_id: tenant,
        created_at: `2026-12-${day}T10:00:00Z`,
      });
    }
    store.leads = leads;
  });

  it('paginates 125 leads with default 25, max 100, converted-last ordering, and zero duplicates/omissions', async () => {
    const seenIds = new Set<string>();
    for (let p = 1; p <= 5; p++) {
      const res = await getCrmLeads(makeGetRequest(`http://localhost/api/crm/leads?page=${p}&page_size=25`, admin));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.leads).toHaveLength(25);
      expect(body.pagination.totalItems).toBe(125);
      // Page 5 should contain all 25 Converted leads (converted-last ordering)
      if (p === 5) {
        expect(body.leads.every((l: any) => l.stage === 'Converted')).toBe(true);
      } else {
        expect(body.leads.every((l: any) => l.stage !== 'Converted')).toBe(true);
      }
      for (const l of body.leads) {
        expect(seenIds.has(l.id)).toBe(false);
        seenIds.add(l.id);
      }
    }
    expect(seenIds.size).toBe(125);

    // Clamp > 100 to 100
    const res100 = await getCrmLeads(makeGetRequest('http://localhost/api/crm/leads?page=1&page_size=200', admin));
    const body100 = await res100.json();
    expect(body100.pagination.pageSize).toBe(100);
    expect(body100.leads).toHaveLength(100);
  });

  it('includes courses in GET /api/crm/summary and enforces CRM RBAC & tenant isolation', async () => {
    const sumRes = await getCrmSummary(makeGetRequest('http://localhost/api/crm/summary?period=all', admin));
    expect(sumRes.status).toBe(200);
    const sumBody = await sumRes.json();
    expect(sumBody.metrics.total).toBe(125);
    expect(sumBody.metrics.converted).toBe(25);
    expect(Array.isArray(sumBody.courses)).toBe(true);

    // Counsellor isolation
    const cnsRes = await getCrmLeads(makeGetRequest('http://localhost/api/crm/leads?page=1&page_size=100', counsellor1));
    const cnsBody = await cnsRes.json();
    expect(cnsBody.pagination.totalItems).toBe(60);

    // Unauthorized roles -> 403
    for (const denied of [student, accountant, trainer, onboarding, placement]) {
      expect((await getCrmLeads(makeGetRequest('http://localhost/api/crm/leads', denied))).status).toBe(403);
    }

    // Unauthenticated & tampered -> 401
    expect((await getCrmLeads(new NextRequest('http://localhost/api/crm/leads'))).status).toBe(401);
    const tampered = new NextRequest('http://localhost/api/crm/leads');
    tampered.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(JSON.stringify(admin)));
    tampered.cookies.set(AUTH_SIG_COOKIE_NAME, 'bad-sig');
    expect((await getCrmLeads(tampered)).status).toBe(401);
  });
});
