# SUPER ADMIN DEFECT REPORT (PHASE 1)

**Date:** 2026-12-17  
**Environment:** Local Next.js (`http://localhost:3000`) connected to Production Supabase (`tgohtdzwehhjfahtgovq`)  
**Role:** Super Admin (`dilip.palukuri@gmail.com`)  

---

## Summary by Severity
- **Critical:** 0
- **High:** 4 (`DEF-SA-001`, `DEF-SA-002`, `DEF-SA-003`, `DEF-SA-004`)
- **Medium:** 7 (`DEF-SA-005` through `DEF-SA-011`)
- **Low:** 3 (`DEF-SA-012` through `DEF-SA-014`)
- **Total Defects:** 14

---

## Defect Register

### DEF-SA-001 — Placement APIs Fail with HTTP 500 (`permission denied for function get_current_user_role`)
- **Defect ID:** DEF-SA-001
- **Module:** Placements
- **Page / Endpoint:** `/placement`, `/placement/enrollments`, `GET /api/placement/jobs`, `GET /api/placement/enrollments`
- **Environment:** Local + Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Fetch job openings and placement enrollments as authenticated Super Admin.
- **Preconditions:** Authenticated Super Admin session.
- **Reproduction Steps:**
  1. Log in as Super Admin (`dilip.palukuri@gmail.com`).
  2. Call `GET /api/placement/jobs` and `GET /api/placement/enrollments`.
- **Expected Result:** HTTP `200` with JSON list of job openings and placement enrollments.
- **Actual Result:** Both endpoints return HTTP `500`:
  - `{"success":false,"error":"Failed to retrieve job openings: permission denied for function get_current_user_role"}`
  - `{"success":false,"error":"Failed to retrieve authoritative placement enrollments: permission denied for function get_current_user_role"}`
- **Severity:** High
- **Priority:** P0
- **Evidence:** Playwright API sweep (`uat-results.json`, `uat-results-part2.json`).
- **Root Cause:** Confirmed — PostgreSQL `EXECUTE` permission on `public.get_current_user_role()` is denied for the database role executing the query/RLS policy.
- **Recommendation:** Grant `EXECUTE` on `public.get_current_user_role()` to `authenticated` (or `service_role` as appropriate) via a reviewed migration and verify `/api/placement/jobs` and `/api/placement/enrollments` return `200`.
- **Status:** Open

---

### DEF-SA-002 — Incomplete Server-Side Logout Leaves Supabase Auth Cookie Active
- **Defect ID:** DEF-SA-002
- **Module:** Authentication
- **Page / Endpoint:** `POST /api/auth/logout`, `/dashboard`
- **Environment:** Local + Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Logout and verify protected route `/dashboard` is no longer accessible.
- **Preconditions:** Authenticated Super Admin session.
- **Reproduction Steps:**
  1. Authenticate via `/login`.
  2. Call `POST /api/auth/logout`.
  3. Navigate to `http://localhost:3000/dashboard`.
- **Expected Result:** All auth cookies cleared; navigating to `/dashboard` redirects to `/login`.
- **Actual Result:** `POST /api/auth/logout` returns `200`, clears `next_gen_auth_user` and `next_gen_auth_user_sig`, but leaves `sb-tgohtdzwehhjfahtgovq-auth-token` intact. Navigating to `/dashboard` stays on `/dashboard` (`redirectedToLogin: false`).
- **Severity:** High
- **Priority:** P1
- **Evidence:** `app/api/auth/logout/route.ts` lines 21–35; Playwright `logoutCheck`.
- **Root Cause:** Confirmed — `performLogout` only expires `AUTH_COOKIE_NAME` and `AUTH_SIG_COOKIE_NAME`, while `proxy.ts` falls back to the Supabase SSR `sb-*-auth-token` cookie.
- **Recommendation:** Expire all `sb-*-auth-token` cookies in `performLogout` and call `signOut()` on a request-scoped SSR Supabase client.
- **Status:** Open

---

