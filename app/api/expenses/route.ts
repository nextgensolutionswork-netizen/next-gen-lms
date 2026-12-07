import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { IdempotencyConflictError } from '@/lib/services/idempotency-service';
import {
  approveExpenseServer,
  createExpenseCategoryServer,
  createExpenseServer,
  ExpenseHttpError,
  listExpensesServer,
  rejectExpenseServer,
  settleExpenseServer,
  submitDraftExpenseServer,
} from '@/lib/services/expenses-server-service';

const createSchema = z.object({
  action: z.literal('create').optional().default('create'),
  expense_date: z.string().min(4),
  category: z.string().min(1),
  vendor_id: z.string().nullable().optional(),
  description: z.string().min(1),
  amount: z.coerce.number().positive(),
  payment_mode: z.string().min(1),
  reference: z.string().nullable().optional(),
  attachment_url: z.string().nullable().optional(),
  status: z.enum(['Draft', 'Pending Approval']).optional().default('Pending Approval'),
  institute_id: z.string().nullable().optional(),
  institute_name: z.string().nullable().optional(),
  idempotency_key: z.string().nullable().optional(),
});

const submitSchema = z.object({
  action: z.literal('submit'),
  expenseId: z.string().min(1),
});

const approveSchema = z.object({
  action: z.literal('approve'),
  expenseId: z.string().min(1),
});

const rejectSchema = z.object({
  action: z.literal('reject'),
  expenseId: z.string().min(1),
  reason: z.string().min(1, 'Rejection reason is mandatory.'),
});

const settleSchema = z.object({
  action: z.literal('settle'),
  expenseId: z.string().min(1),
  payment_mode: z.string().min(1),
  reference: z.string().min(1, 'Bank UTR / payment reference is mandatory.'),
  bank_account: z.string().min(1, 'Institute bank account is mandatory.'),
  bank_account_profile_id: z.string().nullable().optional(),
  expense_date: z.string().optional(),
  idempotency_key: z.string().nullable().optional(),
});

const createCategorySchema = z.object({
  action: z.literal('create_category'),
  name: z.string().min(1),
});

function handleError(err: unknown) {
  if (err instanceof ExpenseHttpError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.statusCode }
    );
  }
  if (err instanceof IdempotencyConflictError) {
    return NextResponse.json(
      { error: err.message, code: 'IDEMPOTENCY_CONFLICT' },
      { status: 409 }
    );
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  if (message.startsWith('Unauthorized:') || message.toLowerCase().includes('unauthorized')) {
    return NextResponse.json(
      { error: message, code: 'UNAUTHORIZED' },
      { status: 401 }
    );
  }
  if (message.startsWith('Access denied') || message.startsWith('Access Denied')) {
    return NextResponse.json(
      { error: message, code: 'FORBIDDEN' },
      { status: 403 }
    );
  }
  return NextResponse.json(
    { error: message, code: 'INTERNAL_SERVER_ERROR' },
    { status: 500 }
  );
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const { searchParams } = new URL(request.url);
    const result = await listExpensesServer(actor, {
      search: searchParams.get('search') || undefined,
      category: searchParams.get('category') || undefined,
      status: searchParams.get('status') || undefined,
      instituteId: searchParams.get('instituteId') || undefined,
      dateFrom: searchParams.get('dateFrom') || undefined,
      dateTo: searchParams.get('dateTo') || undefined,
      page: Number(searchParams.get('page') || 1),
      pageSize: Number(searchParams.get('pageSize') || 10),
    });

    return NextResponse.json(result, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const rawBody = await request.json();
    const action = typeof rawBody?.action === 'string' ? rawBody.action : 'create';

    if (action === 'create') {
      const parsed = createSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid expense payload', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const expense = await createExpenseServer(actor, parsed.data);
      return NextResponse.json({ expense }, { status: 201 });
    }

    if (action === 'submit') {
      const parsed = submitSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid submit payload', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const expense = await submitDraftExpenseServer(actor, parsed.data.expenseId);
      return NextResponse.json({ expense }, { status: 200 });
    }

    if (action === 'approve') {
      const parsed = approveSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid approve payload', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const expense = await approveExpenseServer(actor, parsed.data.expenseId);
      return NextResponse.json({ expense }, { status: 200 });
    }

    if (action === 'reject') {
      const parsed = rejectSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid reject payload', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const expense = await rejectExpenseServer(actor, parsed.data.expenseId, parsed.data.reason);
      return NextResponse.json({ expense }, { status: 200 });
    }

    if (action === 'settle') {
      const parsed = settleSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid settlement payload', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const expense = await settleExpenseServer(actor, parsed.data);
      return NextResponse.json({ expense }, { status: 200 });
    }

    if (action === 'create_category') {
      const parsed = createCategorySchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid category name', code: 'VALIDATION_ERROR' },
          { status: 400 }
        );
      }
      const name = await createExpenseCategoryServer(actor, parsed.data.name);
      return NextResponse.json({ name }, { status: 201 });
    }

    return NextResponse.json(
      { error: `Unsupported expense action: ${action}`, code: 'UNSUPPORTED_ACTION' },
      { status: 400 }
    );
  } catch (err) {
    return handleError(err);
  }
}
