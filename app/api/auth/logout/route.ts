import { NextRequest, NextResponse } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  getAuthCookieOptions,
  getSessionRevocationKey,
  revokeAuthSessionPersistent,
  verifyAuthCookieSignature,
} from '@/lib/security/auth-cookie';
import { invalidateProfileCache } from '@/lib/auth/payment-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createClient as createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function performLogout(request: NextRequest) {
  // MST-018: Persist session revocation in PostgreSQL before returning success
  let revocationFailed = false;
  try {
    const headerRawCookie = request.headers
      .get('cookie')
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${AUTH_COOKIE_NAME}=`))
      ?.slice(AUTH_COOKIE_NAME.length + 1);
    const parsedRawCookie = request.cookies.get(AUTH_COOKIE_NAME)?.value;
    const rawSig = request.cookies.get(AUTH_SIG_COOKIE_NAME)?.value;
    if (rawSig) {
      let decodedPayload: { id?: string; email?: string; exp?: number; jti?: string } | null = null;
      const verifiedRaw =
        headerRawCookie && (await verifyAuthCookieSignature(headerRawCookie, rawSig))
          ? headerRawCookie
          : parsedRawCookie && (await verifyAuthCookieSignature(parsedRawCookie, rawSig))
          ? parsedRawCookie
          : null;
      if (verifiedRaw) {
        try {
          let decoded = decodeURIComponent(verifiedRaw);
          if (decoded.startsWith('%7B')) decoded = decodeURIComponent(decoded);
          const parsed = JSON.parse(decoded);
          decodedPayload = parsed?.payload || parsed;
        } catch {}
      }
      await revokeAuthSessionPersistent(
        [getSessionRevocationKey(decodedPayload, rawSig), getSessionRevocationKey(null, rawSig)],
        {
          expiresAtSec: decodedPayload?.exp,
          userId: decodedPayload?.id,
          reason: 'logout',
        }
      );
      if (decodedPayload?.id || decodedPayload?.email) {
        invalidateProfileCache(decodedPayload.id, decodedPayload.email);
      }
    }
  } catch {
    revocationFailed = true;
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {}
  }

  const isJson = request.headers.get('accept')?.includes('application/json');
  const response = revocationFailed
    ? NextResponse.json(
        { success: false, error: 'Unable to complete logout revocation.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      )
    : isJson
    ? NextResponse.json(
        { success: true, message: 'Logged out successfully.' },
        { headers: { 'Cache-Control': 'no-store' } }
      )
    : NextResponse.redirect(new URL('/login?notice=logged_out', request.url), { status: 303 });

  const expireCookieOptions = getAuthCookieOptions(0);

  response.cookies.set({
    name: AUTH_COOKIE_NAME,
    value: '',
    ...expireCookieOptions,
  });

  response.cookies.set({
    name: AUTH_SIG_COOKIE_NAME,
    value: '',
    ...expireCookieOptions,
  });

  // Expire all Supabase SSR auth cookies (e.g. sb-*-auth-token and chunked variants)
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith('sb-')) {
      response.cookies.set({
        name: cookie.name,
        value: '',
        path: '/',
        maxAge: 0,
      });
    }
  }

  return response;
}

export async function POST(request: NextRequest) {
  return performLogout(request);
}

export async function GET(request: NextRequest) {
  return performLogout(request);
}
