import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { queryFeeApprovalPayments } from '@/lib/services/fee-approvals-query-service';
import { listExpensesServer } from '@/lib/services/expenses-server-service';
import { getInstitutes } from '@/lib/services/institute-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import type { PaymentDatePreset } from '@/lib/utils/kolkata-date';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['accountant', 'admin', 'super_admin'] as const;

function mapPeriodToPreset(period: string): PaymentDatePreset {
  if (period === 'today') return 'today';
  if (period === 'week') return 'this_week';
  if (period === 'month') return 'this_month';
  if (period === 'last_month') return 'last_month';
  return 'all';
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor) || 'default';
    const { searchParams } = req.nextUrl;

    const period = searchParams.get('period') || 'month';
    const institute = searchParams.get('institute_id') || 'All';
    const paymentModeFilter = searchParams.get('payment_mode') || 'All';
    const datePreset = mapPeriodToPreset(period);

    const [approvalsRes, expensesRes, duesTotal] = await Promise.all([
      queryFeeApprovalPayments(actor, {
        status: 'All',
        datePreset,
        institute: institute === 'All' ? '' : institute,
        limit: 200,
        offset: 0,
      }),
      listExpensesServer(actor).catch(() => ({ expenses: [] })),
      (async () => {
        if (isLiveSupabaseEnabled()) {
          const db = createAdminClient();
          const [faRes, stuRes] = await Promise.all([
            db
              .from('student_fee_accounts')
              .select('outstanding_balance, student_id')
              .eq('tenant_id', actorTenant),
            institute !== 'All'
              ? db
                  .from('students')
                  .select('id, institute_id, institute_name')
                  .eq('tenant_id', actorTenant)
              : Promise.resolve({ data: null, error: null }),
          ]);
          if (faRes.error) {
            console.warn('[accountant dashboard] student_fee_accounts query error:', faRes.error.message);
            return 0;
          }
          let allowedStudentIds: Set<string> | null = null;
          if (institute !== 'All' && Array.isArray(stuRes.data)) {
            const target = institute.trim().toLowerCase();
            allowedStudentIds = new Set(
              stuRes.data
                .filter(
                  (s: any) =>
                    String(s.institute_id || '').trim().toLowerCase() === target ||
                    String(s.institute_name || '').trim().toLowerCase() === target
                )
                .map((s: any) => s.id)
            );
          }
          return (faRes.data || []).reduce((sum: number, row: any) => {
            if (allowedStudentIds && !allowedStudentIds.has(row.student_id)) return sum;
            return sum + Math.max(0, Number(row.outstanding_balance ?? 0));
          }, 0);
        }
        return (store.feeAccounts || [])
          .filter((f) => ((f as any).tenant_id || 'default') === actorTenant)
          .reduce((sum, f) => sum + Math.max(0, Number(f.outstanding_amount || 0)), 0);
      })().catch(() => 0),
    ]);

    const allItems = (approvalsRes.items || []).filter((item) => {
      if (paymentModeFilter !== 'All' && item.payment_mode !== paymentModeFilter) {
        return false;
      }
      return true;
    });

    const pendingItems = allItems.filter((i) => i.norm_status === 'Pending Verification');
    const verifiedItems = allItems.filter((i) => i.norm_status === 'Verified');
    const rejectedItems = allItems.filter((i) => i.norm_status === 'Rejected');

    const sumAmt = (arr: typeof allItems) =>
      arr.reduce((sum, i) => sum + Math.max(0, Number(i.amount_paid || 0)), 0);

    const verifiedAmount = sumAmt(verifiedItems);
    const pendingApprovalsAmount = sumAmt(pendingItems);
    const rejectedAmount = sumAmt(rejectedItems);

    // Expenses filtering
    const expensesList: any[] = Array.isArray((expensesRes as any)?.expenses)
      ? (expensesRes as any).expenses
      : Array.isArray(expensesRes)
      ? (expensesRes as any)
      : [];
    const filteredExpenses = expensesList.filter((e) => {
      if (institute !== 'All' && (e.institute_id || '') !== institute) return false;
      return true;
    });

    const pendingExpenses = filteredExpenses.filter(
      (e) => e.status === 'Pending Approval' || e.status === 'Submitted'
    );
    const approvedExpenses = filteredExpenses.filter(
      (e) => e.status === 'Approved' || e.status === 'Paid' || e.status === 'Settled'
    );

    const expensesPendingAmount = pendingExpenses.reduce(
      (sum, e) => sum + Math.max(0, Number(e.amount || 0)),
      0
    );
    const expensesApprovedAmount = approvedExpenses.reduce(
      (sum, e) => sum + Math.max(0, Number(e.amount || 0)),
      0
    );
    const netCashFlow = verifiedAmount - expensesApprovedAmount;

    // Payment mode distribution (across Verified + Pending items)
    const modeMap = new Map<string, { count: number; amount: number }>();
    for (const item of [...verifiedItems, ...pendingItems]) {
      const mode = item.payment_mode || 'Other';
      const cur = modeMap.get(mode) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += Math.max(0, Number(item.amount_paid || 0));
      modeMap.set(mode, cur);
    }
    const modeTotalAmount = Array.from(modeMap.values()).reduce((s, v) => s + v.amount, 0);
    const paymentModeDistribution = Array.from(modeMap.entries())
      .map(([mode, v]) => ({
        mode,
        count: v.count,
        amount: v.amount,
        percentage: modeTotalAmount > 0 ? Math.round((v.amount / modeTotalAmount) * 100) : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

    // Receiving bank account breakdown (Verified collections)
    const bankMap = new Map<string, { count: number; amount: number }>();
    for (const item of verifiedItems) {
      const bankLabel =
        item.effective_account_holder ||
        item.our_bank_account_name ||
        item.our_bank_name ||
        (item.payment_mode === 'Cash' ? 'Institute Cash Counter' : 'Unassigned Account');
      const cur = bankMap.get(bankLabel) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += Math.max(0, Number(item.amount_paid || 0));
      bankMap.set(bankLabel, cur);
    }
    const bankAccountBreakdown = Array.from(bankMap.entries())
      .map(([account, v]) => ({ account, count: v.count, amount: v.amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 7);

    const pendingApprovalQueue = pendingItems.slice(0, 8).map((p) => ({
      id: p.id,
      student_name: p.student_name,
      fee_category: p.fee_category || 'Course Fee',
      amount_paid: Number(p.amount_paid || 0),
      payment_mode: p.payment_mode,
      payment_date: p.payment_date,
      transaction_reference: p.transaction_reference || '',
      account_holder: p.effective_account_holder || p.our_bank_account_name || '',
      is_external: p.id.startsWith('ext-pay-'),
    }));

    const recentExpenses = filteredExpenses.slice(0, 6).map((e) => ({
      id: e.id,
      category: e.category || 'General',
      description: e.description || '',
      amount: Number(e.amount || 0),
      status: e.status,
      expense_date: e.expense_date,
    }));

    const institutes = getInstitutes({ activeOnly: true }).map((i) => ({
      id: i.id,
      name: i.name,
    }));

    return NextResponse.json({
      success: true,
      filters: { institutes },
      kpis: {
        pendingApprovalsCount: pendingItems.length,
        pendingApprovalsAmount,
        verifiedCount: verifiedItems.length,
        verifiedAmount,
        rejectedCount: rejectedItems.length,
        rejectedAmount,
        totalPendingDues: duesTotal,
        expensesPendingCount: pendingExpenses.length,
        expensesPendingAmount,
        expensesApprovedAmount,
        netCashFlow,
      },
      paymentModeDistribution,
      bankAccountBreakdown,
      pendingApprovalQueue,
      recentExpenses,
    });
  } catch (err: any) {
    console.error('[API /dashboard/accountant] GET error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load accountant dashboard.' },
      { status: 500 }
    );
  }
}
