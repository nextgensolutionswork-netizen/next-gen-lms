import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import {
  STUDENT_DIRECTORY_ROLES,
  canAccessStudent,
  resolveCounsellorTeamMembers,
  resolveStudentScope,
  synchronizeStudentFromAdmission,
} from '@/lib/auth/admission-access';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Student } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!STUDENT_DIRECTORY_ROLES.includes(actor.role as any)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Student directory access required.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const { searchParams } = request.nextUrl;
    const courseId = searchParams.get('course_id') || undefined;
    const batchId = searchParams.get('batch_id') || undefined;
    const status = searchParams.get('status') || undefined;
    const instituteId = searchParams.get('institute_id') || undefined;
    const search = searchParams.get('search')?.trim().toLowerCase() || undefined;
    const lean = searchParams.get('lean') === 'true';
    const pageParam = searchParams.get('page');
    const pageSizeParam = searchParams.get('page_size');

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const scope = await resolveStudentScope(actor, teamMembers);

    const data = await paymentTransaction(actor, async () => {
      // 1. Reconcile admissions to students idempotently
      store.reconcileAdmissionsAndStudents();
      const snapshot = visibleWorkflowSnapshot(actor, teamMembers);
      const admissionsById = new Map((snapshot.admissions || []).map((a) => [a.id, a]));
      const admissionsByNumber = new Map(
        (snapshot.admissions || []).filter((a) => a.admission_number).map((a) => [a.admission_number, a])
      );
      const coursesById = new Map((store.courses || []).map((c) => [c.id, c]));

      let students: Student[] = (snapshot.students || [])
        .map((s) => {
          const linkedAdmission =
            admissionsById.get(s.admission_id) ||
            (s.admission_number ? admissionsByNumber.get(s.admission_number) : undefined);
          const course = coursesById.get(linkedAdmission?.course_id || s.course_id);
          return synchronizeStudentFromAdmission(s, linkedAdmission, course);
        })
        .filter((s) => {
          const linkedAdmission =
            admissionsById.get(s.admission_id) ||
            (s.admission_number ? admissionsByNumber.get(s.admission_number) : undefined);
          return canAccessStudent(scope, s, linkedAdmission);
        });

      // 2. Query parameter filters
      if (courseId && courseId !== 'All') {
        students = students.filter((s) => s.course_id === courseId);
      }
      if (batchId && batchId !== 'All') {
        students = students.filter((s) => s.batch_id === batchId);
      }
      if (status && status !== 'All') {
        students = students.filter((s) => s.status === status);
      }
      if (instituteId && instituteId !== 'All') {
        students = students.filter((s) => s.institute_id === instituteId);
      }
      if (search) {
        students = students.filter(
          (s) =>
            s.full_name?.toLowerCase().includes(search) ||
            s.student_code?.toLowerCase().includes(search) ||
            s.student_unique_id?.toLowerCase().includes(search) ||
            s.admission_number?.toLowerCase().includes(search) ||
            s.email?.toLowerCase().includes(search) ||
            (s.phone != null && String(s.phone).toLowerCase().includes(search))
        );
      }

      const totalItems = students.length;
      let pagination: { page: number; pageSize: number; totalItems: number; totalPages: number } | undefined;
      if (pageParam !== null || pageSizeParam !== null) {
        const pageSize = Math.min(100, Math.max(1, Number(pageSizeParam) || 25));
        const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        const page = Math.min(Math.max(1, Number(pageParam) || 1), totalPages);
        const startIndex = (page - 1) * pageSize;
        students = students.slice(startIndex, startIndex + pageSize);
        pagination = { page, pageSize, totalItems, totalPages };
      }

      return { students, pagination, snapshot: lean ? undefined : snapshot };
    }, true, true);

    if (isLiveSupabaseEnabled() && data.students.length > 0) {
      try {
        const db = createAdminClient();
        const studentIds = data.students.map((s) => s.id).filter(Boolean);
        const { data: profileStatuses } = await db
          .from('student_dashboard_profiles')
          .select('student_id, consultant_student_status')
          .in('student_id', studentIds);
        if (Array.isArray(profileStatuses) && profileStatuses.length > 0) {
          const statusByStudentId = new Map(
            profileStatuses
              .filter((r: any) => r.student_id && r.consultant_student_status)
              .map((r: any) => [r.student_id, r.consultant_student_status])
          );
          data.students = data.students.map((s) => {
            const consultantStatus = statusByStudentId.get(s.id);
            return consultantStatus ? ({ ...s, consultant_student_status: consultantStatus } as Student) : s;
          });
        }
      } catch {}
    }

    return NextResponse.json(
      {
        success: true,
        count: data.pagination ? data.pagination.totalItems : data.students.length,
        students: data.students,
        ...(data.pagination ? { pagination: data.pagination } : {}),
        ...(data.snapshot ? { snapshot: data.snapshot } : {}),
      },
      {
        headers: {
          'Cache-Control': 'private, no-cache, no-store, must-revalidate',
        },
      }
    );
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Failed to retrieve students.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized') ? 401 : message.startsWith('Forbidden') ? 403 : 500,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}
