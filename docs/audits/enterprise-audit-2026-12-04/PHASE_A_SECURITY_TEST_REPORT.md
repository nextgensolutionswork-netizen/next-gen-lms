# Phase A Security Test Report

**Date:** 2026-12-04  
**Branch:** `fix/enterprise-audit-phase-a`  
**Scope:** Application Security Tests, PostgreSQL 17.12 RLS & Trigger Verification, PGlite Database Parity Tests, and Live Playwright Browser Sweep

---

## 1. Live Browser & HTTP Security Sweep (Playwright + Headless Chromium)

**Target:** Ephemeral local Next.js server (`http://127.0.0.1:3199`) in both live-env configuration (`next start`) and offline multi-role RBAC configuration (`next dev --webpack` with `mock-sap-lms` + explicit `AUTH_COOKIE_SECRET`).  
**Outcome:** **33 / 33 Playwright Negative-Auth & 10-Role Checks PASSED (Exit Code 0, zero unhandled `pageerror`s)**.

### Verified Negative Authentication & Fail-Closed Cookie Checks
- `[PASS]` SSR Root `/` rejects forged unsigned `next_gen_auth_user` cookie -> redirects to `/login` (`200`).
- `[PASS]` Middleware `/dashboard` rejects unsigned cookie -> redirects to `/login?redirectTo=%2Fdashboard` (`200`).
- `[PASS]` Under compiled live-Supabase env (`next start`), forged or orphan signed `next_gen_auth_user` cookies without a valid live Supabase session cannot bypass middleware (`AuthSessionMissingError` fails closed to `/login`).
- `[PASS]` Unauthenticated `GET /api/storage/signed-url?bucket=receipts&path=x.pdf` -> `401` (`AUD-002`).
- `[PASS]` Unauthenticated `POST /api/attendance/sync-meeting` -> `401` (`AUD-006`).
- `[PASS]` Unauthenticated `POST /api/conference/create-meeting` -> `401` (`AUD-006`).
- `[PASS]` Unauthenticated `POST /api/bulk-import/preview` -> `401` (`AUD-021`).
- `[PASS]` Unauthenticated `GET /api/bulk-import/template?entity=students` -> `401` (`AUD-021`).
- `[PASS]` Unauthenticated `POST /api/payments/create-order` -> `401` (`AUD-007`).
- `[PASS]` Unauthenticated `GET /api/users` -> `401` (`AUD-015`).
- `[PASS]` Unauthenticated `GET /api/settings` -> `401` (`AUD-004`/`AUD-009`).

### Verified 10-Role Routing, Field Masking & Financial Stripping Matrix
- `super_admin`: `/users -> /users` (`pageErrors=0`); `/api/settings` includes bank & GST details.
- `admin`: `/users -> /users` (`pageErrors=0`); `/api/settings` includes bank & GST details.
- `counsellor_lead`: `/crm/leads -> /crm/leads` (`pageErrors=0`); `/api/settings` masks `gst_number` and `authorized_bank_accounts`.
- `counsellor`: `/users -> /crm/leads` (`pageErrors=0`); `/api/settings` masks bank & GST details.
- `accountant`: `/accounts/approvals -> /accounts/approvals` (`pageErrors=0`); `/api/settings` includes bank & GST details.
- `trainer`: `/accounts/approvals -> /academics/courses` (`pageErrors=0`); `/api/settings` masks bank & GST; `GET /api/students` returns `200` with `payments=[]` & `feeAccounts=[]` (`AUD-005`).
- `support`: `/academics/sap-servers -> /academics/sap-servers` (`pageErrors=0`); `/api/settings` masks bank & GST; `GET /api/students` omits finance arrays (`AUD-005`).
- `onboarding_team`: `/onboarding -> /onboarding` (`pageErrors=0`); `/api/settings` masks bank & GST.
- `placement_coordinator`: `/placement -> /placement` (`pageErrors=0`); `/api/settings` masks bank & GST; `GET /api/students` omits finance arrays (`AUD-005`).
- `student`: `/dashboard -> /portal` (`pageErrors=0`); `/api/settings` masks bank & GST.

---

## 2. Isolated PostgreSQL 17.12 & PGlite Database Security Verification

