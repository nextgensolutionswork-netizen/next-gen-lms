import { store } from './data-store';
import { UserProfile, UserRole } from '@/types';

// Default active session in application (can switch role dynamically)
let activeUserId = 'usr-superadmin';

export async function getCurrentUser(): Promise<UserProfile> {
  const user = store.users.find((u) => u && u.id === activeUserId && u.is_active !== false);
  if (!user) {
    throw new Error('Unauthorized: No active authenticated user found.');
  }
  return user;
}

export async function setActiveUser(userId: string): Promise<UserProfile> {
  const matches = store.users.filter((u) => u && u.id === userId && u.is_active !== false);
  if (matches.length !== 1) {
    throw new Error('Unauthorized: Active target user not found or ambiguous.');
  }
  activeUserId = matches[0].id;
  return matches[0];
}

export async function setActiveRole(role: UserRole): Promise<UserProfile> {
  const user = store.users.find((u) => u && u.role === role && u.is_active !== false);
  if (!user) {
    throw new Error(`Unauthorized: No active user found for role '${role}'.`);
  }
  activeUserId = user.id;
  return user;
}

export async function getAllUsers(): Promise<UserProfile[]> {
  return [...store.users];
}

export async function createUser(data: Partial<UserProfile>): Promise<UserProfile> {
  const newUser: UserProfile = {
    id: `usr-${Date.now()}`,
    email: data.email || 'user@next-generpsolutions.com',
    full_name: data.full_name || 'New Staff Member',
    role: data.role || 'trainer',
    phone: data.phone,
    is_active: true,
    assigned_course_ids: data.assigned_course_ids || [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.users.push(newUser);
  store.persist();
  return newUser;
}

export async function updateUser(userId: string, data: Partial<UserProfile>): Promise<UserProfile | null> {
  const idx = store.users.findIndex((u) => u.id === userId);
  if (idx === -1) return null;
  store.users[idx] = {
    ...store.users[idx],
    ...data,
    updated_at: new Date().toISOString(),
  };
  store.persist();
  return store.users[idx];
}

export async function setUserActiveStatus(
  userId: string,
  isActive: boolean,
  actorUserId?: string
): Promise<UserProfile | null> {
  if (actorUserId && userId === actorUserId && !isActive) {
    throw new Error('You cannot deactivate your own account.');
  }
  return updateUser(userId, { is_active: isActive });
}

const TRUSTED_RESET_ORIGINS = new Set([
  'https://lms.next-generpsolutions.com',
  'https://next-gen-lms-omega.vercel.app',
]);

function generateSecureResetToken(): string {
  const bytes = new Uint8Array(32); // 256 bits of CSPRNG entropy
  if (typeof globalThis.crypto?.getRandomValues !== 'function') {
    throw new Error('Cryptographically secure random generator is unavailable.');
  }
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `rst_${base64url}`;
}

/**
 * @deprecated OBS-MST030-01: Authoritative password resets must use Supabase Auth
 * recovery or `POST /api/users/reset-password`. This legacy helper now uses a
 * 256-bit CSPRNG token and allowlisted recovery origin.
 */
export async function generatePasswordResetLink(
  userId: string
): Promise<{ resetToken: string; resetLink: string; user: UserProfile } | null> {
  const user = store.users.find((u) => u.id === userId);
  if (!user) return null;
  const resetToken = generateSecureResetToken();
  const candidateOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const baseUrl = TRUSTED_RESET_ORIGINS.has(candidateOrigin)
    ? candidateOrigin
    : 'https://lms.next-generpsolutions.com';
  const resetLink = `${baseUrl}/login?reset_token=${encodeURIComponent(resetToken)}&email=${encodeURIComponent(user.email)}`;
  return { resetToken, resetLink, user };
}

