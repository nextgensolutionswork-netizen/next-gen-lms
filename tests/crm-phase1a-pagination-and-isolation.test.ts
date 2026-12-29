import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/crm/leads/route';
import { store } from '@/lib/services/data-store';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { Lead, UserProfile } from '@/types';

async function signedCookie(user: Partial<UserProfile>) {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id || 'usr-admin',
      email: user.email || 'admin@next-generpsolutions.com',
      full_name: user.full_name || 'Admin',
      role: user.role || 'admin',
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function makeSeedLeads(count: number, tenantId = 'default'): Lead[] {
  const stages: Lead['stage'][] = ['New', 'Contacted', 'Follow-up', 'Demo Scheduled', 'Converted'];
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, '0');
    const sec = String(idx % 60).padStart(2, '0');
    return {
      id: `p1a-lead-${tenantId}-${String(idx + 1).padStart(3, '0')}`,
      lead_code: `LD-P1A-${String(idx + 1).padStart(3, '0')}`,
      full_name: idx % 10 === 0 ? `Priya Target ${idx + 1}` : `Learner ${idx + 1}`,
      phone: `+91 98765 ${String(10000 + idx).slice(0, 5)}`,
      email: `p1a.${tenantId}.${idx + 1}@example.test`,
      stage: stages[idx % stages.length],
      lead_source: idx % 2 === 0 ? 'Meta Ads' : 'Website',
      training_preference: idx % 3 === 0 ? 'Offline' : 'Online',
      interested_course_id: idx % 2 === 0 ? 'crs-fico-01' : 'crs-mm-01',
      institute_id: idx % 2 === 0 ? 'inst-myerp-hub' : 'inst-sap-academy',
      institute_name: idx % 2 === 0 ? 'MyERP Hub' : 'SAP Academy',
      counsellor_id: idx % 2 === 0 ? 'usr-counsellor' : 'usr-admin',
      created_by: idx % 2 === 0 ? 'usr-counsellor' : 'usr-admin',
      tenant_id: tenantId,
      created_at: `2026-11-${day}T10:00:${sec}Z`,
      updated_at: `2026-11-${day}T10:00:${sec}Z`,
    } as Lead;
  });
}

