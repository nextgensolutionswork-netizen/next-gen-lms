# 06 — Cybersecurity Audit (Phase 5)

**Branch Audited:** `main` (`7a41a2d`)  
**Live Target Probed (Read-Only Headers):** `https://next-gen-lms-omega.vercel.app`  
**Reference Framework:** OWASP Top 10 (2021) & OWASP ASVS

---

## 1. Critical & High Security Findings

### AUD-SEC-01 (P0 — Critical): Unauthenticated Storage Signed-URL Minting
- **Affected Files:** `middleware.ts:221`, `app/api/storage/signed-url/route.ts:6-73`
- **Root Cause:** `middleware.ts:221` marks `pathname.startsWith('/api/storage/signed')` as `isPublicApi`, which unintentionally matches `/api/storage/signed-url` in addition to `/api/storage/signed`. `app/api/storage/signed-url/route.ts` performs **zero authentication or authorization** on both `GET` and `POST`.
- **Impact:** Any unauthenticated user can mint valid HMAC-signed download URLs for arbitrary buckets (`student-documents`, `payment-proofs`, `resumes`, `invoices`, `receipts`) and paths, bypassing access control.
- **Remediation:** Require `authenticateApiRequest` + bucket/path ownership/tenant checks in `/api/storage/signed-url` and narrow `middleware.ts:221` to exact `/api/storage/signed`.

### AUD-SEC-02 (P1 — High): Missing Security Headers & Permissive CORS on Production
- **Evidence (`curl.exe -sI https://next-gen-lms-omega.vercel.app/login`):**
  - `Access-Control-Allow-Origin: *`
  - Missing `X-Frame-Options`, `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`.
- **Root Cause:** `next.config.mjs` defines no `headers()` security policy.
- **Remediation:** Configure strict security headers in `next.config.mjs` and remove wildcard CORS where not required.

### AUD-SEC-03 (P1 — High): Middleware Bypass on URLs Containing a Dot (`.`)
- **Affected File:** `middleware.ts:28-34`
- **Root Cause:** `if (pathname.startsWith('/_next') || pathname.includes('.') || pathname === '/favicon.ico') return NextResponse.next();`
- **Impact:** Any route path containing a dot bypasses middleware authentication and role boundary checks. Routes that lack their own handler-level auth check (see AUD-SEC-04) become directly exposed.

### AUD-SEC-04 (P1 — High): API Routes Relying Solely on Middleware Without Handler-Level Auth / RBAC
- **Affected Files:**
  - `app/api/storage/signed-url/route.ts` (also bypassed by middleware — P0)
  - `app/api/attendance/sync-meeting/route.ts` (no auth or role check in handler)
  - `app/api/conference/create-meeting/route.ts` (no auth or role check in handler)
  - `app/api/bulk-import/preview/route.ts` (no auth or role check in handler)
  - `app/api/bulk-import/template/route.ts` (no auth or role check in handler)
  - `app/api/payments/create-order/route.ts` (no auth check in handler)
  - `app/api/upload/route.ts` (no auth check in handler; relies on middleware + CSRF)
  - `app/api/academics/courses/route.ts` (`GET` has no auth check in handler)

### AUD-SEC-05 (P1 — High): Missing Rate Limiting on `POST /api/auth/login` & In-Memory Rate Limiter Limitation
- **Affected Files:** `app/api/auth/login/route.ts`, `lib/security/rate-limiter.ts:14`
- **Finding:** `/api/auth/login` does not invoke `checkRateLimit`, leaving login vulnerable to credential stuffing/brute force. Furthermore, `checkRateLimit` uses an in-memory `Map` (`ipBuckets`), which resets across Vercel serverless instances.

### AUD-SEC-06 (P2 — Medium): `lib/auth/payment-session.ts:13` Strict Origin Mismatch Behind Reverse Proxies
- **Affected File:** `lib/auth/payment-session.ts:13`
- **Finding:** `if (origin && origin !== request.nextUrl.origin)` does not account for `x-forwarded-host` / proxy headers (unlike `validateCsrfOrigin` in `lib/security/rate-limiter.ts`).

### AUD-SEC-07 (P2 — Medium): Unapplied Column-Level ACL on `sap_server_allocations.sap_password`
- **Affected File:** `supabase/migrations/20261203162500_revoke_direct_sap_password_select.sql`
- **Finding:** Migration is marked unapplied pending approval.

### AUD-SEC-08 (P2 — Medium): PostgREST Filter String Interpolation in `GET /api/students/[id]`
- **Affected File:** `app/api/students/[id]/route.ts:87`
- **Finding:** Interpolates `targetId` into `.or(...)` filter string.
