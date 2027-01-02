import { cache } from 'react';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveSupabaseKey } from '@/lib/supabase/client';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  verifyAuthCookieSignature,
} from '@/lib/security/auth-cookie';
import type { UserProfile, UserRole } from '@/types';

const USER_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'accountant',
  'counsellor',
  'counsellor_lead',
  'trainer',
  'placement_coordinator',
  'support',
  'onboarding_team',
  'consultant',
  'student',
];

function isUserRole(role: unknown): role is UserRole {
  return typeof role === 'string' && USER_ROLES.includes(role as UserRole);
}

const PROFILE_COLUMNS =
  'id, email, full_name, role, avatar_url, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access, assigned_course_ids, branch_id, created_at, updated_at';

function sanitizeUserProfile(raw: any): UserProfile | null {
  if (!raw || !raw.id || !raw.email || !isUserRole(raw.role) || raw.is_active === false) {
    return null;
  }
  return {
    id: String(raw.id),
    email: String(raw.email),
    full_name: String(raw.full_name || raw.email.split('@')[0] || 'User'),
    role: raw.role,
    avatar_url: raw.avatar_url ?? undefined,
    is_active: true,
    tenant_id: raw.tenant_id || 'default',
    institute_id: raw.institute_id ?? undefined,
    allowed_institutes: Array.isArray(raw.allowed_institutes) ? raw.allowed_institutes : undefined,
    tenant_wide_access: typeof raw.tenant_wide_access === 'boolean' ? raw.tenant_wide_access : undefined,
    assigned_course_ids: Array.isArray(raw.assigned_course_ids) ? raw.assigned_course_ids : undefined,
    branch_id: raw.branch_id ?? undefined,
    created_at: raw.created_at || new Date().toISOString(),
    updated_at: raw.updated_at || new Date().toISOString(),
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SERVER_PROFILE_CACHE_TTL_MS = 60_000;
const serverProfileCache = new Map<string, { profile: UserProfile; expiresAt: number }>();

function getCachedServerProfile(key: string): UserProfile | null {
  const entry = serverProfileCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    serverProfileCache.delete(key);
    return null;
  }
  return entry.profile;
}

function setCachedServerProfile(profile: UserProfile): void {
  const expiresAt = Date.now() + SERVER_PROFILE_CACHE_TTL_MS;
  serverProfileCache.set(profile.id, { profile, expiresAt });
  if (profile.email) {
    serverProfileCache.set(profile.email.toLowerCase(), { profile, expiresAt });
  }
}

/**
 * Verifies the authenticated user on the server (deduplicated per request via React.cache).
 * Never trusts unsigned cookies or client-supplied roles/tenants.
 * Never returns tokens, secrets, or password hashes.
 */
export const getServerAuthenticatedUser = cache(async (): Promise<UserProfile | null> => {
  try {
    const cookieStore = await cookies();
    const rawCookie = cookieStore.get(AUTH_COOKIE_NAME)?.value;
    const sigCookie = cookieStore.get(AUTH_SIG_COOKIE_NAME)?.value;

    if (rawCookie && sigCookie) {
      let valid = false;
      try {
        let decodedOnce = rawCookie;
        try {
          decodedOnce = decodeURIComponent(rawCookie);
        } catch {}
        valid =
          (await verifyAuthCookieSignature(rawCookie, sigCookie)) ||
          (await verifyAuthCookieSignature(decodedOnce, sigCookie)) ||
          (await verifyAuthCookieSignature(encodeURIComponent(rawCookie), sigCookie));
      } catch {
        valid = false;
      }

      if (valid) {
        let decodedStr = rawCookie;
        try {
          decodedStr = decodeURIComponent(rawCookie);
          if (decodedStr.startsWith('%7B')) decodedStr = decodeURIComponent(decodedStr);
        } catch {}
        const parsed = JSON.parse(decodedStr);
        const payload =
          parsed && typeof parsed === 'object' && parsed.payload && typeof parsed.payload === 'object'
            ? parsed.payload
            : parsed;
        const targetId = payload?.id ? String(payload.id) : '';
        const targetEmail = payload?.email ? String(payload.email).toLowerCase() : '';

        const cachedProfile =
          (targetId ? getCachedServerProfile(targetId) : null) ||
          (targetEmail ? getCachedServerProfile(targetEmail) : null);
        if (cachedProfile) {
          return cachedProfile;
        }

        if (isLiveSupabaseEnabled()) {
          try {
            const adminClient = createAdminClient();
            let profileRow: any = null;
            let queryError: any = null;
            if (targetId && UUID_REGEX.test(targetId)) {
              const { data, error } = await adminClient
                .from('profiles')
                .select(PROFILE_COLUMNS)
                .eq('id', targetId)
                .maybeSingle();
              if (error) queryError = error;
              if (data) profileRow = data;
            }
            if (!profileRow && targetEmail) {
              const { data, error } = await adminClient
                .from('profiles')
                .select(PROFILE_COLUMNS)
                .eq('email', targetEmail)
                .maybeSingle();
              if (error) queryError = error;
              if (data) profileRow = data;
            }
            if (profileRow) {
              const sanitized = sanitizeUserProfile(profileRow);
              if (sanitized) setCachedServerProfile(sanitized);
              return sanitized;
            }
            // If the DB lookup errored (e.g. missing/invalid service key or transient network error)
            // or the signed cookie belongs to a non-UUID account, trust the verified HMAC payload
            // instead of bouncing the user into a /login redirect loop.
            if (queryError || !UUID_REGEX.test(targetId)) {
              if (queryError) {
                console.warn('[ServerSession] profiles lookup failed, using verified signed cookie payload:', queryError.message);
              }
              return sanitizeUserProfile(payload);
            }
            return null;
          } catch (adminErr: any) {
            console.warn('[ServerSession] createAdminClient fallback to verified signed cookie:', adminErr?.message);
            return sanitizeUserProfile(payload);
          }
        }

        return sanitizeUserProfile(payload);
      }
    }

    // Fallback: verify Supabase SSR session if signed cookie is absent
    if (isLiveSupabaseEnabled()) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = resolveSupabaseKey(
        supabaseUrl || '',
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
      );
      if (supabaseUrl && supabaseKey) {
        const supabase = createServerClient(supabaseUrl, supabaseKey, {
          cookies: {
            getAll: () => cookieStore.getAll(),
            setAll: () => {},
          },
        });
        const { data, error } = await supabase.auth.getUser();
        if (!error && data?.user) {
          const { data: profileRow } = await createAdminClient()
            .from('profiles')
            .select(PROFILE_COLUMNS)
            .eq('id', data.user.id)
            .maybeSingle();
          return sanitizeUserProfile(profileRow);
        }
      }
    }
  } catch {
    return null;
  }

  return null;
});