**Target:** Isolated local PostgreSQL **17.12** (`127.0.0.1:55433`, database `phase_a_pg17`) + in-process PGlite (`tests/phase-a-db-security.test.ts`).  
**Outcome:** `ALL VERIFY PG17 CHECKS PASSED` and `tests/phase-a-db-security.test.ts` **4 / 4 PASSED**.

| Security Control Checked | Finding | Verification Method & Observed Result |
|---|---|---|
| Signup metadata injection (`raw_user_meta_data` `role='super_admin'`, `tenant_id`, `institute_id`, `is_active`) | `AUD-001` | Trigger `crm_private.handle_new_auth_user()` ignores caller metadata and inserts `role='student'`. |
| Profile privilege column escalation by `authenticated` | `AUD-001` | `protect_authority()` & `protect_profile_authority()` triggers block `authenticated` UPDATEs attempting to alter `role`, `tenant_id`, `institute_id`, `allowed_institutes`, `tenant_wide_access`, or `is_active`. |
| `public.lead_followups` cross-user / student read & write | `AUD-003` | `followups_select` & `followups_update` return `0` rows and enforce `crm_private.can_access(l.tenant_id, l.created_by)` on linked `public.leads`. |
| Unauthenticated `anon` read of `public.system_settings` | `AUD-004` | `SET LOCAL ROLE anon; SELECT * FROM public.system_settings` fails closed with PostgreSQL `42501 permission denied`. |
| `public.sap_server_systems` host/SID topology exposure to students | `AUD-026` | Restricted via RLS to authorized `super_admin`, `admin`, `support`, `trainer` roles only. |
| `public.audit_logs` & `placement_*` RLS hardening + DML revoke | `AUD-011`, `AUD-032` | Non-admin `audit_logs` INSERT restricted to verified actor rows; `placement_*` replaces spoofable `jwt()->>'role'`; `TRUNCATE/TRIGGER/DELETE` revoked from `authenticated`/`anon`. |

---

## 3. Unit & Integration Security Suites (`vitest run`)

Executed across **168 test files / 2,427 tests** (`0` failures), including Phase A suites:
- `tests/phase-a-security-hardening.test.ts`: Validates `AUD-002` exact `/api/storage/signed` middleware matching + secret fail-closed, `AUD-005` `students` finance stripping, `AUD-006` attendance/conference handler auth + CSRF, `AUD-007` payment order ownership & due caps, `AUD-009` cross-institute rejection, `AUD-013` revoked user / malformed cookie handling, `AUD-014` webhook secret fail-closed & no query secret, `AUD-015` cross-tenant `/api/users` & reset-password guards, `AUD-016` onboarding empty-scope fail-closed, `AUD-019` upload bucket RBAC + MIME+ext parity, `AUD-020` PostgREST filter sanitization & UUID checks, `AUD-021` bulk-import/courses/quizzes RBAC, `AUD-022` cold-worker hydration & exact invoice lookup, `AUD-026` SAP password column exclusion + SQL tenant scope, `AUD-027` dashboard expense omission for non-finance roles.
- `tests/storage-security-verification.test.ts` & `tests/payment-confirmation-email.test.ts`: Validates strict extension+MIME parity and `.limit(1)` multi-enrollment fee queries + `collected_amount`/`outstanding_balance` mapping + blocking simulated `'sent'` status in production (`AUD-025`).
- `tests/phase-a-db-security.test.ts` (`4/4`) & `tests/sap-postgres-integration.test.ts` (`6/6`): PostgreSQL DDL/RLS & SAP transactional integrity.

---

## 4. Production Live Database Read-Only Anomaly Check

Read-only queries executed against live Production (`tgohtdzwehhjfahtgovq`) confirmed:
- `9` staff profiles (`1` `super_admin`, `1` `admin`, `5` `counsellor`/`counsellor_lead`, `1` `onboarding_team`, `1` `accountant`), zero unauthorized `super_admin`/`admin` accounts, `app_meta_role: null`, uniform `inst-myerp-hub` institute assignment across non-super-admin accounts.
- Zero unauthorized data edits or schema changes occurred during Phase A verification.
