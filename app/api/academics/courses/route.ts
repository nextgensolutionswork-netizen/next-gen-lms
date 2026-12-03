import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { store } from '@/lib/services/data-store';
import { getCourses, resolveCanonicalCourseUuid, matchesCourseId } from '@/lib/services/academics-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { Course } from '@/types';
import { recordAuditLog } from '@/lib/services/audit-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_CATEGORIES = ['SAP Functional', 'SAP Technical', 'SAP Cloud', 'Enterprise Other'] as const;
const VALID_STATUSES = ['Draft', 'Published', 'Archived'] as const;

/**
 * GET /api/academics/courses
 * Fetches courses. Allows authenticated users to view courses or public published courses.
 */
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Valid session required to view courses.' },
        { status: 401 }
      );
    }
    if (authUser.is_active === false || authUser.role === 'accountant') {
      return NextResponse.json(
        { success: false, error: `Forbidden: Role '${authUser.role}' cannot access academic courses.` },
        { status: 403 }
      );
    }

    let courses = await getCourses();
    if (!['super_admin', 'admin'].includes(authUser.role)) {
      courses = courses.filter((c) => c.status === 'Published');
    }
    return NextResponse.json(
      { success: true, courses },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch courses.' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/academics/courses
 * Authenticated endpoint for Super Admins and Admins to create new courses.
 * Enforces session authentication, RBAC authorization, duplicate code checks,
 * and reliable Supabase persistence using the administrative client.
 */
export async function POST(request: NextRequest) {
  try {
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
          error: `Forbidden: Role '${authUser.role}' is not authorized to create courses. Only Super Admin and Admin can manage courses.`,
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

    // 2. Parse & Validate Payload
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
      description = '',
      duration_weeks = 10,
      category = 'SAP Functional',
      price = 0,
      status = 'Published',
      trainer_id = null,
      thumbnail_url = null,
      syllabus_url = null,
      id,
    } = body;

    if (!course_name || typeof course_name !== 'string' || !course_name.trim()) {
      return NextResponse.json(
        { success: false, error: 'Course name is required.' },
        { status: 400 }
      );
    }

    if (!course_code || typeof course_code !== 'string' || !course_code.trim()) {
      return NextResponse.json(
        { success: false, error: 'Course code is required.' },
        { status: 400 }
      );
    }

    const trimmedCode = course_code.trim();
    const trimmedName = course_name.trim();

    if (!VALID_CATEGORIES.includes(category as any)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid category '${category}'. Allowed values: ${VALID_CATEGORIES.join(', ')}.`,
        },
        { status: 400 }
      );
    }

    if (!VALID_STATUSES.includes(status as any)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid status '${status}'. Allowed values: ${VALID_STATUSES.join(', ')}.`,
        },
        { status: 400 }
      );
    }

    const parsedDuration = Number(duration_weeks);
    if (Number.isNaN(parsedDuration) || parsedDuration <= 0) {
      return NextResponse.json(
        { success: false, error: 'Duration weeks must be a positive number.' },
        { status: 400 }
      );
    }

    const parsedPrice = Number(price);
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      return NextResponse.json(
        { success: false, error: 'Price must be a non-negative number.' },
        { status: 400 }
      );
    }

    // 3. Deduplication Check (Store & DB)
    store.reconcileAuthoritativeCourses();
    const existingInStore = store.courses.find(
      (c) =>
        c.course_code.trim().toLowerCase() === trimmedCode.toLowerCase() ||
        c.course_name.trim().toLowerCase() === trimmedName.toLowerCase()
    );

    if (existingInStore) {
      if (id && existingInStore.id === id) {
        return NextResponse.json({ success: true, course: existingInStore });
      }
      return NextResponse.json(
        {
          success: false,
          error: `A course with code "${trimmedCode}" or name "${trimmedName}" already exists.`,
        },
        { status: 409 }
      );
    }

    // 4. Generate Valid RFC 4122 v4 UUID
    const courseId =
      id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        ? id
        : globalThis.crypto.randomUUID();
    const now = new Date().toISOString();

    let persistedCourse: Course;

    // 5. Database Persistence (Live Supabase via Admin Client)
    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();

      // Check whether a record with this course_code already exists before attempting insert
      const { data: existingDbCourse, error: checkError } = await supabase
        .from('courses')
        .select('*')
        .eq('course_code', trimmedCode)
        .maybeSingle();

      if (!checkError && existingDbCourse) {
        if (existingDbCourse.id === courseId) {
          persistedCourse = {
            ...existingDbCourse,
            modules_count: 0,
            lessons_count: 0,
          };
          if (!store.courses.some((c) => c.id === persistedCourse.id)) {
            store.courses.unshift(persistedCourse);
            store.persist();
          }
          return NextResponse.json({ success: true, course: persistedCourse });
        }
        return NextResponse.json(
          {
            success: false,
            error: `A course with code "${trimmedCode}" already exists in the database.`,
          },
          { status: 409 }
        );
      }

      // Exact single row insert payload
      const insertPayload = {
        id: courseId,
        course_name: trimmedName,
        course_code: trimmedCode,
        description: typeof description === 'string' ? description.trim() : '',
        duration_weeks: parsedDuration,
        category,
        trainer_id: trainer_id || null,
        thumbnail_url: thumbnail_url || null,
        syllabus_url: syllabus_url || null,
        price: parsedPrice,
        status,
        created_at: now,
        updated_at: now,
      };

      const { data: inserted, error: insertError } = await supabase
        .from('courses')
        .insert(insertPayload)
        .select('*')
        .single();

      if (insertError) {
        console.error('Course creation insert failed:', insertError);
        return NextResponse.json(
          {
            success: false,
            error: `Failed to persist course to database: ${insertError.message}`,
          },
          { status: 500 }
        );
      }

      if (!inserted) {
        return NextResponse.json(
          {
            success: false,
            error: 'Database failed to return created course record.',
          },
          { status: 500 }
        );
      }

      persistedCourse = {
        ...inserted,
        modules_count: 0,
        lessons_count: 0,
      } as Course;
    } else {
      // Local / Mock store persistence
      persistedCourse = {
        id: courseId,
        course_name: trimmedName,
        course_code: trimmedCode,
        description: typeof description === 'string' ? description.trim() : '',
        duration_weeks: parsedDuration,
        category: category as any,
        price: parsedPrice,
        status: status as any,
        trainer_id: trainer_id || null,
        thumbnail_url: thumbnail_url || null,
        syllabus_url: syllabus_url || null,
        modules_count: 0,
        lessons_count: 0,
        created_at: now,
        updated_at: now,
      };
    }

    // 6. Sync to In-Memory & File Store
    if (!store.courses.some((c) => c.id === persistedCourse.id)) {
      store.courses.unshift(persistedCourse);
      store.persist();
    }

    // 7. Audit Log
    try {
      await recordAuditLog({
        user_id: authUser.id,
        user_name: authUser.full_name || 'Administrator',
        user_role: authUser.role,
        action: 'COURSE_CREATED',
        module: 'ACADEMICS',
        record_id: persistedCourse.id,
        new_value: {
          course_name: trimmedName,
          course_code: trimmedCode,
        },
      });
    } catch (auditErr) {
      console.warn('Failed to record course creation audit log:', auditErr);
    }

    return NextResponse.json({ success: true, course: persistedCourse }, { status: 201 });
  } catch (err: any) {
    console.error('Unexpected error creating course:', err);
    return NextResponse.json(
      {
        success: false,
        error: err?.message || 'Internal server error while creating course.',
      },
      { status: 500 }
    );
  }
}
