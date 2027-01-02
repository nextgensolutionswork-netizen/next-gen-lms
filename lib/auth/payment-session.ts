import { NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveSupabaseKey } from '@/lib/supabase/client';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  getSessionRevocationKey,
  isAuthSessionExpired,
  isAuthSessionRevokedPersistent,
  isUserSessionInvalidatedByPasswordResetPersistent,
  verifyAuthCookieSignature,
} from '@/lib/security/auth-cookie';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import { UserProfile } from '@/types';

const PROFILE_CACHE_TTL_MS = 10_000;
const profileCache = new Map<string, { profile: UserProfile; expiresAt: number }>();

function getCachedProfile(key: string): UserProfile | undefined {
  const entry = profileCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    profileCache.delete(key);
    return undefined;
  }
  return entry.profile;
}

function setCachedProfile(profile: UserProfile): void {
  if (profileCache.size > 500) {
    profileCache.clear();
  }
  const expiresAt = Date.now() + PROFILE_CACHE_TTL_MS;
  if (profile.id) profileCache.set(`id:${profile.id}`, { profile, expiresAt });
  if (profile.email) profileCache.set(`email:${profile.email.toLowerCase()}`, { profile, expiresAt });
}

export function invalidateProfileCache(userId?: string | null, email?: string | null): void {
  if (userId) profileCache.delete(`id:${userId}`);
  if (email) profileCache.delete(`email:${email.toLowerCase()}`);
}

function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * OBS-MST019-01: Deterministic identity resolution for in-memory user stores.
 * - Authoritative user ID strictly takes precedence and is independent of array order.
 * - Duplicate authoritative IDs fail closed (returns undefined).
 * - Unknown authoritative IDs NEVER fall back to email matching.
 * - Email fallback applies ONLY when no authoritative ID is present and matches exactly one user.
 */
export function resolveLocalUserIdentity(
  users: UserProfile[],
  targetId: unknown,
  targetEmail: unknown
): UserProfile | undefined {
  const id = typeof targetId === 'string' ? targetId.trim() : '';
  const email = normalizeEmail(targetEmail);

  if (id) {
    const idMatches = (users || []).filter((u) => u && u.id === id);
    if (idMatches.length !== 1) {
      return undefined;
    }
    return idMatches[0];
  }

  if (email) {
    const emailMatches = (users || []).filter((u) => u && normalizeEmail(u.email) === email);
    if (emailMatches.length !== 1) {
      return undefined;
    }
    return emailMatches[0];
  }

  return undefined;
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

    if (signedValue && signature) {
      const decoded = JSON.parse(decodeURIComponent(signedValue));
      const targetPayload = decoded.payload || decoded;
      // MST-018: Reject expired or persistently revoked sessions even when HMAC signature is valid
      const targetId = typeof targetPayload.id === 'string' ? targetPayload.id.trim() : '';
      if (
        isAuthSessionExpired(targetPayload) ||
        (await isAuthSessionRevokedPersistent([
          getSessionRevocationKey(targetPayload, signature),
          getSessionRevocationKey(null, signature),
        ])) ||
        (targetId &&
          (await isUserSessionInvalidatedByPasswordResetPersistent(targetId, targetPayload.iat)))
      ) {
        throw new Error('Unauthorized: Session has expired or been revoked.');
      }
      const targetEmail = normalizeEmail(targetPayload.email);
      const useLiveCache = allowReadCache && isLiveSupabaseEnabled();
      let matchedUser: UserProfile | undefined =
        useLiveCache
          ? (targetId
              ? getCachedProfile(`id:${targetId}`)
              : targetEmail
                ? getCachedProfile(`email:${targetEmail}`)
                : undefined)
          : undefined;
      if (matchedUser?.role === 'student') {
        matchedUser = undefined;
      }

      if (!matchedUser) {
        if (isLiveSupabaseEnabled()) {
          const adminClient = createAdminClient();
          const isUuid = Boolean(targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId));
          if (targetId) {
            if (isUuid) {
              const { data: profileById } = await adminClient.from('profiles').select(PROFILE_AUTH_COLUMNS).eq('id', targetId).maybeSingle();
              if (profileById) matchedUser = profileById as UserProfile;
            } else if (targetEmail) {
              // Non-UUID legacy identifier: accept email lookup ONLY when exactly one row matches AND its id matches targetId
              const { data: profilesByEmail } = await adminClient.from('profiles').select(PROFILE_AUTH_COLUMNS).eq('email', targetEmail).limit(2);
              if (Array.isArray(profilesByEmail) && profilesByEmail.length === 1 && profilesByEmail[0].id === targetId) {
                matchedUser = profilesByEmail[0] as UserProfile;
              }
            }
            // OBS-MST019-01: Never fall back to email when an authoritative targetId was supplied
          } else if (targetEmail) {
            const { data: profilesByEmail } = await adminClient.from('profiles').select(PROFILE_AUTH_COLUMNS).eq('email', targetEmail).limit(2);
            if (Array.isArray(profilesByEmail) && profilesByEmail.length === 1) {
              matchedUser = profilesByEmail[0] as UserProfile;
            }
          }
          if (matchedUser && matchedUser.is_active !== false && matchedUser.role !== 'student') {
            setCachedProfile(matchedUser);
          }
        } else {
          matchedUser = resolveLocalUserIdentity(store.users, targetId, targetEmail);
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
      let profileData: UserProfile | undefined = allowReadCache ? getCachedProfile(`id:${data.user.id}`) : undefined;
      if (!profileData) {
        const profile = await createAdminClient().from('profiles').select(PROFILE_AUTH_COLUMNS).eq('id', data.user.id).single();
        if (profile.error) {
          if (/invalid api key|invalid jwt/i.test(profile.error.message)) {
            throw new Error('Payment service configuration error: The server Supabase API key is invalid for the configured project. Contact your administrator.');
          }
          if (profile.error.code === 'PGRST116') throw new Error('Forbidden: Your account has no configured staff profile. Contact your administrator.');
          throw new Error('Payment service unavailable: Could not verify your staff profile. Contact your administrator or retry.');
        }
        if (!profile.data?.tenant_id) throw new Error('Forbidden: Tenant membership is not configured. Ask your administrator to apply the payment workflow migration and verify your profile membership.');
        profileData = profile.data as UserProfile;
        setCachedProfile(profileData);
      }
      user = profileData;
    }
  }

  if (!user) {
    throw new Error('Unauthorized: Signed session required.');
  }
  if (user.is_active === false) throw new Error('Unauthorized: Active user required.');

  // OBS-MST030-02: Server-enforced mandatory password change restriction.
  // Allow only narrowly scoped auth/recovery/logout endpoints until cleared server-side.
  if (user.must_change_password === true) {
    const pathname = request.nextUrl?.pathname || '';
    const ALLOWED_PENDING_ACTIVATION_PATHS = new Set([
      '/api/auth/logout',
      '/api/auth/session',
      '/api/auth/change-password',
      '/api/users/reset-password',
    ]);
    if (!ALLOWED_PENDING_ACTIVATION_PATHS.has(pathname)) {
      throw new Error(
        'Forbidden: Password change required before accessing protected resources. [PASSWORD_CHANGE_REQUIRED]'
      );
    }
  }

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
      const localStudent =
        (store.students || []).find((s) => s.user_id === user.id) ||
        (normalizedEmail
          ? (store.students || []).find(
              (s) => !s.user_id && s.email?.trim().toLowerCase() === normalizedEmail
            )
          : undefined);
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
