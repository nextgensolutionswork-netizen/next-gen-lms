import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { getAllPaymentDues } from '@/lib/services/upcoming-dues-service';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { matchesEnterpriseSearch } from '@/lib/utils/search-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);

    // Enforce role authorization server-side
    const authorizedRoles = ['super_admin', 'admin', 'accountant', 'counsellor'];
    if (!authorizedRoles.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You do not possess authorization to view student payment due dates.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const scopeParam = searchParams.get('scope');
    const scope = scopeParam === 'next3days' ? 'next3days' : 'all';
    const search = searchParams.get('search') || undefined;
    const statusParam = searchParams.get('status');
    const statusFilter = (statusParam as any) || 'all';
    const courseId = searchParams.get('course_id') || undefined;
    const startDate = searchParams.get('start_date') || undefined;
    const endDate = searchParams.get('end_date') || undefined;
    const page = parseInt(searchParams.get('page') || '1', 10);
    const pageSize = parseInt(searchParams.get('page_size') || '10', 10);

    const rawBaseDate =
      searchParams.get('base_date') ||
      searchParams.get('as_of') ||
      request.headers.get('x-reference-date') ||
      request.headers.get('x-base-date') ||
      undefined;

    let baseDate: Date | undefined = undefined;
    if (rawBaseDate) {
      const parsed = new Date(rawBaseDate);
      if (!isNaN(parsed.getTime())) {
        baseDate = parsed;
      }
    }

    const effectiveStatusFilter = statusFilter === 'rejected' ? 'all' : statusFilter;

    const result = await paymentTransaction(
      actor,
      async () =>
        getAllPaymentDues(actor, {
          scope,
          search,
          statusFilter: effectiveStatusFilter,
          courseId,
          startDate,
          endDate,
          page,
          pageSize,
          baseDate,
        }),
      true
    );

    const actorTenant = tenantId(actor) || 'default';
    let rejectedPayments: Array<{
      payment_id: string;
      student_id: string;
      student_name: string;
      admission_number: string;
      course_name: string;
      amount: number;
      payment_date: string;
      rejected_at: string;
      rejection_reason: string;
      counsellor_name: string;
    }> = [];

    if (isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const { data: payRows } = await db
          .from('payments')
          .select('id, student_id, amount, payment_date, status, verification_status, verification_notes, rejection_reason, rejected_at, created_at, updated_at, tenant_id')
          .eq('tenant_id', actorTenant)
          .order('created_at', { ascending: false });

        const rows = Array.isArray(payRows) ? payRows : [];
        const latestApprovedByStu = new Map<string, number>();
        for (const p of rows) {
          const st = String(p.status || '').toLowerCase();
          const vs = String(p.verification_status || '').toLowerCase();
          if (st === 'approved' || st === 'verified' || st === 'success' || vs === 'verified') {
            const ts = new Date(p.updated_at || p.created_at || p.payment_date || 0).getTime();
            const sid = String(p.student_id || '');
            if (sid && ts > (latestApprovedByStu.get(sid) || 0)) {
              latestApprovedByStu.set(sid, ts);
            }
          }
        }

        const activeRejected = rows.filter((p) => {
          const st = String(p.status || '').toLowerCase();
          const vs = String(p.verification_status || '').toLowerCase();
          if (st !== 'rejected' && vs !== 'rejected') return false;
          const rejTs = new Date(p.rejected_at || p.updated_at || p.created_at || p.payment_date || 0).getTime();
          const appTs = latestApprovedByStu.get(String(p.student_id || '')) || 0;
          return !(appTs > 0 && (!Number.isFinite(rejTs) || appTs >= rejTs));
        });

        const stuIds = Array.from(new Set(activeRejected.map((p) => p.student_id).filter(Boolean)));
        if (stuIds.length > 0) {
          const [{ data: stuRows }, { data: admRows }, { data: courseRows }] = await Promise.all([
            db.from('students').select('id, full_name, admission_id, admission_number, course_id, contact_id').in('id', stuIds),
            db.from('admissions').select('id, student_name, admission_number, course_id, counsellor_id, counsellor_name, contact_id'),
            db.from('courses').select('id, course_name'),
          ]);
          const stuById = new Map<string, any>((stuRows || []).map((s: any) => [String(s.id), s]));
          const admById = new Map<string, any>((admRows || []).map((a: any) => [String(a.id), a]));
          const courseNameById = new Map<string, string>((courseRows || []).map((c: any) => [String(c.id), String(c.course_name || '')]));

          const contactIds = Array.from(
            new Set((stuRows || []).map((s: any) => s.contact_id).filter(Boolean))
          ) as string[];
          const contactNameById = new Map<string, string>();
          const contactPhoneById = new Map<string, string>();
          if (contactIds.length > 0) {
            const { data: cRows } = await db.from('contacts').select('id, full_name, phone').in('id', contactIds);
            for (const c of cRows || []) {
              if (c?.id && c?.full_name) contactNameById.set(String(c.id), String(c.full_name));
              if (c?.id && c?.phone) contactPhoneById.set(String(c.id), String(c.phone));
            }
          }

          rejectedPayments = activeRejected
            .filter((p) => {
              const stu = stuById.get(String(p.student_id));
              const adm = stu?.admission_id ? admById.get(String(stu.admission_id)) : undefined;
              if (actor.role === 'counsellor' && adm?.counsellor_id && adm.counsellor_id !== actor.id) {
                return false;
              }
              return true;
            })
            .map((p) => {
              const stu = stuById.get(String(p.student_id));
              const adm = stu?.admission_id ? admById.get(String(stu.admission_id)) : undefined;
              const liveName =
                (stu?.contact_id ? contactNameById.get(String(stu.contact_id)) : undefined) ||
                stu?.full_name ||
                adm?.student_name ||
                'Student';
              const livePhone =
                (stu?.contact_id ? contactPhoneById.get(String(stu.contact_id)) : undefined) ||
                '';
              const cid = adm?.course_id || stu?.course_id;
              return {
                payment_id: String(p.id),
                student_id: String(p.student_id || ''),
                student_name: liveName,
                student_phone: livePhone,
                admission_number: adm?.admission_number || stu?.admission_number || '—',
                course_id: cid ? String(cid) : '',
                course_name: (cid ? courseNameById.get(String(cid)) : undefined) || '—',
                amount: Number(p.amount || 0),
                payment_date: String(p.payment_date || p.created_at || '').slice(0, 10),
                rejected_at: String(p.rejected_at || p.updated_at || p.payment_date || p.created_at || ''),
                rejection_reason: String(p.rejection_reason || p.verification_notes || 'Rejected by Accounts'),
                counsellor_name: adm?.counsellor_name || 'Unassigned',
              };
            })
            .filter((rp: any) => {
              if (courseId && courseId !== 'All' && rp.course_id !== courseId) return false;
              if (startDate && rp.payment_date && rp.payment_date < startDate) return false;
              if (endDate && rp.payment_date && rp.payment_date > endDate) return false;
              if (
                search &&
                !matchesEnterpriseSearch(
                  search,
                  [rp.student_name, rp.admission_number, rp.course_name, rp.counsellor_name],
                  [rp.student_phone]
                )
              ) {
                return false;
              }
              return true;
            });
        }
      } catch (err) {
        console.warn('[API /fees/dues] rejectedPayments lookup warning:', err);
      }
    } else {
      rejectedPayments = (store.payments || [])
        .filter((p: any) => {
          const st = String(p.status || '').toLowerCase();
          const vs = String(p.verification_status || '').toLowerCase();
          return (st === 'rejected' || vs === 'rejected') && (p.tenant_id || 'default') === actorTenant;
        })
        .map((p: any) => ({
          payment_id: String(p.id),
          student_id: String(p.student_id || ''),
          student_name: p.student_name || 'Student',
          admission_number: p.admission_number || '—',
          course_name: p.course_name || '—',
          amount: Number(p.amount || 0),
          payment_date: String(p.payment_date || p.created_at || '').slice(0, 10),
          rejected_at: String(p.rejected_at || p.updated_at || p.payment_date || p.created_at || ''),
          rejection_reason: String(p.rejection_reason || p.verification_notes || 'Rejected by Accounts'),
          counsellor_name: p.counsellor_name || 'Unassigned',
        }));
    }

    return NextResponse.json(
      { ...result, rejectedPayments },
      {
        headers: {
          'Cache-Control': 'private, no-cache, no-store, must-revalidate',
        },
      }
    );
  } catch (error: any) {
    const message = error?.message || 'Failed to retrieve student payment due dates.';
    const status = message.startsWith('Unauthorized') ? 401 : /Forbidden|Access denied/i.test(message) ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
