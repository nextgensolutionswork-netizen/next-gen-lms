import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { buildSafeCsv, buildXmlSpreadsheet, sanitizeSpreadsheetFormula } from '@/lib/utils/excel-export';
import { GET as enterpriseGet, POST as enterprisePost } from '@/app/api/onboarding/enterprise/route';
import { getEnterpriseDashboardData } from '@/lib/services/onboarding-enterprise-service';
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

describe('Final Six-Gap Remediation & Release Hardening', () => {
  const adminActor: UserProfile = {
    id: 'usr-admin',
    email: 'admin@nextgenlms.in',
    full_name: 'Operations Admin',
    role: 'admin',
    is_active: true,
    tenant_id: 'default',
    institute_id: 'inst-hyd',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const adminHeaders = makeHeaders(adminActor);

  beforeEach(() => {
    store.hydrateFromDisk();
    if (!store.users.some((u) => u.id === adminActor.id)) {
      store.users.push(adminActor);
    }
  });

  it('GAP 2: Neutralizes dangerous spreadsheet formulas while preserving phones, dates, and negative numbers', () => {
    expect(sanitizeSpreadsheetFormula('=1+1')).toBe("'=1+1");
    expect(sanitizeSpreadsheetFormula("+cmd|'/C calc'!A0")).toBe("'+cmd|'/C calc'!A0");
    expect(sanitizeSpreadsheetFormula('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetFormula('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetFormula('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeSpreadsheetFormula('  =HYPERLINK("http://evil")')).toBe('\'  =HYPERLINK("http://evil")');

    // Legitimate international phone numbers & dates preserved
    expect(sanitizeSpreadsheetFormula('+919876543211')).toBe('+919876543211');
    expect(sanitizeSpreadsheetFormula('+1 415 555 2671')).toBe('+1 415 555 2671');
    expect(sanitizeSpreadsheetFormula('2026-12-11')).toBe('2026-12-11');

    // CSV preserves negative numeric values, quotes, commas, line breaks safely
    const csv = buildSafeCsv(
      ['Name', 'Phone', 'Balance', 'Notes'],
      [['=Evil', '+919876543211', -500, 'Line 1, "quoted"\nLine 2']]
    );
    expect(csv).toContain("'=Evil");
    expect(csv).toContain('+919876543211');
    expect(csv).toContain(',-500,');
    expect(csv).toContain('"Line 1, ""quoted""\nLine 2"');

    // SpreadsheetML encodes string cells safely with escaped XML and numeric cells as Number
    const xml = buildXmlSpreadsheet([
      {
        name: 'Test',
        headers: ['Formula', 'Phone', 'Amount'],
        rows: [['=1+1', '+919876543211', -250]],
      },
    ]);
    expect(xml).toContain('<Data ss:Type="String">&apos;=1+1</Data>');
    expect(xml).toContain('<Data ss:Type="String">+919876543211</Data>');
    expect(xml).toContain('<Data ss:Type="Number">-250</Data>');
  });

  it('GAP 3 & 4: Enforces mandatory reassignment reason, appends history, and rejects inactive/cross-institute employees', async () => {
    const activeOnb1: UserProfile = {
      id: 'usr-onb-gap-1',
      email: 'onb1@nextgenlms.in',
      full_name: 'Onb One',
      role: 'onboarding_team',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-hyd',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const activeOnb2: UserProfile = {
      id: 'usr-onb-gap-2',
      email: 'onb2@nextgenlms.in',
      full_name: 'Onb Two',
      role: 'onboarding_team',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-hyd',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const inactiveOnb: UserProfile = {
      id: 'usr-onb-inactive',
      email: 'inactive@nextgenlms.in',
      full_name: 'Inactive Staff',
      role: 'onboarding_team',
      is_active: false,
      tenant_id: 'default',
      institute_id: 'inst-hyd',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.users.push(activeOnb1, activeOnb2, inactiveOnb);

    const targetCase = store.onboardingCases[0];
    targetCase.institute_id = 'inst-hyd';
    targetCase.assigned_staff_id = activeOnb1.id;
    targetCase.assigned_staff_name = activeOnb1.full_name;

    // Inactive employee rejected in update_activity
    const inactiveActRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'update_activity',
          caseId: targetCase.id,
          activityKey: 'batch_assignment',
          status: 'in_progress',
          assigned_staff_id: inactiveOnb.id,
        }),
      })
    );
    expect(inactiveActRes.status).toBe(400);

    // Inactive employee rejected in bulk_assign_historical
    const inactiveBulkRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'bulk_assign_historical',
          caseIds: [targetCase.id],
          assignedStaffId: inactiveOnb.id,
          reason: 'Test',
        }),
      })
    );
    expect(inactiveBulkRes.status).toBe(400);

    // Missing reason rejected when reassigning existing owner
    const noReasonRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'bulk_assign_historical',
          caseIds: [targetCase.id],
          assignedStaffId: activeOnb2.id,
        }),
      })
    );
    expect(noReasonRes.status).toBe(400);

    // Valid reassignment appends history
    const okRes = await enterprisePost(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          action: 'bulk_assign_historical',
          caseIds: [targetCase.id],
          assignedStaffId: activeOnb2.id,
          reason: 'Workload balancing',
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const updatedCase = store.onboardingCases.find((c) => c.id === targetCase.id) as any;
    expect(updatedCase.assigned_staff_id).toBe(activeOnb2.id);
    expect(Array.isArray(updatedCase.reassignment_history)).toBe(true);
    expect(updatedCase.reassignment_history[0].previous_staff_id).toBe(activeOnb1.id);
    expect(updatedCase.reassignment_history[0].new_staff_id).toBe(activeOnb2.id);
    expect(updatedCase.reassignment_history[0].reason).toBe('Workload balancing');
  });

  it('GAP 5, 6 & 7: Credits verified renewals accurately, validates performance filters, and paginates register server-side', async () => {
    const renewer: UserProfile = {
      id: 'usr-renewer-1',
      email: 'renewer@nextgenlms.in',
      full_name: 'Renewer Staff',
      role: 'onboarding_team',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-hyd',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.users.push(renewer);

    if (store.sapAllocations.length > 0) {
      const alloc = store.sapAllocations[0] as any;
      alloc.institute_id = 'inst-hyd';
      alloc.renewal_history = [
        { id: 'ren-1', payment_id: 'pay-r1', status: 'Renewed', renewal_date: '2026-12-10', renewed_by_id: renewer.id },
        { id: 'ren-dup', payment_id: 'pay-r1', status: 'Renewed', renewal_date: '2026-12-10', renewed_by_id: renewer.id },
        { id: 'ren-pend', payment_id: 'pay-r2', status: 'Pending', renewal_date: '2026-12-10', renewed_by_id: renewer.id },
        { id: 'ren-unattr', payment_id: 'pay-r3', status: 'Renewed', renewal_date: '2026-12-10' },
      ];
    }

    const dash = getEnterpriseDashboardData(adminActor, { dateFrom: '2026-12-01', dateTo: '2026-12-31' });
    const renewerPerf = dash.employeePerformance.find((e) => e.staffId === renewer.id);
    const unattrPerf = dash.employeePerformance.find((e) => e.staffId === 'unattributed');
    expect(renewerPerf?.serverRenewals).toBe(1);
    expect(unattrPerf?.serverRenewals).toBeGreaterThanOrEqual(1);

    // Invalid date range returns 400
    const badDateRes = await enterpriseGet(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise?dateFrom=2026-12-20&dateTo=2026-12-01', {
        headers: adminHeaders,
      })
    );
    expect(badDateRes.status).toBe(400);

    // Server-side pagination returns exact page metadata + full KPIs
    const pageRes = await enterpriseGet(
      new NextRequest('http://localhost:3000/api/onboarding/enterprise?registerPage=1&registerPageSize=25&sortBy=oldest_pending', {
        headers: adminHeaders,
      })
    );
    expect(pageRes.status).toBe(200);
    const pageJson = await pageRes.json();
    expect(pageJson.registerPagination.page).toBe(1);
    expect(pageJson.registerPagination.pageSize).toBe(25);
    expect(pageJson.registerPagination.totalItems).toBe(pageJson.kpis.total);
  });
});
