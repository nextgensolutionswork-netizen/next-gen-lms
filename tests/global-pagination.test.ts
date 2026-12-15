import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PAGE_SIZE_OPTIONS,
  getPaginationPages,
  paginateItems,
} from '@/components/ui/pagination';

const root = process.cwd();

describe('Global Pagination Implementation', () => {
  it('defaults to 10 records per page with 10, 25, 50, 100 size options', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(10);
    expect(DEFAULT_PAGE_SIZE_OPTIONS).toEqual([10, 25, 50, 100]);
  });

  it('paginates 124 CRM leads into 13 pages (10 on pages 1-12, 4 on page 13)', () => {
    const leads = Array.from({ length: 124 }, (_, i) => ({ id: `lead-${i + 1}` }));

    const page1 = paginateItems(leads, 1, 10);
    expect(page1.totalItems).toBe(124);
    expect(page1.totalPages).toBe(13);
    expect(page1.items).toHaveLength(10);
    expect(page1.items[0].id).toBe('lead-1');
    expect(page1.items[9].id).toBe('lead-10');

    const page13 = paginateItems(leads, 13, 10);
    expect(page13.page).toBe(13);
    expect(page13.totalPages).toBe(13);
    expect(page13.items).toHaveLength(4);
    expect(page13.items[0].id).toBe('lead-121');
    expect(page13.items[3].id).toBe('lead-124');
    expect(page13.startIndex).toBe(120);
    expect(page13.endIndex).toBe(124);

    // Clamps out-of-range page numbers safely
    const clamped = paginateItems(leads, 99, 10);
    expect(clamped.page).toBe(13);
    expect(clamped.items).toHaveLength(4);
  });

  it('supports page sizes 25, 50, and 100 and generates compact ellipsis page numbers', () => {
    const items = Array.from({ length: 124 }, (_, i) => i + 1);
    expect(paginateItems(items, 1, 25).totalPages).toBe(5);
    expect(paginateItems(items, 5, 25).items).toHaveLength(24);
    expect(paginateItems(items, 1, 50).totalPages).toBe(3);
    expect(paginateItems(items, 3, 50).items).toHaveLength(24);
    expect(paginateItems(items, 1, 100).totalPages).toBe(2);
    expect(paginateItems(items, 2, 100).items).toHaveLength(24);

    expect(getPaginationPages(1, 13)).toEqual([1, 2, 'ellipsis', 13]);
    expect(getPaginationPages(7, 13)).toEqual([1, 'ellipsis', 6, 7, 8, 'ellipsis', 13]);
    expect(getPaginationPages(13, 13)).toEqual([1, 'ellipsis', 12, 13]);
  });

  it('wires reusable Pagination and usePagination across all required record-listing pages', () => {
    const pages = [
      'app/(dashboard)/crm/leads/page.tsx',
      'app/(dashboard)/crm/followups/page.tsx',
      'app/(dashboard)/admissions/page.tsx',
      'app/(dashboard)/students/page.tsx',
      'app/(dashboard)/onboarding/page.tsx',
      'app/(dashboard)/accounts/fees/page.tsx',
      'app/(dashboard)/accounts/approvals/page.tsx',
      'app/(dashboard)/accounts/receipts/page.tsx',
      'app/(dashboard)/accounts/dues/page.tsx',
      'app/(dashboard)/accounts/expenses/page.tsx',
      'components/academics/sap-servers-workspace.tsx',
      'app/(dashboard)/academics/courses/page.tsx',
      'app/(dashboard)/academics/batches/page.tsx',
      'app/(dashboard)/academics/attendance/page.tsx',
      'app/(dashboard)/academics/assignments/page.tsx',
      'app/(dashboard)/academics/assessments/page.tsx',
      'app/(dashboard)/placement/enrollments/page.tsx',
      'app/(dashboard)/placement/page.tsx',
      'app/(dashboard)/certificates/page.tsx',
      'app/(dashboard)/users/page.tsx',
      'app/(dashboard)/audit-logs/page.tsx',
    ];

    for (const relPath of pages) {
      const src = fs.readFileSync(path.join(root, relPath), 'utf8');
      expect(src, `${relPath} should render <Pagination`).toContain('<Pagination');
      expect(src, `${relPath} should use usePagination`).toContain('usePagination(');
    }
  });

  it('supports server-side pagination on GET /api/crm/leads and GET /api/audit-logs', async () => {
    const crmApiSrc = fs.readFileSync(path.join(root, 'app/api/crm/leads/route.ts'), 'utf8');
    expect(crmApiSrc).toContain("request.nextUrl.searchParams.get('page')");
    expect(crmApiSrc).toContain("request.nextUrl.searchParams.get('page_size')");
    expect(crmApiSrc).toContain('getLeadsPaginated(');

    const { GET: getCrmLeads } = await import('@/app/api/crm/leads/route');
    const { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignature, getAuthCookieSecret } = await import('@/lib/security/auth-cookie');
    const { NextRequest } = await import('next/server');
    const payload = encodeURIComponent(
      JSON.stringify({ id: 'usr-admin', email: 'admin@next-generpsolutions.com', role: 'admin', tenant_id: 'default', is_active: true })
    );
    const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
    const crmRes = await getCrmLeads(
      new NextRequest('http://localhost:3000/api/crm/leads?page=1&page_size=25', {
        headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
      })
    );
    expect(crmRes.status).toBe(200);
    const crmJson = await crmRes.json();
    expect(crmJson.pagination).toEqual(
      expect.objectContaining({
        page: 1,
        pageSize: 25,
        totalItems: expect.any(Number),
        totalPages: expect.any(Number),
        hasNextPage: expect.any(Boolean),
        hasPreviousPage: expect.any(Boolean),
      })
    );

    const auditApiSrc = fs.readFileSync(path.join(root, 'app/api/audit-logs/route.ts'), 'utf8');
    expect(auditApiSrc).toContain("req.nextUrl.searchParams.get('page')");
    expect(auditApiSrc).toContain("req.nextUrl.searchParams.get('page_size')");
    expect(auditApiSrc).toContain('pagination: { page, pageSize, totalItems, totalPages }');

    const dashSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/dashboard/page.tsx'), 'utf8');
    expect(dashSrc).toContain('flex flex-wrap items-center gap-1 max-w-full bg-slate-100');

    const auditSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/audit-logs/page.tsx'), 'utf8');
    expect(auditSrc).toContain('flex flex-wrap items-center gap-1.5 pb-1 pt-2 border-t border-slate-100');

    const leadsSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/crm/leads/page.tsx'), 'utf8');
    expect(leadsSrc).toContain('Select all {leads.length} matching leads');
  });
});
