import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { canAccessInstituteRecord, getActorAllowedInstitutes, isActorUnrestrictedInstitute, tenantId } from '@/lib/auth/tenant';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordAuditLog } from '@/lib/services/audit-service';
import { UserProfile, UserRole } from '@/types';
import { validatePhoneNumber } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:read',
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;
    const actorTenant = tenantId(actor);

    let usersList: UserProfile[] = [];
    if (isLiveSupabaseEnabled()) {
      const adminClient = createAdminClient();
      let query = adminClient.from('profiles').select('*').order('created_at', { ascending: false });
      if (actor.role !== 'super_admin') {
        query = query.eq('tenant_id', actorTenant);
      }
      const { data: profiles, error } = await query;
      if (error) {
        return NextResponse.json({ success: false, error: `Failed to fetch users: ${error.message}` }, { status: 500 });
      }
      usersList = (profiles || []) as UserProfile[];
    } else {
      store.hydrateFromDisk();
      usersList = [...(store.users || [])];
      if (actor.role !== 'super_admin') {
        usersList = usersList.filter((u) => tenantId(u) === actorTenant);
      }
    }

    if (!isActorUnrestrictedInstitute(actor)) {
      const allowed = new Set(getActorAllowedInstitutes(actor));
      usersList = usersList.filter((u) => {
        if (u.id === actor.id) return true;
        if (u.role === 'super_admin') return false;
        if (u.institute_id && allowed.has(u.institute_id)) return true;
        return Array.isArray(u.allowed_institutes) && u.allowed_institutes.some((i) => allowed.has(i));
      });
    }

    return NextResponse.json({
      success: true,
      users: usersList,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch users' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:write',
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actorTenant = tenantId(auth.user);

    const body = await req.json();
    const { email, full_name, role, phone, assigned_course_ids, institute_id, allowed_institutes, tenant_wide_access } = body;

    // Privilege Escalation Defense: Only Super Administrators can create Super Admin accounts
    if (role === 'super_admin' && auth.user.role !== 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Administrators can create Super Admin accounts.' },
        { status: 403 }
      );
    }

    if (!email || !full_name) {
      return NextResponse.json(
        { success: false, error: 'Email and Full Name are required.' },
        { status: 400 }
      );
    }

    const emailCheck = validateEmailAddress(email, 'Email address', true);
    if (!emailCheck.isValid) {
      return NextResponse.json(
        { success: false, error: emailCheck.error || 'Invalid email address.' },
        { status: 400 }
      );
    }
    const normalizedEmail = emailCheck.normalized!;

    // Check duplicate email (authoritative Supabase profiles when live, otherwise local store)
    if (isLiveSupabaseEnabled()) {
      const { data: existingProfile } = await createAdminClient()
        .from('profiles')
        .select('id')
        .eq('email', normalizedEmail)
        .maybeSingle();
      if (existingProfile) {
        return NextResponse.json(
          { success: false, error: 'A user account with this email address already exists.' },
          { status: 409 }
        );
      }
    } else if (store.users?.some((u) => u.email.toLowerCase() === normalizedEmail)) {
      return NextResponse.json(
        { success: false, error: 'A user account with this email address already exists.' },
        { status: 409 }
      );
    }

    let normalizedPhone: string | undefined = undefined;
    if (phone && typeof phone === 'string' && phone.trim()) {
      const pCheck = validatePhoneNumber('IN', phone, 'Phone number', false);
      if (!pCheck.isValid) {
        return NextResponse.json({ success: false, error: pCheck.error || 'Invalid phone number' }, { status: 400 });
      }
      normalizedPhone = pCheck.normalized || phone;
    }

    const resolvedInstituteId: string | undefined =
      typeof institute_id === 'string' && institute_id.trim()
        ? institute_id.trim()
        : auth.user.institute_id || undefined;
    const resolvedAllowedInstitutes: string[] = Array.isArray(allowed_institutes)
      ? Array.from(new Set(allowed_institutes.filter((v: any) => typeof v === 'string' && v.trim()).map((v: string) => v.trim())))
      : resolvedInstituteId
      ? [resolvedInstituteId]
      : [];
    const resolvedTenantWide = Boolean(tenant_wide_access && isActorUnrestrictedInstitute(auth.user));

    if (!isActorUnrestrictedInstitute(auth.user)) {
      const actorInsts = new Set(getActorAllowedInstitutes(auth.user));
      const requestedInsts = [resolvedInstituteId, ...resolvedAllowedInstitutes].filter(Boolean) as string[];
      if (requestedInsts.some((inst) => !actorInsts.has(inst)) || tenant_wide_access === true) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cannot assign institute scopes or tenant-wide access outside your own authority.' },
          { status: 403 }
        );
      }
    }

    let authUserId = `usr-${Date.now()}`;

    // 1. Supabase Auth Admin creation if live database is enabled
    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const { data: created, error: authError } = await adminClient.auth.admin.inviteUserByEmail(
          email.trim().toLowerCase(),
          {
            data: {
              full_name: full_name.trim(),
            },
          }
        );

        if (authError) {
          console.warn('[Users API] Supabase createUser error:', authError.message);
          return NextResponse.json(
            { success: false, error: `Supabase Auth error: ${authError.message}` },
            { status: 400 }
          );
        }

        if (created?.user) {
          authUserId = created.user.id;
          // Persist authoritative role & tenant in server-only app_metadata (never raw_user_meta_data)
          await adminClient.auth.admin.updateUserById(authUserId, {
            app_metadata: {
              role: role || 'trainer',
              tenant_id: actorTenant,
            },
          });
          const { error: profileUpsertError } = await adminClient.from('profiles').upsert({
            id: authUserId,
            email: email.trim().toLowerCase(),
            full_name: full_name.trim(),
            role: role || 'trainer',
            phone: normalizedPhone || null,
            tenant_id: actorTenant,
            institute_id: resolvedInstituteId || null,
            allowed_institutes: resolvedAllowedInstitutes,
            tenant_wide_access: resolvedTenantWide,
            assigned_course_ids: assigned_course_ids || [],
            is_active: true,
            updated_at: new Date().toISOString(),
          });
          if (profileUpsertError) {
            return NextResponse.json(
              { success: false, error: `Failed to provision user profile: ${profileUpsertError.message}` },
              { status: 500 }
            );
          }
        }
      } catch (err: any) {
        console.error('[Users API] Supabase provision exception:', err);
        return NextResponse.json(
          { success: false, error: `Failed to provision user identity: ${err?.message}` },
          { status: 500 }
        );
      }
    }

    // 2. Commit to store
    const newUser: UserProfile = {
      id: authUserId,
      tenant_id: actorTenant,
      email: email.trim().toLowerCase(),
      full_name: full_name.trim(),
      role: (role as UserRole) || 'trainer',
      phone: normalizedPhone || undefined,
      institute_id: resolvedInstituteId,
      allowed_institutes: resolvedAllowedInstitutes,
      tenant_wide_access: resolvedTenantWide,
      is_active: true,
      assigned_course_ids: assigned_course_ids || [],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    if (!store.users) store.users = [];
    store.users.push(newUser);
    store.persistSync();

    await recordAuditLog({
      user_id: auth.user.id,
      user_name: auth.user.full_name || 'Administrator',
      user_role: auth.user.role,
      action: 'USER_CREATED',
      module: 'USERS',
      record_id: newUser.id,
      new_value: newUser,
    });

    return NextResponse.json({
      success: true,
      user: newUser,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to create user' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:write',
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actorTenant = tenantId(auth.user);

    const body = await req.json();
    const { id, full_name, email, phone, role, is_active, assigned_course_ids, institute_id, allowed_institutes, tenant_wide_access } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'User ID is required.' },
        { status: 400 }
      );
    }

    let targetUser: UserProfile | undefined;
    if (isLiveSupabaseEnabled()) {
      const { data } = await createAdminClient().from('profiles').select('*').eq('id', id).maybeSingle();
      targetUser = data as UserProfile | undefined;
    } else {
      store.hydrateFromDisk();
      targetUser = (store.users || []).find((u) => u.id === id);
    }

    if (!targetUser) {
      return NextResponse.json(
        { success: false, error: 'User record not found.' },
        { status: 404 }
      );
    }

    // Tenant boundary enforcement
    if (auth.user.role !== 'super_admin' && tenantId(targetUser) !== actorTenant) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-tenant user modification prohibited.' },
        { status: 403 }
      );
    }

    // Defense 1: Non-Super-Admin cannot modify, edit, or deactivate a Super Admin account
    if (auth.user.role !== 'super_admin' && targetUser.role === 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrators are not authorized to modify Super Administrator accounts.' },
        { status: 403 }
      );
    }

    // Defense 2: Non-Super-Admin cannot assign the super_admin role (privilege escalation)
    if (auth.user.role !== 'super_admin' && role === 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Administrators can grant or elevate users to the Super Admin role.' },
        { status: 403 }
      );
    }

    // Institute boundary enforcement for institute-scoped admins
    if (!isActorUnrestrictedInstitute(auth.user) && targetUser.id !== auth.user.id) {
      if (!canAccessInstituteRecord(auth.user, { tenant_id: tenantId(targetUser), institute_id: targetUser.institute_id })) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cross-institute user modification prohibited.' },
          { status: 403 }
        );
      }
      if (tenant_wide_access === true) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only super_admin or tenant-wide admins may grant tenant-wide access.' },
          { status: 403 }
        );
      }
      const actorInsts = new Set(getActorAllowedInstitutes(auth.user));
      const requestedInsts = [
        typeof institute_id === 'string' ? institute_id.trim() : undefined,
        ...(Array.isArray(allowed_institutes) ? allowed_institutes : []),
      ].filter((v): v is string => Boolean(v && v.trim()));
      if (requestedInsts.some((inst) => !actorInsts.has(inst))) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cannot grant access to institutes outside your own scope.' },
          { status: 403 }
        );
      }
    }

    const idx = (store.users || []).findIndex((u) => u.id === id);

    // Defense 3: Admin self-demotion & self-role-change defense
    // Admin cannot change their own role to any other role (demotion or promotion)
    if (id === auth.user.id && role !== undefined && role !== targetUser.role) {
      return NextResponse.json(
        { success: false, error: 'Self-Demotion Blocked: You cannot modify administrator rights on your own active account.' },
        { status: 403 }
      );
    }

    // Defense 4: Self-deactivation defense
    if (id === auth.user.id && is_active === false) {
      return NextResponse.json(
        { success: false, error: 'Action Prohibited: You cannot deactivate your own active session account.' },
        { status: 403 }
      );
    }

    let normalizedPhone = phone;
    if (phone !== undefined && phone !== null && typeof phone === 'string' && phone.trim()) {
      const pCheck = validatePhoneNumber('IN', phone, 'Phone number', false);
      if (!pCheck.isValid) {
        return NextResponse.json({ success: false, error: pCheck.error || 'Invalid phone number' }, { status: 400 });
      }
      normalizedPhone = pCheck.normalized || phone;
    }

    let normalizedEmail = targetUser.email;
    if (email !== undefined) {
      const emailCheck = validateEmailAddress(email, 'Email address', true);
      if (!emailCheck.isValid) {
        return NextResponse.json({ success: false, error: emailCheck.error || 'Invalid email address.' }, { status: 400 });
      }
      normalizedEmail = emailCheck.normalized!;
      if (store.users?.some((u) => u.id !== id && u.email.toLowerCase() === normalizedEmail)) {
        return NextResponse.json({ success: false, error: 'Another user account already uses this email address.' }, { status: 409 });
      }
    }

    const oldUser = { ...targetUser };
    const updatedUser: UserProfile = {
      ...targetUser,
      full_name: full_name !== undefined ? full_name : targetUser.full_name,
      email: normalizedEmail,
      phone: phone !== undefined ? normalizedPhone : targetUser.phone,
      role: role !== undefined ? (role as UserRole) : targetUser.role,
      is_active: is_active !== undefined ? is_active : targetUser.is_active,
      assigned_course_ids: assigned_course_ids !== undefined ? assigned_course_ids : targetUser.assigned_course_ids,
      institute_id: institute_id !== undefined ? (institute_id || undefined) : targetUser.institute_id,
      allowed_institutes: allowed_institutes !== undefined ? allowed_institutes : targetUser.allowed_institutes,
      tenant_wide_access: tenant_wide_access !== undefined ? Boolean(tenant_wide_access) : targetUser.tenant_wide_access,
      updated_at: new Date().toISOString(),
    };

    // 1. Supabase Auth & DB profile update if live
    if (isLiveSupabaseEnabled()) {
      const adminClient = createAdminClient();
      const authUpdates: any = {
        app_metadata: {
          role: updatedUser.role,
          tenant_id: tenantId(updatedUser),
        },
        user_metadata: {
          full_name: updatedUser.full_name,
        },
      };
      if (email) authUpdates.email = normalizedEmail;
      const { error: authErr } = await adminClient.auth.admin.updateUserById(id, authUpdates);
      if (authErr) {
        return NextResponse.json({ success: false, error: `Auth update failed: ${authErr.message}` }, { status: 500 });
      }

      const { error: profErr } = await adminClient.from('profiles').update({
        email: updatedUser.email,
        full_name: updatedUser.full_name,
        role: updatedUser.role,
        phone: updatedUser.phone,
        is_active: updatedUser.is_active,
        institute_id: updatedUser.institute_id || null,
        allowed_institutes: updatedUser.allowed_institutes || [],
        tenant_wide_access: Boolean(updatedUser.tenant_wide_access),
        assigned_course_ids: updatedUser.assigned_course_ids || [],
        updated_at: updatedUser.updated_at,
      }).eq('id', id);
      if (profErr) {
        return NextResponse.json({ success: false, error: `Profile update failed: ${profErr.message}` }, { status: 500 });
      }

      if (updatedUser.is_active === false || updatedUser.role !== oldUser.role) {
        await adminClient.auth.admin.signOut(id, 'global').catch(() => {});
      }
    }

    if (idx !== -1) {
      store.users[idx] = updatedUser;
    } else {
      store.users.push(updatedUser);
    }
    store.persistSync();

    const action = is_active !== undefined && is_active !== oldUser.is_active
      ? (is_active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED')
      : 'USER_UPDATED';

    await recordAuditLog({
      user_id: auth.user.id,
      user_name: auth.user.full_name || 'Administrator',
      user_role: auth.user.role,
      action,
      module: 'USERS',
      record_id: id,
      old_value: oldUser,
      new_value: updatedUser,
    });

    return NextResponse.json({
      success: true,
      user: updatedUser,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update user' },
      { status: 500 }
    );
  }
}
