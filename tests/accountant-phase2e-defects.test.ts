import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { computeDuesPaymentKpis } from '@/lib/services/upcoming-dues-service';

describe('Phase 2E — Accountant UAT Defects Regression', () => {
  describe('DEF-2D-001: /accounts/dues live payment KPI calculation', () => {
    it('classifies Approved/Verified, Pending Approval/Verification, and excludes Rejected/zero rows consistently', () => {
      const kpis = computeDuesPaymentKpis([
        { amount: 10000, status: 'Approved', verification_status: 'Verified' },
        { amount: 5000, status: 'Verified', verification_status: null },
        { amount: 2500, status: 'Pending Approval', verification_status: 'Pending Verification' },
        { amount: 3000, status: 'Pending', verification_status: null },
        { amount: 1500, status: 'Custom', verification_status: 'Pending Verification' },
        { amount: 8000, status: 'Rejected', verification_status: 'Rejected' },
        { amount: 0, status: 'Approved', verification_status: 'Verified' },
        { amount: -500, status: 'Pending', verification_status: null },
        { amount: 4000, status: 'Success', verification_status: null },
      ]);

      expect(kpis.verifiedCollectionsAmount).toBe(19000);
      expect(kpis.pendingPaymentsAmount).toBe(7000);
      expect(kpis.pendingPaymentsCount).toBe(3);
    });

    it('app/api/fees/dues queries live Supabase payments for finance roles instead of relying solely on unhydrated store', () => {
      const routePath = path.join(process.cwd(), 'app/api/fees/dues/route.ts');
      const source = fs.readFileSync(routePath, 'utf8');
      expect(source).toContain('fetchLivePaymentKpis');
      expect(source).toContain("from('payments')");
      expect(source).toContain("['super_admin', 'admin', 'accountant'].includes(actor.role)");
      expect(source).toContain('computeDuesPaymentKpis');
      expect(source).not.toMatch(/export\s+function\s+computeDuesPaymentKpis/);
    });
  });

  describe('DEF-2D-002: /accounts/expenses parallelized server queries', () => {
    it('loads institutes in parallel with expenses, vendors, profiles, and categories inside Promise.all', () => {
      const svcPath = path.join(process.cwd(), 'lib/services/expenses-server-service.ts');
      const source = fs.readFileSync(svcPath, 'utf8');
      const promiseAllIdx = source.indexOf('const [institutes, rawRows, vendorsRes, profilesRes, categoriesRes] = await Promise.all([');
      expect(promiseAllIdx).toBeGreaterThan(-1);
      const block = source.slice(promiseAllIdx, promiseAllIdx + 400);
      expect(block).toContain('loadInstitutes()');
      expect(block).toContain('fetchLiveExpensesRows(admin, tenant)');
    });
  });
});
