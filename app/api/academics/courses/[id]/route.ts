import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { store } from '@/lib/services/data-store';
import {
  getCourseById,
  resolveCanonicalCourseUuid,
  matchesCourseId,
} from '@/lib/services/academics-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { Course } from '@/types';
import { recordAuditLog } from '@/lib/services/audit-service';
import { invalidateCourseReadCache } from '@/lib/services/course-read-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_CATEGORIES = ['SAP Functional', 'SAP Technical', 'SAP Cloud', 'Enterprise Other'] as const;
const VALID_STATUSES = ['Draft', 'Published', 'Archived'] as const;

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/academics/courses/[id]
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const course = await getCourseById(id);
    if (!course) {
      return NextResponse.json({ success: false, error: `Course not found: ${id}` }, { status: 404 });
    }
    return NextResponse.json({ success: true, course });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch course.' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/academics/courses/[id]
 * Updates course details. Enforces Super Admin / Admin authorization.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: courseIdParam } = await params;

    // 1. Session Authentication & RBAC Authorization
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Valid administrative session cookie is required.',
        },
        { status: 401 }
      );
    }

    if (authUser.role !== 'super_admin' && authUser.role !== 'admin') {
      return NextResponse.json(
        {
          success: false,
          error: `Forbidden: Role '${authUser.role}' is not authorized to update courses.`,
        },
        { status: 403 }
      );
    }

    if (authUser.is_active === false) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: User account is inactive.',
        },
        { status: 403 }
      );
    }

    // 2. Resolve Canonical Course
    store.reconcileAuthoritativeCourses();
    const course = store.courses.find((c) => c.id === courseIdParam || matchesCourseId(c.id, courseIdParam));
    if (!course) {
      return NextResponse.json(
        { success: false, error: `Course not found: ${courseIdParam}` },
        { status: 404 }
      );
    }

    const canonicalId = resolveCanonicalCourseUuid(course.id) || course.id;

    // 3. Parse Body
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid request payload: JSON body is required.' },
        { status: 400 }
      );
    }

    const {
      course_name,
      course_code,
      description,
      duration_weeks,
      category,
      price,
      status,
      trainer_id,
      thumbnail_url,
      syllabus_url,
    } = body;

    // 4. Validate Duplicate Code or Name if modified
    if (course_code && course_code.trim().toLowerCase() !== course.course_code.trim().toLowerCase()) {
      const codeNorm = course_code.trim().toLowerCase();
      const existing = store.courses.find(
        (c) => c.id !== course.id && c.course_code.trim().toLowerCase() === codeNorm
      );
      if (existing) {
        return NextResponse.json(
          { success: false, error: `A course with code "${course_code}" already exists.` },
          { status: 409 }
        );
      }
    }

    if (course_name && course_name.trim().toLowerCase() !== course.course_name.trim().toLowerCase()) {
      const nameNorm = course_name.trim().toLowerCase();
      const existing = store.courses.find(
        (c) => c.id !== course.id && c.course_name.trim().toLowerCase() === nameNorm
      );
      if (existing) {
        return NextResponse.json(
          { success: false, error: `A course with name "${course_name}" already exists.` },
          { status: 409 }
        );
      }
    }

    if (category !== undefined && !VALID_CATEGORIES.includes(category)) {
      return NextResponse.json(
        { success: false, error: `Invalid category '${category}'. Allowed values: ${VALID_CATEGORIES.join(', ')}.` },
        { status: 400 }
      );
    }

    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return NextResponse.json(
        { success: false, error: `Invalid status '${status}'. Allowed values: ${VALID_STATUSES.join(', ')}.` },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const updatedPayload = {
      course_name: course_name !== undefined ? course_name.trim() : course.course_name,
      course_code: course_code !== undefined ? course_code.trim() : course.course_code,
      description: description !== undefined ? description : course.description,
      duration_weeks: duration_weeks !== undefined ? Number(duration_weeks) : course.duration_weeks,
      category: category !== undefined ? category : course.category,
      trainer_id: trainer_id !== undefined ? trainer_id : course.trainer_id,
      thumbnail_url: thumbnail_url !== undefined ? thumbnail_url : course.thumbnail_url,
      syllabus_url: syllabus_url !== undefined ? syllabus_url : course.syllabus_url,
      price: price !== undefined ? Number(price) : course.price,
      status: status !== undefined ? status : course.status,
      updated_at: now,
    };

    // 5. Database Persistence
    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      const { data: updatedRecord, error: updateError } = await supabase
        .from('courses')
        .update(updatedPayload)
        .eq('id', canonicalId)
        .select('*')
        .maybeSingle();

      if (updateError) {
        console.error('Course update failed:', updateError);
        return NextResponse.json(
          { success: false, error: `Failed to update course in database: ${updateError.message}` },
          { status: 500 }
        );
      }

      if (!updatedRecord) {
        return NextResponse.json(
          { success: false, error: `Course not found in database: ${canonicalId}` },
          { status: 404 }
        );
      }

      if (updatedPayload.course_name && updatedPayload.course_name !== course.course_name) {
        const nextCourseName = updatedPayload.course_name;
        await Promise.allSettled([
          supabase.from('students').update({ course_name: nextCourseName }).eq('course_id', canonicalId),
          supabase.from('admissions').update({ course_name: nextCourseName }).eq('course_id', canonicalId),
          supabase.from('onboarding_cases').update({ course_name: nextCourseName }).eq('course_id', canonicalId),
          supabase.from('student_fee_accounts').update({ course_name: nextCourseName }).eq('course_id', canonicalId),
          supabase.from('batches').update({ course_name: nextCourseName }).eq('course_id', canonicalId),
          supabase.from('leads').update({ interested_course_name: nextCourseName }).eq('interested_course_id', canonicalId),
        ]);
      }
    }

    // 6. Synchronize Store
    Object.assign(course, updatedPayload);
    store.persist();
    invalidateCourseReadCache();

    // 7. Audit Log
    try {
      await recordAuditLog({
        user_id: authUser.id,
        user_name: authUser.full_name || 'Administrator',
        user_role: authUser.role,
        action: 'COURSE_UPDATED',
        module: 'ACADEMICS',
        record_id: canonicalId,
        new_value: updatedPayload,
      });
    } catch (auditErr) {
      console.warn('Failed to record course update audit log:', auditErr);
    }

    return NextResponse.json({ success: true, course });
  } catch (err: any) {
    console.error('Unexpected error updating course:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal server error while updating course.' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/academics/courses/[id]
 * Deletes course if no foreign key references exist (admissions, students, batches, etc.).
 * Enforces Super Admin / Admin authorization.
 */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: courseIdParam } = await params;

    // 1. Session Authentication & RBAC Authorization
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Valid administrative session cookie is required.',
        },
        { status: 401 }
      );
    }

    if (authUser.role !== 'super_admin') {
      return NextResponse.json(
        {
          success: false,
          error: `Forbidden: Role '${authUser.role}' is not authorized to delete courses. Only Super Admin may delete records.`,
        },
        { status: 403 }
      );
    }

    store.reconcileAuthoritativeCourses();
    const index = store.courses.findIndex((c) => c.id === courseIdParam || matchesCourseId(c.id, courseIdParam));
    if (index === -1) {
      return NextResponse.json(
        { success: false, error: `Course not found: ${courseIdParam}` },
        { status: 404 }
      );
    }

    const targetCourse = store.courses[index];
    const canonicalId = resolveCanonicalCourseUuid(targetCourse.id) || targetCourse.id;

    // 2. Referential Integrity Check (Requirement 8 / 13)
    const hasAdmissions = (store.admissions || []).some((a) => matchesCourseId(a.course_id, targetCourse.id));
    const hasStudents = (store.students || []).some((s) => matchesCourseId(s.course_id, targetCourse.id));
    const hasBatches = (store.batches || []).some((b) => matchesCourseId(b.course_id, targetCourse.id));
    const hasFeeAccounts = (store.feeAccounts || []).some((f) => matchesCourseId(f.course_id, targetCourse.id));

    if (hasAdmissions || hasStudents || hasBatches || hasFeeAccounts) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot delete course "${targetCourse.course_name}" because it has active student, admission, batch, or financial references. Please archive the course instead to preserve data integrity.`,
        },
        { status: 400 }
      );
    }

    // 3. Database Deletion
    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      const { error: deleteError } = await supabase.from('courses').delete().eq('id', canonicalId);
      if (deleteError) {
        console.error('Course deletion failed:', deleteError);
        return NextResponse.json(
          { success: false, error: `Failed to delete course from database: ${deleteError.message}` },
          { status: 500 }
        );
      }
    }

    // 4. Synchronize Store
    invalidateCourseReadCache();
    store.courses.splice(index, 1);
    store.modules = store.modules.filter((m) => !matchesCourseId(m.course_id, targetCourse.id));
    store.lessons = store.lessons.filter((l) => !matchesCourseId(l.course_id, targetCourse.id));
    store.persist();

    // 5. Audit Log
    try {
      await recordAuditLog({
        user_id: authUser.id,
        user_name: authUser.full_name || 'Administrator',
        user_role: authUser.role,
        action: 'COURSE_DELETED',
        module: 'ACADEMICS',
        record_id: canonicalId,
        old_value: {
          course_name: targetCourse.course_name,
          course_code: targetCourse.course_code,
        },
      });
    } catch (auditErr) {
      console.warn('Failed to record course delete audit log:', auditErr);
    }

    return NextResponse.json({ success: true, message: 'Course deleted successfully.' });
  } catch (err: any) {
    console.error('Unexpected error deleting course:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal server error while deleting course.' },
      { status: 500 }
    );
  }
}
