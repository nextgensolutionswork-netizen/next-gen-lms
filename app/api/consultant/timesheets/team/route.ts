import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  TimesheetError,
  listTeamSubmissions,
  listTimesheetEntries,
} from '@/lib/services/timesheet-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MANAGEMENT_ROLES = ['admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...MANAGEMENT_ROLES],
      requiredPermission: 'timesheet:read_team',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = req.nextUrl;
    const status = searchParams.get('status') || undefined;
    const consultantId = searchParams.get('consultant_id') || undefined;
    const from = searchParams.get('from') || undefined;
    const to = searchParams.get('to') || undefined;

    const [submissions, entriesRes] = await Promise.all([
      listTeamSubmissions(auth.user, {
        status,
        consultantUserId: consultantId,
        from,
        to,
      }),
      listTimesheetEntries(auth.user, {
        consultantUserId: consultantId,
        from,
        to,
        page: 1,
        pageSize: 1000,
      }),
    ]);

    // Enrich consultant_name on submissions if missing
    const nameMap = new Map<string, string>();
    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data } = await db.from('profiles').select('id, full_name');
      for (const u of data || []) {
        if (u?.id && u?.full_name) nameMap.set(u.id, u.full_name);
      }
    } else {
      for (const u of store.users || []) {
        nameMap.set(u.id, u.full_name);
      }
    }

    const enrichedSubmissions = submissions.map((s) => ({
      ...s,
      consultant_name: s.consultant_name || nameMap.get(s.consultant_user_id) || 'Consultant',
      entries: entriesRes.entries.filter((e) => e.submission_id === s.id),
    }));

    return NextResponse.json(
      {
        success: true,
        submissions: enrichedSubmissions,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Failed to load team timesheets.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
