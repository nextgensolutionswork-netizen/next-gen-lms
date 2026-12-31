import { NextRequest, NextResponse } from 'next/server';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { synchronizeStudentFromAdmission } from '@/lib/auth/admission-access';
import { getAdmissionFirstVerifiedPaymentDate } from '@/lib/services/admission-calculation-service';
import { unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  ADMISSION_PORTAL_COLUMNS,
  COURSE_PORTAL_COLUMNS,
  STUDENT_PORTAL_COLUMNS,
} from '@/lib/db/projections';
import type { Student } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);

    if (isLiveSupabaseEnabled()) {
      const admin = createAdminClient();
      const normalizedEmail = actor.email?.trim().toLowerCase();
      let matched: Student | null = null;

      const [byUserRes, byEmailRes] = await Promise.all([
        admin.from('students').select(STUDENT_PORTAL_COLUMNS).eq('user_id', actor.id).maybeSingle(),
        normalizedEmail
          ? admin.from('students').select(STUDENT_PORTAL_COLUMNS).ilike('email', normalizedEmail).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      if (byUserRes.data) {
        matched = byUserRes.data as unknown as Student;
      } else if (byEmailRes.data) {
        matched = byEmailRes.data as unknown as Student;
      }

      if (!matched && actor.role !== 'student') {
        const { data: firstStudent } = await admin
          .from('students')
          .select(STUDENT_PORTAL_COLUMNS)
          .eq('tenant_id', actor.tenant_id || 'default')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (firstStudent) matched = firstStudent as unknown as Student;
      }

      if (!matched) {
        return NextResponse.json(
          { success: true, student: null, course: null },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }

      const [admRes, courseRes, payRes] = await Promise.all([
        matched.admission_id
          ? admin.from('admissions').select(ADMISSION_PORTAL_COLUMNS).eq('id', matched.admission_id).maybeSingle()
          : matched.admission_number
            ? admin.from('admissions').select(ADMISSION_PORTAL_COLUMNS).eq('admission_number', matched.admission_number).maybeSingle()
            : Promise.resolve({ data: null }),
        matched.course_id
          ? getCachedCourseRead(`course-portal:${matched.course_id}`, () =>
              admin.from('courses').select(COURSE_PORTAL_COLUMNS).eq('id', matched.course_id).maybeSingle()
            )
          : Promise.resolve({ data: null }),
        admin
          .from('payments')
          .select('id,student_id,fee_id,amount,payment_date,status,verification_status,payment_category,receipt_number,is_reversed')
          .eq('student_id', matched.id),
      ]);

      const linkedAdmission = (admRes.data || undefined) as any;
      let course = (courseRes.data || null) as any;
      if (!course && linkedAdmission?.course_id) {
        const { data: admCourse } = await getCachedCourseRead(`course-portal:${linkedAdmission.course_id}`, () =>
          admin
            .from('courses')
            .select(COURSE_PORTAL_COLUMNS)
            .eq('id', linkedAdmission.course_id)
            .maybeSingle()
        );
        course = admCourse || null;
      }

      const syncedStudent = synchronizeStudentFromAdmission(matched, linkedAdmission, course || undefined);
      const unifiedPayments = unifyDualLedgerPayments((payRes.data || []) as any[], [], {});
      const firstPayment = getAdmissionFirstVerifiedPaymentDate(
        linkedAdmission || { id: syncedStudent.admission_id || syncedStudent.id, student_id: syncedStudent.id },
        unifiedPayments,
        { students: [syncedStudent] }
      );
      if (firstPayment.ymd) {
        syncedStudent.joining_date = firstPayment.ymd;
      }
      return NextResponse.json(
        { success: true, student: syncedStudent, course },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const data = await paymentTransaction(actor, async () => {
      store.reconcileAdmissionsAndStudents();

      const allStudents = store.students || [];
      const admissionsById = new Map((store.admissions || []).map((a) => [a.id, a]));
      const admissionsByNumber = new Map(
        (store.admissions || [])
          .filter((a) => Boolean(a.admission_number))
          .map((a) => [a.admission_number as string, a])
      );
      const coursesById = new Map((store.courses || []).map((c) => [c.id, c]));

      const normalizedEmail = actor.email?.trim().toLowerCase();
      let matched: Student | undefined = allStudents.find(
        (s) =>
          s.user_id === actor.id ||
          s.id === actor.id ||
          (normalizedEmail && s.email?.trim().toLowerCase() === normalizedEmail)
      );

      if (!matched && isLiveSupabaseEnabled()) {
        try {
          const admin = createAdminClient();
          const { data: byUser } = await admin
            .from('students')
            .select(STUDENT_PORTAL_COLUMNS)
            .eq('user_id', actor.id)
            .maybeSingle();
          if (byUser) {
            matched = byUser as unknown as Student;
          } else if (normalizedEmail) {
            const { data: byEmail } = await admin
              .from('students')
              .select(STUDENT_PORTAL_COLUMNS)
              .ilike('email', normalizedEmail)
              .maybeSingle();
            if (byEmail) matched = byEmail as unknown as Student;
          }
        } catch {}
      }

      if (!matched && actor.role !== 'student' && allStudents.length > 0) {
        matched = allStudents[0];
      }

      if (!matched) {
        return { student: null, course: null };
      }

      const linkedAdmission =
        admissionsById.get(matched.admission_id) ||
        (matched.admission_number ? admissionsByNumber.get(matched.admission_number) : undefined);
      const course = coursesById.get(linkedAdmission?.course_id || matched.course_id) || null;
      const syncedStudent = synchronizeStudentFromAdmission(matched, linkedAdmission, course || undefined);
      const unifiedPayments = unifyDualLedgerPayments(
        (store.payments || []).filter((p) => p.student_id === syncedStudent.id),
        (store.studentPayments || []).filter((p) => p.student_id === syncedStudent.id),
        {
          studentFees: (store.studentFees || []).filter((f) => f.student_id === syncedStudent.id),
          feeAccounts: (store.feeAccounts || []).filter((fa) => fa.student_id === syncedStudent.id),
          receipts: (store.receipts || []).filter((r) => r.student_id === syncedStudent.id),
        }
      );
      const firstPayment = getAdmissionFirstVerifiedPaymentDate(
        linkedAdmission || { id: syncedStudent.admission_id || syncedStudent.id, student_id: syncedStudent.id },
        unifiedPayments,
        { students: [syncedStudent] }
      );
      if (firstPayment.ymd) {
        syncedStudent.joining_date = firstPayment.ymd;
      }

      return {
        student: syncedStudent,
        course,
      };
    }, true, true);

    return NextResponse.json(
      { success: true, ...data },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    if (err instanceof Response) {
      return err;
    }
    const msg = err?.message || 'Failed to load student portal data.';
    const isRevoked = /revoked|active user required/i.test(msg);
    const isUnauthorized = /^Unauthorized/i.test(msg);
    return NextResponse.json(
      {
        success: false,
        error: isRevoked ? 'Portal access has been revoked.' : msg,
        ...(isRevoked ? { code: 'PORTAL_ACCESS_REVOKED' } : {}),
      },
      {
        status: isRevoked ? 403 : isUnauthorized ? 401 : 500,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}
