import type { ManualPaymentVerification } from './manual-payment-verification';
import { mergeWorkflowSnapshot } from './payment-workflow-state';
import type { CreateAdmissionInput } from './admission-service';
import type { feeWorkflowService } from './fee-workflow-service';
import type { StudentPaymentRecord } from '@/types';
import { store } from './data-store';

const pending = new Map<string, Promise<any>>();
const keys = new Map<string, string>();
let refreshTask: Promise<any> | undefined;
async function request(body?: unknown, endpoint = '/api/fees/payments') {
  const res = await fetch(endpoint, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), {
      status: res.status,
      fieldErrors: data.fieldErrors,
    });
  }
  if (data.snapshot) mergeWorkflowSnapshot(data.snapshot);
  return data;
}
export const paymentWorkflowClient = {
  async feeOperation(method: string, ...args: any[]) {
    return (await request({ method, args }, '/api/fees/proposals')).result;
  },
  refresh() {
    // Share overlapping reads (including development Strict Mode mounts), but
    // never cache a completed financial snapshot.
    if (!refreshTask) refreshTask = request().finally(() => { refreshTask = undefined; });
    return refreshTask;
  },
  async refreshAdmissions() {
    const data = await request(undefined, '/api/admissions');
    if (data.snapshot?.admissions) {
      store.admissions = [...data.snapshot.admissions];
    } else if (Array.isArray(data.admissions)) {
      store.admissions = [...data.admissions];
    }
    return data;
  },
  clearCache() {
    store.admissions = [];
    store.students = [];
    store.payments = [];
    store.feeAccounts = [];
    store.studentFees = [];
    store.studentPayments = [];
    store.receipts = [];
  },
  async refreshStudents() { return request(undefined, '/api/students'); },
  async refreshReceipts() { return request(undefined, '/api/fees/receipts'); },
  recordPayment(input: Parameters<typeof feeWorkflowService.recordPayment>[0], _userId?: string, _role?: string): Promise<StudentPaymentRecord> {
    const signature = JSON.stringify(input);
    if (pending.has(signature)) return pending.get(signature)!;
    const key = keys.get(signature) || crypto.randomUUID();
    keys.set(signature, key);
    const task = request({ action: 'record', input: { ...input, idempotency_key: key } }).then((data) => { keys.delete(signature); return data.payment; }).finally(() => pending.delete(signature));
    pending.set(signature, task);
    return task;
  },
  async updatePayment(paymentId: string, input: Parameters<typeof feeWorkflowService.updatePayment>[1], _userId?: string, _role?: string) {
    return (await request({ action: 'update', paymentId, input })).payment as StudentPaymentRecord;
  },
  verifyPayment(paymentId: string, _userId?: string, notes?: string, verification?: ManualPaymentVerification): Promise<StudentPaymentRecord & { email_delivery?: any }> {
    const signature = JSON.stringify({ action: 'approve', paymentId, notes: notes || '', verification: verification || null });
    if (pending.has(signature)) return pending.get(signature)!;
    const key = keys.get(signature) || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `apr-key-${Date.now()}`);
    keys.set(signature, key);
    const task = request({ action: 'approve', paymentId, idempotency_key: key, notes, verification })
      .then((data) => {
        keys.delete(signature);
        const payment = data.payment as StudentPaymentRecord & { email_delivery?: any };
        if (data.emailDelivery && payment) {
          payment.email_delivery = data.emailDelivery;
        }
        return payment;
      })
      .finally(() => pending.delete(signature));
    pending.set(signature, task);
    return task;
  },
  async resendPaymentEmail(paymentId: string) {
    const response = await fetch('/api/fees/payments/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend', paymentId }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to resend payment confirmation email.');
    return data as { success: boolean; delivery?: any; error?: string };
  },
  async fetchPaymentEmailDeliveries() {
    const response = await fetch('/api/fees/payments/email', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.success) return [];
    return (data.deliveries || []) as any[];
  },
  async rejectPayment(paymentId: string, _userId: string, reason: string) {
    const key = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `rej-key-${Date.now()}`;
    return (await request({ action: 'reject', paymentId, idempotency_key: key, reason })).payment as StudentPaymentRecord;
  },
  async voidReceipt(receiptId: string, reason: string, amount?: number) {
    return (await request({ action: 'void_receipt', receiptId, reason, amount })).result;
  },
  async createAdmission(input: CreateAdmissionInput) {
    const signature = JSON.stringify({ email: input.email, course_id: input.course_id, date: input.admission_date, phone: input.phone });
    const key = input.idempotency_key || keys.get(signature) || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `adm-key-${Date.now()}`);
    keys.set(signature, key);
    return (await request({ ...input, idempotency_key: key }, '/api/admissions')).result;
  },
};
