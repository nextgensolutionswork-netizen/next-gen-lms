import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { store } from '@/lib/services/data-store';

describe('MST-012 — Refund & Reversal Balance Preservation Across Repeated Hydration', () => {
  const TENANT_A = 'tenant-mst012-a';
  const TENANT_B = 'tenant-mst012-b';

  let snapshot: {
    students: any[];
    feeAccounts: any[];
    studentFees: any[];
    payments: any[];
    studentPayments: any[];
    receipts: any[];
    studentRefunds: any[];
  };

  beforeEach(() => {
    snapshot = {
      students: structuredClone(store.students),
      feeAccounts: structuredClone(store.feeAccounts),
      studentFees: structuredClone(store.studentFees),
      payments: structuredClone(store.payments),
      studentPayments: structuredClone(store.studentPayments),
      receipts: structuredClone(store.receipts),
      studentRefunds: structuredClone(store.studentRefunds),
    };
    store.students = [];
    store.feeAccounts = [];
    store.studentFees = [];
    store.payments = [];
    store.studentPayments = [];
    store.receipts = [];
    store.studentRefunds = [];
  });

  afterEach(() => {
    store.students = snapshot.students;
    store.feeAccounts = snapshot.feeAccounts;
    store.studentFees = snapshot.studentFees;
    store.payments = snapshot.payments;
    store.studentPayments = snapshot.studentPayments;
    store.receipts = snapshot.receipts;
    store.studentRefunds = snapshot.studentRefunds;
  });

  const seedStudent = (id: string, tenant: string, netPayable: number, paid: number) => {
    store.students.push({
      id,
      tenant_id: tenant,
      user_id: `usr-${id}`,
      admission_id: `adm-${id}`,
      student_code: `STU-${id}`,
      admission_number: `ADM-${id}`,
      full_name: `Student ${id}`,
      email: `${id}@test.local`,
      phone: '9000000012',
      course_id: 'crs-sap',
      total_fee: netPayable,
      paid_amount: paid,
      outstanding_amount: netPayable - paid,
      status: 'Active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as any);

    store.feeAccounts.push({
      id: `fa-${id}`,
      tenant_id: tenant,
      student_id: id,
      admission_id: `adm-${id}`,
      original_fee: netPayable,
      discount: 0,
      net_payable: netPayable,
      paid_amount: paid,
      outstanding_amount: netPayable - paid,
      status: paid === 0 ? 'Unpaid' : paid < netPayable ? 'Partially Paid' : 'Paid',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as any);

    store.studentFees.push({
      id: `fee-${id}`,
      tenant_id: tenant,
      student_id: id,
      proposed_fee: netPayable,
      discount_amount: 0,
      final_payable: netPayable,
      paid_amount: paid,
      outstanding_amount: netPayable - paid,
      payment_plan: 'Installments',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as any);
  };

  it('preserves net balances after a Processed refund across repeated reconcileDualLedgers() calls', () => {
    seedStudent('stu-ref-1', TENANT_A, 30000, 15000);
    store.payments.push({
      id: 'pay-ref-1',
      tenant_id: TENANT_A,
      student_id: 'stu-ref-1',
      fee_account_id: 'fa-stu-ref-1',
      receipt_number: 'REC-REF-1',
      amount: 20000,
      status: 'Success',
      payment_mode: 'UPI',
      payment_date: '2026-12-20',
      created_at: '2026-12-20T00:00:00Z',
    } as any);
    store.studentRefunds.push({
      id: 'rfnd-1',
      tenant_id: TENANT_A,
      student_id: 'stu-ref-1',
      fee_id: 'fee-stu-ref-1',
      refund_amount: 5000,
      status: 'Processed',
      refund_reason: 'Batch reschedule adjustment',
      requested_by: 'u1',
      created_at: '2026-12-21T00:00:00Z',
    } as any);

    // Repeated hydration / reconciliation
    store.reconcileDualLedgers();
    store.reconcileDualLedgers();
    store.reconcileDualLedgers();

    const stu = store.students.find((s) => s.id === 'stu-ref-1')!;
    expect(stu.paid_amount).toBe(15000);
    expect(stu.outstanding_amount).toBe(15000);
  });

  it('does not subtract pending or rejected refund requests from student balances', () => {
    seedStudent('stu-ref-2', TENANT_A, 30000, 20000);
    store.payments.push({
      id: 'pay-ref-2',
      tenant_id: TENANT_A,
      student_id: 'stu-ref-2',
      fee_account_id: 'fa-stu-ref-2',
      receipt_number: 'REC-REF-2',
      amount: 20000,
      status: 'Success',
      payment_mode: 'UPI',
      payment_date: '2026-12-20',
      created_at: '2026-12-20T00:00:00Z',
    } as any);
    store.studentRefunds.push(
      { id: 'rfnd-pend', tenant_id: TENANT_A, student_id: 'stu-ref-2', refund_amount: 4000, status: 'Pending' } as any,
      { id: 'rfnd-rej', tenant_id: TENANT_A, student_id: 'stu-ref-2', refund_amount: 3000, status: 'Rejected' } as any
    );

    store.reconcileDualLedgers();
    const stu = store.students.find((s) => s.id === 'stu-ref-2')!;
    expect(stu.paid_amount).toBe(20000);
    expect(stu.outstanding_amount).toBe(10000);
  });

  it('preserves partial receipt reversal on still-Success payment across repeated hydration', () => {
    seedStudent('stu-rev-1', TENANT_A, 30000, 6000);
    store.payments.push({
      id: 'pay-rev-1',
      tenant_id: TENANT_A,
      student_id: 'stu-rev-1',
      fee_account_id: 'fa-stu-rev-1',
      receipt_number: 'REC-REV-1',
      amount: 10000,
      status: 'Success',
      payment_mode: 'UPI',
      payment_date: '2026-12-20',
      created_at: '2026-12-20T00:00:00Z',
    } as any);
    store.receipts.push({
      id: 'rcpt-rev-1',
      tenant_id: TENANT_A,
      payment_id: 'pay-rev-1',
      student_id: 'stu-rev-1',
      receipt_number: 'REC-REV-1',
      payment_amount: 10000,
      original_amount: 10000,
      reversed_amount: 4000,
      status: 'Partially Reversed',
    } as any);

    store.reconcileDualLedgers();
    store.reconcileDualLedgers();

    const stu = store.students.find((s) => s.id === 'stu-rev-1')!;
    expect(stu.paid_amount).toBe(6000);
    expect(stu.outstanding_amount).toBe(24000);
  });

  it('preserves Refunded status for full reversal and does not double-subtract reversed_amount', () => {
    seedStudent('stu-full-rev', TENANT_A, 30000, 0);
    store.payments.push({
      id: 'pay-full-rev',
      tenant_id: TENANT_A,
      student_id: 'stu-full-rev',
      fee_account_id: 'fa-stu-full-rev',
      receipt_number: 'REC-FULL-REV',
      amount: 12000,
      status: 'Refunded',
      payment_mode: 'UPI',
      payment_date: '2026-12-20',
      created_at: '2026-12-20T00:00:00Z',
    } as any);
    store.studentPayments.push({
      id: 'pay-full-rev',
      tenant_id: TENANT_A,
      student_id: 'stu-full-rev',
      fee_id: 'fee-stu-full-rev',
      receipt_number: 'REC-FULL-REV',
      amount_paid: 12000,
      status: 'Voided',
      verification_status: 'Rejected',
      payment_mode: 'UPI',
      payment_date: '2026-12-20',
      created_at: '2026-12-20T00:00:00Z',
    } as any);
    store.receipts.push({
      id: 'rcpt-full-rev',
      tenant_id: TENANT_A,
      payment_id: 'pay-full-rev',
      student_id: 'stu-full-rev',
      receipt_number: 'REC-FULL-REV',
      payment_amount: 12000,
      original_amount: 12000,
      reversed_amount: 12000,
      status: 'Void',
    } as any);

    store.reconcileDualLedgers();
    store.reconcileDualLedgers();

    const pay = store.payments.find((p) => p.id === 'pay-full-rev')!;
    const stu = store.students.find((s) => s.id === 'stu-full-rev')!;
    expect(pay.status).toBe('Refunded');
    expect(stu.paid_amount).toBe(0);
    expect(stu.outstanding_amount).toBe(30000);
  });

  it('enforces tenant isolation so refunds and payments from another tenant cannot affect student balance', () => {
    seedStudent('stu-iso', TENANT_A, 30000, 15000);
    store.payments.push(
      { id: 'p-a', tenant_id: TENANT_A, student_id: 'stu-iso', amount: 15000, status: 'Success' } as any,
      { id: 'p-b', tenant_id: TENANT_B, student_id: 'stu-iso', amount: 10000, status: 'Success' } as any
    );
    store.studentRefunds.push({
      id: 'rfnd-b',
      tenant_id: TENANT_B,
      student_id: 'stu-iso',
      refund_amount: 5000,
      status: 'Processed',
    } as any);

    store.reconcileDualLedgers();
    const stu = store.students.find((s) => s.id === 'stu-iso')!;
    expect(stu.paid_amount).toBe(15000);
    expect(stu.outstanding_amount).toBe(15000);
  });

  it('excludes non-course add-on payments (Server Fee / Rejoining Fee) and clamps negative balances at zero', () => {
    seedStudent('stu-addon', TENANT_A, 20000, 5000);
    store.payments.push(
      { id: 'p-course', tenant_id: TENANT_A, student_id: 'stu-addon', amount: 10000, status: 'Success', fee_category: 'Course Fee' } as any,
      { id: 'p-srv', tenant_id: TENANT_A, student_id: 'stu-addon', amount: 5000, status: 'Success', payment_category: 'SERVER_FEE' } as any
    );
    store.studentRefunds.push({
      id: 'rfnd-big',
      tenant_id: TENANT_A,
      student_id: 'stu-addon',
      refund_amount: 12000,
      status: 'Processed',
    } as any);

    store.reconcileDualLedgers();
    const stu = store.students.find((s) => s.id === 'stu-addon')!;
    expect(stu.paid_amount).toBe(0);
    expect(stu.outstanding_amount).toBe(20000);
  });
});
