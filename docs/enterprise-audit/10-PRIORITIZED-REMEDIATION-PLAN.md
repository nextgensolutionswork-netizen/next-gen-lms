# 10 — Prioritized Remediation Plan

**Note:** Per audit governance rules, **no application changes have been made**. Approval is requested before implementing fixes.

---

## Phase 1 — Immediate P0 Containment (Blockers)

1. **Fix Unauthenticated Signed-URL Minting (`AUD-SEC-01`):**
   - Add `authenticateApiRequest` + tenant/bucket/ownership authorization to `app/api/storage/signed-url/route.ts` (`GET` and `POST`).
   - Change `middleware.ts:221` from `pathname.startsWith('/api/storage/signed')` to exact `pathname === '/api/storage/signed'`.
2. **Fix Staging/Preview Environment Isolation (`AUD-ENV-01`):**
   - Update `.env.preview` (and Vercel Preview environment variables) so `NEXT_PUBLIC_SUPABASE_URL` and keys point exclusively to Staging (`mzkrvvnmmjcjygwllabn`), never Production (`tgohtdzwehhjfahtgovq`).

## Phase 2 — Branch Reconciliation & P1 Security Hardening

3. **Reconcile `main` with `e793c74` / `fix/enterprise-audit-phase-b` (`AUD-ENV-03`):**
   - Review and merge the validated Phase A & Phase B security/financial/RBAC fixes from `fix/enterprise-audit-phase-b` into `main` via PR (preserving `main`'s mock interview feature `3c4b829`/`7a41a2d`).
4. **Add Production Security Headers & Restrict CORS (`AUD-SEC-02`):**
   - Configure `headers()` in `next.config.mjs` (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy`, `Permissions-Policy`) and remove wildcard `Access-Control-Allow-Origin: *`.
5. **Harden Middleware Dot-Path Bypass & Handler-Level Auth (`AUD-SEC-03`, `AUD-SEC-04`, `AUD-SEC-05`, `AUD-SEC-06`):**
   - Restrict `middleware.ts:29` static-asset bypass to known static extensions rather than any `pathname.includes('.')`.
   - Add `authenticateApiRequest` + `allowedRoles` to `attendance/sync-meeting`, `conference/create-meeting`, `bulk-import/*`, `payments/create-order`, `upload`, and `academics/courses` `GET`.
   - Add distributed rate limiting (e.g., Upstash/Supabase-backed or Vercel WAF) on `POST /api/auth/login`.
   - Use `validateCsrfOrigin` in `lib/auth/payment-session.ts` for reverse-proxy compatibility.

## Phase 3 — P1 Financial, RBAC & Serverless Persistence Fixes

6. **RBAC & Tenant Fixes (`AUD-RBAC-01`, `AUD-RBAC-02`, `AUD-FIN-02`, `AUD-MOD-01`):**
   - Align `counsellor_lead` permissions in `middleware.ts` and `/api/settings/bank-accounts`.
   - Filter bank accounts by `tenant_id` and `institute_id` on read.
   - Remove `onboarding_team` from `/api/dashboard/metrics` or align with product spec; add `.eq('tenant_id', ...)` to dashboard queries.
7. **Serverless Persistence & Atomicity (`AUD-FIN-01`, `AUD-DB-03`, `AUD-DB-04`, `AUD-FUNC-01`, `AUD-FUNC-02`):**
   - Move `SERVER_FEE` SAP allocation persistence inside the atomic DB transaction/RPC.
   - Persist Institute Master (`institute-service.ts`) to Supabase.
   - Query `public.profiles` in `/api/users/reset-password` and `public.students` in `mock-interviews` & `placement/enrollments`.

## Phase 4 — Database Migrations, Personal Training & Cleanup (P2/P3)

8. Apply approved SQL migrations (`20261203162500_revoke_direct_sap_password_select.sql`, `20261203_sap_transactional_rpcs.sql`) and add `student_unique_sequences` migration to `main`.
9. Implement or merge missing Personal Training module (`AUD-REQ-01`) if required for release.
10. Clean up ESLint warnings, `.bak` files, `.env.example` placeholders, and stale `.next/dev/types`.
