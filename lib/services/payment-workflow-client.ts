import type { ManualPaymentVerification } from './manual-payment-verification';
import { mergeWorkflowSnapshot } from './payment-workflow-state';
import type { CreateAdmissionInput } from './admission-service';
import type { feeWorkflowService } from './fee-workflow-service';
import type { StudentPaymentRecord } from '@/types';
import { store } from './data-store';

const pending = new Map<string, Promise<any>>();
const keys = new Map<string, string>();
let refreshTask: Promise<any> | undefined;
function upsertById<T extends { id?: string }>(list: T[] | undefined, item: T | null | undefined): T[] {
  const arr = Array.isArray(list) ? list : [];
  if (!item?.id) return arr;
  const idx = arr.findIndex((x) => x.id === item.id);
  if (idx >= 0) {
    const next = [...arr];
    next[idx] = { ...arr[idx], ...item };
    return next;
  }
  return [item, ...arr];
}

async function request(body?: unknown, endpoint = '/api/fees/payments') {
  const res = await fetch(endpoint, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), {
      status: res.status,
      fieldErrors: data.fieldErrors,
    });
  }
  if (data.snapshot) {
    mergeWorkflowSnapshot(data.snapshot);
  } else if (data.affected || data.payment) {
    if (data.payment) {
      store.studentPayments = upsertById(store.studentPayments, data.payment);
    }
    if (data.affected?.studentFee) {
      store.studentFees = upsertById(store.studentFees, data.affected.studentFee);
    }
    if (data.affected?.receipt) {
      store.receipts = upsertById(store.receipts, data.affected.receipt);
    }
    if (data.affected?.student) {
      store.students = upsertById(store.students, data.affected.student);
    }
  }
  return data;
}
export const paymentWorkflowClient = {
  async feeOperation(method: string, ...args: any[]) {
    return (await request({ method, args }, '/api/fees/proposals')).result;
  },
  refresh() {
    // Share overlapping reads (including development Strict Mode mounts), but
    // never cache a completed financial snapshot.
    if (!refreshTask) refreshTask = request(undefined, '/api/fees/proposals').finally(() => { refreshTask = undefined; });
    return refreshTask;
  },
  async fetchPayments(params: {
    page?: number;
    pageSize?: number;
    search?: string;
    student_id?: string;
    fee_id?: string;
    paymentId?: string;
    status?: string;
    payment_mode?: string;
    payment_category?: string;
    institute_id?: string;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    includeDetails?: boolean;
  } = {}) {
    const sp = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
      if (val !== undefined && val !== null && val !== '') {
        sp.set(key, String(val));
      }
    }
    const qs = sp.toString();
    return request(undefined, qs ? `/api/fees/payments?${qs}` : '/api/fees/payments');
  },
  async refreshAdmissions() {
    const data = await request(undefined, '/api/admissions?export=true');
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
  async refreshStudents() { return request(undefined, '/api/students?lean=true'); },
  async refreshReceipts() { return request(undefined, '/api/fees/receipts'); },
  recordPayment(input: Parameters<typeof feeWorkflowService.recordPayment>[0], _userId?: string, _role?: string): Promise<StudentPaymentRecord> {
    const signature = JSON.stringify(input);
    if (pending.has(signature)) return pending.get(signature)!;
    const key = keys.get(signature) || crypto.randomUUID();
    keys.set(signature, key);
    const task = request({ action: 'record', input: { ...input, idempotency_key: key } })
      .then((data) => {
        keys.delete(signature);
        return data.payment;
      })
      .catch((err) => {
        keys.delete(signature);
        throw err;
      })
      .finally(() => pending.delete(signature));
    pending.set(signature, task);
    return task;
  },
  updatePayment(paymentId: string, input: Parameters<typeof feeWorkflowService.updatePayment>[1], _userId?: string, _role?: string): Promise<StudentPaymentRecord> {
    const signature = JSON.stringify({ action: 'update', paymentId, input });
    if (pending.has(signature)) return pending.get(signature)!;
    const key = keys.get(signature) || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `upd-key-${Date.now()}`);
    keys.set(signature, key);
    const task = request({ action: 'update', lean: true, idempotency_key: key, paymentId, input })
      .then((data) => {
        keys.delete(signature);
        return data.payment as StudentPaymentRecord;
      })
      .catch((err) => {
        keys.delete(signature);
        throw err;
      })
      .finally(() => pending.delete(signature));
    pending.set(signature, task);
    return task;
  },
  verifyPayment(paymentId: string, _userId?: string, notes?: string, verification?: ManualPaymentVerification): Promise<StudentPaymentRecord & { email_delivery?: any }> {
    const signature = JSON.stringify({ action: 'approve', paymentId, notes: notes || '', verification: verification || null });
    if (pending.has(signature)) return pending.get(signature)!;
    const key = keys.get(signature) || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `apr-key-${Date.now()}`);
    keys.set(signature, key);
    const task = request({ action: 'approve', lean: true, paymentId, idempotency_key: key, notes, verification })
      .then((data) => {
        keys.delete(signature);
        const payment = data.payment as StudentPaymentRecord & { email_delivery?: any };
        if (data.emailDelivery && payment) {
          payment.email_delivery = data.emailDelivery;
        }
        return payment;
      })
      .catch((err) => {
        keys.delete(signature);
        throw err;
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
    return (await request({ action: 'reject', lean: true, paymentId, idempotency_key: key, reason })).payment as StudentPaymentRecord;
  },
  async voidReceipt(receiptId: string, reason: string, amount?: number) {
    return (await request({ action: 'void_receipt', receiptId, reason, amount })).result;
  },
  createAdmission(input: CreateAdmissionInput) {
    const signature = JSON.stringify({
      email: input.email,
      course_id: input.course_id,
      date: input.admission_date,
      phone: input.phone,
      counsellor_id: input.counsellor_id,
      consultant_id: input.consultant_id,
      batch_id: input.batch_id,
      discount: input.discount,
      initial_payment_amount: input.initial_payment_amount,
      payment_mode: input.payment_mode,
      transaction_reference: input.transaction_reference,
    });
    const pendingKey = `adm:${signature}`;
    if (pending.has(pendingKey)) return pending.get(pendingKey)!;
    const key =
      input.idempotency_key ||
      keys.get(signature) ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `adm-key-${Date.now()}`);
    keys.set(signature, key);
    const task = request({ ...input, lean: true, idempotency_key: key }, '/api/admissions')
      .then((data: any) => {
        keys.delete(signature);
        const res = data.result;
        if (res) {
          if (res.admission) store.admissions = upsertById(store.admissions, res.admission);
          if (res.student) store.students = upsertById(store.students, res.student);
          if (res.studentFee) store.studentFees = upsertById(store.studentFees, res.studentFee);
          if (res.studentPayment) store.studentPayments = upsertById(store.studentPayments, res.studentPayment);
          if (res.receipt) store.receipts = upsertById(store.receipts, res.receipt);
        }
        return res;
      })
      .catch((err: any) => {
        const status = Number(err?.status || 0);
        const msg = String(err?.message || '');
        const isDeterministicValidationError =
          (status === 400 || status === 401 || status === 403 || status === 422) &&
          !/timeout|temporar|unavailable|currently processing/i.test(msg);
        if (isDeterministicValidationError) {
          keys.delete(signature);
        }
        throw err;
      })
      .finally(() => {
        pending.delete(pendingKey);
      });
    pending.set(pendingKey, task);
    return task;
  },
};
