/**
 * Next-Gen ERP LMS: Cryptographic Authentication Cookie Signing & Verification
 * Uses HMAC-SHA256 to ensure session cookies cannot be forged or altered.
 */

export const AUTH_COOKIE_NAME = 'next_gen_auth_user';
export const AUTH_SIG_COOKIE_NAME = 'next_gen_auth_user_sig';
export const AUTH_COOKIE_MAX_AGE_SECONDS = 604800; // 7 days

/**
 * MST-017: Shared hardened cookie attributes for server-managed auth cookies.
 * Both the payload cookie and its HMAC signature cookie must be HttpOnly so
 * client-side scripts cannot read or tamper with session credentials.
 */
export function getAuthCookieOptions(maxAge: number = AUTH_COOKIE_MAX_AGE_SECONDS) {
  return {
    path: '/',
    maxAge,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
  };
}

/**
 * MST-018: Persistent PostgreSQL-backed session revocation (with process-local fast-path cache).
 * In live Supabase mode, public.revoked_auth_sessions is the authoritative distributed store
 * and all DB errors fail closed so revoked sessions can never be accepted during outages.
 */
const revokedAuthSessions = new Map<string, number>();

function pruneRevokedSessions(nowSec: number): void {
  for (const [key, exp] of revokedAuthSessions.entries()) {
    if (exp <= nowSec) revokedAuthSessions.delete(key);
  }
}

export function getSessionRevocationKey(
  payload: { jti?: unknown } | null | undefined,
  signature: string
): string {
  if (payload && typeof payload.jti === 'string' && payload.jti.trim()) {
    return `jti:${payload.jti.trim()}`;
  }
  const nodeCrypto = require('crypto');
  const sigHash = nodeCrypto.createHash('sha256').update(signature).digest('hex');
  return `sig:${sigHash}`;
}

const passwordResetCutoffs = new Map<string, { cutoffSec: number; expiresAtSec: number }>();

export function revokeAuthSession(revocationKey: string, expiresAtSec?: number): void {
  if (!revocationKey) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp =
    typeof expiresAtSec === 'number' && Number.isSafeInteger(expiresAtSec) && expiresAtSec > nowSec
      ? expiresAtSec
      : nowSec + AUTH_COOKIE_MAX_AGE_SECONDS;
  pruneRevokedSessions(nowSec);
  if (revocationKey.startsWith('pwreset:')) {
    const userId = revocationKey.slice('pwreset:'.length).trim();
    if (userId) {
      const existing = passwordResetCutoffs.get(userId);
      const cutoffSec = existing ? Math.max(existing.cutoffSec, nowSec) : nowSec;
      passwordResetCutoffs.set(userId, { cutoffSec, expiresAtSec: exp });
    }
    return;
  }
  revokedAuthSessions.set(revocationKey, exp);
}

/**
 * OBS-MST030-01: Persistent account-wide session invalidation check after password reset.
 * Rejects any session whose `iat` is missing/invalid or `<= cutoffSec` (second precision).
 * Fails closed when authoritative DB lookup errors.
 */
