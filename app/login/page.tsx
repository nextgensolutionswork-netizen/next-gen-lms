'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { getSafeRedirectUrl } from '@/lib/auth/rbac';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
// Removed client-side auth cookie signing imports


// Removed client-side signing of auth cookie; server sets signed cookies securely.
// // Removed client-side auth cookie signing functions – server now sets secure HTTP‑Only cookies.
// async function signAuthCookiePayload(cookieVal: string): Promise<string> {
//   const sig = await generateAuthCookieSignature(cookieVal, AUTH_COOKIE_SECRET);
//   if (typeof document !== 'undefined') {
//     document.cookie = `${AUTH_SIG_COOKIE_NAME}=${sig}; path=/; max-age=604800; SameSite=Lax`;
//   }
//   return sig;
// }
//
// async function signCurrentAuthCookie(): Promise<string | null> {
//   if (typeof document === 'undefined') return null;
//   const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + AUTH_COOKIE_NAME + '=([^;]*)'));
//   if (match && match[1]) {
//     return await signAuthCookiePayload(match[1]);
//   }
//   return null;
// }
//   const sig = await generateAuthCookieSignature(cookieVal, AUTH_COOKIE_SECRET);
//   if (typeof document !== 'undefined') {
//     document.cookie = `${AUTH_SIG_COOKIE_NAME}=${sig}; path=/; max-age=604800; SameSite=Lax`;
//   }
//   return sig;
// }

// async function signCurrentAuthCookie(): Promise<string | null> {
//   if (typeof document === 'undefined') return null;
//   const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + AUTH_COOKIE_NAME + '=([^;]*)'));
//   if (match && match[1]) {
//     return await signAuthCookiePayload(match[1]);
//   }
//   return null;
// }


