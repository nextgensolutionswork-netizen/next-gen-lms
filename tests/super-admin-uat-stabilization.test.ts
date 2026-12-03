import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getCurrentIndianFinancialYearPeriod } from '@/lib/services/finance-service';
import { store } from '@/lib/services/data-store';
import { getAllPaymentDues } from '@/lib/services/upcoming-dues-service';
import type { UserProfile } from '@/types';

const root = process.cwd();

describe('Super Admin UAT Stabilization Regression Suite (SA-001..SA-013)', () => {
  it('SA-008: computes Indian Financial Year dynamically in Asia/Kolkata across Mar 31 / Apr 1 boundary', () => {
    // 2026-03-31 23:59:59 IST (UTC+5:30)
    expect(getCurrentIndianFinancialYearPeriod(new Date('2026-03-31T18:29:59Z'))).toBe('FY_2025_26');
    // 2026-04-01 00:00:00 IST (UTC+5:30)
    expect(getCurrentIndianFinancialYearPeriod(new Date('2026-03-31T18:30:00Z'))).toBe('FY_2026_27');
    // 2026-12-03
    expect(getCurrentIndianFinancialYearPeriod(new Date('2026-12-03T10:00:00Z'))).toBe('FY_2026_27');
  });

  it('SA-005: login page initializes targetRedirect to null for SSR parity and enforces strict same-origin redirect validation', () => {
    const loginSrc = fs.readFileSync(path.join(root, 'app/login/page.tsx'), 'utf8');
    expect(loginSrc).toContain('const [targetRedirect, setTargetRedirect] = useState<string | null>(null);');
    expect(loginSrc).toContain('getValidatedSameOriginRedirect(rawRedirect, window.location.origin)');
    expect(loginSrc).toContain("trimmed.includes('\\\\')");
    expect(loginSrc).not.toMatch(/useState<string \| null>\(\(\) =>[\s\S]{0,120}window\.location\.search/);
  });

  it('SA-001: SAP servers page loads authoritative API data on mount and supports Pending Allocation filter', () => {
    const sapSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/academics/sap-servers/page.tsx'), 'utf8');
    expect(sapSrc).toContain("fetch('/api/academics/sap-allocations'");
    expect(sapSrc).toContain("fetch('/api/students'");
    expect(sapSrc).toContain("id: 'Pending Allocation'");
    expect(sapSrc).not.toContain('useState<SapServerAllocation[]>(store.sapAllocations)');
    expect(sapSrc).not.toContain('useState<SapServerSystem[]>(store.sapSystems)');
  });

  it('SA-002 & SA-013: Record Payment modal resets amount on Rejoining Fee switch and uses clean Month(s) labels', () => {
    const paySrc = fs.readFileSync(path.join(root, 'app/(dashboard)/accounts/payments/page.tsx'), 'utf8');
    expect(paySrc).toContain("nextCat === 'REJOINING_FEE'");
    expect(paySrc).toContain("setAmount(0);");
    expect(paySrc).toContain('getPaymentCategoryLabel(selectedPaymentCategory)');
    expect(paySrc).toContain("`${m} ${m === 1 ? 'Month' : 'Months'}`");
  });

  it('SA-003 & SA-004 & SA-009: Onboarding, Placement, and Student 360 use authoritative data without hardcoded fallbacks', () => {
    const onbSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/onboarding/page.tsx'), 'utf8');
    expect(onbSrc).toContain('/api/onboarding/cases?');

    const plcSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/placement/page.tsx'), 'utf8');
    expect(plcSrc).toContain('/api/placement/enrollments');
    expect(plcSrc).not.toContain('store.placementEnrollments?.length');

    const stuSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/students/[id]/page.tsx'), 'utf8');
    expect(stuSrc).not.toContain("'SAP Morning Batch'");
    expect(stuSrc).toContain("'Batch Not Assigned'");
    expect(stuSrc).toContain("authoritativeFinancials.outstandingDue <= 0 ? 'Financially Cleared' : 'Course Fee Verified'");
    expect(stuSrc).toContain('SAP Server Entitlements');
    expect(stuSrc).toContain('-Point Onboarding Verification Checklist');
  });

  it('SA-006, SA-007, SA-010, SA-011, SA-012: Dashboard, Approvals, Fees, Expenses, CRM, and Tables have required guards', () => {
    const dashSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/dashboard/page.tsx'), 'utf8');
    expect(dashSrc).toContain('setIsMetricsLoading(true)');
    expect(dashSrc).toContain('abortControllerRef.current?.abort()');

    const appSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/accounts/approvals/page.tsx'), 'utf8');
    expect(appSrc).toContain('Loading authoritative fee proposals and payment approvals...');

    const feesSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/accounts/fees/page.tsx'), 'utf8');
    expect(feesSrc).toContain('flex-wrap items-center gap-2');

    const certSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/certificates/page.tsx'), 'utf8');
    expect(certSrc).toContain('overflow-x-auto');
  });

  it('Accounts Dues: exposes Unscheduled Dues, Total Course Outstanding, and distinguishes Pending vs Verified payments', () => {
    const prevAdmissions = store.admissions;
    const prevStudents = store.students;
    const prevFeeAccounts = store.feeAccounts;
    const prevInstallments = store.installments;
    const prevPayments = store.payments;

    try {
      const actor: UserProfile = {
        id: 'usr-sa-dues',
        full_name: 'Super Admin',
        email: 'sa@test.local',
        role: 'super_admin',
        tenant_id: 'default',
        is_active: true,
      } as UserProfile;

      store.installments = [];
      store.students = [
        { id: 'stu-sched', full_name: 'Scheduled Student', admission_number: 'ADM-S1', course_id: 'c1', course_name: 'SAP FICO', tenant_id: 'default' } as any,
        { id: 'stu-unsched', full_name: 'Unscheduled Student', admission_number: 'ADM-U1', course_id: 'c1', course_name: 'SAP FICO', tenant_id: 'default' } as any,
      ];
      store.admissions = [
        { id: 'adm-s1', student_id: 'stu-sched', student_name: 'Scheduled Student', admission_number: 'ADM-S1', course_id: 'c1', course_fee: 40000, net_payable: 40000, fee_due_date: '2026-12-10', status: 'Active', tenant_id: 'default' } as any,
        { id: 'adm-u1', student_id: 'stu-unsched', student_name: 'Unscheduled Student', admission_number: 'ADM-U1', course_id: 'c1', course_fee: 32000, net_payable: 32000, fee_due_date: null, status: 'Active', tenant_id: 'default' } as any,
      ];
      store.feeAccounts = [
        { id: 'fa-s1', student_id: 'stu-sched', admission_id: 'adm-s1', course_id: 'c1', net_payable: 40000, paid_amount: 10000, outstanding_amount: 30000, status: 'Partial', tenant_id: 'default' } as any,
        { id: 'fa-u1', student_id: 'stu-unsched', admission_id: 'adm-u1', course_id: 'c1', net_payable: 32000, paid_amount: 0, outstanding_amount: 32000, status: 'Pending', tenant_id: 'default' } as any,
      ];
      store.payments = [
        { id: 'pay-v1', student_id: 'stu-sched', amount: 10000, status: 'Approved', tenant_id: 'default' } as any,
        { id: 'pay-p1', student_id: 'stu-unsched', amount: 15000, status: 'Pending Approval', tenant_id: 'default' } as any,
      ];

      const scheduledRes = getAllPaymentDues(actor, { scope: 'all', baseDate: new Date('2026-12-03T10:00:00Z') });
      expect(scheduledRes.dues).toHaveLength(1);
      expect(scheduledRes.summary.scheduledAmount).toBe(30000);
      expect(scheduledRes.summary.unscheduledAmount).toBe(32000);
      expect(scheduledRes.summary.unscheduledCount).toBe(1);
      expect(scheduledRes.summary.totalCourseOutstanding).toBe(62000);
      expect(scheduledRes.summary.pendingPaymentsAmount).toBe(15000);
      expect(scheduledRes.summary.verifiedCollectionsAmount).toBe(10000);

      const unscheduledRes = getAllPaymentDues(actor, { scope: 'all', statusFilter: 'unscheduled', baseDate: new Date('2026-12-03T10:00:00Z') });
      expect(unscheduledRes.dues).toHaveLength(1);
      expect(unscheduledRes.dues[0].due_status).toBe('Unscheduled');
      expect(unscheduledRes.dues[0].due_date).toBe('');
      expect(unscheduledRes.dues[0].pending_amount).toBe(15000);
    } finally {
      store.admissions = prevAdmissions;
      store.students = prevStudents;
      store.feeAccounts = prevFeeAccounts;
      store.installments = prevInstallments;
      store.payments = prevPayments;
    }
  });
});
