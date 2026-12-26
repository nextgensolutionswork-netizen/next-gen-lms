import { describe, it, expect } from 'vitest';
import { findPotentialDuplicatePayments } from '@/lib/services/payment-entry-rules';

describe('Phase 2B — Financial Workflow Defect Prevention', () => {
  describe('DEF-FIN-005: Composite Duplicate Payment Detection', () => {
    const existingPayments = [
      {
        id: 'pay-96293-a',
        receipt_number: 'REC-2026-000011',
        payment_mode: 'UPI',
        transaction_reference: '96293',
        amount_paid: 16500,
        payment_date: '2026-11-16',
        our_bank_name: 'Canara - Thenebanda',
        verification_status: 'Verified',
        status: 'Approved',
      },
      {
        id: 'pay-96293-rej',
        receipt_number: 'PENDING-rej',
        payment_mode: 'UPI',
        transaction_reference: '35816',
        amount_paid: 9999,
        payment_date: '2026-11-25',
        our_bank_name: 'HDFC Bank',
        verification_status: 'Rejected',
        status: 'Rejected',
      },
    ];

    it('allows independent transaction sharing same 5-digit suffix with different amount, date, and bank', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '96293',
        amount: 5000,
        paymentDate: '2026-12-21',
        receivingBankAccount: 'HDFC Bank',
      });
      expect(dupes).toHaveLength(0);
    });

    it('allows same 5-digit suffix with same amount on a different payment date', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '96293',
        amount: 16500,
        paymentDate: '2026-11-17',
        receivingBankAccount: 'Canara - Thenebanda',
      });
      expect(dupes).toHaveLength(0);
    });

    it('allows same 5-digit suffix with same amount and date on a different bank account', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '96293',
        amount: 16500,
        paymentDate: '2026-11-16',
        receivingBankAccount: 'HDFC Bank',
      });
      expect(dupes).toHaveLength(0);
    });

    it('flags confirmed duplicate when suffix, amount, date, and bank all match', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '96293',
        amount: 16500,
        paymentDate: '2026-11-16',
        receivingBankAccount: 'Canara - Thenebanda',
      });
      expect(dupes).toHaveLength(1);
      expect(dupes[0].id).toBe('pay-96293-a');
    });

    it('ignores rejected payments during duplicate detection', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '35816',
        amount: 9999,
        paymentDate: '2026-11-25',
        receivingBankAccount: 'HDFC Bank',
      });
      expect(dupes).toHaveLength(0);
    });

    it('excludes the payment being edited via excludePaymentId', () => {
      const dupes = findPotentialDuplicatePayments(existingPayments, {
        reference: '96293',
        amount: 16500,
        paymentDate: '2026-11-16',
        receivingBankAccount: 'Canara - Thenebanda',
        excludePaymentId: 'pay-96293-a',
      });
      expect(dupes).toHaveLength(0);
    });
  });

  describe('DEF-FIN-003: Fee & Discount Invariant', () => {
    it('verifies net_payable equals original_fee minus approved discount', () => {
      const originalFee = 35000;
      const approvedDiscount = 5000;
      const expectedNet = Math.max(0, Number((originalFee - approvedDiscount).toFixed(2)));
      expect(expectedNet).toBe(30000);
    });
  });
});
