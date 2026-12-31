import { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveSupabaseKey } from '@/lib/supabase/client';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, verifyAuthCookieSignature } from '@/lib/security/auth-cookie';
import { UserProfile } from '@/types';

const PROFILE_AUTH_COLUMNS =
  'id, email, full_name, role, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access, assigned_course_ids';
const PROFILE_CACHE_TTL_MS = 180_000;
const PROFILE_CACHE_MAX_ENTRIES = 500;
const profileCache = new Map<string, { profile: UserProfile; expiresAt: number }>();

function getCachedProfile(userId: string): UserProfile | undefined {
  const entry = profileCache.get(userId);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    profileCache.delete(userId);
    return undefined;
  }
  return entry.profile;
}

function setCachedProfile(profile: UserProfile): void {
  if (!profile.id) return;
  if (profileCache.has(profile.id)) {
    profileCache.delete(profile.id);
  } else if (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
    const oldestKey = profileCache.keys().next().value;
    if (oldestKey !== undefined) {
      profileCache.delete(oldestKey);
    }
  }
  profileCache.set(profile.id, {
    profile,
    expiresAt: Date.now() + PROFILE_CACHE_TTL_MS,
  });
}

export function invalidateProfileCache(userId?: string | null, _email?: string | null): void {
  if (userId) profileCache.delete(userId);
}

/** Financial endpoints never accept a user ID, role, or tenant from request data. */
export async function authenticatePaymentRequest(request: NextRequest): Promise<UserProfile> {
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== request.nextUrl.origin) throw new Error('Forbidden: Invalid request origin.');
  }
  const allowReadCache = request.method === 'GET';
  let user: UserProfile | undefined;

  // 1. Fast-path: Verify HMAC-SHA256 signed session cookie first (unless Bearer token is explicitly provided)
  const bearerToken = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!bearerToken) {
    const value = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${AUTH_COOKIE_NAME}=`))?.slice(AUTH_COOKIE_NAME.length + 1);
    const signature = request.cookies.get(AUTH_SIG_COOKIE_NAME)?.value;
    const parsedCookie = request.cookies.get(AUTH_COOKIE_NAME)?.value;
    const signedValue = value && signature && await verifyAuthCookieSignature(value, signature) ? value
      : parsedCookie && signature && await verifyAuthCookieSignature(parsedCookie, signature) ? parsedCookie : null;

    if (signedValue) {
      const decoded = JSON.parse(decodeURIComponent(signedValue));
      const targetPayload = decoded.payload || decoded;
      const targetId = targetPayload.id;
      const targetEmail = targetPayload.email;
      const useLiveCache = allowReadCache && isLiveSupabaseEnabled();
      let matchedUser: UserProfile | undefined =
        useLiveCache && targetId ? getCachedProfile(targetId) : undefined;
      if (matchedUser?.role === 'student') {
        matchedUser = undefined;
      }

      if (!matchedUser) {
        if (isLiveSupabaseEnabled()) {
          const adminClient = createAdminClient();
          const isUuid = Boolean(targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId));
          if (isUuid) {
            const { data: profileById, error: profileByIdErr } = await adminClient
              .from('profiles')
              .select(PROFILE_AUTH_COLUMNS)
              .eq('id', targetId)
              .maybeSingle();
            if (!profileByIdErr && profileById) matchedUser = profileById as UserProfile;
          }
          if (!matchedUser && targetEmail) {
            const { data: profileByEmail, error: profileByEmailErr } = await adminClient
              .from('profiles')
              .select(PROFILE_AUTH_COLUMNS)
              .eq('email', targetEmail.toLowerCase())
              .maybeSingle();
            if (!profileByEmailErr && profileByEmail) matchedUser = profileByEmail as UserProfile;
          }
          if (matchedUser && matchedUser.is_active !== false && matchedUser.role !== 'student') {
            setCachedProfile(matchedUser);
          }
        } else {
          matchedUser = store.users.find((u) => u.id === targetId || (targetEmail && u.email?.toLowerCase() === targetEmail.toLowerCase()));
        }
      }

      if (matchedUser) {
        user = matchedUser;
        if (!user.tenant_id) user.tenant_id = 'default';
      }
    }
  }

  // 2. Fallback / Bearer token: Verify via Supabase Auth
  if (!user && isLiveSupabaseEnabled()) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const supabaseKey = resolveSupabaseKey(
      supabaseUrl,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    );
    const client = createServerClient(supabaseUrl, supabaseKey, {
      cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} },
    });
    const { data, error } = await client.auth.getUser(bearerToken);
    if (!error && data?.user) {
      let profileData: UserProfile | undefined = allowReadCache ? getCachedProfile(data.user.id) : undefined;
      if (!profileData) {
        const profile = await createAdminClient()
          .from('profiles')
          .select(PROFILE_AUTH_COLUMNS)
          .eq('id', data.user.id)
          .single();
        if (profile.error) {
          if (/invalid api key|invalid jwt/i.test(profile.error.message)) {
            throw new Error('Payment service configuration error: The server Supabase API key is invalid for the configured project. Contact your administrator.');
          }
          if (profile.error.code === 'PGRST116') throw new Error('Forbidden: Your account has no configured staff profile. Contact your administrator.');
          throw new Error('Payment service unavailable: Could not verify your staff profile. Contact your administrator or retry.');
        }
        if (!profile.data?.tenant_id) throw new Error('Forbidden: Tenant membership is not configured. Ask your administrator to apply the payment workflow migration and verify your profile membership.');
        profileData = profile.data as UserProfile;
        if (profileData.is_active !== false && profileData.role !== 'student') {
          setCachedProfile(profileData);
        }
      }
      user = profileData;
    }
  }

  if (!user) {
    throw new Error('Unauthorized: Signed session required.');
  }
  if (user.is_active === false) throw new Error('Unauthorized: Active user required.');

  if (user.role === 'student') {
    const normalizedEmail = user.email?.trim().toLowerCase();
    if (isLiveSupabaseEnabled()) {
      try {
        const adminClient = createAdminClient();
        const { data: stu } = await adminClient
          .from('students')
          .select('id, portal_access_status')
          .eq('user_id', user.id)
          .maybeSingle();
        if (stu?.portal_access_status === 'Revoked') {
          throw new Error('Forbidden: Portal access has been revoked.');
        }
        if (stu?.id) {
          const { data: activeRevoke } = await adminClient
            .from('student_access_rejoin_cases')
            .select('id')
            .eq('student_id', stu.id)
            .eq('access_status', 'Revoked')
            .in('rejoin_case_status', ['Pending Checklist Removal', 'Wants to Rejoin'])
            .limit(1)
            .maybeSingle();
          if (activeRevoke) {
            throw new Error('Forbidden: Portal access has been revoked.');
          }
        }
      } catch (err: any) {
        if (err?.message?.includes('Portal access has been revoked')) throw err;
      }
    } else {
      const localStudent = (store.students || []).find(
        (s) => s.user_id === user.id || (normalizedEmail && s.email?.trim().toLowerCase() === normalizedEmail)
      );
      if (localStudent?.portal_access_status === 'Revoked') {
        throw new Error('Forbidden: Portal access has been revoked.');
      }
      if (
        localStudent &&
        (store.studentAccessRejoinCases || []).some(
          (c) =>
            c.student_id === localStudent.id &&
            c.access_status === 'Revoked' &&
            (c.rejoin_case_status === 'Pending Checklist Removal' || c.rejoin_case_status === 'Wants to Rejoin')
        )
      ) {
        throw new Error('Forbidden: Portal access has been revoked.');
      }
    }
  }

  return user;
}
