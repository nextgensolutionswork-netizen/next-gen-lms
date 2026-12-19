import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { assertSameTenant, isAccountsUser, tenantId } from '@/lib/auth/tenant';
import { idempotencyService } from '@/lib/services/idempotency-service';
import { recordAuditLog } from '@/lib/services/audit-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import { getInstitutes } from '@/lib/services/institute-service';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import { Expense, ExpenseStatus, PaymentMethod, UserProfile, Vendor } from '@/types';

export class ExpenseHttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code = 'EXPENSE_ERROR') {
    super(message);
    this.name = 'ExpenseHttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const DEFAULT_EXPENSE_CATEGORIES: string[] = [
  'Facility Rent',
  'Trainer Honorarium',
  'Electricity & Utilities',
  'Cloud & Servers',
  'Marketing & Ads',
  'Software Licenses',
  'Office Supplies',
  'Miscellaneous',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): value is string {
  return !!value && UUID_REGEX.test(value.trim());
}

export function normalizePaymentModeForDb(mode?: string): string {
  const m = (mode || '').trim();
  if (m === 'Card' || m === 'Corporate Credit Card') return 'Credit Card';
  if (['UPI', 'Bank Transfer', 'Credit Card', 'Cash', 'Cheque'].includes(m)) return m;
  return 'Bank Transfer';
}

export function generateVoucherNumber(dateStr?: string): string {
  const cleanDate = (dateStr || new Date().toISOString().slice(0, 10)).replace(/-/g, '').slice(0, 8);
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `EXP-${cleanDate}-${suffix}`;
}

