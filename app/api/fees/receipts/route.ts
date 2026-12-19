import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { resolveCounsellorTeamMembers } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['student', 'counsellor', 'counsellor_lead', 'accountant', 'admin', 'super_admin'].includes(actor.role)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Receipt access denied.' }, { status: 403 });
    }
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const actorTenant = tenantId(actor) || 'default';

      const [rcptRes, stuRes] = await Promise.all([
        db
          .from('receipts')
          .select('*')
          .eq('tenant_id', actorTenant)
          .order('receipt_date', { ascending: false })
          .order('created_at', { ascending: false }),
        db
          .from('students')
          .select('id, user_id, full_name, student_code, admission_number, admission_id, email, phone, institute_id, institute_name')
          .eq('tenant_id', actorTenant),
      ]);

      if (rcptRes.error) {
        throw new Error(`Failed to load receipts: ${rcptRes.error.message}`);
      }

      const students = (stuRes.data || []) as any[];
      const stuById = new Map(students.map((s) => [s.id, s]));

      let allowedStudentIds: Set<string> | null = null;
      if (actor.role === 'student') {
        allowedStudentIds = new Set(
          students
            .filter(
              (s) =>
                s.user_id === actor.id ||
                s.id === actor.id ||
                (actor.email && s.email?.toLowerCase() === actor.email.toLowerCase())
            )
            .map((s) => s.id)
        );
      } else if (actor.role === 'counsellor' || actor.role === 'counsellor_lead') {
        const ownerIds = new Set<string>([actor.id, ...(teamMembers || [])]);
        const { data: admRows } = await db
          .from('admissions')
          .select('id')
          .eq('tenant_id', actorTenant)
          .in('counsellor_id', Array.from(ownerIds));
        const admIdSet = new Set((admRows || []).map((a: any) => a.id));
        allowedStudentIds = new Set(
          students.filter((s) => s.admission_id && admIdSet.has(s.admission_id)).map((s) => s.id)
        );
      }

      const mappedReceipts = (rcptRes.data || [])
        .filter((r: any) => !allowedStudentIds || allowedStudentIds.has(r.student_id))
        .map((r: any) => {
          const stu = stuById.get(r.student_id);
          const amt = Number(r.amount ?? r.payment_amount ?? 0);
          return {
            ...r,
            payment_amount: amt,
            original_amount: amt,
            reversed_amount: Number(r.reversed_amount ?? 0),
            status: r.status || 'Active',
            payment_date: r.payment_date || r.receipt_date || (r.created_at ? String(r.created_at).slice(0, 10) : ''),
            student_name: r.student_name || stu?.full_name || 'Student',
            student_code: r.student_code || stu?.student_code || '',
            admission_number: r.admission_number || stu?.admission_number || '',
            student_email: stu?.email || undefined,
            student_phone: stu?.phone || undefined,
            institute_id: r.institute_id || stu?.institute_id || null,
            institute_name: r.institute_name || stu?.institute_name || null,
          };
        });

      const scopedStudents = allowedStudentIds
        ? students.filter((s) => allowedStudentIds!.has(s.id))
        : students;

      return NextResponse.json(
        {
          success: true,
          snapshot: {
            students: scopedStudents,
            receipts: mappedReceipts,
          },
          receipts: mappedReceipts,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const snapshot = await paymentTransaction(actor, () => {
      const visible = visibleWorkflowSnapshot(actor, teamMembers);
      return {
        students: visible.students,
        receipts: visible.receipts,
      };
    }, true, true);
    return NextResponse.json({ success: true, snapshot }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : 'Receipt access denied.';
    return NextResponse.json({ success: false, error: msg }, { status: msg.startsWith('Unauthorized') ? 401 : 403 });
  }
}
