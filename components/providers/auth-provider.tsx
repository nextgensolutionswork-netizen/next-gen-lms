'use client';

import { resetLeadCache } from '@/lib/services/lead-cache';
import { clearAllReferenceCaches } from '@/lib/services/reference-cache';
import { clearInstituteFilterCache } from '@/components/ui/institute-filter-dropdown';
import { clearNotificationBellCache } from '@/components/layout/notification-bell';
import { clearSidebarTicketCountCache } from '@/components/layout/sidebar';
import { syncManager } from '@/lib/services/sync-manager';
import * as React from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { UserProfile, UserRole, Permission } from '@/types';
import { ROLE_PERMISSIONS, hasPermission as checkRbacPermission, getSafeRedirectUrl } from '@/lib/auth/rbac';
import { validateLoginPreflight } from '@/lib/auth/credentials';
export { validateLoginPreflight };
import { getDb, isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
} from '@/lib/security/auth-cookie';

export interface AuthContextType {
  user: UserProfile | null;
  role: UserRole;
  avatar: string;
  permissions: Permission[];
  permissionMatrix: Record<Permission, boolean>;
  isLoading: boolean;
  login: (email: string, password?: string, redirectTo?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  switchRole: (role: UserRole) => void;
  hasPermission: (permission: Permission) => boolean;
  hydrateServerUser: (serverUser: UserProfile) => void;
}

const AuthContext = React.createContext<AuthContextType | undefined>(undefined);

let memoryCookieStorage = '';
let memorySigCookieStorage = '';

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

const inFlightProfileLoads = new Map<string, Promise<UserProfile | null>>();
let inFlightAuthGetUser: Promise<any> | null = null;

function getSharedAuthUser(db: ReturnType<typeof getDb>) {
  if (!inFlightAuthGetUser) {
    inFlightAuthGetUser = db.auth.getUser().finally(() => {
      inFlightAuthGetUser = null;
    });
  }
  return inFlightAuthGetUser;
}

async function loadApplicationProfile(
  db: ReturnType<typeof getDb>,
  authUser: {
    id: string;
    email?: string;
    user_metadata?: Record<string, unknown>;
    created_at?: string;
  }
): Promise<UserProfile | null> {
  const existingFlight = inFlightProfileLoads.get(authUser.id);
  if (existingFlight) {
    return existingFlight;
  }

  const loadPromise = (async (): Promise<UserProfile | null> => {
  try {
    const { data, error } = await db
      .from('profiles')
      .select(
        'id, email, full_name, role, avatar_url, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access, assigned_course_ids, branch_id, created_at, updated_at'
      )
      .eq('id', authUser.id)
      .maybeSingle();

    if (error) {
      console.warn(`[AuthProvider] profiles query warning: ${error.message}`);
    }

    if (data) {
      if (!isUserRole(data.role)) {
        throw new Error('Your application profile has an invalid role. Contact the administrator.');
      }
      if (data.is_active === false) {
        throw new Error('This account is inactive. Contact the administrator.');
      }

      const metadataName = authUser.user_metadata?.full_name;
      return {
        ...data,
        id: authUser.id,
        email: data.email || authUser.email || '',
        full_name:
          data.full_name ||
          (typeof metadataName === 'string' ? metadataName : undefined) ||
          authUser.email?.split('@')[0] ||
          'User',
        role: data.role,
        is_active: true,
        created_at: data.created_at || authUser.created_at || new Date().toISOString(),
        updated_at: data.updated_at || new Date().toISOString(),
      };
    }
  } catch (err: any) {
    if (err?.message?.includes('invalid role') || err?.message?.includes('inactive')) {
      throw err;
    }
    console.warn('[AuthProvider] loadApplicationProfile query exception:', err?.message);
  }

  // Fallback to local store user profile only in non-live / test environments
  if (!isLiveSupabaseEnabled()) {
    const { store } = await import('@/lib/services/data-store');
    return (
      store.users.find(
        (profile) =>
          profile.id === authUser.id ||
          (authUser.email && profile.email.toLowerCase() === authUser.email.toLowerCase())
      ) || null
    );
  }
  return null;
  })().finally(() => {
    inFlightProfileLoads.delete(authUser.id);
  });

  inFlightProfileLoads.set(authUser.id, loadPromise);
  return loadPromise;
}

export function getAvatarUrl(user: UserProfile | null): string {
  if (user?.avatar_url) return user.avatar_url;
  const name = user?.full_name || user?.email || 'User';
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=0A6ED1&color=fff&bold=true`;
}

export async function setAuthCookie(user: UserProfile) {
  if (!user) return;
  // Server-managed cookies (production & development) belong to /api/auth/login.
  // Rewriting the payload here would invalidate its HttpOnly HMAC signature during hydration or auth events.
  if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'development') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(user));
    }
    return;
  }
  const val = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      avatar_url: user.avatar_url,
      is_active: user.is_active,
    })
  );

  memoryCookieStorage = `${AUTH_COOKIE_NAME}=${val}`;

  if (typeof document !== 'undefined') {
    document.cookie = `${AUTH_COOKIE_NAME}=${val}; path=/; max-age=604800; SameSite=Lax`;
  }

  // Generate and set HMAC signature cookie
  await generateAuthCookieSignature(val)
    .then((sig) => {
      memorySigCookieStorage = `${AUTH_SIG_COOKIE_NAME}=${sig}`;
      if (typeof document !== 'undefined') {
        document.cookie = `${AUTH_SIG_COOKIE_NAME}=${sig}; path=/; max-age=604800; SameSite=Lax`;
      }
    })
    .catch(() => {});

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(user));
    } catch {}
  }
}

export function clearAuthCookie() {
  memoryCookieStorage = '';
  memorySigCookieStorage = '';
  if (typeof document !== 'undefined') {
    document.cookie = `${AUTH_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
    document.cookie = `${AUTH_SIG_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(AUTH_COOKIE_NAME);
    } catch {}
  }
}

function hasServerAuthCookie(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie.split('; ').some((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`));
}

