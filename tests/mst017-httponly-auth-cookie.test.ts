import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  getAuthCookieOptions,
  generateAuthCookieSignatureSync,
  verifyAuthCookieSignatureSync,
} from '@/lib/security/auth-cookie';
import { POST as logoutPost } from '@/app/api/auth/logout/route';

describe('MST-017 — HttpOnly Server Auth Cookie Hardening', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('getAuthCookieOptions() enforces httpOnly, sameSite=lax, path=/, and secure in production', () => {
    vi.stubEnv('NODE_ENV', 'test');
    expect(getAuthCookieOptions()).toEqual({
      path: '/',
      maxAge: 604800,
      sameSite: 'lax',
      secure: false,
      httpOnly: true,
    });

    vi.stubEnv('NODE_ENV', 'production');
    expect(getAuthCookieOptions()).toEqual({
      path: '/',
      maxAge: 604800,
      sameSite: 'lax',
      secure: true,
      httpOnly: true,
    });
  });

  it('login route uses hardened getAuthCookieOptions() and does not set httpOnly: false', () => {
    const loginSource = fs.readFileSync(
      path.join(process.cwd(), 'app/api/auth/login/route.ts'),
      'utf8'
    );
    expect(loginSource).toContain('getAuthCookieOptions()');
    expect(loginSource).not.toContain('httpOnly: false');
  });

  it('logout route expires both AUTH_COOKIE_NAME and AUTH_SIG_COOKIE_NAME with HttpOnly', async () => {
    const req = new NextRequest('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: { accept: 'application/json' },
    });
    const res = await logoutPost(req);
    expect(res.status).toBe(200);

    const payloadCookie = res.cookies.get(AUTH_COOKIE_NAME);
    const sigCookie = res.cookies.get(AUTH_SIG_COOKIE_NAME);
    expect(payloadCookie?.httpOnly).toBe(true);
    expect(payloadCookie?.maxAge).toBe(0);
    expect(sigCookie?.httpOnly).toBe(true);
    expect(sigCookie?.maxAge).toBe(0);
  });

  it('HMAC signing and constant-time verification reject tampered payloads', () => {
    const payload = encodeURIComponent(JSON.stringify({ id: 'u1', role: 'student' }));
    const sig = generateAuthCookieSignatureSync(payload);
    expect(verifyAuthCookieSignatureSync(payload, sig)).toBe(true);

    const tampered = encodeURIComponent(JSON.stringify({ id: 'u1', role: 'super_admin' }));
    expect(verifyAuthCookieSignatureSync(tampered, sig)).toBe(false);
    expect(verifyAuthCookieSignatureSync(payload, '00'.repeat(32))).toBe(false);
  });
});
