import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { isUserActive } from '@/lib/auth/rbac';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { isStaleDemoConsultant } from '@/lib/services/consultant-service';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import type { UserProfile, UserRole } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_STAFF_CALLER_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'counsellor',
  'counsellor_lead',
  'trainer',
  'placement_coordinator',
  'support',
  'onboarding_team',
  'consultant',
  'accountant',
];

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ALLOWED_STAFF_CALLER_ROLES,
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const currentTenant = tenantId(actor);
    const rolesParam = req.nextUrl.searchParams.get('roles');
    const requestedRoles = rolesParam
      ? rolesParam
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean)
      : null;

    let candidates: UserProfile[] = [];

    if (isLiveSupabaseEnabled()) {
      const adminClient = createAdminClient();
      const { data: profiles, error } = await adminClient
        .from('profiles')
        .select(PROFILE_AUTH_COLUMNS)
        .eq('is_active', true)
        .eq('tenant_id', currentTenant)
        .order('full_name', { ascending: true });

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message || 'Failed to load staff from database.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
        );
      }

      candidates = (profiles || []) as UserProfile[];
    } else if (isProductionEnvironment() || !process.env.VITEST) {
      return NextResponse.json(
        { success: false, error: 'Live Supabase database is not configured.' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
      );
    } else {
      const { store } = await import('@/lib/services/data-store');
      candidates = store.users || [];
    }

    const staff = candidates.filter((u) => {
      if (!u || !isUserActive(u)) return false;
      if ((u as any).deleted_at) return false;
      if (isStaleDemoConsultant(u)) return false;
      if (tenantId(u) !== currentTenant) return false;
      if (u.role === 'student') return false;
      if (requestedRoles && requestedRoles.length > 0 && !requestedRoles.includes(u.role)) {
        return false;
      }
      return true;
    });

    return NextResponse.json(
      { success: true, staff },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load staff.' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    );
  }
}