### DEF-SA-003 — `SECURITY DEFINER` RPC `query_fee_approval_payments` Executable by `anon` and `authenticated`
- **Defect ID:** DEF-SA-003
- **Module:** Security / Database / Accounting
- **Page / Endpoint:** `/rest/v1/rpc/query_fee_approval_payments`
- **Environment:** Production Supabase (`tgohtdzwehhjfahtgovq`)
- **Role:** `anon` / `authenticated`
- **Test Scenario:** Supabase Security Advisor RLS & RPC privilege audit.
- **Preconditions:** Live Supabase project.
- **Reproduction Steps:** Run Supabase Security Advisor (`get_advisors` type=`security`).
- **Expected Result:** `SECURITY DEFINER` functions should not be directly executable by `anon` or unprivileged `authenticated` users via PostgREST RPC.
- **Actual Result:** `public.query_fee_approval_payments(p_tenant text, p_allowed_counsellor_ids text[], p_filters jsonb)` is flagged as executable by both `anon` and `authenticated`.
- **Severity:** High
- **Priority:** P1
- **Evidence:** Supabase Security Advisor lints `0028_anon_security_definer_function_executable` and `0029_authenticated_security_definer_function_executable`.
- **Root Cause:** Confirmed — Default `PUBLIC` execute privilege on the function was not revoked.
- **Recommendation:** `REVOKE EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) TO service_role;`
- **Status:** Open

---

### DEF-SA-004 — `/academics/schedule` Infinite Render Loop (`Maximum update depth exceeded`) + Hydration Error
- **Defect ID:** DEF-SA-004
- **Module:** Academics (Schedule)
- **Page / Endpoint:** `/academics/schedule`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Load `/academics/schedule` and inspect browser console/page errors.
- **Preconditions:** Authenticated Super Admin session.
- **Reproduction Steps:** Navigate to `/academics/schedule`.
- **Expected Result:** Page renders cleanly with 0 console errors and 0 hydration errors.
- **Actual Result:** Browser console emits 4x `Maximum update depth exceeded` errors (`setState` inside `useEffect` with unstable dependencies) and a React `Hydration failed` page error.
- **Severity:** High
- **Priority:** P1
- **Evidence:** Playwright `uat-results.json` (`academics-schedule`), screenshot `page-academics-schedule.png` (captured if applicable).
- **Root Cause:** Suspected — `useEffect` calling `setState` on every render due to missing/unstable dependency array, plus SSR/client date/locale mismatch.
- **Recommendation:** Fix `useEffect` dependencies and defer client-only date formatting to `useEffect`/mounted state.
- **Status:** Open

---

### DEF-SA-005 — Dashboard KPI Sub-Labels Show Hardcoded/Paginated `10` Counts & Mismatched Admission Label
- **Defect ID:** DEF-SA-005
- **Module:** Dashboard / Database Reconciliation
- **Page / Endpoint:** `/dashboard`
- **Environment:** Local + Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Reconcile Dashboard KPI cards against live PostgreSQL totals.
- **Preconditions:** Authenticated Super Admin session on `/dashboard` (`This Month` default view).
- **Reproduction Steps:** Compare Dashboard KPI cards against `SELECT count(*)` / `SUM(...)` in `admissions`, `student_fee_accounts`, `payments`.
- **Expected Result:** Accurate transaction and student counts matching DB totals.
- **Actual Result:**
  - `THIS MONTH COLLECTION` shows `₹6,44,500` with `10 approved txns →`, while `PAYMENT APPROVAL STATUS` right below shows `₹6,44,500` with `54 verified`.
  - `THIS MONTH OUTSTANDING FEE` (`₹24,04,000`) and `TOTAL OUTSTANDING FEE` (`₹25,47,000`) both show `10 student(s) →` (likely capped at a 10-row page slice rather than total count).
  - `TOTAL ADMISSIONS` shows `146` with subtitle `This month →` (146 is MyERP Hub total, not "This month" which is `25`).
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** Playwright `dashboardText` vs SQL queries on `student_fee_accounts` & `payments`.
- **Root Cause:** Suspected — KPI sub-label counters reading `.length` of a paginated/top-10 array instead of aggregate count.
- **Recommendation:** Use aggregate counts from `/api/dashboard/metrics` for all KPI sub-labels.
- **Status:** Open

---

