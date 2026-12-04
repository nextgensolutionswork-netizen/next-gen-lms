import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import {
  getPlacementProfiles,
  getPlacementProfileForStudent,
  updatePlacementProfile,
  uploadStudentResume,
} from '@/lib/services/placement-service';
import { store } from '@/lib/services/data-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PatchProfileSchema = z.object({
  student_id: z.string().trim().min(1),
  action: z.enum(['update_profile', 'upload_resume']).default('update_profile'),
  resume_url: z.string().trim().max(2048).optional(),
  resume_status: z.enum(['Not Uploaded', 'Pending Review', 'Reviewed & Approved', 'Needs Improvement', 'Approved', 'Rejected']).optional(),
  mock_interview_status: z.enum(['Not Scheduled', 'Scheduled', 'Completed', 'Needs Retake', 'Cleared', 'Needs Improvement']).optional(),
  technical_interview_score: z.number().min(0).max(100).optional(),
  hr_interview_score: z.number().min(0).max(100).optional(),
  mock_interview_feedback: z.string().trim().max(2000).optional(),
  interview_date: z.string().trim().optional(),
  linkedin_url: z.string().trim().max(500).optional(),
  github_url: z.string().trim().max(500).optional(),
  skills: z.array(z.string()).optional(),
  experience_years: z.number().min(0).max(50).optional(),
  preferred_location: z.string().trim().max(300).optional(),
  expected_salary_lpa: z.number().min(0).max(500).optional(),
  placement_status: z.enum(['Not Started', 'Resume Preparation', 'Interview Ready', 'Shortlisted', 'Placed', 'Opted Out']).optional(),
  placed_company: z.string().trim().max(200).optional(),
  placed_package_lpa: z.number().min(0).max(500).optional(),
  placed_date: z.string().trim().optional(),
  offer_letter_url: z.string().trim().max(2048).optional(),
  is_placement_ready: z.boolean().optional(),
});

function resolveOwnStudentId(userId: string, email?: string) {
  const s = (store.students || []).find(
    (stu) => stu.user_id === userId || stu.id === userId || (email && stu.email?.toLowerCase() === email.toLowerCase())
  );
  return s?.id || userId;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const studentIdParam = new URL(request.url).searchParams.get('student_id') || undefined;
    const actor = auth.user;

    if (actor.role === 'student') {
      const ownId = resolveOwnStudentId(actor.id, actor.email);
      if (studentIdParam && studentIdParam !== ownId && studentIdParam !== actor.id) {
        return NextResponse.json({ success: false, error: 'Forbidden: Students can only access their own placement profile.' }, { status: 403 });
      }
      const profile = await getPlacementProfileForStudent(ownId);
      return NextResponse.json({ success: true, profile, profiles: profile ? [profile] : [] });
    }

    if (studentIdParam) {
      const stu = (store.students || []).find((s) => s.id === studentIdParam);
      if (stu && !canAccessInstituteRecord(actor, { tenant_id: tenantId(stu), institute_id: stu.institute_id || null })) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cross-institute placement access denied.' }, { status: 403 });
      }
      const profile = await getPlacementProfileForStudent(studentIdParam);
      return NextResponse.json({ success: true, profile, profiles: profile ? [profile] : [] });
    }

    const profiles = await getPlacementProfiles();
    const actorTenant = tenantId(actor);
    const scoped = profiles.filter((p: any) => {
      if (actor.role !== 'super_admin' && p.tenant_id && tenantId(p) !== actorTenant) return false;
      const stu = (store.students || []).find((s) => s.id === p.student_id);
      return actor.role === 'super_admin' || canAccessInstituteRecord(actor, {
        tenant_id: p.tenant_id || stu?.tenant_id || actorTenant,
        institute_id: p.institute_id || stu?.institute_id || null,
      });
    });

    return NextResponse.json({ success: true, profiles: scoped });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load placement profiles' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const body = PatchProfileSchema.parse(await request.json());

    if (actor.role === 'student') {
      const ownId = resolveOwnStudentId(actor.id, actor.email);
      if (body.student_id !== ownId && body.student_id !== actor.id) {
        return NextResponse.json({ success: false, error: 'Forbidden: Students can only update their own placement profile.' }, { status: 403 });
      }
      if (body.action === 'upload_resume' || body.resume_url) {
        if (!body.resume_url) {
          return NextResponse.json({ success: false, error: 'resume_url is required.' }, { status: 400 });
        }
        const profile = await uploadStudentResume(ownId, body.resume_url, actor.id);
        return NextResponse.json({ success: true, profile });
      }
      // Students may only update portfolio links / preferences, never scores, approval, or placement offer status
      const profile = await updatePlacementProfile(
        ownId,
        {
          linkedin_url: body.linkedin_url,
          github_url: body.github_url,
          skills: body.skills,
          preferred_location: body.preferred_location,
          expected_salary_lpa: body.expected_salary_lpa,
          experience_years: body.experience_years,
        },
        actor.id
      );
      return NextResponse.json({ success: true, profile });
    }

    const stu = (store.students || []).find((s) => s.id === body.student_id);
    if (stu && !canAccessInstituteRecord(actor, { tenant_id: tenantId(stu), institute_id: stu.institute_id || null })) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cross-institute placement update denied.' }, { status: 403 });
    }

    if (body.action === 'upload_resume') {
      if (!body.resume_url) {
        return NextResponse.json({ success: false, error: 'resume_url is required.' }, { status: 400 });
      }
      const profile = await uploadStudentResume(body.student_id, body.resume_url, actor.id);
      return NextResponse.json({ success: true, profile });
    }

    const { student_id, action: _action, ...rawUpdates } = body;
    const normalizedUpdates: Record<string, any> = { ...rawUpdates };
    if (normalizedUpdates.resume_status === 'Approved') {
      normalizedUpdates.resume_status = 'Reviewed & Approved';
    } else if (normalizedUpdates.resume_status === 'Rejected') {
      normalizedUpdates.resume_status = 'Needs Improvement';
    }
    if (normalizedUpdates.mock_interview_status === 'Cleared') {
      normalizedUpdates.mock_interview_status = 'Completed';
    } else if (normalizedUpdates.mock_interview_status === 'Needs Improvement') {
      normalizedUpdates.mock_interview_status = 'Needs Retake';
    }
    const profile = await updatePlacementProfile(student_id, normalizedUpdates, actor.id);
    return NextResponse.json({ success: true, profile });
  } catch (err: any) {
    const msg = err?.message || 'Failed to update placement profile';
    return NextResponse.json({ success: false, error: msg }, { status: /not found/i.test(msg) ? 404 : 400 });
  }
}
