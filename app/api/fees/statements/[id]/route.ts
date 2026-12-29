import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { store } from '@/lib/services/data-store';
import { buildStudentFeeStatement } from '@/lib/services/student-fee-statement';
import { generateStudentFeeStatementPdf } from '@/lib/services/student-fee-statement-pdf';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  FEE_ACCOUNT_COLUMNS,
  INSTALLMENT_COLUMNS,
  STUDENT_DETAIL_COLUMNS,
} from '@/lib/db/projections';
import type { Student } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function matchesStudentIdentifier(student: Student, identifier: string): boolean {
  const normalized = identifier.trim().toLowerCase();
  return (
    student.id === identifier ||
    student.admission_id === identifier ||
    (student.admission_number || '').trim().toLowerCase() === normalized ||
    (student.student_code || '').trim().toLowerCase() === normalized
  );
}

async function loadStatementFromSupabase(
  id: string,
  actor: Awaited<ReturnType<typeof authenticatePaymentRequest>>
) {
  const admin = createAdminClient();
  const safeId = id.replace(/[,()]/g, '').trim();
  if (!safeId) return null;

  let studentQuery = admin.from('students').select(STUDENT_DETAIL_COLUMNS);
  if (UUID_REGEX.test(safeId)) {
    studentQuery = studentQuery.or(`id.eq.${safeId},admission_id.eq.${safeId}`);
  } else {
    studentQuery = studentQuery.or(`admission_number.eq.${safeId},student_code.eq.${safeId}`);
  }

  const { data: studentRow, error: studentErr } = await studentQuery.limit(1).maybeSingle();
  if (studentErr || !studentRow) return null;

  const student = studentRow as Student;
  const studentId = student.id;
  const actorTenant = tenantId(actor);
  if (actor.role === 'student' && student.user_id !== actor.id) return null;
  if (
    actor.role !== 'super_admin' &&
    student.tenant_id &&
    student.tenant_id !== actorTenant
  ) {
    return null;
  }

  const [accountsRes, paymentsRes, receiptsRes, installmentsRes] = await Promise.all([
    admin.from('student_fee_accounts').select(FEE_ACCOUNT_COLUMNS).eq('student_id', studentId),
    admin.from('payments').select('*').eq('student_id', studentId),
    admin.from('receipts').select('*').eq('student_id', studentId),
    admin.from('installments').select(INSTALLMENT_COLUMNS).eq('student_id', studentId),
  ]);

  const accounts = (accountsRes.data || []) as any[];
  const payments = (paymentsRes.data || []) as any[];
  const receipts = (receiptsRes.data || []) as any[];
  const directInstallments = (installmentsRes.data || []) as any[];

  let accountInstallments: any[] = [];
  const accountIds = accounts.map((a) => a.id).filter(Boolean);
  if (accountIds.length > 0) {
    const { data: extraInst } = await admin
      .from('installments')
      .select(INSTALLMENT_COLUMNS)
      .in('fee_account_id', accountIds);
    accountInstallments = (extraInst || []) as any[];
  }

  const instMap = new Map<string, any>();
  for (const inst of [...directInstallments, ...accountInstallments]) {
    if (inst?.id) instMap.set(inst.id, inst);
  }

  return buildStudentFeeStatement({
    student,
    accounts,
    fees: (store.studentFees || []).filter((f) => f.student_id === studentId),
    payments,
    studentPayments: (store.studentPayments || []).filter((p) => p.student_id === studentId),
    receipts,
    ledger: (store.studentFinancialLedgers || []).filter((l) => l.student_id === studentId),
    refunds: (store.studentRefunds || []).filter((r) => r.student_id === studentId),
    installments: Array.from(instMap.values()),
  });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authenticatePaymentRequest(request); }
  catch { return NextResponse.json({ error: 'Authentication required.' }, { status: 401 }); }
  if (!['student', 'counsellor', 'accountant', 'admin', 'super_admin'].includes(actor.role)) {
    return NextResponse.json({ error: 'Statement access denied.' }, { status: 403 });
  }
  const { id } = await params;
  const decodedId = decodeURIComponent(id);
  try {
    let statement = await paymentTransaction(actor, () => {
      const student = store.students.find(
        (s) =>
          matchesStudentIdentifier(s, decodedId) &&
          (actor.role === 'super_admin' || tenantId(s) === tenantId(actor))
      );
      if (!student || (actor.role === 'student' && student.user_id !== actor.id)) return null;
      const studentId = student.id;
      const belongs = (row: { tenant_id?: string; student_id?: string }) =>
        row.student_id === studentId && (actor.role === 'super_admin' || tenantId(row) === tenantId(actor));
      const accounts = store.feeAccounts.filter(belongs);
      return buildStudentFeeStatement({ student, accounts,
        fees: store.studentFees.filter(belongs), payments: store.payments.filter(belongs),
        studentPayments: store.studentPayments.filter(belongs), receipts: store.receipts.filter(belongs),
        ledger: store.studentFinancialLedgers.filter(belongs),
        refunds: store.studentRefunds.filter(r => r.student_id === studentId),
        installments: store.installments.filter(
          (i) => (actor.role === 'super_admin' || tenantId(i) === tenantId(actor)) && (i.student_id === studentId || accounts.some(a => a.id === i.fee_account_id))
        ),
      });
    }, true, true);

    if (!statement && isLiveSupabaseEnabled()) {
      statement = await loadStatementFromSupabase(decodedId, actor);
    }

    if (!statement) return NextResponse.json({ error: 'Student not found or access denied.' }, { status: 404 });
    if (request.nextUrl.searchParams.get('format') === 'pdf') {
      const pdf = await generateStudentFeeStatementPdf(statement);
      return new NextResponse(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="student-fee-statement.pdf"', 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({ statement }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'The committed financial records could not be loaded. Please retry.' }, { status: 503 });
  }
}
