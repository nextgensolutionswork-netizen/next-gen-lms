import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import {
  getPlacementEligibilitySettings,
  updatePlacementEligibilitySettings,
} from '@/lib/services/placement-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SettingsPatchSchema = z.object({
  min_course_progress_percentage: z.number().min(0).max(100).optional(),
  min_attendance_percentage: z.number().min(0).max(100).optional(),
  require_assessments_completed: z.boolean().optional(),
  require_mock_interview_completed: z.boolean().optional(),
  min_mock_interview_score: z.number().min(0).max(100).optional(),
  require_resume_approved: z.boolean().optional(),
  require_mandatory_documents_verified: z.boolean().optional(),
  require_fees_cleared: z.boolean().optional(),
  allow_admin_override: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const settings = await getPlacementEligibilitySettings();
    return NextResponse.json({ success: true, settings });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load eligibility settings' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const updates = SettingsPatchSchema.parse(await request.json());
    const settings = await updatePlacementEligibilitySettings(updates, auth.user.id);
    return NextResponse.json({ success: true, settings });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to update eligibility settings' }, { status: 400 });
  }
}
