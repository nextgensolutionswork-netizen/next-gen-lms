import { randomBytes } from 'crypto';

/**
 * MST-030 (USR-003): Generates a cryptographically secure, high-entropy temporary
 * password using Node.js `crypto.randomBytes`.
 *
 * - Never uses `Math.random()` or predictable fixed prefixes with short numeric suffixes.
 * - Default 24 random bytes yields 192 bits of CSPRNG entropy.
 * - Never intended to be disclosed in plaintext API responses, UI banners, or audit logs;
 *   callers should require the user to complete a password reset flow before login.
 */
export function generateTemporaryPassword(byteLength = 24): string {
  if (!Number.isInteger(byteLength) || byteLength < 24) {
    throw new Error('Temporary password entropy must be at least 24 random bytes.');
  }
  const randomPart = randomBytes(byteLength).toString('base64url');
  return `${randomPart}!A9a`;
}