export interface ExpenseListFilters {
  search?: string;
  category?: string;
  status?: string;
  instituteId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface ExpenseSummaryMetrics {
  totalCount: number;
  totalSettledAmount: number;
  settledCount: number;
  approvedPendingAmount: number;
  approvedCount: number;
  pendingApprovalAmount: number;
  pendingApprovalCount: number;
  totalCommittedAmount: number;
}

export interface ExpenseListResult {
  items: (Expense & { institute_id?: string; institute_name?: string; rejection_reason?: string })[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: ExpenseSummaryMetrics;
  categories: string[];
  vendors: Vendor[];
  institutes: { id: string; name: string; code: string }[];
  authorizedBankAccounts: { id: string; label: string; account_holder_name: string; bank_name: string }[];
}

interface DbExpenseRow {
  id: string;
  voucher_number?: string;
  expense_code?: string;
  vendor_id?: string | null;
  category: string;
  amount: number | string;
  expense_date: string;
  payment_mode: string;
  reference_number?: string | null;
  reference?: string | null;
  invoice_url?: string | null;
  recorded_by?: string | null;
  paid_by?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  rejection_reason?: string | null;
  settled_by?: string | null;
  settled_at?: string | null;
  bank_account?: string | null;
  bank_account_profile_id?: string | null;
  validated_amount?: number | string | null;
  status: string;
  notes?: string | null;
  description?: string | null;
  institute_id?: string | null;
  institute_name?: string | null;
  tenant_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

function mapDbStatusToExpenseStatus(status?: string): ExpenseStatus {
  if (status === 'Pending') return 'Pending Approval';
  if (
    status === 'Draft' ||
    status === 'Pending Approval' ||
    status === 'Approved' ||
    status === 'Paid' ||
    status === 'Settled' ||
    status === 'Rejected'
  ) {
    return status;
  }
  return 'Pending Approval';
}

function mapDbRowToExpense(
  row: DbExpenseRow,
  vendorMap: Map<string, string>,
  profileMap: Map<string, string>
): Expense & { institute_id?: string; institute_name?: string; rejection_reason?: string; tenant_id?: string } {
  const paidBy = row.recorded_by || row.paid_by || undefined;
  const approvedBy = row.approved_by || undefined;
  const settledBy = row.settled_by || undefined;
  const vendorId = row.vendor_id || undefined;
  return {
    id: row.id,
    expense_code: row.voucher_number || row.expense_code || `EXP-${row.id.slice(0, 6).toUpperCase()}`,
    expense_date: (row.expense_date || '').slice(0, 10),
    category: row.category,
    vendor_id: vendorId,
    vendor_name: vendorId ? vendorMap.get(vendorId) : undefined,
    description: row.notes || row.description || '',
    amount: Number(row.amount || 0),
    payment_mode: (row.payment_mode || 'Bank Transfer') as PaymentMethod,
    reference: row.reference_number || row.reference || undefined,
    attachment_url: row.invoice_url || undefined,
    paid_by: paidBy,
    paid_by_name: paidBy ? profileMap.get(paidBy) : undefined,
    approved_by: approvedBy,
    approved_by_name: approvedBy ? profileMap.get(approvedBy) : undefined,
    settled_by: settledBy,
    settled_by_name: settledBy ? profileMap.get(settledBy) : undefined,
    settled_at: row.settled_at || undefined,
    bank_account: row.bank_account || undefined,
    validated_amount: row.validated_amount !== null && row.validated_amount !== undefined ? Number(row.validated_amount) : undefined,
    status: mapDbStatusToExpenseStatus(row.status),
    created_at: row.created_at || new Date().toISOString(),
    updated_at: row.updated_at || row.created_at || new Date().toISOString(),
    institute_id: row.institute_id || undefined,
    institute_name: row.institute_name || undefined,
    rejection_reason: row.rejection_reason || undefined,
    tenant_id: row.tenant_id || 'default',
  };
}

export function assertCanAccessExpenses(actor: UserProfile): void {
  if (!isAccountsUser(actor)) {
    throw new ExpenseHttpError(
      403,
      'Access Denied: Only authorized accounts and administration roles may access institutional expenses.',
      'FORBIDDEN_EXPENSES_ACCESS'
    );
  }
}

function assertInstituteAccess(actor: UserProfile, recordInstituteId?: string | null): void {
  if (actor.role === 'super_admin') return;
  if (actor.institute_id && recordInstituteId && recordInstituteId !== actor.institute_id) {
    throw new ExpenseHttpError(
      403,
      'Access Denied: Expense belongs to another institute.',
      'FORBIDDEN_INSTITUTE_SCOPE'
    );
  }
}

function computeSummary(
  rows: (Expense & { institute_id?: string })[]
): ExpenseSummaryMetrics {
  let totalSettledAmount = 0;
  let settledCount = 0;
  let approvedPendingAmount = 0;
  let approvedCount = 0;
  let pendingApprovalAmount = 0;
  let pendingApprovalCount = 0;

  for (const row of rows) {
    const amt = Number(row.amount || 0);
    if (row.status === 'Paid' || row.status === 'Settled') {
      totalSettledAmount += amt;
      settledCount += 1;
    } else if (row.status === 'Approved') {
      approvedPendingAmount += amt;
      approvedCount += 1;
    } else if (row.status === 'Pending Approval') {
      pendingApprovalAmount += amt;
      pendingApprovalCount += 1;
    }
  }

  return {
    totalCount: rows.length,
    totalSettledAmount,
    settledCount,
    approvedPendingAmount,
    approvedCount,
    pendingApprovalAmount,
    pendingApprovalCount,
    totalCommittedAmount: totalSettledAmount + approvedPendingAmount,
  };
}

function filterAndPaginateExpenses<T extends Expense & { institute_id?: string }>(
  allRows: T[],
  filters: ExpenseListFilters,
  actor: UserProfile
): {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: ExpenseSummaryMetrics;
} {
  const search = (filters.search || '').trim().toLowerCase();
  const category = (filters.category || 'All').trim();
  const status = (filters.status || 'All').trim();
  const requestedInstituteId = (filters.instituteId || 'All').trim();
  const dateFrom = (filters.dateFrom || '').trim();
  const dateTo = (filters.dateTo || '').trim();

  if (
    requestedInstituteId &&
    requestedInstituteId !== 'All' &&
    actor.role !== 'super_admin' &&
    actor.institute_id &&
    requestedInstituteId !== actor.institute_id
  ) {
    throw new ExpenseHttpError(
      403,
      'Access Denied: You cannot query expenses for another institute.',
      'FORBIDDEN_INSTITUTE_FILTER'
    );
  }

  const effectiveInstituteId =
    actor.role !== 'super_admin' && actor.institute_id
      ? actor.institute_id
      : requestedInstituteId !== 'All'
      ? requestedInstituteId
      : null;

  const filtered = allRows.filter((row) => {
    if (effectiveInstituteId && row.institute_id && row.institute_id !== effectiveInstituteId) {
      return false;
    }
    if (effectiveInstituteId && actor.role === 'super_admin' && !row.institute_id) {
      return false;
    }
    if (category && category !== 'All' && row.category !== category) {
      return false;
    }
    if (status && status !== 'All') {
      if (status === 'Settled') {
        if (row.status !== 'Settled' && row.status !== 'Paid') return false;
      } else if (row.status !== status) {
        return false;
      }
    }
    if (dateFrom && row.expense_date < dateFrom) return false;
    if (dateTo && row.expense_date > dateTo) return false;

    if (search) {
      const hay = [
        row.expense_code,
        row.description,
        row.vendor_name,
        row.category,
        row.reference,
        row.bank_account,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const dateDiff = (b.expense_date || '').localeCompare(a.expense_date || '');
    if (dateDiff !== 0) return dateDiff;
    return (b.created_at || '').localeCompare(a.created_at || '');
  });

  const summary = computeSummary(sorted);
  const pageSize = Math.min(Math.max(Number(filters.pageSize) || 10, 1), 100);
  const totalCount = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(Math.max(Number(filters.page) || 1, 1), totalPages);
  const start = (page - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    totalCount,
    page,
    pageSize,
    totalPages,
    summary,
  };
}

function isMissingColumnError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  return e.code === '42703' || (e.message || '').includes('does not exist');
}

function isMissingTableError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  return e.code === '42P01' || (e.message || '').includes('does not exist');
}

async function fetchLiveExpensesRows(admin: ReturnType<typeof createAdminClient>, tenant: string): Promise<DbExpenseRow[]> {
  const fullColumns =
    'id, voucher_number, vendor_id, category, amount, expense_date, payment_mode, reference_number, invoice_url, recorded_by, approved_by, approved_at, rejected_by, rejected_at, rejection_reason, settled_by, settled_at, bank_account, bank_account_profile_id, validated_amount, status, notes, institute_id, institute_name, tenant_id, created_at, updated_at';
  const baseColumns =
    'id, voucher_number, vendor_id, category, amount, expense_date, payment_mode, reference_number, invoice_url, recorded_by, settled_by, settled_at, bank_account, bank_account_profile_id, validated_amount, status, notes, tenant_id, created_at';

  let { data, error } = await admin
    .from('expenses')
    .select(fullColumns)
    .eq('tenant_id', tenant)
    .order('expense_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (error && isMissingColumnError(error)) {
    const fallback = await admin
      .from('expenses')
      .select(baseColumns)
      .eq('tenant_id', tenant)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new ExpenseHttpError(
      500,
      `Failed to fetch expenses from database: ${error.message}`,
      'DB_EXPENSES_READ_FAILED'
    );
  }

  return (data || []) as DbExpenseRow[];
}

export async function listExpensesServer(
  actor: UserProfile,
  filters: ExpenseListFilters = {}
): Promise<ExpenseListResult> {
  assertCanAccessExpenses(actor);
  const tenant = tenantId(actor);
  const authorizedBankAccounts = getAuthorizedBankAccounts(actor.role, { includePending: false }).map((b) => ({
    id: b.id,
    label: `${b.bank_name} - ${b.account_holder_name} (A/C: ${b.account_number})`,
    account_holder_name: b.account_holder_name,
    bank_name: b.bank_name,
  }));

  const loadInstitutes = async (): Promise<{ id: string; name: string; code: string }[]> => {
    try {
      const instList = await getInstitutes({ activeOnly: true });
      return instList
        .filter((inst) => ((inst as { tenant_id?: string }).tenant_id || 'default') === tenant)
        .filter((inst) => actor.role === 'super_admin' || !actor.institute_id || inst.id === actor.institute_id)
        .map((inst) => ({ id: inst.id, name: inst.name, code: inst.code || '' }));
    } catch {
      return [];
    }
  };

  if (!isLiveSupabaseEnabled()) {
    const institutes = await loadInstitutes();
    const vendorMap = new Map<string, string>();
    const vendors = (store.vendors || []).filter(
      (v: Vendor) => ((v as Vendor & { tenant_id?: string }).tenant_id || 'default') === tenant
    );
    for (const v of vendors) vendorMap.set(v.id, v.vendor_name);

    const tenantExpenses = (store.expenses || [])
      .filter((e: Expense) => ((e as Expense & { tenant_id?: string }).tenant_id || 'default') === tenant)
      .map((e: Expense) => ({
        ...e,
        vendor_name: e.vendor_name || (e.vendor_id ? vendorMap.get(e.vendor_id) : undefined),
      }));

    const paged = filterAndPaginateExpenses(tenantExpenses, filters, actor);
    const categories = Array.from(
      new Set([...DEFAULT_EXPENSE_CATEGORIES, ...store.getExpenseCategories()])
    );

    return {
      ...paged,
      categories,
      vendors,
      institutes,
      authorizedBankAccounts,
    };
  }

  const admin = createAdminClient();
  const [institutes, rawRows, vendorsRes, profilesRes, categoriesRes] = await Promise.all([
    loadInstitutes(),
    fetchLiveExpensesRows(admin, tenant),
    admin.from('vendors').select('id, vendor_name, contact_person, phone, email, gstin, category, status, created_at').eq('tenant_id', tenant),
    admin.from('profiles').select('id, full_name').eq('tenant_id', tenant),
    admin.from('expense_categories').select('name').eq('tenant_id', tenant).eq('is_active', true),
  ]);

  if (vendorsRes.error && !isMissingTableError(vendorsRes.error)) {
    throw new ExpenseHttpError(500, `Failed to load vendors: ${vendorsRes.error.message}`, 'DB_VENDORS_READ_FAILED');
  }

  const vendors = (vendorsRes.data || []) as unknown as Vendor[];
  const vendorMap = new Map<string, string>();
  for (const v of vendors) vendorMap.set(v.id, v.vendor_name);

  const profileMap = new Map<string, string>();
  if (!profilesRes.error && profilesRes.data) {
    for (const p of profilesRes.data as { id: string; full_name?: string }[]) {
      if (p.id && p.full_name) profileMap.set(p.id, p.full_name);
    }
  }

  const dbCategories =
    !categoriesRes.error && categoriesRes.data
      ? (categoriesRes.data as { name: string }[]).map((c) => c.name).filter(Boolean)
      : [];
  const categories = Array.from(new Set([...DEFAULT_EXPENSE_CATEGORIES, ...dbCategories]));

  const mapped = rawRows.map((row) => mapDbRowToExpense(row, vendorMap, profileMap));
  const paged = filterAndPaginateExpenses(mapped, filters, actor);

  return {
    ...paged,
    categories,
    vendors,
    institutes,
    authorizedBankAccounts,
  };
}

export interface CreateExpensePayload {
  expense_date: string;
  category: string;
  vendor_id?: string | null;
  description: string;
  amount: number;
  payment_mode: string;
  reference?: string | null;
  attachment_url?: string | null;
  status?: 'Draft' | 'Pending Approval';
  institute_id?: string | null;
  institute_name?: string | null;
  idempotency_key?: string | null;
}

export async function createExpenseServer(
  actor: UserProfile,
  payload: CreateExpensePayload
): Promise<Expense> {
  assertCanAccessExpenses(actor);
  const tenant = tenantId(actor);
  const amount = Number(payload.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ExpenseHttpError(400, 'Amount must be a positive number.', 'INVALID_AMOUNT');
  }
  if (!payload.description || !payload.description.trim()) {
    throw new ExpenseHttpError(400, 'Description is required.', 'MISSING_DESCRIPTION');
  }
  if (!payload.category || !payload.category.trim()) {
    throw new ExpenseHttpError(400, 'Category is required.', 'MISSING_CATEGORY');
  }

  const initialStatus: 'Draft' | 'Pending Approval' =
    payload.status === 'Draft' ? 'Draft' : 'Pending Approval';
  const normalizedMode = normalizePaymentModeForDb(payload.payment_mode);
  const expenseDate = (payload.expense_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const cleanVendorId = payload.vendor_id && isValidUuid(payload.vendor_id) ? payload.vendor_id.trim() : null;
  const effectiveInstituteId =
    actor.role !== 'super_admin' && actor.institute_id
      ? actor.institute_id
      : payload.institute_id || actor.institute_id || null;

  if (
    payload.institute_id &&
    actor.role !== 'super_admin' &&
    actor.institute_id &&
    payload.institute_id !== actor.institute_id
  ) {
    throw new ExpenseHttpError(
      403,
      'Access Denied: You can only record expenses for your assigned institute.',
      'FORBIDDEN_INSTITUTE_CREATE'
    );
  }

  const idemKey = payload.idempotency_key?.trim() || '';
  if (idemKey) {
    const lock = await idempotencyService.acquireAsync(
      idemKey,
      actor.id,
      tenant,
      {
        expense_date: expenseDate,
        category: payload.category.trim(),
        vendor_id: cleanVendorId,
        description: payload.description.trim(),
        amount,
        payment_mode: normalizedMode,
        status: initialStatus,
      },
      'expense_create'
    );
    if (lock.isExisting && lock.result) {
      return lock.result as Expense;
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  if (!isLiveSupabaseEnabled()) {
    const expenseCode = generateVoucherNumber(expenseDate);
    const vendor = cleanVendorId ? (store.vendors || []).find((v: Vendor) => v.id === cleanVendorId) : undefined;
    const created: Expense & { tenant_id?: string; institute_id?: string; institute_name?: string } = {
      id,
      expense_code: expenseCode,
      expense_date: expenseDate,
      category: payload.category.trim(),
      vendor_id: cleanVendorId || undefined,
      vendor_name: vendor?.vendor_name,
      description: payload.description.trim(),
      amount,
      payment_mode: normalizedMode as PaymentMethod,
      reference: payload.reference?.trim() || undefined,
      attachment_url: payload.attachment_url?.trim() || undefined,
      paid_by: actor.id,
      paid_by_name: actor.full_name,
      status: initialStatus,
      created_at: now,
      updated_at: now,
      tenant_id: tenant,
      institute_id: effectiveInstituteId || undefined,
      institute_name: payload.institute_name?.trim() || undefined,
    };

    store.expenses.unshift(created);
    if (idemKey) {
      await idempotencyService.completeAsync(idemKey, actor.id, tenant, created, 'expense_create');
    }
    return created;
  }

  const admin = createAdminClient();
  try {
    let lastError: { message?: string; code?: string } | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const voucherNumber = generateVoucherNumber(expenseDate);
      const insertFull = {
        id,
        voucher_number: voucherNumber,
        vendor_id: cleanVendorId,
        category: payload.category.trim(),
        amount,
        expense_date: expenseDate,
        payment_mode: normalizedMode,
        reference_number: payload.reference?.trim() || null,
        invoice_url: payload.attachment_url?.trim() || null,
        recorded_by: actor.id,
        status: initialStatus,
        notes: payload.description.trim(),
        tenant_id: tenant,
        institute_id: effectiveInstituteId,
        institute_name: payload.institute_name?.trim() || null,
        creation_idempotency_key: idemKey || null,
      };

      let { data, error } = await admin.from('expenses').insert(insertFull).select().single();

      if (error && isMissingColumnError(error)) {
        const insertBase = {
          id,
          voucher_number: voucherNumber,
          vendor_id: cleanVendorId,
          category: payload.category.trim(),
          amount,
          expense_date: expenseDate,
          payment_mode: normalizedMode,
          reference_number: payload.reference?.trim() || null,
          invoice_url: payload.attachment_url?.trim() || null,
          recorded_by: actor.id,
          status: initialStatus,
          notes: payload.description.trim(),
          tenant_id: tenant,
        };
        const retry = await admin.from('expenses').insert(insertBase).select().single();
        data = retry.data;
        error = retry.error;
      }

      if (!error && data) {
        const mapped = mapDbRowToExpense(
          data as DbExpenseRow,
          new Map(),
          new Map([[actor.id, actor.full_name]])
        );
        await recordAuditLog({
          action: 'EXPENSE_CREATED',
          module: 'expenses',
          record_id: mapped.id,
          user_id: actor.id,
          user_name: actor.full_name,
          user_role: actor.role,
          tenant_id: tenant,
          new_value: {
            expense_code: mapped.expense_code,
            category: mapped.category,
            amount: mapped.amount,
            status: mapped.status,
          },
        });
        emitSyncEvent('expenses', 'created', {
          entity_id: mapped.id,
          tenant_id: tenant,
          actor_id: actor.id,
        });
        if (idemKey) {
          await idempotencyService.completeAsync(idemKey, actor.id, tenant, mapped, 'expense_create');
        }
        return mapped;
      }

      lastError = error;
      if (error?.code === '23505') {
        if ((error.message || '').includes('creation_idempotency_key') && idemKey) {
          const existingRes = await admin
            .from('expenses')
            .select('*')
            .eq('creation_idempotency_key', idemKey)
            .eq('tenant_id', tenant)
            .maybeSingle();
          if (existingRes.data) {
            return mapDbRowToExpense(existingRes.data as DbExpenseRow, new Map(), new Map());
          }
        }
        continue; // Retry voucher collision
      }
      break;
    }

    if (idemKey) {
      await idempotencyService.failAsync(idemKey, actor.id, tenant, 'expense_create');
    }
    throw new ExpenseHttpError(
      400,
      `Failed to persist expense to database: ${lastError?.message || 'Unknown database error'}`,
      'DB_EXPENSE_CREATE_FAILED'
    );
  } catch (err) {
    if (idemKey) {
      await idempotencyService.failAsync(idemKey, actor.id, tenant, 'expense_create');
    }
    throw err;
  }
}

async function loadExpenseOrThrow(
  expenseId: string,
  actor: UserProfile
): Promise<{ row: DbExpenseRow; admin?: ReturnType<typeof createAdminClient> }> {
  const tenant = tenantId(actor);
  if (!isLiveSupabaseEnabled()) {
    const exp = (store.expenses || []).find((e: Expense) => e.id === expenseId);
    if (!exp) {
      throw new ExpenseHttpError(404, 'Expense record not found.', 'EXPENSE_NOT_FOUND');
    }
    assertSameTenant(actor, exp as Expense & { tenant_id?: string });
    assertInstituteAccess(actor, (exp as Expense & { institute_id?: string }).institute_id);
    return {
      row: {
        id: exp.id,
        voucher_number: exp.expense_code,
        category: exp.category,
        amount: exp.amount,
        expense_date: exp.expense_date,
        payment_mode: exp.payment_mode,
        reference_number: exp.reference || null,
        recorded_by: exp.paid_by || null,
        approved_by: exp.approved_by || null,
        settled_by: exp.settled_by || null,
        settled_at: exp.settled_at || null,
        bank_account: exp.bank_account || null,
        validated_amount: exp.validated_amount ?? null,
        status: exp.status,
        notes: exp.description,
        institute_id: (exp as Expense & { institute_id?: string }).institute_id || null,
        tenant_id: (exp as Expense & { tenant_id?: string }).tenant_id || 'default',
        created_at: exp.created_at,
        updated_at: exp.updated_at,
      },
    };
  }

  if (!isValidUuid(expenseId)) {
    throw new ExpenseHttpError(400, 'Invalid expense ID format (UUID required).', 'INVALID_EXPENSE_ID');
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('expenses')
    .select('*')
    .eq('id', expenseId)
    .maybeSingle();

  if (error) {
    throw new ExpenseHttpError(500, `Database lookup failed: ${error.message}`, 'DB_EXPENSE_LOOKUP_FAILED');
  }
  if (!data) {
    throw new ExpenseHttpError(404, 'Expense record not found.', 'EXPENSE_NOT_FOUND');
  }

  const row = data as DbExpenseRow;
  if ((row.tenant_id || 'default') !== tenant) {
    throw new ExpenseHttpError(403, 'Access Denied: Record belongs to another tenant.', 'FORBIDDEN_TENANT');
  }
  assertInstituteAccess(actor, row.institute_id);
  return { row, admin };
}

export async function submitDraftExpenseServer(actor: UserProfile, expenseId: string): Promise<Expense> {
  assertCanAccessExpenses(actor);
  const { row, admin } = await loadExpenseOrThrow(expenseId, actor);
  if (row.status !== 'Draft') {
    throw new ExpenseHttpError(
      409,
      `Only Draft expenses can be submitted for approval (current status: ${row.status}).`,
      'INVALID_STATE_TRANSITION'
    );
  }

  if (!isLiveSupabaseEnabled() || !admin) {
    const target = store.expenses.find((e: Expense) => e.id === expenseId)!;
    target.status = 'Pending Approval';
    target.updated_at = new Date().toISOString();
    return target;
  }

  const { data, error } = await admin
    .from('expenses')
    .update({ status: 'Pending Approval' })
    .eq('id', expenseId)
    .eq('tenant_id', tenantId(actor))
    .eq('status', 'Draft')
    .select()
    .single();

  if (error || !data) {
    throw new ExpenseHttpError(
      409,
      error?.message || 'Could not submit draft expense; it may have already been updated.',
      'SUBMIT_FAILED'
    );
  }

  emitSyncEvent('expenses', 'updated', { entity_id: expenseId, tenant_id: tenantId(actor), actor_id: actor.id });
  return mapDbRowToExpense(data as DbExpenseRow, new Map(), new Map());
}

export async function approveExpenseServer(actor: UserProfile, expenseId: string): Promise<Expense> {
  assertCanAccessExpenses(actor);
  const { row, admin } = await loadExpenseOrThrow(expenseId, actor);
  const currentStatus = mapDbStatusToExpenseStatus(row.status);

  if (currentStatus === 'Approved') {
    return mapDbRowToExpense(row, new Map(), new Map());
  }
  if (currentStatus !== 'Pending Approval') {
    throw new ExpenseHttpError(
      409,
      `Cannot approve expense in status "${currentStatus}". Only Pending Approval expenses can be approved.`,
      'INVALID_STATE_TRANSITION'
    );
  }

  const amount = Number(row.amount || 0);
  if (amount > 50000 && actor.role !== 'super_admin') {
    throw new ExpenseHttpError(
      403,
      `Approval Policy Violation: Expenses exceeding ₹50,000 (₹${amount.toLocaleString('en-IN')}) require Super Admin authorization.`,
      'SUPER_ADMIN_THRESHOLD_REQUIRED'
    );
  }

  if (!isLiveSupabaseEnabled() || !admin) {
    const target = store.expenses.find((e: Expense) => e.id === expenseId)!;
    target.status = 'Approved';
    target.approved_by = actor.id;
    target.approved_by_name = actor.full_name;
    target.updated_at = new Date().toISOString();
    return target;
  }

  const now = new Date().toISOString();
  let { data, error } = await admin
    .from('expenses')
    .update({
      status: 'Approved',
      approved_by: actor.id,
      approved_at: now,
    })
    .eq('id', expenseId)
    .eq('tenant_id', tenantId(actor))
    .in('status', ['Pending Approval', 'Pending'])
    .select()
    .single();

  if (error && isMissingColumnError(error)) {
    const fallback = await admin
      .from('expenses')
      .update({ status: 'Approved' })
      .eq('id', expenseId)
      .eq('tenant_id', tenantId(actor))
      .in('status', ['Pending Approval', 'Pending'])
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error || !data) {
    throw new ExpenseHttpError(
      409,
      error?.message || 'Failed to approve expense; state may have changed concurrently.',
      'APPROVE_FAILED'
    );
  }

  await recordAuditLog({
    action: 'EXPENSE_APPROVED',
    module: 'expenses',
    record_id: expenseId,
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    tenant_id: tenantId(actor),
    new_value: { voucher_number: row.voucher_number || expenseId, amount, status: 'Approved' },
  });
  emitSyncEvent('expenses', 'approved', { entity_id: expenseId, tenant_id: tenantId(actor), actor_id: actor.id });
  return mapDbRowToExpense(data as DbExpenseRow, new Map(), new Map([[actor.id, actor.full_name]]));
}

export async function rejectExpenseServer(
  actor: UserProfile,
  expenseId: string,
  reason: string
): Promise<Expense> {
  assertCanAccessExpenses(actor);
  const cleanReason = (reason || '').trim();
  if (!cleanReason) {
    throw new ExpenseHttpError(400, 'Rejection reason is mandatory.', 'MISSING_REJECTION_REASON');
  }

  const { row, admin } = await loadExpenseOrThrow(expenseId, actor);
  const currentStatus = mapDbStatusToExpenseStatus(row.status);
  if (currentStatus !== 'Pending Approval' && currentStatus !== 'Approved') {
    throw new ExpenseHttpError(
      409,
      `Cannot reject expense in status "${currentStatus}".`,
      'INVALID_STATE_TRANSITION'
    );
  }

  if (!isLiveSupabaseEnabled() || !admin) {
    const target = store.expenses.find((e: Expense) => e.id === expenseId)!;
    target.status = 'Rejected';
    target.updated_at = new Date().toISOString();
    (target as Expense & { rejection_reason?: string }).rejection_reason = cleanReason;
    return target;
  }

  const now = new Date().toISOString();
  const updatedNotes = row.notes ? `${row.notes} [Rejected: ${cleanReason}]` : `[Rejected: ${cleanReason}]`;
  let { data, error } = await admin
    .from('expenses')
    .update({
      status: 'Rejected',
      rejected_by: actor.id,
      rejected_at: now,
      rejection_reason: cleanReason,
    })
    .eq('id', expenseId)
    .eq('tenant_id', tenantId(actor))
    .in('status', ['Pending Approval', 'Pending', 'Approved'])
    .select()
    .single();

  if (error && isMissingColumnError(error)) {
    const fallback = await admin
      .from('expenses')
      .update({
        status: 'Rejected',
        notes: updatedNotes,
      })
      .eq('id', expenseId)
      .eq('tenant_id', tenantId(actor))
      .in('status', ['Pending Approval', 'Pending', 'Approved'])
      .select()
      .single();
    data = fallback.data;
    error = fallback.error;
  }

  if (error || !data) {
    throw new ExpenseHttpError(409, error?.message || 'Failed to reject expense.', 'REJECT_FAILED');
  }

  await recordAuditLog({
    action: 'EXPENSE_REJECTED',
    module: 'expenses',
    record_id: expenseId,
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    tenant_id: tenantId(actor),
    new_value: { voucher_number: row.voucher_number || expenseId, reason: cleanReason, status: 'Rejected' },
  });
  emitSyncEvent('expenses', 'rejected', { entity_id: expenseId, tenant_id: tenantId(actor), actor_id: actor.id });
  return mapDbRowToExpense(data as DbExpenseRow, new Map(), new Map());
}

export interface SettleExpensePayload {
  expenseId: string;
  payment_mode: string;
  reference: string;
  bank_account: string;
  bank_account_profile_id?: string | null;
  expense_date?: string;
  idempotency_key?: string | null;
}

export async function settleExpenseServer(
  actor: UserProfile,
  payload: SettleExpensePayload
): Promise<Expense> {
  assertCanAccessExpenses(actor);
  const tenant = tenantId(actor);
  const cleanRef = (payload.reference || '').trim();
  const cleanBank = (payload.bank_account || '').trim();

  if (!cleanRef) {
    throw new ExpenseHttpError(400, 'Bank UTR / payment reference is mandatory for settlement.', 'MISSING_REFERENCE');
  }
  if (!cleanBank) {
    throw new ExpenseHttpError(400, 'Institute bank account is mandatory for settlement.', 'MISSING_BANK_ACCOUNT');
  }

  const normalizedMode = normalizePaymentModeForDb(payload.payment_mode);
  const idemKey = payload.idempotency_key?.trim() || `settle_${payload.expenseId}_${cleanRef}`;

  const lock = await idempotencyService.acquireAsync(
    idemKey,
    actor.id,
    tenant,
    {
      expenseId: payload.expenseId,
      payment_mode: normalizedMode,
      reference: cleanRef,
      bank_account: cleanBank,
    },
    'expense_settle'
  );
  if (lock.isExisting && lock.result) {
    return lock.result as Expense;
  }

  const { row, admin } = await loadExpenseOrThrow(payload.expenseId, actor);
  const currentStatus = mapDbStatusToExpenseStatus(row.status);

  if (currentStatus === 'Settled' || currentStatus === 'Paid') {
    await idempotencyService.failAsync(idemKey, actor.id, tenant, 'expense_settle');
    throw new ExpenseHttpError(
      409,
      'Duplicate settlement prevented: This expense is already Settled.',
      'ALREADY_SETTLED'
    );
  }
  if (currentStatus !== 'Approved') {
    await idempotencyService.failAsync(idemKey, actor.id, tenant, 'expense_settle');
    throw new ExpenseHttpError(
      409,
      `Expense must be in "Approved" status before settlement (current: ${currentStatus}).`,
      'INVALID_SETTLEMENT_STATE'
    );
  }

  if (!isLiveSupabaseEnabled() || !admin) {
    const target = store.expenses.find((e: Expense) => e.id === payload.expenseId)!;
    const now = new Date().toISOString();
    target.status = 'Settled';
    target.payment_mode = normalizedMode as PaymentMethod;
    target.reference = cleanRef;
    target.bank_account = cleanBank;
    target.settled_by = actor.id;
    target.settled_by_name = actor.full_name;
    target.settled_at = now;
    target.validated_amount = target.amount;
    if (payload.expense_date) target.expense_date = payload.expense_date.slice(0, 10);
    target.updated_at = now;
    await idempotencyService.completeAsync(idemKey, actor.id, tenant, target, 'expense_settle');
    return target;
  }

  try {
    const rpcRes = await admin.rpc('settle_expense_atomic', {
      p_expense_id: payload.expenseId,
      p_tenant: tenant,
      p_validator_id: actor.id,
      p_payment_mode: normalizedMode,
      p_reference: cleanRef,
      p_bank_account: cleanBank,
      p_bank_profile_id: payload.bank_account_profile_id || null,
      p_idempotency_key: idemKey,
    });

    if (rpcRes.error) {
      throw new ExpenseHttpError(
        409,
        `Atomic settlement failed: ${rpcRes.error.message}`,
        'SETTLE_RPC_FAILED'
      );
    }

    const { data: updatedRow, error: reloadErr } = await admin
      .from('expenses')
      .select('*')
      .eq('id', payload.expenseId)
      .single();

    if (reloadErr || !updatedRow) {
      throw new ExpenseHttpError(500, 'Settled expense could not be reloaded.', 'SETTLE_RELOAD_FAILED');
    }

    const mapped = mapDbRowToExpense(
      updatedRow as DbExpenseRow,
      new Map(),
      new Map([[actor.id, actor.full_name]])
    );
    emitSyncEvent('expenses', 'settled', { entity_id: payload.expenseId, tenant_id: tenant, actor_id: actor.id });
    await idempotencyService.completeAsync(idemKey, actor.id, tenant, mapped, 'expense_settle');
    return mapped;
  } catch (err) {
    await idempotencyService.failAsync(idemKey, actor.id, tenant, 'expense_settle');
    throw err;
  }
}

export async function createExpenseCategoryServer(actor: UserProfile, name: string): Promise<string> {
  assertCanAccessExpenses(actor);
  const cleanName = (name || '').trim();
  if (!cleanName) {
    throw new ExpenseHttpError(400, 'Category name is required.', 'MISSING_CATEGORY_NAME');
  }

  const tenant = tenantId(actor);
  if (!isLiveSupabaseEnabled()) {
    const existing = store.getExpenseCategories().find((c: string) => c.toLowerCase() === cleanName.toLowerCase());
    if (existing) return existing;
    store.addExpenseCategory(cleanName);
    return cleanName;
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from('expense_categories')
    .insert({ tenant_id: tenant, name: cleanName, created_by: actor.id });

  if (error && error.code !== '23505' && !isMissingTableError(error)) {
    throw new ExpenseHttpError(500, `Failed to create category: ${error.message}`, 'DB_CATEGORY_CREATE_FAILED');
  }

  return cleanName;
}
