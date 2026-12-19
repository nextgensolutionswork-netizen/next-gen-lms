import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { listExpensesServer } from '@/lib/services/expenses-server-service';
import { store } from '@/lib/services/data-store';
import {
  computeFinancialReport,
  type FinancialReportPaymentRow,
  type FinancialReportFeeAccountRow,
} from '@/lib/services/financial-reports-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['accountant', 'admin', 'super_admin'] as const;

async function fetchAllTenantRows(
  buildQuery: (from: number, to: number) => any,
  batchSize = 1000
): Promise<any[]> {
  const results: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await buildQuery(offset, offset + batchSize - 1);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data) || data.length === 0) break;
    results.push(...data);
    if (data.length < batchSize) break;
    offset += batchSize;
  }
  return results;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor) || 'default';
    const sp = request.nextUrl.searchParams;

    const startDate = sp.get('start_date') || undefined;
    const endDate = sp.get('end_date') || undefined;
    const institute = sp.get('institute_id') || 'All';
    const paymentMode = sp.get('payment_mode') || 'All';
    const status = sp.get('status') || 'All';
    const page = Number(sp.get('page') || 1);
    const pageSize = Number(sp.get('page_size') || 25);
    const exportAll = sp.get('export') === 'true';

    let payments: FinancialReportPaymentRow[] = [];
    let feeAccounts: FinancialReportFeeAccountRow[] = [];
    let expenses: any[] = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [payRows, stuRows, courseRows, faRows, expRes] = await Promise.all([
        fetchAllTenantRows((from, to) =>
          db
            .from('payments')
            .select(
              'id,student_id,amount,payment_date,payment_mode,status,verification_status,receipt_number,transaction_reference,our_bank_name,our_bank_account_name,payment_category,created_at'
            )
            .eq('tenant_id', actorTenant)
            .order('payment_date', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to)
        ),
        fetchAllTenantRows((from, to) =>
          db
            .from('students')
            .select('id,full_name,admission_number,course_id,institute_id,institute_name')
            .eq('tenant_id', actorTenant)
            .range(from, to)
        ),
        db.from('courses').select('id,course_name'),
        fetchAllTenantRows((from, to) =>
          db
            .from('student_fee_accounts')
            .select('id,student_id,net_payable,collected_amount,outstanding_balance')
            .eq('tenant_id', actorTenant)
            .range(from, to)
        ),
        listExpensesServer(actor).catch(() => ({ expenses: [] })),
      ]);

      const stuById = new Map(stuRows.map((s: any) => [s.id, s]));
      const courseById = new Map(
        ((courseRows.data || []) as any[]).map((c) => [c.id, c.course_name])
      );

      payments = payRows.map((p: any) => {
        const stu = stuById.get(p.student_id);
        return {
          id: p.id,
          student_id: p.student_id,
          student_name: stu?.full_name || 'Student',
          admission_number: stu?.admission_number || '',
          course_name: stu?.course_id ? courseById.get(stu.course_id) || 'Course' : 'Course',
          amount: Number(p.amount ?? 0),
          payment_date: String(p.payment_date || p.created_at || '').slice(0, 10),
          payment_mode: p.payment_mode || 'Other',
          status: p.status || 'Pending Approval',
          verification_status: p.verification_status || 'Pending Verification',
          receipt_number: p.receipt_number || null,
          transaction_reference: p.transaction_reference || null,
          our_bank_name: p.our_bank_name || null,
          our_bank_account_name: p.our_bank_account_name || null,
          institute_id: stu?.institute_id || null,
          institute_name: stu?.institute_name || null,
          payment_category: p.payment_category || 'COURSE_FEE',
        };
      });

      feeAccounts = faRows.map((fa: any) => {
        const stu = stuById.get(fa.student_id);
        return {
          id: fa.id,
          student_id: fa.student_id,
          net_payable: Number(fa.net_payable ?? 0),
          collected_amount: Number(fa.collected_amount ?? 0),
          outstanding_balance: Number(fa.outstanding_balance ?? 0),
          institute_id: stu?.institute_id || null,
          institute_name: stu?.institute_name || null,
        };
      });

      expenses = Array.isArray((expRes as any)?.expenses)
        ? (expRes as any).expenses
        : Array.isArray(expRes)
        ? (expRes as any)
        : [];
    } else {
      const stuById = new Map((store.students || []).map((s) => [s.id, s]));
      payments = (store.payments || []).map((p: any) => {
        const stu = stuById.get(p.student_id);
        return {
          id: p.id,
          student_id: p.student_id,
          student_name: stu?.full_name || p.student_name || 'Student',
          admission_number: stu?.admission_number || '',
          course_name: stu?.course_name || 'Course',
          amount: Number(p.amount ?? 0),
          payment_date: String(p.payment_date || p.created_at || '').slice(0, 10),
          payment_mode: p.payment_mode || 'Other',
          status: p.status || 'Pending Approval',
          verification_status: p.verification_status || 'Pending Verification',
          receipt_number: p.receipt_number || null,
          transaction_reference: p.transaction_reference || null,
          our_bank_name: p.our_bank_name || null,
          our_bank_account_name: p.our_bank_account_name || null,
          institute_id: stu?.institute_id || null,
          institute_name: stu?.institute_name || null,
        };
      });
      feeAccounts = (store.feeAccounts || []).map((fa: any) => {
        const stu = stuById.get(fa.student_id);
        return {
          id: fa.id,
          student_id: fa.student_id,
          net_payable: Number(fa.net_payable ?? 0),
          collected_amount: Number(fa.paid_amount ?? 0),
          outstanding_balance: Number(fa.outstanding_amount ?? 0),
          institute_id: stu?.institute_id || null,
          institute_name: stu?.institute_name || null,
        };
      });
      expenses = store.expenses || [];
    }

    const report = computeFinancialReport(payments, expenses, feeAccounts, {
      startDate,
      endDate,
      institute,
      paymentMode,
      status,
      page,
      pageSize,
      exportAll,
    });

    return NextResponse.json(
      { success: true, report },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    const msg = err?.message || 'Failed to compute financial report.';
    return NextResponse.json(
      { success: false, error: msg },
      { status: msg.startsWith('Unauthorized') ? 401 : /Forbidden/i.test(msg) ? 403 : 500 }
    );
  }
}
