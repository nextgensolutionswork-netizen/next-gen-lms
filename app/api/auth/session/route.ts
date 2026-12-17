import { NextResponse } from 'next/server';
import { getServerAuthenticatedUser } from '@/lib/auth/server-component-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createClient as createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/auth/session
 * Returns whether the current request carries a valid server-verified session.
 * Used by /login to prevent redirect loops between client cache and server guards.
 */
export async function GET() {
  try {
    const user = await getServerAuthenticatedUser();
    if (!user) {
      return NextResponse.json(
        { authenticated: false, user: null },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (user.role === 'student' && isLiveSupabaseEnabled()) {
      try {
        const supabase = await createSupabaseServerClient();
        const { data: access } = await supabase
          .from('student_lms_access')
          .select('enabled')
          .eq('user_id', user.id)
          .maybeSingle();
        if (access && access.enabled !== true) {
          return NextResponse.json(
            { authenticated: false, user: null, reason: 'onboarding_pending' },
            { status: 200, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      } catch {}
    }

    return NextResponse.json(
      { authenticated: true, user },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { authenticated: false, user: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