### DEF-SA-006 — `/api/crm/history` Returns HTTP 403 for Super Admin
- **Defect ID:** DEF-SA-006
- **Module:** CRM
- **Page / Endpoint:** `GET /api/crm/history`
- **Environment:** Local + Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Call `GET /api/crm/history` as Super Admin.
- **Preconditions:** Authenticated Super Admin session.
- **Reproduction Steps:** Request `GET /api/crm/history`.
- **Expected Result:** HTTP `200` (or `400` if a `leadId` query param is required).
- **Actual Result:** Returns HTTP `403` `{"success":false,"error":"CRM lookup unavailable."}`.
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** Playwright API sweep (`uat-results.json`, `uat-results-part2.json`).
- **Root Cause:** Suspected — Overly restrictive role/param guard returning `403` instead of `400` or allowing Super Admin.
- **Recommendation:** Inspect `app/api/crm/history/route.ts` and return `400` when required params are missing while allowing `super_admin`.
- **Status:** Open

---

### DEF-SA-007 — `/api/audit-logs?search=...` Exposes Raw Cloudflare WAF HTML on 500 Error
- **Defect ID:** DEF-SA-007
- **Module:** Audit Logs / Security
- **Page / Endpoint:** `GET /api/audit-logs`
- **Environment:** Local + Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Send SQLi-like search string `'; DROP TABLE profiles;--` to `/api/audit-logs`.
- **Preconditions:** Authenticated Super Admin session.
- **Reproduction Steps:** Request `GET /api/audit-logs?search='; DROP TABLE profiles;--`.
- **Expected Result:** Safe `200` (empty/filtered results) or `400` validation error without raw HTML.
- **Actual Result:** Returns HTTP `500` containing raw Cloudflare WAF HTML (`Attention Required! | Cloudflare`) in `error`.
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** Playwright security probe (`uat-results-part2.json`).
- **Root Cause:** Confirmed — Search query is forwarded unescaped to PostgREST, triggering upstream Cloudflare WAF, and the raw HTML response body is interpolated into the JSON `error` field.
- **Recommendation:** Strip/escape special SQL/PostgREST characters in search inputs and never forward raw upstream HTML error bodies to clients.
- **Status:** Open

---

### DEF-SA-008 — React Hydration & Render-Phase State Errors (`/accounts/fees`, `/accounts/approvals`, `/audit-logs`)
- **Defect ID:** DEF-SA-008
- **Module:** Accounting & Audit UI
- **Page / Endpoint:** `/accounts/fees`, `/accounts/approvals`, `/audit-logs`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Navigate to `/accounts/fees`, `/accounts/approvals`, and `/audit-logs`.
- **Expected Result:** Zero React hydration mismatches or render-phase `setState` errors.
- **Actual Result:**
  - `/accounts/fees`: `Hydration failed because the server rendered text didn't match the client.`
  - `/accounts/approvals`: `Cannot update a component (Router) while rendering a different component (StudentPaymentDueDatesPage).`
  - `/audit-logs`: `A tree hydrated but some attributes of the server rendered HTML didn't match the client properties.`
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** Playwright console/page error logs (`uat-results.json`, `uat-results-part3.json`).
- **Root Cause:** Confirmed — SSR/client state divergence and `router.replace`/`push` called during render.
- **Recommendation:** Move navigation calls into `useEffect` and guard locale/date rendering until mounted.
- **Status:** Open

---

### DEF-SA-009 — `/accounts/installments` Redirect Target Mismatch & Slow/Missing Redirect
- **Defect ID:** DEF-SA-009
- **Module:** Accounting
- **Page / Endpoint:** `/accounts/installments`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Verify legacy `/accounts/installments` redirects to `/accounts/fees` per `docs/payment-approval-workflow.md`.
- **Expected Result:** Immediate redirect to `/accounts/fees`.
- **Actual Result:** `app/(dashboard)/accounts/installments/page.tsx` calls `redirect('/accounts/dues')` instead of `/accounts/fees`, and in Playwright remained at `/accounts/installments` with HTTP 200.
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** `app/(dashboard)/accounts/installments/page.tsx:4`, `docs/payment-approval-workflow.md:27`, Playwright `uat-results.json`.
- **Recommendation:** Align `redirect('/accounts/fees')` (or update documentation if `/accounts/dues` is intended) and ensure server redirect executes cleanly.
- **Status:** Open

