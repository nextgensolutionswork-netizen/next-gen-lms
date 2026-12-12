import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ConsultantShift } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
] as const;

const VALID_SHIFTS: ConsultantShift[] = ['9_to_6', '6_to_2', '2_to_10'];

function normalizeShift(val: unknown): ConsultantShift {
  if (val === '9_to_6' || val === '6_to_2' || val === '2_to_10') return val;
  return '9_to_6';
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    let shift: ConsultantShift = normalizeShift(
      auth.user.consultant_shift ||
        store.users.find((u) => u.id === auth.user.id)?.consultant_shift
    );

    if (isLiveSupabaseEnabled()) {
      try {
        const admin = createAdminClient();
        const { data: profileRow } = await admin
          .from('profiles')
          .select('consultant_shift')
          .eq('id', auth.user.id)
          .maybeSingle();

        if ((profileRow as any)?.consultant_shift) {
          shift = normalizeShift((profileRow as any).consultant_shift);
        } else {
          const { data: authData } = await admin.auth.admin.getUserById(auth.user.id);
          const metaShift = authData?.user?.user_metadata?.consultant_shift;
          if (metaShift) {
            shift = normalizeShift(metaShift);
          }
        }
      } catch {
        // fallback to in-memory/default
      }
    }

    return NextResponse.json({ success: true, shift });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load consultant shift.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json().catch(() => null);
    const requestedShift = body?.shift;
    if (!VALID_SHIFTS.includes(requestedShift)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid shift. Allowed values: 9_to_6, 6_to_2, 2_to_10.',
        },
        { status: 400 }
      );
    }

    const shift = requestedShift as ConsultantShift;

    if (isLiveSupabaseEnabled()) {
      const admin = createAdminClient();
      try {
        const { data: existingAuth } = await admin.auth.admin.getUserById(auth.user.id);
        const prevMeta = existingAuth?.user?.user_metadata || {};
        await admin.auth.admin.updateUserById(auth.user.id, {
          user_metadata: {
            ...prevMeta,
            consultant_shift: shift,
          },
        });
      } catch (metaErr) {
        console.warn('[consultant-shift] user_metadata update warning:', metaErr);
      }

      try {
        await admin
          .from('profiles')
          .update({ consultant_shift: shift, updated_at: new Date().toISOString() })
          .eq('id', auth.user.id);
      } catch {
        // profiles.consultant_shift column may not exist in older schemas; user_metadata already persisted
      }
    }

    const userIdx = store.users.findIndex((u) => u.id === auth.user.id);
    if (userIdx >= 0) {
      store.users[userIdx].consultant_shift = shift;
      store.persist();
    }

    return NextResponse.json({ success: true, shift });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update consultant shift.' },
      { status: 500 }
    );
  }
}

