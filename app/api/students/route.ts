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
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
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

    // Fast DB-native search & pagination path for lean directory queries in live Supabase mode
    if (
      isLiveSupabaseEnabled() &&
      lean &&
      actor.role !== 'counsellor' &&
      actor.role !== 'counsellor_lead'
    ) {
      const db = createAdminClient();
      const tenant = tenantId(actor);
      const pageSize = Math.min(100, Math.max(1, Number(pageSizeParam || searchParams.get('limit')) || 25));
      const page = Math.max(1, Number(pageParam) || 1);
      const startIndex = (page - 1) * pageSize;

      let query = db
        .from('students')
        .select(
          'id, user_id, student_code, student_unique_id, admission_id, admission_number, full_name, email, phone, alternate_phone, course_id, batch_id, institute_id, institute_name, status, tenant_id, created_at',
          { count: 'exact' }
        )
        .eq('tenant_id', tenant);

      const hasTenantWideAccess =
        actor.role === 'super_admin' || (actor.role === 'admin' && actor.tenant_wide_access === true);
      const allowedInstitutes = Array.from(
        new Set(
          [actor.institute_id, ...(actor.allowed_institutes || [])].filter(
            (v): v is string => Boolean(v && v.trim())
          )
        )
      );

      if (actor.role === 'student') {
        query = query.eq('user_id', actor.id);
      } else if (!hasTenantWideAccess) {
        if (allowedInstitutes.length === 0) {
          return NextResponse.json(
            { success: true, count: 0, students: [], pagination: { page: 1, pageSize, totalItems: 0, totalPages: 1 } },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
        query = query.in('institute_id', allowedInstitutes);
      }

      if (scope.onboardingStudentIds && scope.onboardingStudentIds.size > 0) {
        query = query.in('id', Array.from(scope.onboardingStudentIds));
      }

      if ((actor.role === 'trainer' || actor.role === 'consultant') && Array.isArray(actor.assigned_course_ids)) {
        if (actor.assigned_course_ids.length === 0) {
          return NextResponse.json(
            { success: true, count: 0, students: [], pagination: { page: 1, pageSize, totalItems: 0, totalPages: 1 } },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
        query = query.in('course_id', actor.assigned_course_ids);
      }

      if (courseId && courseId !== 'All') query = query.eq('course_id', courseId);
      if (batchId && batchId !== 'All') query = query.eq('batch_id', batchId);
      if (status && status !== 'All') query = query.eq('status', status);
      if (instituteId && instituteId !== 'All') query = query.eq('institute_id', instituteId);
      if (search) {
        const safeQ = search.replace(/[%_,()]/g, '').trim();
        if (safeQ) {
          query = query.or(
            `full_name.ilike.%${safeQ}%,student_code.ilike.%${safeQ}%,student_unique_id.ilike.%${safeQ}%,admission_number.ilike.%${safeQ}%,email.ilike.%${safeQ}%,phone.ilike.%${safeQ}%`
          );
        }
      }

      const { data: dbStudents, count, error: dbErr } = await query
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(startIndex, startIndex + pageSize - 1);

      if (dbErr) {
        throw new Error(`Student search database query failed: ${dbErr.message}`);
      }

      const totalItems = count ?? (dbStudents?.length || 0);
      const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
      return NextResponse.json(
        {
          success: true,
          count: totalItems,
          students: dbStudents || [],
          pagination: { page, pageSize, totalItems, totalPages },
        },
        {
          headers: {
            'Cache-Control': 'private, no-cache, no-store, must-revalidate',
          },
        }
      );
    }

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
        students = students.filter((s) => {
          const course = coursesById.get(s.course_id);
          return (
            s.full_name?.toLowerCase().includes(search) ||
            s.id?.toLowerCase().includes(search) ||
            s.student_code?.toLowerCase().includes(search) ||
            s.student_unique_id?.toLowerCase().includes(search) ||
            s.admission_number?.toLowerCase().includes(search) ||
            s.admission_id?.toLowerCase().includes(search) ||
            s.course_name?.toLowerCase().includes(search) ||
            course?.course_name?.toLowerCase().includes(search) ||
            course?.course_code?.toLowerCase().includes(search) ||
            s.email?.toLowerCase().includes(search) ||
            (s.phone != null && String(s.phone).toLowerCase().includes(search)) ||
            (s.alternate_phone != null && String(s.alternate_phone).toLowerCase().includes(search))
          );
        });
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
