# SUPER ADMIN SECURITY AUDIT REPORT (PHASE 1)

**Date:** 2026-12-17  
**Environment:** Local Next.js (`http://localhost:3000`) + Production Supabase (`tgohtdzwehhjfahtgovq`)  
**Mode:** Non-destructive Security Audit (Read-Only + Auth/RBAC/Input Probes)

---

## 1. Security Controls Verified

| Control | Test Scope | Result | Evidence |
| :--- | :--- | :---: | :--- |
| Unauthenticated Route Protection | `/dashboard`, `/crm/leads`, `/accounts/approvals`, `/users`, `/settings` | **PASS** | All 5 redirected to `/login?redirectTo=...` |
| Unauthenticated API Protection | 13 protected `/api/*` endpoints | **PASS** | All 13 returned HTTP `401` |
| Invalid Login Handling | `POST /api/auth/login` with invalid creds | **PASS** | Returned HTTP `401`, stayed on `/login`, no credentials in URL |
| Session Cookie Integrity | `next_gen_auth_user_sig` | **PASS** | `HttpOnly: true`, `SameSite: Lax`, HMAC-SHA256 verified in `proxy.ts` |
| Secret Leakage Scan | 45 authenticated API responses | **PASS** | 0 leaks of `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_COOKIE_SECRET`, `SUPER_ADMIN_PASSWORD`, or `password_hash` |
| SQLi / XSS Probe (CRM & Students) | `/api/crm/leads?search=' OR 1=1--`, `/api/students?search=<script>alert(1)</script>` | **PASS** | Returned `400` and `200` safely without 500 or raw DB errors |
| Mandatory Deletion RBAC | `app/api/admin/delete/route.ts` + `lib/auth/super-admin-delete.ts` | **PASS (Code/Unit)** | Enforces `requireSuperAdminDeletion`, mandatory reason, and `PROTECTED_RETENTION_TABLES` blocklist |

---

## 2. Security Vulnerabilities & Defects Found

| ID | Severity | Finding | Details & Evidence | Recommendation |
| :--- | :---: | :--- | :--- | :--- |
| **SEC-SA-001** | **HIGH** | Incomplete Server-Side Logout | `POST /api/auth/logout` clears `next_gen_auth_user` and `next_gen_auth_user_sig`, but leaves `sb-tgohtdzwehhjfahtgovq-auth-token` intact. Navigating to `/dashboard` immediately after `POST /api/auth/logout` kept the session active (`redirectedToLogin: false`). | Clear all `sb-*-auth-token` cookies in `/api/auth/logout` and sign out the request-scoped SSR Supabase client. |
| **SEC-SA-002** | **HIGH** | `SECURITY DEFINER` RPC Executable by `anon` & `authenticated` | Supabase Security Advisor reports `public.query_fee_approval_payments(p_tenant text, p_allowed_counsellor_ids text[], p_filters jsonb)` is `SECURITY DEFINER` and callable via `/rest/v1/rpc/query_fee_approval_payments` by `anon` and `authenticated`. | `REVOKE EXECUTE ON FUNCTION public.query_fee_approval_payments(...) FROM anon, authenticated;` and grant only to `service_role`. |
| **SEC-SA-003** | **MEDIUM** | Raw Upstream Cloudflare HTML Exposed in 500 Error | `GET /api/audit-logs?search='; DROP TABLE profiles;--` returned HTTP `500` containing raw Cloudflare WAF HTML (`Attention Required! \| Cloudflare`) in the JSON `error` field. | Sanitize search input before querying PostgREST and return a generic `400` or `500` error message without upstream HTML. |
| **SEC-SA-004** | **MEDIUM** | Leaked Password Protection Disabled | Supabase Auth `auth_leaked_password_protection` (HaveIBeenPwned check) is disabled. | Enable Leaked Password Protection in Supabase Auth settings. |
| **SEC-SA-005** | **LOW** | Unhandled `DELETE /api/admin/delete` Method/Body | `DELETE /api/admin/delete` without JSON body returned HTTP `500` instead of `400`/`405`. | Return `405 Method Not Allowed` for `DELETE` (or `400` when JSON body is missing). |