function getValidatedSameOriginRedirect(rawRedirect: string | null, origin: string): string | null {
  if (!rawRedirect) return null;
  const trimmed = rawRedirect.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (trimmed.includes('\\') || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed, origin);
    if (parsed.origin !== origin) return null;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export default function LoginPage() {
  const { login, user, isLoading: authLoading } = useAuth();
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [accountSetupMode, setAccountSetupMode] = useState(false);
  const [forgotPasswordMode, setForgotPasswordMode] = useState(false);
  const [passwordResetComplete, setPasswordResetComplete] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [targetRedirect, setTargetRedirect] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      // Capture the callback before the auth client consumes its URL parameters.
      const query = new URLSearchParams(window.location.search);
      const rawRedirect = query.get('redirectTo');
      setTargetRedirect(getValidatedSameOriginRedirect(rawRedirect, window.location.origin));

      // Security Defense: Strip any sensitive credentials that may have leaked into URL query
      const sensitiveKeys = ['password', 'pass', 'pwd', 'secret', 'newPassword', 'confirmPassword'];
      let hadSensitive = false;
      sensitiveKeys.forEach((k) => {
        if (query.has(k)) {
          query.delete(k);
          hadSensitive = true;
        }
      });
      if (hadSensitive && typeof window !== 'undefined') {
        const cleanSearch = query.toString() ? `?${query.toString()}` : '';
        window.history.replaceState(null, '', `${window.location.pathname}${cleanSearch}`);
        setError('Insecure login attempt detected. Credentials must never be transmitted in the URL.');
      }

      // Handle standard server-side redirect error and notice query parameters
      const urlError = query.get('error') || query.get('reason');
      if (urlError) {
        if (urlError === 'session_expired') {
          try {
            localStorage.removeItem(AUTH_COOKIE_NAME);
            document.cookie = `${AUTH_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
            document.cookie = `${AUTH_SIG_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
          } catch {}
        }
        const errorMap: Record<string, string> = {
          invalid_credentials: 'Invalid credentials. Please check your email and password and try again.',
          missing_credentials: 'Please enter both your email address and password.',
          onboarding_pending: 'Your LMS portal account is currently pending onboarding verification. Please contact your coordinator.',
          account_deactivated: 'This account has been deactivated. Please contact the administrator.',
          access_unavailable: 'We could not verify your LMS access. Please retry in a moment or contact your coordinator.',
          insecure_request: 'Insecure login attempt detected. Credentials must never be transmitted in the URL.',
          csrf_failed: 'Security verification failed. Please try signing in again.',
          session_expired: 'Your session expired. Please sign in again.',
        };
        setError(errorMap[urlError] || 'Unable to sign in. Please try again.');
      }

      const urlNotice = query.get('notice');
      if (urlNotice === 'logged_out') {
        setNotice('You have been securely signed out.');
      }

      const hash = new URLSearchParams(window.location.hash.slice(1));
      const authError = query.get('error_description') || hash.get('error_description');
      const authErrorCode = query.get('error_code') || hash.get('error_code');
      if (authErrorCode || authError) {
        setForgotPasswordMode(true);
        setError(
          authErrorCode === 'otp_expired'
            ? 'This account link has expired or was already used. Request a fresh link below.'
            : authError || 'This account link could not be verified. Request a fresh link below.'
        );
      }
    }, 0);

    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const authError = query.get('error_description') || hash.get('error_description');
    const authErrorCode = query.get('error_code') || hash.get('error_code');
    const authType = query.get('type') || hash.get('type');
    const isPasswordLink = authType === 'invite' || authType === 'recovery';
    const supabase = createClient();
    supabaseRef.current = supabase;

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY' && !authError && !authErrorCode) {
        setRecoveryMode(true);
        setAccountSetupMode(false);
        setForgotPasswordMode(false);
        setError('');
      }
    });

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) {
        if (isPasswordLink) {
          setRecoveryMode(false);
          setForgotPasswordMode(true);
          setError(`Unable to verify the password reset link: ${sessionError.message}`);
        } else {
          console.warn('[Login] getSession warning:', sessionError.message);
        }
        return;
      }
      if (authError || authErrorCode) return;
      if (data?.session && isPasswordLink) {
        setRecoveryMode(true);
        setForgotPasswordMode(false);
        setAccountSetupMode(authType === 'invite');
      } else if (isPasswordLink && !data?.session) {
        setRecoveryMode(false);
        setForgotPasswordMode(true);
        setError('This reset link could not be verified. Request a fresh link and open it in the same browser.');
      }
    }).catch((err) => {
      console.warn('[Login] getSession exception:', err);
    });

    return () => {
      clearTimeout(timer);
      authListener.subscription.unsubscribe();
    };
  }, []);


  useEffect(() => {
    if (authLoading || !user || recoveryMode || forgotPasswordMode || passwordResetComplete) return;
    if (typeof window === 'undefined') return;

    const hash = window.location.hash || '';
    const search = window.location.search || '';
    const query = new URLSearchParams(search);
    if (
      hash.includes('access_token=') ||
      hash.includes('type=recovery') ||
      search.includes('type=recovery') ||
      search.includes('code=') ||
      query.get('reason') === 'session_expired' ||
      Boolean(query.get('error'))
    ) {
      return;
    }

    let cancelled = false;
    void fetch('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.authenticated && data?.user) {
          window.location.replace(getSafeRedirectUrl(data.user.role, targetRedirect));
        } else if (data && data.authenticated === false) {
          // Server rejected or has no active session: clear stale client state instead of looping
          try {
            localStorage.removeItem(AUTH_COOKIE_NAME);
            document.cookie = `${AUTH_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
            document.cookie = `${AUTH_SIG_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`;
          } catch {}
          void supabaseRef.current?.auth.signOut().catch(() => {});
        }
      })
      .catch(() => {
        // Do not blindly redirect if session verification could not complete
      });

    return () => {
      cancelled = true;
    };
  }, [authLoading, user, recoveryMode, forgotPasswordMode, passwordResetComplete, targetRedirect]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);

    try {
      const ok = await login(email, password, targetRedirect || undefined);
      if (!ok) {
        setError('Invalid credentials. Please check your email and password and try again.');
      } else {
            // await signCurrentAuthCookie(); // Removed: server sets signed cookies securely.
    // No client-side signing needed.

      }
    } catch (err: any) {
      setError(err?.message || 'Invalid credentials. Please check your email and password and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordRecovery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);

    try {
      const supabase = supabaseRef.current || createClient();
      supabaseRef.current = supabase;
      const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/login?type=recovery`,
      });
      if (recoveryError) throw recoveryError;
      setNotice('If an account exists for that email, a password reset link has been sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send a password reset email.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');

    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const supabase = supabaseRef.current || createClient();
      supabaseRef.current = supabase;
      const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
      if (updateError) throw updateError;

      await supabase.auth.signOut();
      setPasswordResetComplete(true);
      setRecoveryMode(false);
      setNewPassword('');
      setConfirmPassword('');
      window.history.replaceState(null, '', '/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the password.');
    } finally {
      setBusy(false);
    }
  }

  const inputClass = 'mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-60';

  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-2">
      <section className="relative flex flex-col justify-between overflow-hidden bg-slate-950 p-8 text-white lg:p-14">
        <div className="flex items-center gap-3">
          <div className="bg-white/95 rounded-lg shadow-sm flex items-center justify-center shrink-0 px-1.5 py-0.5">
            <Image
              src="/images/nextgen-logo.webp"
              alt="Next-Gen ERP Solutions"
              width={100}
              height={48}
              priority
              className="h-12 w-[100px] object-contain"
            />
          </div>
          <div><p className="text-base font-bold">Next-Gen ERP</p><p className="text-xs text-slate-400">Solutions &amp; Learning</p></div>
        </div>
        <div className="py-8 lg:py-16">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.25em] text-blue-400">Multi-Role Institute ERP & LMS</p>
          <h1 className="max-w-lg text-3xl font-semibold leading-tight lg:text-5xl">Build skills.<br />Create your future.</h1>
        </div>
        <p className="text-[11px] text-slate-500">
          Next-Gen ERP Solutions · SAP Training Institute ·{' '}
          <a
            href="https://www.next-generpsolutions.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-400 hover:text-blue-300 hover:underline"
          >
            www.next-generpsolutions.com
          </a>
        </p>
      </section>

      <section className="flex items-center justify-center px-6 py-10 sm:px-10 overflow-y-auto">
        <div className="w-full max-w-md">
          <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-blue-600">Access Portal</p>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            {passwordResetComplete
              ? 'Password updated'
              : recoveryMode
                ? 'Choose a new password'
                : forgotPasswordMode
                  ? 'Reset your password'
                  : 'Sign in to your account'}
          </h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            {passwordResetComplete
              ? 'Your password has been changed. You can now sign in.'
              : recoveryMode
                ? accountSetupMode
                  ? 'Set a password to activate your account.'
                  : 'Enter and confirm your new password below.'
                : forgotPasswordMode
                  ? 'Enter your account email and we’ll send you a fresh recovery link.'
                  : 'Enter your email address and password to sign in securely.'}
          </p>

          {passwordResetComplete ? (
            <Button
              type="button"
              onClick={() => setPasswordResetComplete(false)}
              className="mt-6 h-11 w-full rounded-xl text-xs"
            >
              Return to sign in
            </Button>
          ) : recoveryMode ? (
            <form method="POST" action="/api/auth/update-password" onSubmit={handlePasswordUpdate} className="mt-6 space-y-4">
              <div>
                <label htmlFor="new-password" className="text-xs font-medium text-slate-700">New password</label>
                <input
                  id="new-password"
                  name="new_password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                  disabled={busy}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="text-xs font-medium text-slate-700">Confirm new password</label>
                <input
                  id="confirm-password"
                  name="confirm_password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                  disabled={busy}
                  className={inputClass}
                />
              </div>
              {error && <p role="alert" className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700">{error}</p>}
              <Button type="submit" disabled={busy} className="h-11 w-full rounded-xl text-xs">
                {busy ? 'Updating password…' : 'Update password'}
              </Button>
            </form>
          ) : forgotPasswordMode ? (
            <form method="POST" action="/api/auth/recover-password" onSubmit={handlePasswordRecovery} className="mt-6 space-y-4">
              <div>
                <label htmlFor="recovery-email" className="text-xs font-medium text-slate-700">Email address</label>
                <input
                  id="recovery-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                  disabled={busy}
                  className={inputClass}
                />
              </div>
              {error && <p role="alert" className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700">{error}</p>}
              {notice && <p role="status" className="rounded-lg bg-green-50 p-2.5 text-xs text-green-700">{notice}</p>}
              <Button type="submit" disabled={busy} className="h-11 w-full rounded-xl text-xs">
                {busy ? 'Sending link…' : 'Send reset link'}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setForgotPasswordMode(false);
                  setError('');
                  setNotice('');
                }}
                className="w-full text-xs font-medium text-blue-700 hover:text-blue-900"
              >
                Back to sign in
              </button>
            </form>
          ) : (
          <>
          {notice && <p role="status" className="mt-3 rounded-lg bg-green-50 p-2.5 text-xs text-green-700">{notice}</p>}

          {/* Deep link indicator banner */}
          {targetRedirect && !user && (
            <div className="mt-3 p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs animate-in fade-in">
              <div className="flex items-center gap-2 overflow-hidden">
                <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0 animate-pulse" />
                <div className="truncate">
                  <p className="font-semibold text-amber-900 text-[11px]">Deep Link Redirection</p>
                  <p className="text-[10px] text-amber-700 truncate">
                    Signing in will open: <code className="bg-amber-100 px-1 py-0.5 rounded font-mono text-[10px] text-amber-900">{targetRedirect}</code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTargetRedirect(null);
                  if (typeof window !== 'undefined') {
                    window.history.replaceState(null, '', '/login');
                  }
                }}
                className="text-[10px] text-amber-800 hover:text-amber-950 font-medium underline px-1 shrink-0"
                title="Dismiss deep link and navigate to default workspace on sign-in"
              >
                Dismiss
              </button>
            </div>
          )}

          <form
            method="POST"
            action="/api/auth/login"
            onSubmit={handleSubmit}
            className="mt-6 space-y-4"
          >
            <input type="hidden" name="redirectTo" value={targetRedirect || ''} />
            <noscript>
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                <p className="font-semibold text-amber-900">JavaScript is disabled.</p>
                <p className="mt-0.5 text-[11px] text-amber-700">
                  Secure server-side authentication is active. Form submissions are transmitted via encrypted HTTP POST.
                </p>
              </div>
            </noscript>
            <div>
              <label htmlFor="email" className="text-xs font-medium text-slate-700">Email address</label>
              <input
                id="email"
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                placeholder="you@example.com"
                required
                disabled={busy}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="password" className="text-xs font-medium text-slate-700">Password</label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  required
                  disabled={busy}
                  className={`${inputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setVisible(!visible)}
                  aria-label={visible ? 'Hide password' : 'Show password'}
                  aria-pressed={visible}
                  className="absolute right-2.5 top-4 rounded p-1 text-slate-500 focus-visible:outline focus-visible:outline-blue-600"
                >
                  {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setForgotPasswordMode(true);
                  setError('');
                  setNotice('');
                }}
                className="text-xs font-medium text-blue-700 hover:text-blue-900"
              >
                Forgot password?
              </button>
            </div>
            {error && (
              (error.startsWith('ONBOARDING_PENDING:') || error.includes('pending onboarding verification')) ? (
                <div role="alert" className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs space-y-2 shadow-sm text-left animate-in fade-in duration-200">
                  <div className="flex items-center space-x-2 font-bold text-amber-900 text-xs">
                    <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0" />
                    <span>LMS Portal Account Pending Onboarding</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-800">
                    {error.replace('ONBOARDING_PENDING:', '').trim()}
                  </p>
                  <div className="pt-2 border-t border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[10px] text-amber-700 font-medium">
                    <span>Desk: onboarding@next-generpsolutions.com</span>
                    <span>Student Helpline: +91 98765 43210</span>
                  </div>
                </div>
              ) : (
                <p role="alert" className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700">{error}</p>
              )
            )}
            <Button type="submit" disabled={busy} className="h-11 w-full gap-2 rounded-xl text-xs">{busy ? 'Signing in…' : 'Sign in'}{!busy && <ArrowRight aria-hidden="true" size={16} />}</Button>
          </form>
          <p className="mt-5 text-center text-xs leading-5 text-slate-500">Need assistance or access issue?<br />Contact institute administrator at <span className="font-mono text-slate-700">nextgensolutions.work@gmail.com</span></p>
          </>
          )}
        </div>
      </section>
    </main>
  );
}
