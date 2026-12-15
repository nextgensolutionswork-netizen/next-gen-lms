import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { compareLeadsConvertedLast, getLeads } from '@/lib/services/crm-service';
import { GET as crmLeadsGet } from '@/app/api/crm/leads/route';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { Lead, UserProfile } from '@/types';

describe('CRM Leads — Converted Records Sorting', () => {
  it('places all unconverted leads first, converted leads at bottom, and sorts newest first within each group', () => {
    const sample: Lead[] = [
      { id: 'l-conv-old', stage: 'Converted', created_at: '2026-10-01T08:00:00Z' } as Lead,
      { id: 'l-new-old', stage: 'New', created_at: '2026-10-05T08:00:00Z' } as Lead,
      { id: 'l-conv-new', stage: 'Converted', created_at: '2026-12-03T10:00:00Z' } as Lead,
      { id: 'l-fu-new', stage: 'Follow-up', created_at: '2026-12-02T09:00:00Z' } as Lead,
    ];

    const sorted = [...sample].sort(compareLeadsConvertedLast);
    expect(sorted.map((l) => l.id)).toEqual([
      'l-fu-new',
      'l-new-old',
      'l-conv-new',
      'l-conv-old',
    ]);
  });

  it('applies converted-last sorting at server level before pagination and preserves Converted filter', async () => {
    const prevLeads = [...store.leads];
    const prevAdmissions = [...store.admissions];
    try {
      const sa = store.users.find((u) => u.role === 'super_admin') as UserProfile;
      store.admissions = [];
      store.leads = [
        // 2 newest leads are Converted, 12 older leads are New/Follow-up
        { id: 'conv-1', lead_code: 'L-C1', full_name: 'Conv Newest', phone: '9000000001', email: 'c1@test.local', stage: 'Converted', interested_course_id: 'crs-1', tenant_id: 'default', created_at: '2026-12-03T12:00:00Z', updated_at: '2026-12-03T12:00:00Z' } as Lead,
        { id: 'conv-2', lead_code: 'L-C2', full_name: 'Conv Second', phone: '9000000002', email: 'c2@test.local', stage: 'Converted', interested_course_id: 'crs-1', tenant_id: 'default', created_at: '2026-12-03T11:00:00Z', updated_at: '2026-12-03T11:00:00Z' } as Lead,
        ...Array.from({ length: 12 }, (_, idx) => ({
          id: `unconv-${idx + 1}`,
          lead_code: `L-U${idx + 1}`,
          full_name: `Unconverted ${idx + 1}`,
          phone: `90000001${String(idx).padStart(2, '0')}`,
          email: `u${idx + 1}@test.local`,
          stage: 'New',
          interested_course_id: 'crs-1',
          tenant_id: 'default',
          created_at: `2026-11-${String(20 - idx).padStart(2, '0')}T10:00:00Z`,
          updated_at: `2026-11-${String(20 - idx).padStart(2, '0')}T10:00:00Z`,
        } as Lead)),
      ];

      const allSorted = await getLeads({}, { ...sa, is_active: true, tenant_id: sa.tenant_id || 'default' });
      expect(allSorted).toHaveLength(14);
      expect(allSorted.slice(0, 12).every((l) => l.stage !== 'Converted')).toBe(true);
      expect(allSorted.slice(12).map((l) => l.id)).toEqual(['conv-1', 'conv-2']);

      const payload = encodeURIComponent(
        JSON.stringify({ id: sa.id, email: sa.email, full_name: sa.full_name, role: sa.role, is_active: true, tenant_id: sa.tenant_id || 'default' })
      );
      const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
      const reqPage2 = new NextRequest('http://localhost:3000/api/crm/leads?page=2&page_size=10', {
        headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
      });
      const resPage2 = await crmLeadsGet(reqPage2);
      expect(resPage2.status).toBe(200);
      const jsonPage2 = await resPage2.json();
      expect(jsonPage2.leads.map((l: Lead) => l.id)).toEqual(['unconv-11', 'unconv-12', 'conv-1', 'conv-2']);

      const reqConvOnly = new NextRequest('http://localhost:3000/api/crm/leads?stage=Converted', {
        headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
      });
      const resConvOnly = await crmLeadsGet(reqConvOnly);
      const jsonConvOnly = await resConvOnly.json();
      expect(jsonConvOnly.leads.map((l: Lead) => l.id)).toEqual(['conv-1', 'conv-2']);
    } finally {
      store.leads = prevLeads;
      store.admissions = prevAdmissions;
    }
  });
});
