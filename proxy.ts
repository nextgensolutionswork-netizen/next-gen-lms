import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { verifyAuthCookieSignature, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { resolveSupabaseKey } from '@/lib/supabase/client';

export async function proxy(request: NextRequest) {
  // 0. Security Guard: Detect and strip any credentials/passwords transmitted in URL query parameters
  const sensitiveParams = ['password', 'pass', 'pwd', 'secret', 'newPassword', 'confirmPassword', 'auth_password'];
  const hasSensitiveQuery = sensitiveParams.some((param) => request.nextUrl.searchParams.has(param));

  if (hasSensitiveQuery) {
    const sanitizedUrl = request.nextUrl.clone();
    sensitiveParams.forEach((param) => sanitizedUrl.searchParams.delete(param));
    sanitizedUrl.searchParams.set('error', 'insecure_request');
    return NextResponse.redirect(sanitizedUrl, { status: 308 });
  }

  const { pathname } = request.nextUrl;

  // Supabase may fall back to the Site URL. Preserve callback query parameters
  // and let the browser carry its fragment to login before any dashboard redirect.
  if (pathname === '/') {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = '/login';
    return NextResponse.redirect(loginUrl);
  }

  // 1. Skip static assets, images, and next internal files
  if (
    pathname.startsWith('/_next') ||
    pathname.includes('.') ||
    pathname === '/favicon.ico'
  ) {
    return NextResponse.next();
  }

  // 2. Initialize response with incoming request headers
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  // Helper to create redirects that preserve session cookies
  function createRedirect(destination: string | URL) {
    const url = typeof destination === 'string' ? new URL(destination, request.url) : destination;
    const redirectRes = NextResponse.redirect(url);
    response.cookies.getAll().forEach((cookie) => {
      redirectRes.cookies.set(cookie.name, cookie.value, cookie);
    });
    return redirectRes;
  }

  // 3. Prepare Supabase SSR client factory (lazy, using environment-safe key resolution)
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mock-sap-lms.supabase.co';
  const supabaseAnonKey = resolveSupabaseKey(
    supabaseUrl,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  const isSupabaseLive = Boolean(supabaseUrl && !supabaseUrl.includes('mock-sap-lms'));

  const createProxySupabaseClient = (apiKey: string) =>
    createServerClient(supabaseUrl, apiKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
        // Backward-compatibility fallbacks
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({ name, value, ...options });
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({ name, value: '', ...options });
          response.cookies.set({ name, value: '', ...options });
        },
      },
    });

  let userEmail: string | null = null;
  let userRole: string | null = null;
  let userId: string | null = null;
  let isActiveUser: boolean = true;

  // 4. Fast-path: Verify HMAC-SHA256 signed auth cookie first (<0.5ms CPU, zero network round-trips)
  const rawHeaderCookie = request.headers.get('cookie')?.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${AUTH_COOKIE_NAME}=`))?.slice(AUTH_COOKIE_NAME.length + 1);
  const authCookie = request.cookies.get(AUTH_COOKIE_NAME)?.value || (rawHeaderCookie ? decodeURIComponent(rawHeaderCookie) : undefined);
  const sigCookie = request.cookies.get(AUTH_SIG_COOKIE_NAME)?.value;

  if (authCookie) {
    let isSignatureValid = false;
    if (sigCookie) {
      try {
        if (rawHeaderCookie && await verifyAuthCookieSignature(rawHeaderCookie, sigCookie)) {
          isSignatureValid = true;
        } else if (await verifyAuthCookieSignature(authCookie, sigCookie)) {
          isSignatureValid = true;
        } else if (await verifyAuthCookieSignature(encodeURIComponent(authCookie), sigCookie)) {
          isSignatureValid = true;
        }
      } catch (cookieSigErr) {
        console.error('[Middleware] Auth cookie signature verification failed safely:', cookieSigErr);
        isSignatureValid = false;
      }
    }

    if (!isSignatureValid) {
      // Clear stale/invalid app cookies, but allow live Supabase session verification below when configured.
      userEmail = null;
      userRole = null;
      userId = null;
      response.cookies.set(AUTH_COOKIE_NAME, '', { maxAge: 0, path: '/' });
      response.cookies.set(AUTH_SIG_COOKIE_NAME, '', { maxAge: 0, path: '/' });
    } else {
      try {
        const parsed = JSON.parse(decodeURIComponent(authCookie));
        if (parsed && typeof parsed === 'object') {
          if (parsed.sig && parsed.payload) {
            const isPayloadValid = await verifyAuthCookieSignature(JSON.stringify(parsed.payload), parsed.sig);
            if (!isPayloadValid) {
              isActiveUser = false;
              userEmail = null;
              userRole = null;
              userId = null;
              response.cookies.set(AUTH_COOKIE_NAME, '', { maxAge: 0, path: '/' });
              response.cookies.set(AUTH_SIG_COOKIE_NAME, '', { maxAge: 0, path: '/' });
            } else {
              const target = parsed.payload;
              if (target.is_active === false) {
                isActiveUser = false;
              } else {
                userEmail = target.email || null;
                userRole = target.role || null;
                userId = target.id || null;
              }
            }
          } else {
            const target = parsed.payload || parsed;
            if (target.is_active === false) {
              isActiveUser = false;
            } else {
              userEmail = target.email || null;
              userRole = target.role || null;
              userId = target.id || null;
            }
          }
        }
      } catch {
        isActiveUser = false;
      }
    }
  }

  // 5. Fallback to live Supabase Auth only when no valid signed cookie was found
  //    (skip redundant middleware Supabase round-trips on /api/* routes except gated LMS endpoints,
  //    and on non-API GET/HEAD prefetch requests so link prefetching never triggers Auth/DB lookups)
  const isLmsGatedApi = pathname.startsWith('/api/conference') || pathname.startsWith('/api/attendance');
  const isPrefetchRequest =
    !pathname.startsWith('/api/') &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    (request.headers.get('next-router-prefetch') === '1' ||
      request.headers.get('purpose') === 'prefetch');
  if (!isPrefetchRequest && !userId && !userEmail && isActiveUser && isSupabaseLive && (!pathname.startsWith('/api/') || isLmsGatedApi)) {
    try {
      let supabase = createProxySupabaseClient(supabaseAnonKey);
      let { data: { user }, error } = await supabase.auth.getUser();
      const fallbackAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (
        error &&
        /invalid api key/i.test(error.message || '') &&
        fallbackAnonKey &&
        fallbackAnonKey !== supabaseAnonKey
      ) {
        supabase = createProxySupabaseClient(fallbackAnonKey);
        const retry = await supabase.auth.getUser();
        user = retry.data.user;
        error = retry.error;
      }
      if (!error && user) {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('role, is_active')
          .eq('id', user.id)
          .maybeSingle();

        if (profile && !profileError) {
          if (profile.is_active === false) {
            isActiveUser = false;
          } else {
            userEmail = user.email || null;
            userId = user.id;
            userRole = profile.role;
            isActiveUser = true;
          }
        } else {
          isActiveUser = false;
        }
      }
    } catch {
      // Network/Supabase service error
    }
  }

  const isAuthenticated = Boolean(isActiveUser && (userEmail || userId));

  if (isSupabaseLive && isAuthenticated && userRole === 'student' && (pathname.startsWith('/api/conference') || pathname.startsWith('/api/attendance'))) {
    const supabase = createProxySupabaseClient(supabaseAnonKey);
    // The own_lms_access SELECT policy authorizes this lookup using the verified
    // student's session. Never elevate an LMS-access check to service_role.
    const { data: access, error: accessError } = await supabase.from('student_lms_access').select('enabled').eq('user_id', userId).maybeSingle();
    // G03: Fail-closed. Only explicit enabled === true is permitted; missing row or error must block
    if (accessError || !access || access.enabled !== true) {
      if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Onboarding checks must be completed before LMS access is activated.' }, { status: 403 });
      return createRedirect(accessError ? '/login?error=access_unavailable' : '/login?error=onboarding_pending');
    }
  }

  // 6. API Route Security & Explicit Classification (ARCH-BUG-01)
  if (pathname.startsWith('/api')) {
    // A. Explicitly Approved Public API Routes
    const isPublicApi =
      pathname === '/api/auth/login' ||
      pathname === '/api/auth/session' ||
      pathname === '/api/database/health' ||
      (pathname.startsWith('/api/certificates/') && pathname.endsWith('/pdf')) ||
      pathname === '/api/storage/signed';

    // B. Signed / Authenticated External Webhooks (delegated to handler HMAC & token checks)
    const isWebhookApi = pathname.startsWith('/api/webhooks/');

    if (isPublicApi || isWebhookApi) {
      return response;
    }

    // C. Protected API Routes: Require valid authenticated session
    if (!isAuthenticated) {
      return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
    }

    return response;
  }

  // 7. Public routes accessible without authentication
  // 4. Public routes accessible without authentication – extended for testing and health checks
  const isPublicRoute =
    pathname === '/login' ||
    pathname.startsWith('/certificate/verify');

  // 8. Unauthenticated navigation to protected routes (e.g. /dashboard, /support, /portal, /)
  if (!isPublicRoute && !isAuthenticated) {
    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') {
      loginUrl.searchParams.set('redirectTo', pathname);
    }
    return createRedirect(loginUrl);
  }

  // Email callbacks can carry tokens in a fragment, which the server cannot see.
  // Let the login page process them even when a session already exists.
  if (pathname === '/login') return response;

  // 10. Student boundary isolation: students can only access /portal, /certificate/verify, and their individual receipts
  if (isAuthenticated && userRole === 'student') {
    const isPortalRoute = pathname === '/portal' || pathname.startsWith('/portal/');
    const isVerifyRoute = pathname.startsWith('/certificate/verify');
    const isReceiptDetail = pathname.startsWith('/accounts/receipts/') && pathname.length > '/accounts/receipts/'.length;
    const isStatementDetail = pathname.startsWith('/accounts/statements/') && pathname.length > '/accounts/statements/'.length;
    if (!isPortalRoute && !isVerifyRoute && !isReceiptDetail && !isStatementDetail) {
      return createRedirect('/portal');
    }
  }

  // 10b. Non-student staff boundary: redirect non-student roles away from /portal to their workspace
  if (isAuthenticated && userRole && userRole !== 'student' && (pathname === '/portal' || pathname.startsWith('/portal/'))) {
    const staffHome =
      {
        support: '/support',
        accountant: '/accounts/approvals',
        counsellor: '/crm/leads',
        counsellor_lead: '/crm/leads',
        trainer: '/academics/courses',
        placement_coordinator: '/placement',
        onboarding_team: '/onboarding',
        consultant: '/academics/mock-interviews',
        admin: '/dashboard',
        super_admin: '/dashboard',
      }[userRole] || '/dashboard';
    return createRedirect(staffHome);
  }

  // 11. Super Admin boundary: /todos diagnostic probe console restricted strictly to super_admin
  if (isAuthenticated && userRole !== 'super_admin' && (pathname === '/todos' || pathname.startsWith('/todos/'))) {
    const fallback =
      {
        student: '/portal',
        support: '/support',
        accountant: '/accounts/approvals',
        counsellor: '/crm/leads',
        counsellor_lead: '/crm/leads',
        trainer: '/academics/courses',
        placement_coordinator: '/placement',
        onboarding_team: '/onboarding',
        consultant: '/academics/mock-interviews',
        admin: '/dashboard',
      }[userRole || ''] || '/dashboard';
    return createRedirect(fallback);
  }

  // 12. Staff boundary: sensitive admin settings, audit logs, and users directory restricted strictly to super_admin and admin
  if (isAuthenticated && !['super_admin', 'admin'].includes(userRole || '')) {
    const restrictedToAdmins = ['/settings', '/configurations', '/audit-logs', '/audit', '/users', '/todos'];
    if (restrictedToAdmins.some((p) => pathname.startsWith(p))) {
      const fallback =
        {
          student: '/portal',
          support: '/support',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
        counsellor_lead: '/crm/leads',
          trainer: '/academics/courses',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          consultant: '/academics/mock-interviews',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  // 13. Onboarding team boundary: onboarding staff strictly restricted to /onboarding workspace (plus SAP Lab Servers tracking)
  if (isAuthenticated && userRole === 'onboarding_team') {
    const isOnboardingRoute = pathname === '/onboarding' || pathname.startsWith('/onboarding/');
    const isVerifyRoute = pathname.startsWith('/certificate/verify');
    const isSapServersRoute =
      pathname === '/academics/sap-servers' || pathname === '/academics/sap-allocations';
    if (!isOnboardingRoute && !isVerifyRoute && !isSapServersRoute) {
      return createRedirect('/onboarding');
    }
  }

  // 14. Protect /onboarding from non-authorized roles (only super_admin, admin, and onboarding_team)
  if (isAuthenticated && (pathname === '/onboarding' || pathname.startsWith('/onboarding/'))) {
    const isAllowedOnboarding = userRole === 'super_admin' || userRole === 'admin' || userRole === 'onboarding_team';
    if (!isAllowedOnboarding) {
      if (userRole === 'student') return createRedirect('/portal');
      if (userRole === 'accountant') return createRedirect('/accounts/approvals');
      if (userRole === 'counsellor') return createRedirect('/crm/leads');
      if (userRole === 'trainer') return createRedirect('/academics/courses');
      if (userRole === 'placement_coordinator') return createRedirect('/placement');
      if (userRole === 'consultant') return createRedirect('/academics/mock-interviews');
      if (userRole === 'support') return createRedirect('/support');
      return createRedirect('/dashboard');
    }
  }

  // 15. Financial workspace boundary: Deny-by-default for all /accounts/* routes (NG-03)
  if (isAuthenticated && (pathname === '/accounts' || pathname.startsWith('/accounts/'))) {
    const isSensitiveDesk = ['/accounts/approvals', '/accounts/expenses', '/accounts/vendors', '/accounts/reports'].some((p) => pathname.startsWith(p));
    const isOperationalDesk = ['/accounts/fees', '/accounts/installments', '/accounts/receipts', '/accounts/dues', '/accounts/statements/', '/accounts/invoices/'].some((p) => pathname.startsWith(p));
    const isRemovedPaymentsRoute = pathname === '/accounts/payments' || pathname.startsWith('/accounts/payments/');

    let isAllowed = false;
    if (userRole === 'super_admin' || userRole === 'admin' || userRole === 'accountant') {
      isAllowed = true;
    } else if (userRole === 'counsellor' && (isOperationalDesk || isRemovedPaymentsRoute) && !isSensitiveDesk) {
      isAllowed = true;
    } else if (userRole === 'student' && ['/accounts/receipts/', '/accounts/statements/'].some(p => pathname.startsWith(p) && pathname.length > p.length)) {
      isAllowed = true;
    }

    if (isAllowed && isRemovedPaymentsRoute) {
      const legacyFilter =
        request.nextUrl.searchParams.get('search') ||
        request.nextUrl.searchParams.get('studentId') ||
        request.nextUrl.searchParams.get('feeAccountId');
      return createRedirect(
        legacyFilter ? `/accounts/fees?search=${encodeURIComponent(legacyFilter)}` : '/accounts/fees'
      );
    }

    if (!isAllowed) {
      if (userRole === 'counsellor' && isSensitiveDesk) {
        const isJson =
          request.headers.get('accept')?.includes('application/json') ||
          request.headers.get('x-requested-with') === 'XMLHttpRequest';
        if (isJson) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Counsellor role is not authorized to access Fee Approvals or Financial Analytics.' },
            { status: 403 }
          );
        }
        return new NextResponse(
          `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>403 Forbidden - Access Restricted</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { background: #ffffff; border: 1px solid #fecaca; border-radius: 12px; padding: 32px; max-width: 440px; text-align: center; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .badge { display: inline-block; padding: 4px 10px; background: #fee2e2; color: #991b1b; font-size: 11px; font-weight: 700; border-radius: 9999px; font-family: monospace; letter-spacing: 0.05em; margin-bottom: 12px; }
    h1 { font-size: 18px; font-weight: 700; color: #450a0a; margin: 0 0 8px 0; }
    p { font-size: 13px; color: #7f1d1d; margin: 0 0 24px 0; line-height: 1.5; }
    .btn { display: inline-block; background: #0A6ED1; color: #ffffff; padding: 8px 16px; font-size: 13px; font-weight: 600; text-decoration: none; border-radius: 6px; }
    .btn:hover { background: #0858a7; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">403 FORBIDDEN</div>
    <h1>Access Restricted</h1>
    <p>Users with the Counsellor role are not authorized to view or access Fee Approvals or Financial Analytics.</p>
    <a href="/crm/leads" class="btn">Return to CRM Leads</a>
  </div>
</body>
</html>`,
          {
            status: 403,
            headers: {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
            },
          }
        );
      }

      const fallback =
        {
          student: '/portal',
          counsellor: '/crm/leads',
        counsellor_lead: '/crm/leads',
          trainer: '/academics/courses',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          consultant: '/academics/mock-interviews',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  // 16. CRM & Admissions boundary: /crm and /admissions restricted to super_admin, admin, counsellor
  if (isAuthenticated && (pathname.startsWith('/crm') || pathname.startsWith('/admissions'))) {
    if (!['super_admin', 'admin', 'counsellor', 'counsellor_lead'].includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          trainer: '/academics/courses',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          consultant: '/academics/mock-interviews',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  // 17. Placements boundary: /placement restricted strictly to super_admin, admin, placement_coordinator
  //     (Consultants use the dedicated read-only /consultant/placement route.)
  if (isAuthenticated && pathname.startsWith('/placement')) {
    if (!['super_admin', 'admin', 'placement_coordinator'].includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
          counsellor_lead: '/crm/leads',
          trainer: '/academics/courses',
          onboarding_team: '/onboarding',
          consultant: '/consultant/placement',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  // 17b. Consultant Placement view: restricted to consultant, admin, super_admin
  if (isAuthenticated && pathname.startsWith('/consultant/placement')) {
    if (!['consultant', 'admin', 'super_admin'].includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
          counsellor_lead: '/crm/leads',
          trainer: '/academics/courses',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  // 18. Academics & Support boundaries
  if (isAuthenticated && pathname.startsWith('/academics')) {
    const allowedAcademicsRoles =
      pathname === '/academics/sap-servers' || pathname === '/academics/sap-allocations'
        ? ['super_admin', 'admin', 'trainer', 'support', 'onboarding_team', 'accountant']
        : pathname.startsWith('/academics/mock-interviews')
        ? ['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator']
        : ['super_admin', 'admin', 'trainer'];
    if (!allowedAcademicsRoles.includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
          counsellor_lead: '/crm/leads',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          consultant: '/academics/mock-interviews',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  if (isAuthenticated && pathname.startsWith('/support')) {
    if (!['super_admin', 'admin', 'support', 'trainer'].includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
          counsellor_lead: '/crm/leads',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          consultant: '/academics/mock-interviews',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  if (isAuthenticated && pathname.startsWith('/ticketing')) {
    if (!['super_admin', 'admin', 'consultant'].includes(userRole || '')) {
      const fallback =
        {
          student: '/portal',
          accountant: '/accounts/approvals',
          counsellor: '/crm/leads',
          counsellor_lead: '/crm/leads',
          trainer: '/academics/courses',
          placement_coordinator: '/placement',
          onboarding_team: '/onboarding',
          support: '/support',
        }[userRole || ''] || '/dashboard';
      return createRedirect(fallback);
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - common static asset extensions (images, fonts, css, js, source maps)
     *
     * Note: /api/* is intentionally kept matched because several API routes rely on
     * proxy.ts for their 401 auth gate and student_lms_access check.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|woff|woff2|ttf|otf|eot|css|js|mjs|map)$).*)',
  ],
};