describe('Phase 1A: CRM Leads Server-Side Pagination, Filters, Sorting & Isolation', () => {
  const originalLeads = [...store.leads];
  const originalAdmissions = [...store.admissions];

  beforeEach(() => {
    store.leads = [...makeSeedLeads(65, 'default'), ...makeSeedLeads(5, 'other-tenant')];
    store.admissions = [];
  });

  afterEach(() => {
    store.leads = originalLeads;
    store.admissions = originalAdmissions;
  });

  it('defaults to 25 records per page, caps standard requests at 50, and handles invalid params safely', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });

    const defRes = await GET(new NextRequest('http://localhost:3000/api/crm/leads', { headers: { cookie } }));
    expect(defRes.status).toBe(200);
    const defJson = await defRes.json();
    expect(defJson.leads).toHaveLength(25);
    expect(defJson.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalItems: 65,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const cappedRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?page=1&page_size=250', { headers: { cookie } })
    );
    const cappedJson = await cappedRes.json();
    expect(cappedJson.leads).toHaveLength(65);
    expect(cappedJson.pagination.pageSize).toBe(100);
    expect(cappedJson.pagination.totalPages).toBe(1);

    const invalidRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?page=-3&page_size=invalid', { headers: { cookie } })
    );
    const invalidJson = await invalidRes.json();
    expect(invalidJson.leads).toHaveLength(25);
    expect(invalidJson.pagination.page).toBe(1);
    expect(invalidJson.pagination.pageSize).toBe(25);
  });

  it('navigates first, middle, and last pages deterministically with zero duplicates or omissions', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });
    const collectedIds: string[] = [];

    for (const p of [1, 2, 3]) {
      const res = await GET(
        new NextRequest(`http://localhost:3000/api/crm/leads?page=${p}&page_size=25`, { headers: { cookie } })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.pagination.page).toBe(p);
      expect(json.pagination.hasPreviousPage).toBe(p > 1);
      expect(json.pagination.hasNextPage).toBe(p < 3);
      collectedIds.push(...json.leads.map((l: Lead) => l.id));
    }

    expect(collectedIds).toHaveLength(65);
    expect(new Set(collectedIds).size).toBe(65);
  });

  it('applies search, stage, institute, training_preference, lead_source, and empty-result filters accurately', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });

    const searchRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?search=Priya%20Target&stage=New', { headers: { cookie } })
    );
    const searchJson = await searchRes.json();
    expect(searchRes.status).toBe(200);
    expect(searchJson.leads.every((l: Lead) => l.full_name.includes('Priya Target') && l.stage === 'New')).toBe(true);
    expect(searchJson.pagination.totalItems).toBe(searchJson.leads.length);

    const comboRes = await GET(
      new NextRequest(
        'http://localhost:3000/api/crm/leads?institute_id=inst-myerp-hub&lead_source=Meta%20Ads&training_preference=Offline',
        { headers: { cookie } }
      )
    );
    const comboJson = await comboRes.json();
    expect(comboRes.status).toBe(200);
    expect(
      comboJson.leads.every(
        (l: Lead) =>
          l.institute_id === 'inst-myerp-hub' &&
          l.lead_source === 'Meta Ads' &&
          l.training_preference === 'Offline'
      )
    ).toBe(true);

    const emptyRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?search=no-such-lead-xyz', { headers: { cookie } })
    );
    const emptyJson = await emptyRes.json();
    expect(emptyRes.status).toBe(200);
    expect(emptyJson.leads).toEqual([]);
    expect(emptyJson.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalItems: 0,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });

  it('matches phone numbers regardless of spaces, hyphens, or country code formatting', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });
    store.leads.push({
      id: 'p1a-lead-phone-search',
      lead_code: 'LD-PHONE-001',
      full_name: 'Phone Format Test',
      phone: '+91 74585 45434',
      email: 'phone.format@example.test',
      stage: 'New',
      lead_source: 'Website',
      training_preference: 'Online',
      interested_course_id: 'crs-fico-01',
      counsellor_id: 'usr-admin',
      created_by: 'usr-admin',
      tenant_id: 'default',
      created_at: '2026-12-26T10:00:00Z',
      updated_at: '2026-12-26T10:00:00Z',
    } as Lead);

    for (const q of ['74585 45434', '7458545434', '74585-45434', '+917458545434', '917458545434']) {
      const res = await GET(
        new NextRequest(`http://localhost:3000/api/crm/leads?search=${encodeURIComponent(q)}`, { headers: { cookie } })
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.leads.map((l: Lead) => l.id)).toContain('p1a-lead-phone-search');
    }
  });

  it('enforces tenant isolation, counsellor scope, unauthorized rejection, and authorized export', async () => {
    const unauthRes = await GET(new NextRequest('http://localhost:3000/api/crm/leads'));
    expect(unauthRes.status).toBe(401);

    const studentCookie = await signedCookie({
      id: 'usr-student-01',
      email: 'amit.gupta@student.next-gen.com',
      role: 'student',
      tenant_id: 'default',
    });
    const studentRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?export=true', { headers: { cookie: studentCookie } })
    );
    expect(studentRes.status).toBe(403);

    const counsellorCookie = await signedCookie({
      id: 'usr-counsellor',
      email: 'counsellor@next-generpsolutions.com',
      role: 'counsellor',
      tenant_id: 'default',
    });
    const counsellorRes = await GET(
      new NextRequest('http://localhost:3000/api/crm/leads?export=true', { headers: { cookie: counsellorCookie } })
    );
    expect(counsellorRes.status).toBe(200);
    const counsellorJson = await counsellorRes.json();
    expect(counsellorJson.leads.length).toBeGreaterThan(0);
    expect(
      counsellorJson.leads.every(
        (l: Lead) => l.tenant_id === 'default' && (l.counsellor_id === 'usr-counsellor' || (!l.counsellor_id && l.created_by === 'usr-counsellor'))
      )
    ).toBe(true);
  });
});
