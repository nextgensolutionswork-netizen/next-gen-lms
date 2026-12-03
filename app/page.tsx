import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, verifyAuthCookieSignature } from '@/lib/security/auth-cookie';
import { DEFAULT_ROLE_ROUTES } from '@/lib/auth/rbac';
import { UserRole } from '@/types';

export default async function RootPage() {
  const cookieStore = await cookies();
  const authCookie = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  const sigCookie = cookieStore.get(AUTH_SIG_COOKIE_NAME)?.value;

  if (authCookie && sigCookie) {
    try {
      const valid =
        (await verifyAuthCookieSignature(authCookie, sigCookie)) ||
        (await verifyAuthCookieSignature(encodeURIComponent(authCookie), sigCookie));
      if (valid) {
        const parsed = JSON.parse(decodeURIComponent(authCookie));
        const target = parsed?.payload || parsed;
        if (target?.is_active !== false) {
          const role = target?.role as UserRole;
          const destination = (role && DEFAULT_ROLE_ROUTES[role]) || '/login';
          redirect(destination);
        }
      }
    } catch {}
  }

  redirect('/login');
}
