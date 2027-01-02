import { NextRequest, NextResponse } from 'next/server';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { getEligibleConsultants } from '@/lib/services/consultant-service';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import type { UserProfile } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = [
  'super_admin',
  'admin',
  'counsellor',
  'counsellor_lead',
  'consultant',
  'trainer',
  'placement_coordinator',
  'onboarding_team',
  'support',
  'student',
] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const { searchParams } = req.nextUrl;
    const reqTenant = searchParams.get('tenant');
    const currentTenant =
      actor.role === 'super_admin' && reqTenant ? reqTenant : tenantId(actor);

    let targetInstituteId = searchParams.get('institute_id') || null;
    let targetCourseId = searchParams.get('course_id') || null;
    const studentId = searchParams.get('student_id') || null;

    // Enforce institute boundary only for student/non-CRM actors without tenant-wide access
    const canQueryAllTenantInstitutes = [
      'super_admin',
      'admin',
      'counsellor',
      'counsellor_lead',
      'onboarding_team',
    ].includes(actor.role) || actor.tenant_wide_access === true;

    if (!canQueryAllTenantInstitutes) {
      const actorInstitutes = new Set(
        [actor.institute_id, ...(actor.allowed_institutes || [])].filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        )
      );
      if (targetInstituteId && actorInstitutes.size > 0 && !actorInstitutes.has(targetInstituteId)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-institute consultant access denied.' },
          { status: 403, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
        );
      }
      if (!targetInstituteId && actor.institute_id) {
        targetInstituteId = actor.institute_id;
      }
    }

    if (!isLiveSupabaseEnabled()) {
      if (isProductionEnvironment() || !process.env.VITEST) {
        return NextResponse.json(
          {
            success: false,
            error: 'Live Supabase database is not configured; cannot load consultants.',
          },
          { status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
        );
      }

      const { store } = await import('@/lib/services/data-store');
      const courseNamesById: Record<string, string> = {};
      for (const c of store.courses || []) {
        if (c.id && c.course_name) {
          courseNamesById[c.id] = c.course_name;
        }
      }
      const consultants = getEligibleConsultants(store.users || [], {
        tenant: currentTenant,
        instituteId: targetInstituteId,
        courseId: targetCourseId,
        courseNamesById,
      });

      return NextResponse.json(
        { success: true, consultants },
        { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
      );
    }

    const adminClient = createAdminClient();

    // Resolve student's authoritative institute_id and course_id when student_id is provided
    if (studentId) {
      const { data: studentRow, error: studentErr } = await adminClient
        .from('students')
        .select('id, tenant_id, institute_id, course_id')
        .eq('id', studentId)
        .maybeSingle();

      if (studentErr) {
        return NextResponse.json(
          { success: false, error: 'Failed to verify student context for consultant lookup.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
        );
      }

      if (studentRow) {
        if ((studentRow.tenant_id || 'default') !== currentTenant) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Student belongs to another tenant.' },
            { status: 403, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
          );
        }
        if (studentRow.institute_id) {
          targetInstituteId = studentRow.institute_id;
        }
        if (!targetCourseId && studentRow.course_id) {
          targetCourseId = studentRow.course_id;
        }
      }
    }

    const [{ data: profiles, error: profilesError }, { data: coursesData }] = await Promise.all([
      adminClient
        .from('profiles')
        .select(PROFILE_AUTH_COLUMNS)
        .eq('is_active', true)
        .eq('tenant_id', currentTenant)
        .order('full_name', { ascending: true }),
      getCachedCourseRead('course-list:id-name', () =>
        adminClient.from('courses').select('id, course_name')
      ),
    ]);

    if (profilesError) {
      return NextResponse.json(
        {
          success: false,
          error: profilesError.message || 'Failed to load active consultants from database.',
        },
        { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
      );
    }

    const courseNamesById: Record<string, string> = {};
    for (const c of coursesData || []) {
      if (c?.id && c?.course_name) {
        courseNamesById[c.id] = c.course_name;
      }
    }

    const consultants = getEligibleConsultants((profiles || []) as UserProfile[], {
      tenant: currentTenant,
      instituteId: targetInstituteId,
      courseId: targetCourseId,
      courseNamesById,
    });

    return NextResponse.json(
      {
        success: true,
        consultants,
      },
      {
        headers: {
          'Cache-Control': 'private, no-store, max-age=0',
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err?.message || 'Unexpected error loading active consultants.',
      },
      { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  }
}
