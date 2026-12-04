import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import {
  getExpenses,
  createExpense,
  approveExpense,
  rejectExpense,
  markExpenseAsPaid,
  validateAndSettleExpense,
  submitExpenseForApproval,
  getExpenseCategories,
  createExpenseCategory,
} from '@/lib/services/finance-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CreateExpenseSchema = z.object({
  action: z.enum(['create_expense', 'create_category']).default('create_expense'),
  category_name: z.string().trim().min(1).max(100).optional(),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  vendor_id: z.string().trim().optional(),
  description: z.string().trim().min(1).max(500).optional(),
  amount: z.number().finite().positive().optional(),
  payment_mode: z.string().trim().optional(),
  reference: z.string().trim().max(200).optional(),
  attachment_url: z.string().trim().max(2048).optional(),
  status: z.enum(['Draft', 'Pending Approval']).default('Pending Approval'),
  institute_id: z.string().trim().nullable().optional(),
});

const PatchExpenseSchema = z.object({
  id: z.string().trim().min(1),
  action: z.enum(['approve', 'reject', 'pay', 'settle', 'submit']),
  reason: z.string().trim().max(500).optional(),
  payment_mode: z.string().trim().optional(),
  reference: z.string().trim().max(200).optional(),
  expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bank_account: z.string().trim().max(300).optional(),
  bank_account_profile_id: z.string().trim().max(100).optional(),
  idempotency_key: z.string().trim().max(200).optional(),
});

export async function GET(req: NextRequest) {
  try {
    store.hydrateFromDisk();
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'accountant'],
      requiredPermission: 'expenses:read',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor);
    const allExpenses = await getExpenses();
    const expenses = allExpenses.filter((e: any) => {
      if (actor.role !== 'super_admin' && e.tenant_id && tenantId(e) !== actorTenant) {
        return false;
      }
      if (e.institute_id && !canAccessInstituteRecord(actor, { tenant_id: tenantId(e), institute_id: e.institute_id })) {
        return false;
      }
      return true;
    });
    const categories = await getExpenseCategories();
    return NextResponse.json({ success: true, expenses, categories });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load expenses' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    store.hydrateFromDisk();
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'accountant'],
      requiredPermission: 'expenses:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const parsed = CreateExpenseSchema.parse(await req.json());

    if (parsed.action === 'create_category') {
      if (!parsed.category_name) {
        return NextResponse.json({ success: false, error: 'Category name is required.' }, { status: 400 });
      }
      const category = await createExpenseCategory(parsed.category_name, actor.id);
      return NextResponse.json({ success: true, category }, { status: 201 });
    }

    if (!parsed.description || !parsed.amount || !parsed.expense_date || !parsed.category) {
      return NextResponse.json(
        { success: false, error: 'Expense date, category, description, and positive amount are required.' },
        { status: 400 }
      );
    }

    const expense = await createExpense(
      {
        tenant_id: tenantId(actor),
        institute_id: parsed.institute_id ?? actor.institute_id ?? undefined,
        expense_date: parsed.expense_date,
        category: parsed.category as any,
        vendor_id: parsed.vendor_id || undefined,
        description: parsed.description,
        amount: parsed.amount,
        payment_mode: (parsed.payment_mode as any) || 'Bank Transfer',
        reference: parsed.reference || undefined,
        attachment_url: parsed.attachment_url || undefined,
        paid_by: actor.id,
        status: parsed.status,
      } as any,
      actor.id
    );

    return NextResponse.json({ success: true, expense }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to create expense' }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    store.hydrateFromDisk();
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'accountant'],
      requiredPermission: 'expenses:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const body = PatchExpenseSchema.parse(await req.json());

    const target = store.expenses.find((e) => e.id === body.id);
    if (target && actor.role !== 'super_admin' && (target as any).tenant_id && tenantId(target) !== tenantId(actor)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant expense access denied.' }, { status: 403 });
    }

    let expense;
    if (body.action === 'approve') {
      if (!['super_admin', 'admin'].includes(actor.role) && !actor.permissions?.includes('expenses:approve')) {
        return NextResponse.json({ success: false, error: 'Forbidden: Approval permission required.' }, { status: 403 });
      }
      expense = await approveExpense(body.id, actor.id);
    } else if (body.action === 'reject') {
      if (!['super_admin', 'admin'].includes(actor.role) && !actor.permissions?.includes('expenses:approve')) {
        return NextResponse.json({ success: false, error: 'Forbidden: Rejection permission required.' }, { status: 403 });
      }
      if (!body.reason?.trim()) {
        return NextResponse.json({ success: false, error: 'Rejection reason is required.' }, { status: 400 });
      }
      expense = await rejectExpense(body.id, actor.id, body.reason.trim());
    } else if (body.action === 'submit') {
      expense = await submitExpenseForApproval(body.id, actor.id);
    } else if (body.action === 'pay') {
      expense = await markExpenseAsPaid(body.id, actor.id, {
        payment_mode: (body.payment_mode as any) || 'Bank Transfer',
        reference: body.reference || '',
        expense_date: body.expense_date,
      });
    } else {
      expense = await validateAndSettleExpense(body.id, actor.id, {
        payment_mode: (body.payment_mode as any) || 'Bank Transfer',
        reference: body.reference || '',
        expense_date: body.expense_date,
        bank_account: body.bank_account,
        bank_account_profile_id: body.bank_account_profile_id,
        idempotency_key: body.idempotency_key,
      });
    }

    return NextResponse.json({ success: true, expense });
  } catch (err: any) {
    const msg = err?.message || 'Expense mutation failed';
    const status = /Conflict/i.test(msg)
      ? 409
      : /Access Denied|Forbidden|Approval Policy Violation/i.test(msg)
        ? 403
        : /not found/i.test(msg)
          ? 404
          : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