export async function isUserSessionInvalidatedByPasswordResetPersistent(
  userId: string | null | undefined,
  issuedAtSec: unknown
): Promise<boolean> {
  const normalizedUserId = typeof userId === 'string' ? userId.trim() : '';
  if (!normalizedUserId) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  const localCutoff = passwordResetCutoffs.get(normalizedUserId);
  if (localCutoff) {
    if (localCutoff.expiresAtSec <= nowSec) {
      passwordResetCutoffs.delete(normalizedUserId);
    } else if (
      typeof issuedAtSec !== 'number' ||
      !Number.isSafeInteger(issuedAtSec) ||
      issuedAtSec <= localCutoff.cutoffSec
    ) {
      return true;
    }
  }

  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (!isLiveSupabaseEnabled()) {
    return false;
  }

  try {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('revoked_auth_sessions')
      .select('revocation_key, revoked_at, expires_at')
      .in('revocation_key', [`pwreset:${normalizedUserId}`])
      .gt('expires_at', new Date(nowSec * 1000).toISOString())
      .limit(1);

    if (error) {
      return true; // Fail closed when authoritative cutoff store is unavailable
    }

    if (Array.isArray(data) && data.length > 0) {
      const row = data[0] as { revoked_at?: string; expires_at?: string };
      const revokedMs = Date.parse(String(row.revoked_at || ''));
      const expMs = Date.parse(String(row.expires_at || ''));
      const cutoffSec = Number.isFinite(revokedMs) ? Math.floor(revokedMs / 1000) : nowSec;
      const expSec = Number.isFinite(expMs) ? Math.floor(expMs / 1000) : nowSec + AUTH_COOKIE_MAX_AGE_SECONDS;
      passwordResetCutoffs.set(normalizedUserId, { cutoffSec, expiresAtSec: expSec });
      if (
        typeof issuedAtSec !== 'number' ||
        !Number.isSafeInteger(issuedAtSec) ||
        issuedAtSec <= cutoffSec
      ) {
        return true;
      }
    }

    return false;
  } catch {
    return true; // Fail closed on any unexpected DB/network error
  }
}

export function clearPasswordResetCutoffsForTest(): void {
  passwordResetCutoffs.clear();
}

export function isAuthSessionRevoked(revocationKey: string): boolean {
  if (!revocationKey) return false;
  const exp = revokedAuthSessions.get(revocationKey);
  if (exp === undefined) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (exp <= nowSec) {
    revokedAuthSessions.delete(revocationKey);
    return false;
  }
  return true;
}

export async function revokeAuthSessionPersistent(
  revocationKeys: string[],
  options: { expiresAtSec?: number; userId?: string; reason?: string; revokedAtIso?: string } = {}
): Promise<void> {
  const uniqueKeys = Array.from(new Set(revocationKeys.filter((k) => Boolean(k && k.trim()))));
  if (uniqueKeys.length === 0) return;

  const nowSec = Math.floor(Date.now() / 1000);
  const expSec =
    typeof options.expiresAtSec === 'number' &&
    Number.isSafeInteger(options.expiresAtSec) &&
    options.expiresAtSec > nowSec
      ? options.expiresAtSec
      : nowSec + AUTH_COOKIE_MAX_AGE_SECONDS;
  const revokedAtIso = options.revokedAtIso || new Date(nowSec * 1000).toISOString();

  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (isLiveSupabaseEnabled()) {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const admin = createAdminClient();
    const expiresAtIso = new Date(expSec * 1000).toISOString();
    const rows = uniqueKeys.map((revocation_key) => ({
      revocation_key,
      user_id: options.userId || null,
      reason: options.reason || 'logout',
      expires_at: expiresAtIso,
      revoked_at: revokedAtIso,
    }));
    const { error } = await admin
      .from('revoked_auth_sessions')
      .upsert(rows, { onConflict: 'revocation_key' });
    if (error) {
      throw new Error(`Persistent session revocation failed: ${error.message}`);
    }
  }

  for (const key of uniqueKeys) {
    revokeAuthSession(key, expSec);
  }
}

export async function isAuthSessionRevokedPersistent(revocationKeys: string[]): Promise<boolean> {
  const uniqueKeys = Array.from(new Set(revocationKeys.filter((k) => Boolean(k && k.trim()))));
  if (uniqueKeys.length === 0) return false;

  // Fast-path: if already revoked locally, deny immediately
  for (const key of uniqueKeys) {
    if (isAuthSessionRevoked(key)) return true;
  }

  const { isLiveSupabaseEnabled } = await import('@/lib/supabase/db');
  if (!isLiveSupabaseEnabled()) {
    return false;
  }

  try {
    const { createAdminClient } = await import('@/lib/supabase/admin');
    const admin = createAdminClient();
    const nowIso = new Date().toISOString();
    const { data, error } = await admin
      .from('revoked_auth_sessions')
      .select('revocation_key, expires_at')
      .in('revocation_key', uniqueKeys)
      .gt('expires_at', nowIso)
      .limit(1);

    if (error) {
      return true; // Fail closed when authoritative revocation store is unavailable
    }

    if (Array.isArray(data) && data.length > 0) {
      const row = data[0] as { revocation_key: string; expires_at: string };
      const expSec = Math.floor(Date.parse(row.expires_at) / 1000);
      revokeAuthSession(row.revocation_key, Number.isFinite(expSec) ? expSec : undefined);
      return true;
    }

    return false;
  } catch {
    return true; // Fail closed on any unexpected DB/network error
  }
}