---

### DEF-SA-010 — Data Quality: 5 Admissions Missing `institute_name` & 1 Fee Account Net Payable Variance
- **Defect ID:** DEF-SA-010
- **Module:** Admissions / Database
- **Page / Endpoint:** `public.admissions`, `public.student_fee_accounts`
- **Environment:** Production Supabase
- **Role:** Super Admin
- **Test Scenario:** Database integrity and financial reconciliation audit.
- **Expected Result:** Every admission has a valid `institute_name`; `original_fee - discount = net_payable` unless explicit additional charges exist.
- **Actual Result:** 5 rows in `public.admissions` have `institute_name IS NULL`; 1 row in `public.student_fee_accounts` has `original_fee - discount <> net_payable` (+₹5,000).
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** SQL queries on `public.admissions` and `public.student_fee_accounts`.
- **Recommendation:** Backfill `institute_name` for the 5 legacy rows (after business confirmation) and audit the +₹5,000 account.
- **Status:** Open

---

### DEF-SA-011 — `/portal` Timeout / Non-Redirect for Super Admin
- **Defect ID:** DEF-SA-011
- **Module:** Role-Based Redirection / Student Portal
- **Page / Endpoint:** `/portal`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Super Admin navigates to `/portal` (student-only route).
- **Expected Result:** Clean 307 redirect to `/dashboard` per `ROLE_PERMISSION_MATRIX.md`.
- **Actual Result:** `navStatus: null`, `loadTimeMs: 69,128 ms`, stayed on `/portal` in Playwright.
- **Severity:** Medium
- **Priority:** P2
- **Evidence:** Playwright `uat-results-part3.json`.
- **Recommendation:** Enforce fast server/proxy redirect from `/portal` to `/dashboard` for non-student roles.
- **Status:** Open

---

### DEF-SA-012 — Duplicate API Calls on Initial Page Mount
- **Defect ID:** DEF-SA-012
- **Module:** CRM Follow-ups, Ticketing, Settings
- **Page / Endpoint:** `/crm/followups`, `/ticketing`, `/settings`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Monitor network requests on initial page mount.
- **Expected Result:** Each reference endpoint called at most once per mount.
- **Actual Result:**
  - `/crm/followups`: `GET /api/counsellors?tenant=default` called **3x**
  - `/ticketing`: `GET /api/staff?roles=placement_coordinator,admin,super_admin,counsellor` called **2x**
  - `/settings`: `GET /api/users` called **2x**
- **Severity:** Low
- **Priority:** P3
- **Evidence:** Playwright network response counters (`uat-results.json`, `uat-results-part2.json`).
- **Recommendation:** Deduplicate parallel mount effects or lift shared state.
- **Status:** Open

---

### DEF-SA-013 — `DELETE /api/admin/delete` Returns HTTP 500 Without Request Body
- **Defect ID:** DEF-SA-013
- **Module:** Admin / API Error Handling
- **Page / Endpoint:** `DELETE /api/admin/delete`
- **Environment:** Local
- **Role:** Super Admin
- **Test Scenario:** Send `DELETE /api/admin/delete` without JSON body.
- **Expected Result:** HTTP `400` or `405`.
- **Actual Result:** Returns HTTP `500`.
- **Severity:** Low
- **Priority:** P3
- **Evidence:** Playwright security probe (`uat-results.json`).
- **Recommendation:** Return `405 Method Not Allowed` or `400 Bad Request` on invalid/empty body.
- **Status:** Open

---

### DEF-SA-014 — Supabase Auth Leaked Password Protection Disabled
- **Defect ID:** DEF-SA-014
- **Module:** Authentication / Supabase Config
- **Page / Endpoint:** Supabase Auth
- **Environment:** Production Supabase (`tgohtdzwehhjfahtgovq`)
- **Role:** All Roles
- **Test Scenario:** Supabase Security Advisor check.
- **Expected Result:** Leaked password protection enabled.
- **Actual Result:** `auth_leaked_password_protection` is disabled.
- **Severity:** Low
- **Priority:** P3
- **Evidence:** Supabase Security Advisor.
- **Recommendation:** Enable HaveIBeenPwned leaked password protection in Supabase Auth dashboard.
- **Status:** Open
