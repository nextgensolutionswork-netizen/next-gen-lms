# Test Execution & Runtime Verification Report

**Audit Date:** 2026-12-04 IST  
**Policy:** Only directly observed runs executed cleanly on the current codebase / isolated staging environments are reported as passed. Untested scripts and environment gaps are stated explicitly.

---

## 1. Automated Verification Commands Observed

| Check | Command | Outcome | Scope, Counts & Observed Metrics |
| :--- | :--- | :---: | :--- |
| **TypeScript Validation** | `npm run typecheck` (`tsc --noEmit --incremental false`) | **Passed (`0`)** | Zero TypeScript errors across full repository |
| **ESLint Inspection** | `npm run lint` (`eslint .`) | **Passed (`0`)** | `LINT_EXIT=0`, 0 errors / 0 warnings |
| **Full Vitest Suite** | `npm test` (`vitest run`) | **Passed (`0`)** | **`166 passed (166)` test files, `2,414 passed (2,414)` tests**, Duration `245.05s`, 0 failed, 0 skipped |
| **Production Build** | `npm run build` (`next build --webpack`) | **Passed (`0`)** | Compiled in `24.7s`, TypeScript finished in `30.4s`, `52/52` static pages generated cleanly |
| **Git Whitespace / Conflict Check** | `git diff --check` | **Passed (`0`)** | `DIFF_CHECK_EXIT=0`, zero conflict markers/whitespace errors across 18 modified/untracked files |
| **Dependency Security Audit** | `npm audit --json` | **Completed (7 vulns)** | `604` total deps (`89` prod, `478` dev, `121` optional): **`7` advisories (`3` critical, `1` high, `3` moderate)** — concentrated in dev dependencies (`vitest 2.1.8`, `vite`, `tinypool`, `esbuild`, `@vitest/mocker`, `vite-node`, `cross-spawn`); **`0` production runtime dependency advisories** reported |

---

## 2. Real PostgreSQL Isolation, Concurrency & Cutover Suites

### A. In-Process Real PostgreSQL 16 WASM (`@electric-sql/pglite` 0.6.0)
- Executed via `npx vitest run tests/sap-postgres-integration.test.ts`: **`6 passed (6)`** (`12.04s`):
  - Parity migration on 32 pending allocations / 16 pending payments / `revision = 26` preserving all pending records.
  - Complimentary ECC (3m) and S/4HANA (1m) activation, sibling blocking (`23505`), cross-institute & NULL-institute blocking (`42501`).
  - Pending/rejected/voided rejection (`23514`), unapproved multi-month rejection, retry blocking (`23505`), stale snapshot blocking (`40001`).
  - `anon`, `authenticated`, `service_role` ACLs and `sap_password` column denial.
  - Full transaction rollback on `audit_logs` write failure across `confirm_sap_provisioning_tx`, `renew_sap_allocation_tx`, and `reset_sap_password_tx`.
  - Read-only preflight and postflight verification queries.

### B. Isolated PostgreSQL 16.16 TCP Cluster (`127.0.0.1:55432`) — Multi-Connection Suite
- Executed via `staging-postgres-gate.mjs` (`pg` independent TCP `Client`s + `pg_dump` + `pg_restore` + `psql`):
  - **Backup/Restore Drill:** `63,388`-byte custom archive restored cleanly to `lms_staging_restore` (`32` allocs, `16` payments, `rev 26`).
  - **Concurrent Complimentary Provisioning (4 TCP conns):** `1` winner, `3` rejected (`23505`).
  - **Duplicate Paid Payment Consumption (4 TCP conns):** `1` winner (`valid_to: 2027-06-04`), `3` rejected (`23505`).
  - **10-Round Interleaved Concurrency Race Storm (`renew_sap_allocation_tx` vs `commit_fee_workflow`):** `6` rounds `renew` acquired lock first (`commit` got `40001`), `4` rounds `commit` succeeded first then queued `renew` succeeded cleanly; **`0` deadlocks (`40P01`)**.
  - **Old-App Bypass Prevention:** Legacy 4-arg UUID overload dropped (`42883`), pending payment rejected (`23514`), `DELETE` blocked (`23503`), `UPDATE` clear/revert blocked (`40001`), snapshot revert blocked (`40001`).
  - **Role Matrix (`SET LOCAL ROLE`):** Confirmed `anon`, `trainer`, `support`, `accountant`, `student`, `super_admin`, `service_role`, NULL-institute, and cross-institute checks.
  - **Rollback Preservation:** Revoking RPC `EXECUTE` + legacy test preserved `12` `sap_payment_consumptions` and `24` `audit_logs`.