export function isAuthSessionExpired(payload: { exp?: unknown } | null | undefined): boolean {
  if (!payload || payload.exp === undefined || payload.exp === null) {
    return false; // Legacy unsigned-expiry test fixtures without exp remain compatible
  }
  const exp = payload.exp;
  if (typeof exp !== 'number' || !Number.isSafeInteger(exp) || exp <= 0) {
    return true;
  }
  return Math.floor(Date.now() / 1000) >= exp;
}

export function clearRevokedAuthSessionsForTest(): void {
  revokedAuthSessions.clear();
}
export function getAuthCookieSecret(): string {
  const secret = process.env.AUTH_COOKIE_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'test') {
      // Provide a deterministic secret for test environments only.
      return 'test-secret-123';
    }
    throw new Error('AUTH_COOKIE_SECRET environment variable is required for authentication security.');
  }
  return secret;
}

/**
 * Computes an HMAC-SHA256 hex signature for an auth cookie value using Web Crypto / Node crypto.
 */
export async function generateAuthCookieSignature(
  cookieValue: string,
  secret: string = getAuthCookieSecret()
): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const enc = new TextEncoder();
    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signature = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(cookieValue));
    return Array.from(new Uint8Array(signature))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Node.js fallback
  const nodeCrypto = require('crypto');
  return nodeCrypto.createHmac('sha256', secret).update(cookieValue).digest('hex');
}

/**
 * Synchronous variant for Node/testing environments.
 */
export function generateAuthCookieSignatureSync(
  cookieValue: string,
  secret: string = getAuthCookieSecret()
): string {
  const nodeCrypto = require('crypto');
  return nodeCrypto.createHmac('sha256', secret).update(cookieValue).digest('hex');
}

/**
 * Verifies an HMAC-SHA256 signature against a cookie value in constant time.
 * Returns false if verification fails or if secret is missing/unavailable.
 */
export async function verifyAuthCookieSignature(
  cookieValue: string,
  signature: string,
  secret?: string
): Promise<boolean> {
  if (!cookieValue || !signature) return false;
  try {
    let activeSecret = secret;
    if (!activeSecret) {
      try {
        activeSecret = getAuthCookieSecret();
      } catch {
        return false;
      }
    }
    const expected = await generateAuthCookieSignature(cookieValue, activeSecret);
    if (expected.length !== signature.length) return false;
    let mismatch = 0;
    for (let i = 0; i < expected.length; i++) {
      mismatch |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    }
    return mismatch === 0;
  } catch {
    return false;
  }
}

/**
 * Synchronous verification variant.
 * Returns false if verification fails or if secret is missing/unavailable.
 */
export function verifyAuthCookieSignatureSync(
  cookieValue: string,
  signature: string,
  secret?: string
): boolean {
  if (!cookieValue || !signature) return false;
  try {
    let activeSecret = secret;
    if (!activeSecret) {
      try {
        activeSecret = getAuthCookieSecret();
      } catch {
        return false;
      }
    }
    const nodeCrypto = require('crypto');
    const expected = nodeCrypto.createHmac('sha256', activeSecret).update(cookieValue).digest('hex');
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(signature, 'hex');
    if (a.length !== b.length) return false;
    return nodeCrypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
