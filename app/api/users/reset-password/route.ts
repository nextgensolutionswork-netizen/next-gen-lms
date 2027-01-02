import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { invalidateProfileCache } from '@/lib/auth/payment-session';
import { revokeAuthSessionPersistent } from '@/lib/security/auth-cookie';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import { recordAuditLog } from '@/lib/services/audit-service';
import type { UserProfile } from '@/types';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate administrative session
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const { user_id, new_password } = body;

    if (!user_id || !new_password) {
      return NextResponse.json(
        { success: false, error: 'User ID and new password are required.' },
        { status: 400 }
      );
    }

    if (new_password.length < 8) {
      return NextResponse.json(
        { success: false, error: 'Password must be at least 8 characters long.' },
        { status: 400 }
      );
    }

    let targetUser: UserProfile | undefined = (store.users || []).find((u) => u.id === user_id);
    if (!targetUser && isLiveSupabaseEnabled()) {
      const { data: dbProfile } = await createAdminClient()
        .from('profiles')
        .select(PROFILE_AUTH_COLUMNS)
        .eq('id', user_id)
        .maybeSingle();
      if (dbProfile) targetUser = dbProfile as UserProfile;
    }
    if (!targetUser) {
      return NextResponse.json(
        { success: false, error: 'Target user record not found.' },
        { status: 404 }
      );
    }

    // MST-008: Non-Super-Admin cannot reset passwords for users belonging to another tenant
    if (auth.user.role !== 'super_admin' && tenantId(targetUser) !== tenantId(auth.user)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrators cannot reset passwords for user accounts in another tenant.' },
        { status: 403 }
      );
    }

    // Security Defense: Non-Super-Admin cannot reset credentials for Super Admin accounts
    if (auth.user.role !== 'super_admin' && targetUser.role === 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrators are not authorized to reset credentials for Super Administrator accounts.' },
        { status: 403 }
      );
    }

    // 2. Call Supabase Auth Admin API if live database is enabled
    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const { error: resetErr } = await adminClient.auth.admin.updateUserById(user_id, {
          password: new_password,
        });

        if (resetErr) {
          console.warn('[PasswordReset API] Supabase updateUserById error:', resetErr.message);
          return NextResponse.json(
            { success: false, error: `Supabase password update failed: ${resetErr.message}` },
            { status: 400 }
          );
        }
      } catch (err: any) {
        console.error('[PasswordReset API] Supabase admin exception:', err);
        return NextResponse.json(
          { success: false, error: `Failed to reset password via Supabase Auth: ${err?.message}` },
          { status: 500 }
        );
      }
    }

    // 3. Clear mandatory password change state, update store timestamp, and invalidate cached profile + existing sessions
    if (isLiveSupabaseEnabled()) {
      const { error: clearFlagErr } = await createAdminClient()
        .from('profiles')
        .update({ must_change_password: false, updated_at: new Date().toISOString() })
        .eq('id', user_id);
      if (clearFlagErr) {
        return NextResponse.json(
          { success: false, error: 'Password updated, but activation state could not be cleared.' },
          { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    }
    targetUser.must_change_password = false;
    targetUser.updated_at = new Date().toISOString();
    store.persistSync();
    invalidateProfileCache(user_id, targetUser.email);
    try {
      await revokeAuthSessionPersistent([`pwreset:${user_id}`], {
        userId: user_id,
        reason: 'password_reset',
      });
    } catch {
      return NextResponse.json(
        { success: false, error: 'Password updated, but session invalidation failed. Retry reset to invalidate active sessions.' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    // 4. Record tamper-evident audit trail
    await recordAuditLog({
      user_id: auth.user.id,
      user_name: auth.user.full_name || 'Administrator',
      user_role: auth.user.role,
      action: 'PASSWORD_RESET',
      module: 'SECURITY',
      record_id: user_id,
      new_value: {
        reset_by: auth.user.id,
        user_email: targetUser.email,
        timestamp: new Date().toISOString(),
      },
    });

    return NextResponse.json(
      {
        success: true,
        message: `Password successfully updated for ${targetUser.email}`,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Internal error processing password reset' },
      { status: 500 }
    );
  }
}