### C. Isolated PostgreSQL 17.12 TCP Cluster (`127.0.0.1:55433`, Production Engine Parity `17.11`)
- Executed via `pg17-cutover-gate.mjs` invoking actual `production-cutover.ps1`:
  - Refused execution without `-MaintenanceConfirmed` and refused unexpected host.
  - Verified SHA-256 (`D14202F4814576E5E23311AF55F36D0957B25A204F21D2181487E0C7BF52B886`) and PG 17.12 binary versions.
  - Aborted cleanly without partial objects when `schema_migrations` had pre-existing conflict (`20261203` / `sap_transactional_rpcs`).
  - Rolled back entire migration transaction when `schema_migrations` `BEFORE INSERT` trigger failed (`sap_payment_consumptions = NULL`).
  - Clean run registered `20261203190000 | 20261203_sap_transactional_rpcs` atomically alongside all DDL/RPCs, passed backup restore drill into `lms17_restore`, passed 4-connection concurrency race (`1` winner, `3` `23505`), and verified safe rollback (`40001` snapshot protection intact while normal `COURSE_FEE` commits succeeded, `1` consumption + `2` audit logs preserved).

---

## 3. Playwright Browser UI / UX Audit (`127.0.0.1:3101`)

- **Executed:** Custom automated Playwright sweep (`ui-audit-playwright.mjs`) across **34 top-level pages × 4 viewports** (`desktop 1920×1080`, `laptop 1366×768`, `tablet 768×1024`, `mobile 390×844` = **`136` total checks**) against a local `next start` build server.
- **Responsive Overflow:** **`0` horizontal overflow defects** detected across all 136 viewport checks (`overflowPx: 0` on every rendered route).
- **Slowest Initial Page Loads Observed:** `/users` mobile (`2,129 ms`), `/todos` desktop (`1,781 ms`, redirected), `/crm/leads` desktop (`1,588 ms`), `/settings/audit` mobile (`1,458 ms`).
- **Confirmed Runtime / UI Defects Captured:**
  - Unhandled React `pageerror` on `/placement/enrollments` (desktop/tablet/mobile) and `/support` (desktop/tablet): `permission denied for function get_current_user_role`.
  - HTTP `500` on `GET /api/academics/courses` during `/crm/leads`, `/admissions`, `/academics/courses`, `/academics/batches` (because local `.env.local` had live Supabase URL without `SUPABASE_SERVICE_ROLE_KEY`).
  - `404` resource load on `/login` (`favicon.ico` absent from `public/`), plus stale text `"9 Dedicated Role Workspaces & Portals"` (`desktop-_login.png`).
  - Expired/rejected session state on `/admissions` rendered `"Rajesh Sharma (Director) / Super Admin"` header/sidebar around `"Session Expired"` content (`desktop-_admissions.png`).
  - `/users` mobile had `textLen: 16` at capture time (`700ms` post-`domcontentloaded` skeleton).

---

## 4. Untested Scenarios & Missing Regression Coverage

1. **Legacy `tests/e2e/*.mjs` Suite (`17` scripts/helpers under `tests/e2e/`):** Not executed against a live seeded database (`01-auth-roles-e2e.mjs`, `02-modules-and-forms-e2e.mjs`, `03-business-workflow-e2e.mjs`, `04-multi-tier-concurrency.mjs`, `05-responsive-ui-e2e.mjs`, `staging-100-user-performance-test.mjs`). Note that running UI flows with fully authenticated Supabase test users on staging was blocked by staging schema drift (`mzkrvvnmmjcjygwllabn` missing `20261203*` columns).
2. **Dynamic `[id]` Detail Screens & Interactive Form Submission Modals:** `/accounts/invoices/[id]`, `/accounts/receipts/[id]`, `/accounts/statements/[id]`, `/students/[id]`, `/certificate/verify/[id]` were audited by code review, not interactively mutated in Playwright.
3. **Live External Webhook/Email Delivery:** Real Razorpay, Zoom, Google Calendar, TeleCRM, and verified Resend SMTP/API round-trips were not triggered live (restricted by non-mutation/no-real-email audit policy).
4. **Missing Automated Test Coverage Identified:**
   - Security regression tests for `/api/storage/signed-url`, `/api/attendance/sync-meeting`, `/api/conference/create-meeting`, `/api/payments/create-order`, `/api/academics/courses` (`Draft` exposure), `/api/bulk-import/preview`, `/api/upload` bucket RBAC, and `crm_private.handle_new_auth_user()` privilege escalation.
   - Multi-institute (`inst-myerp-hub` vs `inst-nextgen` vs `inst-tecopad`) isolation tests for non-SAP endpoints (CRM, Admissions, Finance, Students, Dashboard, Placement, Users).
   - PostgREST filter injection tests for `/api/admissions/[id]` and `/api/students/[id]`.
   - RLS integration tests for `public.lead_followups`, `public.system_settings`, `public.audit_logs`, and `public.sap_server_systems`.