export function getStoredUser(): UserProfile | null {
  try {
    let cookieStr = '';
    if (typeof document !== 'undefined') {
      cookieStr = document.cookie;
    } else if (memoryCookieStorage) {
      cookieStr = memoryCookieStorage;
    }

    if (cookieStr) {
      const cookies = cookieStr.split('; ');
      const authCookie = cookies.find((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`));
      if (authCookie) {
        // Server cookie serialization may encode the already encoded JSON once
        // more. Browser-written cookies have only one layer.
        let raw = decodeURIComponent(authCookie.slice(authCookie.indexOf('=') + 1));
        if (raw.startsWith('%7B')) raw = decodeURIComponent(raw);
        const parsed = JSON.parse(raw);
        return parsed as UserProfile;
      }
    }

    if (typeof localStorage !== 'undefined') {
      const local = localStorage.getItem(AUTH_COOKIE_NAME);
      if (local) {
        const parsed = JSON.parse(local);
        return parsed as UserProfile;
      }
    }
  } catch {}

  return null;
}

const subscribeNoop = () => () => {};
let lastStoredUserRaw: string | null = null;
let lastStoredUserParsed: UserProfile | null = null;
function getStoredUserSnapshot(): UserProfile | null {
  if (typeof window === 'undefined') return null;
  if (process.env.NODE_ENV !== 'test' && !hasServerAuthCookie()) {
    return null;
  }
  const raw = localStorage.getItem(AUTH_COOKIE_NAME);
  if (raw === lastStoredUserRaw) return lastStoredUserParsed;
  lastStoredUserRaw = raw;
  lastStoredUserParsed = getStoredUser();
  return lastStoredUserParsed;
}

export function AuthProvider({
  children,
  initialUser = null,
}: {
  children: React.ReactNode;
  initialUser?: UserProfile | null;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [liveUser, setUser] = React.useState<UserProfile | null>(initialUser);
  const [liveRole, setRole] = React.useState<UserRole>(initialUser?.role ?? 'super_admin');
  const [liveLoading, setIsLoading] = React.useState(!initialUser);
  const [authResolved, setAuthResolved] = React.useState(Boolean(initialUser));
  const currentUserIdRef = React.useRef<string | null>(initialUser?.id ?? null);
  const serverHydratedIdRef = React.useRef<string | null>(initialUser?.id ?? null);

  const hydrateServerUser = React.useCallback((serverUser: UserProfile) => {
    if (serverHydratedIdRef.current === serverUser.id && currentUserIdRef.current === serverUser.id) {
      return;
    }
    serverHydratedIdRef.current = serverUser.id;
    currentUserIdRef.current = serverUser.id;
    syncManager.setRole(serverUser.role);
    resetLeadCache(serverUser.id);
    setUser(serverUser);
    setRole(serverUser.role);
    setAuthResolved(true);
    setIsLoading(false);
  }, []);

  const cachedImmediate = React.useSyncExternalStore(
    subscribeNoop,
    getStoredUserSnapshot,
    () => null
  );
  const user = authResolved ? liveUser : (liveUser ?? cachedImmediate);
  const role = authResolved || liveUser ? liveRole : (cachedImmediate?.role ?? liveRole);
  const isLoading = liveLoading && (authResolved || !cachedImmediate);

  React.useEffect(() => {
    currentUserIdRef.current = user?.id ?? null;
  }, [user?.id]);

  // Read supabase.auth.getUser() on mount and sync global auth state
  React.useEffect(() => {
    let isMounted = true;

    const initialCached = getStoredUserSnapshot();
    if (initialCached) {
      syncManager.setRole(initialCached.role);
    }

    const initializeAuth = async () => {
      if (serverHydratedIdRef.current) {
        setAuthResolved(true);
        setIsLoading(false);
        return;
      }
      try {
        const db = getDb();
        const { data, error } = await getSharedAuthUser(db);

        if (data?.user && !error) {
          const authUser = data.user;
          const profile = await loadApplicationProfile(db, authUser);

          if (isMounted) {
            if (profile) {
              syncManager.setRole(profile.role);
              currentUserIdRef.current = profile.id;
              resetLeadCache(profile?.id ?? null); setUser(profile);
              setRole(profile.role);
              setAuthCookie(profile);
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(profile));
              }
            } else {
              const cached = getStoredUser();
              if (cached) {
                syncManager.setRole(cached.role);
                currentUserIdRef.current = cached.id;
                resetLeadCache(cached.id); setUser(cached);
                setRole(cached.role);
              } else {
                currentUserIdRef.current = null;
                serverHydratedIdRef.current = null;
                resetLeadCache(null); setUser(null);
                clearAuthCookie();
              }
            }
          }
        } else {
          // If no active session from Supabase, only fall back to cached user when a server auth cookie exists (or in test mode)
          const canUseCached = process.env.NODE_ENV === 'test' || hasServerAuthCookie();
          const cached = canUseCached ? getStoredUser() : null;
          if (cached && isMounted) {
            currentUserIdRef.current = cached.id;
            resetLeadCache(cached?.id ?? null); setUser(cached);
            setRole(cached.role);
          } else if (isMounted) {
            currentUserIdRef.current = null;
            serverHydratedIdRef.current = null;
            resetLeadCache(null); setUser(null);
            setRole('super_admin');
            if (!canUseCached) {
              clearAuthCookie();
            }
          }
        }
      } catch (err) {
        console.warn('[AuthProvider] supabase.auth.getUser() error, falling back to cached session:', err);
        const canUseCached = process.env.NODE_ENV === 'test' || hasServerAuthCookie();
        const cached = canUseCached ? getStoredUser() : null;
        if (cached && isMounted) {
          resetLeadCache(cached?.id ?? null); setUser(cached);
          setRole(cached.role);
        } else if (isMounted) {
          currentUserIdRef.current = null;
          serverHydratedIdRef.current = null;
          resetLeadCache(null); setUser(null);
          clearAuthCookie();
        }
      } finally {
        if (isMounted) {
          setAuthResolved(true);
          setIsLoading(false);
        }
      }
    };

    initializeAuth();

    // Listen to Supabase auth state change events if available
    try {
      const db = getDb();
      if (db?.auth?.onAuthStateChange) {
        const { data: authListener } = db.auth.onAuthStateChange(async (_event: string, session: any) => {
          if (session?.user) {
            const authUser = session.user;
            // Supabase emits TOKEN_REFRESHED, INITIAL_SESSION, and sometimes SIGNED_IN
            // when the browser window/tab regains focus. Avoid resetting caches or
            // replacing `user` with a new object reference for the same active user.
            if (
              currentUserIdRef.current &&
              currentUserIdRef.current === authUser.id &&
              _event !== 'USER_UPDATED'
            ) {
              return;
            }
            void loadApplicationProfile(db, authUser).then((profile) => {
              if (!isMounted) return;
              if (profile) {
                currentUserIdRef.current = profile.id;
                resetLeadCache(profile?.id ?? null); setUser(profile);
                setRole(profile.role);
                setAuthCookie(profile);
              } else {
                const cached = getStoredUser();
                if (cached) {
                  syncManager.setRole(cached.role);
                  currentUserIdRef.current = cached.id;
                  resetLeadCache(cached.id); setUser(cached);
                  setRole(cached.role);
                } else {
                  currentUserIdRef.current = null;
                  resetLeadCache(null); setUser(null);
                  clearAuthCookie();
                }
              }
            }).catch((err) => {
              console.warn('[AuthProvider] Unable to load application profile:', err);
              if (isMounted) {
                const cached = getStoredUser();
                if (cached) {
                  syncManager.setRole(cached.role);
                  currentUserIdRef.current = cached.id;
                  resetLeadCache(cached.id); setUser(cached);
                  setRole(cached.role);
                } else {
                  currentUserIdRef.current = null;
                  resetLeadCache(null); setUser(null);
                  clearAuthCookie();
                }
              }
            });
          } else if (_event === 'SIGNED_OUT') {
            if (isMounted) {
              // Preserve active server-managed lms_auth_session cookie if only Supabase's client token expired
              const cached = hasServerAuthCookie() ? getStoredUser() : null;
              if (cached) {
                syncManager.setRole(cached.role);
                currentUserIdRef.current = cached.id;
                setUser(cached);
                setRole(cached.role);
              } else {
                currentUserIdRef.current = null;
                serverHydratedIdRef.current = null;
                resetLeadCache(null); setUser(null);
                setRole('super_admin');
                clearAuthCookie();
              }
            }
          }
        });
        return () => {
          isMounted = false;
          authListener?.subscription?.unsubscribe();
        };
      }
    } catch {}

    return () => {
      isMounted = false;
    };
  }, []);

  // Compute avatar URL globally
  const avatar = React.useMemo(() => getAvatarUrl(user), [user]);

  // Compute active permissions array globally based on current role
  const permissions: Permission[] = React.useMemo(() => {
    if (!user || !user.is_active) return [];
    if (role === 'super_admin') {
      return Array.from(new Set(Object.values(ROLE_PERMISSIONS).flat())) as Permission[];
    }
    return ROLE_PERMISSIONS[role] || [];
  }, [user, role]);

  // Compute boolean permission matrix globally
  const permissionMatrix: Record<Permission, boolean> = React.useMemo(() => {
    const allPerms = Array.from(new Set(Object.values(ROLE_PERMISSIONS).flat())) as Permission[];
    const map: Partial<Record<Permission, boolean>> = {};
    for (const perm of allPerms) {
      map[perm] = role === 'super_admin' ? true : permissions.includes(perm);
    }
    return map as Record<Permission, boolean>;
  }, [role, permissions]);

  const hasPermission = React.useCallback(
    (permission: Permission): boolean => {
      if (!user || !user.is_active) return false;
      if (role === 'super_admin') return true;
      return Boolean(permissionMatrix[permission]);
    },
    [user, role, permissionMatrix]
  );

  const login = async (email: string, password?: string, redirectTo?: string): Promise<boolean> => {
    setIsLoading(true);

    try {
      if (
        (process.env.NODE_ENV === 'production' ||
          process.env.NODE_ENV === 'development' ||
          process.env.NEXT_PUBLIC_ISOLATED_QA_AUTH === 'true') &&
        typeof window !== 'undefined'
      ) {
        const target = redirectTo || new URLSearchParams(window.location.search).get('redirectTo');
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email: email.trim(), password, redirectTo: target }),
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.user) {
          throw new Error(result.error || 'Unable to sign in. Please try again.');
        }
        // Keep the Supabase browser session for database requests. The server
        // response above is the only source of the signed application cookies.
        if (isLiveSupabaseEnabled() && password) {
          await getDb().auth.signInWithPassword({ email: email.trim(), password });
        }
        const profile = result.user as UserProfile;
        resetLeadCache(profile.id);
        setUser(profile);
        setRole(profile.role);
        window.location.assign(getSafeRedirectUrl(profile.role, result.redirectTo));
        return true;
      }
      // 1. If Supabase is live, attempt genuine login
      if (isLiveSupabaseEnabled() && password) {
        try {
          const db = getDb();
          const { data, error } = await db.auth.signInWithPassword({ email: email.trim(), password });
          if (!error && data?.user) {
            const authUser = data.user;
            const profile = await loadApplicationProfile(db, authUser);
            if (profile) {
              const { validateLoginPreflight } = await import('@/lib/auth/credentials');
              validateLoginPreflight(profile);

              resetLeadCache(profile?.id ?? null); setUser(profile);
              setRole(profile.role);
              await setAuthCookie(profile);
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(profile));
              }

              const target =
                redirectTo ||
                (typeof window !== 'undefined'
                  ? new URLSearchParams(window.location.search).get('redirectTo')
                  : null);
              const destination = getSafeRedirectUrl(profile.role, target);

              if (typeof window !== 'undefined' && window.location?.assign) {
                window.location.assign(destination);
              } else {
                router.replace(destination);
              }
              return true;
            }
          } else if (error) {
            console.warn('[AuthProvider] Supabase signInWithPassword returned error, checking local/demo credentials:', error.message);
          }
        } catch (supaErr: any) {
          if (supaErr?.message?.includes('pending onboarding') || supaErr?.message?.includes('deactivated')) {
            throw supaErr;
          }
          console.warn('[AuthProvider] Supabase auth exception, falling back to local credentials:', supaErr?.message);
        }
      }

      // 2. Validate credentials safely via verifyUserCredentials
      const { verifyUserCredentials } = await import('@/lib/auth/credentials');
      const verification = await verifyUserCredentials(email, password);
      if (!verification.success || !verification.user) {
        throw new Error(verification.error || 'Invalid credentials. Please check your email and password and try again.');
      }

      const matched = verification.user;

      clearAllReferenceCaches();
    clearInstituteFilterCache();
    clearNotificationBellCache();
    clearSidebarTicketCountCache();
    resetLeadCache(matched?.id ?? null); setUser(matched);
      setRole(matched.role);
      await setAuthCookie(matched);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(matched));
      }

      // 3. Smart routing based on role or safe redirectTo query parameter
      const target =
        redirectTo ||
        (typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('redirectTo')
          : null);
      const destination = getSafeRedirectUrl(matched.role, target);

      if (typeof window !== 'undefined' && window.location?.assign) {
        window.location.assign(destination);
      } else {
        router.replace(destination);
      }
      return true;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    setIsLoading(true);
    try {
      if (
        (process.env.NODE_ENV === 'production' ||
          process.env.NODE_ENV === 'development' ||
          process.env.NEXT_PUBLIC_ISOLATED_QA_AUTH === 'true') &&
        typeof window !== 'undefined'
      ) {
        await fetch('/api/auth/logout', {
          method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' },
        });
      }
      if (isLiveSupabaseEnabled()) {
        const db = getDb();
        await db.auth.signOut();
      }
    } catch {}

    clearAuthCookie();
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(AUTH_COOKIE_NAME);
    }

    syncManager.reset();
    serverHydratedIdRef.current = null;
    currentUserIdRef.current = null;
    const { paymentWorkflowClient } = await import('@/lib/services/payment-workflow-client');
    paymentWorkflowClient.clearCache();
    clearAllReferenceCaches();
    clearInstituteFilterCache();
    clearNotificationBellCache();
    clearSidebarTicketCountCache();
    resetLeadCache(null); setUser(null);
    setRole('super_admin');

    router.replace('/login');
    router.refresh();
    setIsLoading(false);
  };

  const switchRole = (newRole: UserRole) => {
    const matched: UserProfile = {
      id: `usr-demo-${newRole}`,
      email: `${newRole}@next-generpsolutions.com`,
      full_name: `${newRole.toUpperCase()} Preview User`,
      role: newRole,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    clearAllReferenceCaches();
    clearInstituteFilterCache();
    clearNotificationBellCache();
    clearSidebarTicketCountCache();
    resetLeadCache(matched.id); setUser(matched);
    setRole(newRole);
    setAuthCookie(matched);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTH_COOKIE_NAME, JSON.stringify(matched));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        avatar,
        permissions,
        permissionMatrix,
        isLoading,
        login,
        logout,
        switchRole,
        hasPermission,
        hydrateServerUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = React.useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
