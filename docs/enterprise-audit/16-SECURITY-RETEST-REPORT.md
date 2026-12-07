# 16 — Security Retest Report

**Remediation Branch:** `fix/enterprise-remediation-20261205`

| Control / ID | Retest Method | Result | Evidence |
|---|---|---|---|
| **AUD-SEC-01** (`/api/storage/signed-url`) | Vitest (`storage-security-verification.test.ts` #7, #8, #9) | **VERIFIED IN MOCK TESTS** | Unauthenticated `GET`/`POST` return `401` (both middleware and handler); traversal returns `400`; `payment-proofs`, other student paths, and cross-tenant paths return `403`; own resume returns `200` with `expiresInSeconds <= 900`. |
| **AUD-SEC-02** (Security Headers) | Vitest (`enterprise-remediation-regression.test.ts`) | **VERIFIED IN MOCK TESTS** | `next.config.mjs` `headers()` emits `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `Content-Security-Policy`. Live production headers remain unpatched until deployment. |
| **AUD-SEC-03** (Middleware Dot Bypass) | Vitest (`enterprise-remediation-regression.test.ts`) | **VERIFIED IN MOCK TESTS** | `/api/users.json` returns `401`; `/settings/v1.0` redirects to `/login` (`307`). |
| **AUD-SEC-04** (Handler Auth) | Static Route Scan + Vitest | **VERIFIED IN MOCK TESTS** | `attendance/sync-meeting`, `conference/create-meeting`, `bulk-import/*`, `payments/create-order`, `upload`, `academics/courses` all enforce handler-level auth. |
| **AUD-SEC-05** (Distributed Login Rate Limit) | Vitest (`enterprise-remediation-regression.test.ts`) | **VERIFIED IN MOCK TESTS** | `checkDistributedRateLimit` blocks 3rd request when limit is 2; `/api/auth/login` enforces both IP and hashed-email limits without account enumeration. Live DB persistence requires applying `20261205_auth_rate_limits.sql`. |
| **AUD-SEC-06** (Proxy Origin) | Integrated via `e793c74` (`2c8c243`) | **VERIFIED IN MOCK TESTS** | `lib/auth/payment-session.ts` uses `validateCsrfOrigin(request)`. |
| **Live Staging Pentest** | OWASP ASVS / Playwright | **BLOCKED** | Blocked pending `SUPABASE_SERVICE_ROLE_KEY` & staging test credentials. |
