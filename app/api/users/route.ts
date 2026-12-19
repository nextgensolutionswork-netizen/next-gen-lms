import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { invalidateProfileCache } from '@/lib/auth/payment-session';
import { isCourseRestrictedRole, normalizeCourseScopeIds } from '@/lib/auth/rbac';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordAuditLog } from '@/lib/services/audit-service';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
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

    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const { data: profiles, error } = await adminClient
          .from('profiles')
          .select(PROFILE_AUTH_COLUMNS)
          .order('created_at', { ascending: false });

        if (!error && profiles && profiles.length > 0) {
          store.users = profiles as UserProfile[];
        }
      } catch (err: any) {
        console.warn('[Users API] Supabase query warning, serving local store:', err?.message);
      }
    }

    return NextResponse.json({
      success: true,
      users: store.users || [],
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
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const { email, full_name, role, phone, assigned_course_ids, password } = body;
    const effectiveRole = (role as UserRole) || 'trainer';
    const normalizedCourseIds = isCourseRestrictedRole(effectiveRole)
      ? normalizeCourseScopeIds(assigned_course_ids)
      : [];

    if (isCourseRestrictedRole(effectiveRole) && normalizedCourseIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'At least one course scope must be assigned for this role.' },
        { status: 400 }
      );
    }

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

    let authUserId = `usr-${Date.now()}`;
    let generatedPassword: string | undefined = undefined;
    const trimmedPassword = typeof password === 'string' ? password.trim() : '';
    if (trimmedPassword && trimmedPassword.length < 8) {
      return NextResponse.json(
        { success: false, error: 'Password must be at least 8 characters long.' },
        { status: 400 }
      );
    }

    // 1. Supabase Auth Admin creation if live database is enabled
    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const userMetadata = {
          full_name: full_name.trim(),
          role: role || 'trainer',
          phone: normalizedPhone || '',
          assigned_course_ids: normalizedCourseIds,
        };

        let createdUser: { id: string } | null = null;
        let authError: { message: string } | null = null;

        if (trimmedPassword) {
          const res = await adminClient.auth.admin.createUser({
            email: normalizedEmail,
            password: trimmedPassword,
            email_confirm: true,
            user_metadata: userMetadata,
          });
          createdUser = res.data?.user || null;
          authError = res.error;
        } else {
          const inviteRes = await adminClient.auth.admin.inviteUserByEmail(normalizedEmail, {
            data: userMetadata,
          });
          createdUser = inviteRes.data?.user || null;
          authError = inviteRes.error;

          // Fallback to direct confirmed user creation when Supabase invite email fails (e.g. SMTP rate limit)
          if (authError && !/already\s+(been\s+)?registered|exists/i.test(authError.message)) {
            const fallbackPassword = `TempPass@${Math.floor(100000 + Math.random() * 900000)}`;
            const createRes = await adminClient.auth.admin.createUser({
              email: normalizedEmail,
              password: fallbackPassword,
              email_confirm: true,
              user_metadata: userMetadata,
            });
            if (!createRes.error && createRes.data?.user) {
              createdUser = createRes.data.user;
              authError = null;
              generatedPassword = fallbackPassword;
            } else if (createRes.error) {
              authError = createRes.error;
            }
          }
        }

        if (authError) {
          console.warn('[Users API] Supabase createUser error:', authError.message);
          return NextResponse.json(
            { success: false, error: `Supabase Auth error: ${authError.message}` },
            { status: 400 }
          );
        }

        if (createdUser) {
          authUserId = createdUser.id;
          const { error: profileUpsertError } = await adminClient.from('profiles').upsert({
            id: authUserId,
            email: normalizedEmail,
            full_name: full_name.trim(),
            role: role || 'trainer',
            phone: normalizedPhone || null,
            tenant_id: auth.user.tenant_id || 'default',
            assigned_course_ids: normalizedCourseIds,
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
      email: email.trim().toLowerCase(),
      full_name: full_name.trim(),
      role: (role as UserRole) || 'trainer',
      phone: normalizedPhone || undefined,
      is_active: true,
      assigned_course_ids: normalizedCourseIds,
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
      ...(generatedPassword ? { generated_password: generatedPassword } : {}),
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
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'users:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const { id, full_name, email, phone, role, is_active, assigned_course_ids } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'User ID is required.' },
        { status: 400 }
      );
    }

    let idx = (store.users || []).findIndex((u) => u.id === id);
    if (idx === -1 && isLiveSupabaseEnabled()) {
      const { data: dbProfile } = await createAdminClient()
        .from('profiles')
        .select(PROFILE_AUTH_COLUMNS)
        .eq('id', id)
        .maybeSingle();
      if (dbProfile) {
        if (!store.users) store.users = [];
        store.users.push(dbProfile as UserProfile);
        idx = store.users.length - 1;
      }
    }
    if (idx === -1) {
      return NextResponse.json(
        { success: false, error: 'User record not found.' },
        { status: 404 }
      );
    }

    const targetUser = store.users[idx];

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

    let normalizedEmail = store.users[idx].email;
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

    const oldUser = { ...store.users[idx] };
    const nextRole = role !== undefined ? (role as UserRole) : store.users[idx].role;
    const nextCourseIds =
      assigned_course_ids !== undefined
        ? isCourseRestrictedRole(nextRole)
          ? normalizeCourseScopeIds(assigned_course_ids)
          : []
        : isCourseRestrictedRole(nextRole)
        ? normalizeCourseScopeIds(store.users[idx].assigned_course_ids)
        : [];

    if (isCourseRestrictedRole(nextRole) && assigned_course_ids !== undefined && nextCourseIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'At least one course scope must be assigned for this role.' },
        { status: 400 }
      );
    }

    const updatedUser: UserProfile = {
      ...store.users[idx],
      full_name: full_name !== undefined ? full_name : store.users[idx].full_name,
      email: normalizedEmail,
      phone: phone !== undefined ? normalizedPhone : store.users[idx].phone,
      role: nextRole,
      is_active: is_active !== undefined ? is_active : store.users[idx].is_active,
      assigned_course_ids: nextCourseIds,
      updated_at: new Date().toISOString(),
    };

    // 1. Supabase Auth + profiles + user_course_scopes update if live
    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const authUpdates: any = {};
        if (email) authUpdates.email = email.trim().toLowerCase();
        authUpdates.user_metadata = {
          full_name: updatedUser.full_name,
          role: updatedUser.role,
          phone: updatedUser.phone,
          assigned_course_ids: updatedUser.assigned_course_ids,
        };
        await adminClient.auth.admin.updateUserById(id, authUpdates);

        await adminClient.from('profiles').update({
          email: updatedUser.email,
          full_name: updatedUser.full_name,
          role: updatedUser.role,
          phone: updatedUser.phone,
          is_active: updatedUser.is_active,
          assigned_course_ids: updatedUser.assigned_course_ids,
          updated_at: updatedUser.updated_at,
        }).eq('id', id);

        // Propagate staff name changes across denormalized records
        if (updatedUser.full_name && updatedUser.full_name !== oldUser.full_name) {
          const newName = updatedUser.full_name;
          await Promise.allSettled([
            adminClient.from('leads').update({ counsellor_name: newName }).eq('counsellor_id', id),
            adminClient.from('admissions').update({ counsellor_name: newName }).eq('counsellor_id', id),
            adminClient.from('student_fees').update({ counsellor_name: newName }).eq('counsellor_id', id),
            adminClient.from('student_payments').update({ counsellor_name: newName }).eq('counsellor_id', id),
            adminClient.from('onboarding_cases').update({ assigned_staff_name: newName }).eq('assigned_staff_id', id),
            adminClient.from('student_dashboard_profiles').update({ consultant_name: newName }).eq('consultant_id', id),
            adminClient.from('mock_interview_slots').update({ consultant_name: newName }).eq('consultant_id', id),
          ]);
        }

        if (assigned_course_ids !== undefined) {
          try {
            await adminClient.from('user_course_scopes').delete().eq('user_id', id);
            if (nextCourseIds.length > 0) {
              await adminClient.from('user_course_scopes').insert(
                nextCourseIds.map((courseId) => ({
                  user_id: id,
                  course_id: courseId,
                  tenant_id: updatedUser.tenant_id || auth.user.tenant_id || 'default',
                  assigned_by: auth.user.id,
                }))
              );
            }
          } catch {
            // Normalized join table may not be migrated yet; profiles.assigned_course_ids remains authoritative.
          }
        }
      } catch (err: any) {
        console.warn('[Users API] Supabase updateUser warning:', err?.message);
      }
    }

    invalidateProfileCache(id, updatedUser.email);
    invalidateProfileCache(id, oldUser.email);

    store.users[idx] = updatedUser;
    store.persistSync();

    const prevCourses = normalizeCourseScopeIds(oldUser.assigned_course_ids);
    const courseScopeChanged =
      prevCourses.length !== nextCourseIds.length ||
      prevCourses.some((cid, i) => cid !== nextCourseIds[i]);
    if (courseScopeChanged) {
      await recordAuditLog({
        user_id: auth.user.id,
        user_name: auth.user.full_name || 'Administrator',
        user_role: auth.user.role,
        tenant_id: auth.user.tenant_id || 'default',
        action: 'USER_COURSE_SCOPE_UPDATED',
        module: 'USERS',
        record_id: id,
        old_value: { assigned_course_ids: prevCourses },
        new_value: { assigned_course_ids: nextCourseIds },
      });
    }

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
