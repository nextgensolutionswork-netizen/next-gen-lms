import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { matchesFeeAccountSearch } from '@/lib/utils/fee-account-search';
import { getSafeRedirectUrl } from '@/lib/auth/rbac';
import { getInvoiceByIdOrNumber } from '@/lib/services/invoice-service';
import { buildStudentFeeStatement } from '@/lib/services/student-fee-statement';
import { store } from '@/lib/services/data-store';

describe('Admissions & Accounts Bug Fixes', () => {
  const raghuAccount = {
    id: 'fa-raghu-1',
    student_id: 'stu-raghu-1',
    admission_id: 'adm-raghu-1',
    admission_number: 'ADM-2026-0118',
    student_code: 'NGERP-2026-0118',
    student_name: 'Raghu Maneti',
    student_phone: '+91 80087 54343',
    student_alternate_phone: '919876543210',
    course_name: 'FICO Training To Placement',
  };

  const duplicateNameAccount = {
    id: 'fa-raghu-2',
    student_id: 'stu-raghu-2',
    admission_id: 'adm-raghu-2',
    admission_number: 'ADM-2026-0999',
    student_code: 'NGERP-2026-0999',
    student_name: 'Raghu Maneti',
    student_phone: '+91 90000 11111',
    course_name: 'SAP MM',
  };

  describe('Fee Accounts Search & Phone Normalization (Bug 2)', () => {
    it('T05: matches by student name', () => {
      expect(matchesFeeAccountSearch(raghuAccount, 'Raghu Maneti')).toBe(true);
      expect(matchesFeeAccountSearch(raghuAccount, 'Unknown Student')).toBe(false);
    });

    it('T06 & T07: matches all equivalent mobile number formats', () => {
      expect(matchesFeeAccountSearch(raghuAccount, '8008754343')).toBe(true);
      expect(matchesFeeAccountSearch(raghuAccount, '80087 54343')).toBe(true);
      expect(matchesFeeAccountSearch(raghuAccount, '+91 80087 54343')).toBe(true);
      expect(matchesFeeAccountSearch(raghuAccount, '918008754343')).toBe(true);
      expect(matchesFeeAccountSearch(raghuAccount, '9999999999')).toBe(false);
    });

    it('T08 & T14: matches by canonical admission ID and differentiates duplicate names', () => {
      const list = [raghuAccount, duplicateNameAccount];
      const byId = list.filter((fa) => matchesFeeAccountSearch(fa, 'ADM-2026-0118'));
      expect(byId).toHaveLength(1);
      expect(byId[0].id).toBe('fa-raghu-1');
    });

    it('T09: matches by course name', () => {
      expect(matchesFeeAccountSearch(raghuAccount, 'FICO Training')).toBe(true);
      expect(matchesFeeAccountSearch(duplicateNameAccount, 'FICO Training')).toBe(false);
    });
  });

  describe('Open Payment Desk & Invoice Navigation / RBAC (Bugs 1 & 3)', () => {
    it('T03: Student Overview Open Payment Desk links to /accounts/fees?search=... instead of /accounts/payments', () => {
      const filePath = path.join(process.cwd(), 'app/(dashboard)/students/[id]/page.tsx');
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).toContain('/accounts/fees?search=');
      expect(content).not.toContain('/accounts/payments?studentId=');
    });

    it('T10 & T13: Counsellor and Accounts roles can access /accounts/invoices/* and /accounts/statements/* without redirecting to /crm/leads', () => {
      expect(getSafeRedirectUrl('counsellor', '/accounts/invoices/ADM-2026-0118')).toBe(
        '/accounts/invoices/ADM-2026-0118'
      );
      expect(getSafeRedirectUrl('counsellor', '/accounts/statements/ADM-2026-0118')).toBe(
        '/accounts/statements/ADM-2026-0118'
      );
      expect(getSafeRedirectUrl('accountant', '/accounts/invoices/ADM-2026-0118')).toBe(
        '/accounts/invoices/ADM-2026-0118'
      );
      expect(getSafeRedirectUrl('trainer', '/accounts/invoices/ADM-2026-0118')).not.toBe(
        '/accounts/invoices/ADM-2026-0118'
      );
    });

    it('proxy.ts includes /accounts/invoices/ in operational desk routes and preserves legacy payment search params', () => {
      const proxyContent = fs.readFileSync(path.join(process.cwd(), 'proxy.ts'), 'utf8');
      expect(proxyContent).toContain("'/accounts/invoices/'");
      expect(proxyContent).toContain('/accounts/fees?search=');
    });
  });

  describe('Invoice Lookup & Statement Integrity (T11, T12, T15, T16)', () => {
    beforeEach(() => {
      store.studentFees = [];
      store.feeAccounts = [];
      store.students = [];
    });

    it('T12: returns null for unknown invoice identifier without throwing', () => {
      expect(getInvoiceByIdOrNumber('ADM-DOES-NOT-EXIST')).toBeNull();
    });

    it('T15 & T16: computes exact statement totals (₹22,000 paid, ₹0 outstanding) while preserving payment dates', () => {
      const statement = buildStudentFeeStatement({
        student: {
          id: 'stu-raghu',
          user_id: 'u-raghu',
          student_code: 'NGERP-2026-0118',
          admission_id: 'adm-raghu',
          admission_number: 'ADM-2026-0118',
          full_name: 'Raghu Maneti',
          email: 'maneti.raghu@gmail.com',
          phone: '+91 80087 54343',
          course_id: 'course-fico',
          course_name: 'FICO Training To Placement',
          joining_date: '2026-12-05',
          status: 'Active',
          total_fee: 22000,
          paid_amount: 22000,
          outstanding_amount: 0,
          attendance_percentage: 0,
          course_progress: 0,
          placement_status: 'Not Started',
          created_at: '2026-12-05T14:50:48Z',
          updated_at: '2026-12-05T14:50:48Z',
        },
        fees: [
          {
            id: 'fee-raghu',
            student_id: 'stu-raghu',
            student_name: 'Raghu Maneti',
            course_name: 'FICO Training To Placement',
            fee_category: 'Course Admission Fee',
            original_fee: 22000,
            discount_amount: 0,
            final_payable: 22000,
            approval_status: 'Approved',
            invoice_number: 'INV-edbecc19',
            invoice_date: '2026-12-05',
          } as any,
        ],
        accounts: [],
        payments: [
          {
            id: 'pay-1',
            student_id: 'stu-raghu',
            amount: 5000,
            payment_date: '2026-11-02',
            payment_mode: 'UPI',
            status: 'Approved',
            verification_status: 'Verified',
            receipt_number: 'REC-2026-000105',
          } as any,
          {
            id: 'pay-2',
            student_id: 'stu-raghu',
            amount: 17000,
            payment_date: '2026-11-20',
            payment_mode: 'UPI',
            status: 'Approved',
            verification_status: 'Verified',
            receipt_number: 'REC-2026-000188',
          } as any,
        ],
        studentPayments: [],
        receipts: [
          {
            id: 'rcpt-1',
            receipt_number: 'REC-2026-000105',
            payment_id: 'pay-1',
            student_id: 'stu-raghu',
            payment_amount: 5000,
            payment_date: '2026-11-02',
            status: 'Issued',
          } as any,
          {
            id: 'rcpt-2',
            receipt_number: 'REC-2026-000188',
            payment_id: 'pay-2',
            student_id: 'stu-raghu',
            payment_amount: 17000,
            payment_date: '2026-11-20',
            status: 'Issued',
          } as any,
        ],
        installments: [],
        ledger: [],
      });

      expect(statement.totalApprovedFee).toBe(22000);
      expect(statement.cumulativePaid).toBe(22000);
      expect(statement.outstanding).toBe(0);
      expect(statement.rows).toHaveLength(2);
      expect(statement.rows[0].date).toBe('2026-11-02');
      expect(statement.rows[0].receiptNumber).toBe('REC-2026-000105');
      expect(statement.rows[1].date).toBe('2026-11-20');
      expect(statement.rows[1].receiptNumber).toBe('REC-2026-000188');
    });
  });
});
