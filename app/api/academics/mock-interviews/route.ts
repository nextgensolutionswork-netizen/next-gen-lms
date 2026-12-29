import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { canAccessCourse, filterByCourseScope } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { COURSE_MODULE_COLUMNS } from '@/lib/db/projections';
import {
  listModuleMockInterviews,
  recordModuleMockInterview,
  stripInternalNotesForStudent,
} from '@/lib/services/mock-interview-service';
import type { MockInterviewStatus } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const READ_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
  'student',
] as const;

const WRITE_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...READ_ROLES],
      requiredPermission: 'mock_interviews:read',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const { searchParams } = req.nextUrl;
    const studentIdParam = searchParams.get('student_id') || undefined;
    const courseId = searchParams.get('course_id') || undefined;
    const moduleId = searchParams.get('module_id') || undefined;
    const batchId = searchParams.get('batch_id') || undefined;
    const status = (searchParams.get('status') as MockInterviewStatus | null) || undefined;

    let effectiveStudentId = studentIdParam;

    // Students can only read their own mock interview history
    if (actor.role === 'student') {
      const studentRecord = (store.students || []).find(
        (s) => s.user_id === actor.id || s.id === (actor as any).student_id || s.email?.toLowerCase() === actor.email?.toLowerCase()
      );
      if (!studentRecord) {
        return NextResponse.json({ success: true, interviews: [] });
      }
      effectiveStudentId = studentRecord.id;
    }

    if (courseId && actor.role === 'trainer' && !canAccessCourse(actor, courseId)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Requested course is outside your assigned course scope.' },
        { status: 403 }
      );
    }
    if (
      courseId &&
      actor.role === 'consultant' &&
      Array.isArray(actor.assigned_course_ids) &&
      actor.assigned_course_ids.length > 0 &&
      !actor.assigned_course_ids.includes(courseId)
    ) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Requested course is outside your assigned course scope.' },
        { status: 403 }
      );
    }

    let interviews = await listModuleMockInterviews({
      student_id: effectiveStudentId,
      course_id: courseId,
      module_id: moduleId,
      batch_id: batchId,
      status,
      tenant_id: tenantId(actor),
    });

    if (actor.role === 'trainer' || actor.role === 'consultant') {
      interviews = filterByCourseScope(actor, interviews, (item) => item.course_id);
    }

    if (actor.role === 'consultant') {
      const assignedStudentIds = await resolveConsultantStudentIds(actor);
      interviews = interviews.filter((item) => assignedStudentIds.has(item.student_id));
    }

    if (actor.role === 'student') {
      interviews = stripInternalNotesForStudent(interviews);
    }

    let modules = store.modules || [];
    if (isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const { data: dbModules, error: modErr } = await db
          .from('course_modules')
          .select(COURSE_MODULE_COLUMNS)
          .order('order_index', { ascending: true });
        if (!modErr && Array.isArray(dbModules) && dbModules.length > 0) {
          modules = dbModules as any[];
          store.modules = modules;
        }
      } catch {}
    }

    return NextResponse.json({
      success: true,
      interviews,
      modules,
      assignedCourseIds: Array.isArray(actor.assigned_course_ids) ? actor.assigned_course_ids : [],
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch mock interviews.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...WRITE_ROLES],
      requiredPermission: 'mock_interviews:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();

    // Support both single record and bulk array entry
    if (Array.isArray(body?.entries)) {
      const created = [];
      for (const entry of body.entries) {
        const rec = await recordModuleMockInterview(entry, auth.user);
        created.push(rec);
      }
      return NextResponse.json({ success: true, interviews: created }, { status: 201 });
    }

    const interview = await recordModuleMockInterview(body, auth.user);
    return NextResponse.json({ success: true, interview }, { status: 201 });
  } catch (err: any) {
    const message = err?.message || 'Failed to record mock interview.';
    const status = message.includes('required') || message.includes('Invalid') || message.includes('Score') ? 400 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

