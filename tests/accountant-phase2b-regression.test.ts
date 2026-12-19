import { describe, it, expect } from 'vitest';
import {
  validateManualPaymentVerification,
  PaymentVerificationError,
} from '@/lib/services/manual-payment-verification';
import {
  computeFinancialReport,
  type FinancialReportPaymentRow,
  type FinancialReportExpenseRow,
  type FinancialReportFeeAccountRow,
} from '@/lib/services/financial-reports-service';

describe('Phase 2B — Accountant Final Remediation Regression Suite', () => {
  describe('Task 1: Blocks all 9 historical amount-mismatch scenarios without overwriting payment', () => {
    const nineCases = [
      { adm: 'ADM-2026-0158', original: 1000, entered: '31000', ref: '48576', date: '2026-11-05' },
      { adm: 'ADM-2026-0026', original: 32000, entered: '2000', ref: '79211', date: '2026-12-03' },
      { adm: 'ADM-2026-0025', original: 25000, entered: '1000', ref: '66608', date: '2026-12-02' },
      { adm: 'ADM-2026-0122', original: 25000, entered: '15000', ref: '11736', date: '2026-11-05' },
      { adm: 'ADM-2026-0126', original: 2500, entered: '12500', ref: '92323', date: '2026-11-09' },
      { adm: 'ADM-2026-0145', original: 10000, entered: '15000', ref: '52001', date: '2026-11-13' },
      { adm: 'ADM-2026-0047', original: 10000, entered: '13000', ref: '43432', date: '2026-12-04' },
      { adm: 'ADM-2026-0106', original: 22000, entered: '23000', ref: '40682', date: '2026-11-17' },
      { adm: 'ADM-2026-0100', original: 1000, entered: '2000', ref: '15167', date: '2026-11-27' },
    ];

    for (const c of nineCases) {
      it(`blocks mismatched manual verification amount for ${c.adm} (stored ₹${c.original} vs entered ₹${c.entered})`, () => {
        const payment: any = {
          id: `pay-${c.adm}`,
          payment_mode: 'UPI',
          amount_paid: c.original,
          payment_date: c.date,
          transaction_reference: c.ref,
        };
        expect(() =>
          validateManualPaymentVerification(payment, {
            reference: c.ref,
            amount: c.entered,
            payment_date: c.date,
          })
        ).toThrow(PaymentVerificationError);
        // Original payment remains untouched
        expect(payment.amount_paid).toBe(c.original);
      });
    }

    it('accepts verification when reference, amount, and date match exactly', () => {
      const payment: any = {
        id: 'pay-match',
        payment_mode: 'UPI',
        amount_paid: 10000,
        payment_date: '2026-12-18',
        transaction_reference: '45706',
      };
      const result = validateManualPaymentVerification(payment, {
        reference: '45706',
        amount: '10000',
        payment_date: '2026-12-18',
      });
      expect(result.amount).toBe('10000');
      expect(result.reference).toBe('45706');
      expect(result.payment_date).toBe('2026-12-18');
    });
  });

  describe('Task 3: Financial Reports Server-Side Aggregation (99, 100, 101, 500, 1000+ rows)', () => {
    function buildSyntheticPayments(count: number): FinancialReportPaymentRow[] {
      const modes = ['UPI', 'Bank Transfer', 'Cash', 'Credit Card', 'Net Banking'];
      const insts = ['MyERP Hub', 'NextGen', 'Techno Pad'];
      return Array.from({ length: count }, (_, i) => {
        const isPending = i % 10 === 0;
        const isRejected = i % 15 === 0 && !isPending;
        return {
          id: `syn-pay-${i + 1}`,
          student_id: `syn-stu-${i + 1}`,
          student_name: `Student ${i + 1}`,
          course_name: i % 2 === 0 ? 'SAP FICO' : 'SAP MM',
          amount: 1000 + (i % 5) * 500,
          payment_date: `2026-${String(((i % 8) + 4)).padStart(2, '0')}-${String(((i % 27) + 1)).padStart(2, '0')}`,
          payment_mode: modes[i % modes.length],
          status: isPending ? 'Pending Approval' : isRejected ? 'Rejected' : 'Approved',
          verification_status: isPending
            ? 'Pending Verification'
            : isRejected
            ? 'Rejected'
            : 'Verified',
          institute_name: insts[i % insts.length],
          our_bank_name: 'HDFC Bank',
          our_bank_account_name: 'Test Account',
        };
      });
    }

    for (const size of [99, 100, 101, 500, 1200]) {
      it(`aggregates ALL ${size} transactions accurately with pagination applied only to list`, () => {
        const payments = buildSyntheticPayments(size);
        const expenses: FinancialReportExpenseRow[] = [
          { id: 'exp-1', amount: 5000, expense_date: '2026-06-15', status: 'Paid', institute_name: 'MyERP Hub' },
          { id: 'exp-2', amount: 3000, expense_date: '2026-07-01', status: 'Pending Approval', institute_name: 'MyERP Hub' },
        ];
        const feeAccounts: FinancialReportFeeAccountRow[] = [
          { id: 'fa-1', student_id: 'syn-stu-1', outstanding_balance: 12000, institute_name: 'MyERP Hub' },
          { id: 'fa-2', student_id: 'syn-stu-2', outstanding_balance: 8000, institute_name: 'Next-Gen ERP Solutions' },
        ];

        const expectedVerified = payments
          .filter((p) => p.status === 'Approved')
          .reduce((s, p) => s + p.amount, 0);
        const expectedVerifiedCount = payments.filter((p) => p.status === 'Approved').length;
        const expectedPendingCount = payments.filter((p) => p.status === 'Pending Approval').length;
        const expectedRejectedCount = payments.filter((p) => p.status === 'Rejected').length;

        // Paginated view (pageSize=25)
        const paged = computeFinancialReport(payments, expenses, feeAccounts, {
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          page: 1,
          pageSize: 25,
        });
        expect(paged.totals.totalPaymentsCount).toBe(size);
        expect(paged.totals.verifiedCount).toBe(expectedVerifiedCount);
        expect(paged.totals.pendingCount).toBe(expectedPendingCount);
        expect(paged.totals.rejectedCount).toBe(expectedRejectedCount);
        expect(paged.totals.verifiedCollections).toBe(expectedVerified);
        expect(paged.totals.periodExpenses).toBe(5000);
        expect(paged.totals.netCashFlow).toBe(expectedVerified - 5000);
        expect(paged.totals.totalOutstanding).toBe(20000);
        expect(paged.transactions).toHaveLength(25);
        expect(paged.pagination.totalItems).toBe(size);
        expect(paged.pagination.totalPages).toBe(Math.ceil(size / 25));

        // Alias normalization check
        const instNames = paged.breakdowns.byInstitute.map((b) => b.name);
        expect(instNames).toContain('MyERP Hub');
        expect(instNames).toContain('Next-Gen ERP Solutions');
        expect(instNames).toContain('Tecopad');
        expect(instNames).not.toContain('NextGen');
        expect(instNames).not.toContain('Techno Pad');

        // Export mode returns ALL matching records
        const exported = computeFinancialReport(payments, expenses, feeAccounts, {
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          exportAll: true,
        });
        expect(exported.transactions).toHaveLength(size);
      });
    }
  });
});
