# 33 — Final Production Release Readiness & Controlled Release Plan

**Date:** 2026-12-11  
**Development Branch:** `fix/onboarding-student-search-auth-20261209`  
**Release Candidate Branch:** `release/enterprise-onboarding-20261211`  
**Backup Branch:** `backup/enterprise-onboarding-audit-20261211`  
**Production Decision:** **NO-GO (HELD PENDING LIVE STAGING/PRODUCTION DB, BACKUP, AUTHENTICATED UAT & APPROVAL GATES)**

---

## 1. Release Branch, Checkpoint & Remote Reconciliation (Tasks 1–3)
- **Previous Release Checkpoint**: `146bcdb` on `release/enterprise-onboarding-20261211` (from base `0a3d3fa`).
- **Backup Branches Preserved**:
  - `backup/enterprise-onboarding-audit-20261211`
  - `backup/pre-origin-main-integration-20261211` (created from `146bcdb` prior to merging `origin/main`)
  - All 12 existing Git stashes (`stash@{0}`–`stash@{11}`) preserved untouched.
- **Remote Commit Inventory Integrated (`0a3d3fa..origin/main` -> `c124a78`)**:
  - `2c83a04` `feat: add accounts approvals page, student detail view, and new admission modal`
  - `8f6b3ec` `feat: add server-side fee approvals and payment verification workflow page`
  - `4691ed2` `refactor: implement server-side filtered fee approvals and payment verification desk`
  - `98591f7` `Refactor next due date validation logic`
  - `ad1722d` `feat: add admission API route and supporting workflow and transaction services`
  - `6c1a304` `feat: add new admission modal component and institute store data`
  - `d8b7772` `feat: add fee approvals and student details dashboard pages`
  - `c124a78` `feat: create new admission modal and CRM service integration`
- **Conflict Resolution & Post-Merge Fixes**:
  - `app/(dashboard)/students/[id]/page.tsx`: Merged manually, preserving `origin/main`'s `setPayNextDueDate('')` while keeping `authoritativeFinancialsMemo` declared before the `Promise.resolve().then(...)` auto-open `useEffect` (0 ESLint warnings).
  - `data/institute_store.json`: Restored from `HEAD` (`146bcdb`) because `origin/main` commit `6c1a304` replaced it with a 338,961-line runtime snapshot lacking baseline fixtures (`stu-01`, `adm-01`, etc.).
  - `lib/services/payment-workflow-transaction.ts`: Guarded `origin/main`'s `.or('tenant_id.eq.default,tenant_id.is.null')` call with `typeof profilesQuery?.or === 'function'` and explicit TypeScript types so mock Supabase clients work without breaking `p0-payment-approval-conflict.test.ts` or `production-data-integrity.test.ts`.
  - `app/(dashboard)/accounts/approvals/page.tsx` & `components/admissions/new-admission-modal.tsx`: Preserved `origin/main` updates with clean React hook ordering (`Promise.resolve().then(...)` and state initialization order) for 0 ESLint warnings.
- **Excluded Artifacts**: `regression-20261209.log`, `.env*`, and local runtime snapshots are excluded from commits.

## 2. Complete Database Migration Inventory & Recovery (Tasks 4–5, 8)
Verified exact migration files present in `supabase/migrations/`:
1. `20261207_expenses_enterprise_remediation.sql` — **Present** (4,493 bytes); live production status unverified (`BLOCKED`: no live Supabase CLI/MCP access in this session).
2. `20261208_payment_rejection_resubmission.sql` — **Recovered** from commit `339fa56` (`feat/payment-rejection-resubmission`); adds `payment_workflow_events` table and atomic payment workflow support matching `lib/services/audit-query-service.ts`. Live production status unverified (`BLOCKED`).
3. `20261208180000_sap_server_master_revised_config.sql` — **Present** (5,036 bytes); **Pending** (replaces SAP system catalog with 12 approved systems without deleting legacy allocations).
4. `20261208190000_crm_lead_joining_date_and_batch_timings.sql` — **Intentionally Omitted (Superseded)**: Omitted after requirement correction from `joining_date` to `dob`. Verified DOB, address, experience, and batch timings (`Personal Training — Default`, `9 AM`–`4 PM` including `2 PM`) remain intact via `20261208170000_add_leads_dob_address_education.sql` and `lib/utils/batch-slots.ts`.
5. `20261208200000_user_multi_course_scope_mapping.sql` — **Present** (2,438 bytes); **Pending** (adds `user_course_scopes`, backfills from `profiles.assigned_course_ids`, enables RLS).
6. `20261211000000_enterprise_onboarding_activities_and_notifications.sql` — **Present** (8,900+ bytes); **Pending** (extends `onboarding_cases`, creates `onboarding_activities`, `onboarding_activity_history`, `onboarding_notifications`, `onboarding_scheduler_locks`, `onboarding_scheduler_runs`, RLS policies, and `NOTIFY pgrst, 'reload schema'`).

**Dependency-Ordered Execution Plan (Staging -> Production)**:
1. `20261207_expenses_enterprise_remediation.sql` (if not already applied in target DB)
2. `20261208_payment_rejection_resubmission.sql` (if not already applied in target DB)
3. `20261208180000_sap_server_master_revised_config.sql`
4. `20261208200000_user_multi_course_scope_mapping.sql`
5. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`

## 3. Backup, Recovery & Baseline Reconciliation Status (Tasks 3–6)
- **Database Backup & Recovery Gate (Task 3)**: **BLOCKED (Manual Verification Required)** — Live Supabase Dashboard / CLI PITR & `pg_dump` access was unavailable in this session. Before applying any migration to Staging or Production:
  1. Confirm Supabase PITR / automated daily backup snapshot timestamp.
  2. Export full `pg_dump --format=custom` (schema, data, functions, triggers, RLS, constraints, indexes, sequences, `supabase_migrations`) and verify restoration on an isolated disposable PostgreSQL instance.
- **Fresh Production Baseline Reconciliation (Task 4)**: **BLOCKED** — Live production DB read-only query access was unavailable in this session; must be captured directly against production prior to migration.
- **Staging Environment Validation & Authenticated Browser UAT (Tasks 5–6)**: **BLOCKED** — No live Staging Supabase / Vercel session or authenticated browser automation run in this CLI session. All UI pages compiled cleanly (`npm run build`), and RBAC/API logic is verified via automated Vitest suites.

## 4. Scheduler Production Safety & Server Renewal Integrity (Tasks 6–7)
- **Durable Cross-Instance Scheduler Lock (`POST /api/onboarding/reminders/cron`)**:
  - `public.onboarding_scheduler_locks` (PK `lock_name`, `expires_at` 15-minute stale-lock recovery) and `public.onboarding_scheduler_runs` track durable locks and execution history across serverless instances when `isLiveSupabaseEnabled()` is true.
  - `runScheduledOnboardingReminders()` in `lib/services/onboarding-enterprise-service.ts` now performs lease renewal and an atomic fencing check (`locked_by === runId`) before dispatching reminders, plus owner-specific lock release (`eq('locked_by', runId)`) so an expired run cannot release a newer owner's lock.
  - Enforces `CRON_SECRET` Bearer or `super_admin`/`admin` auth (`401` on unauthorized), `Asia/Kolkata` timezone, and retries failed notifications up to `retry_count < 3`.
  - Production cron scheduling remains **inactive** (not added to `vercel.json`) pending explicit approval.
- **Server Renewal Transaction Integrity**:
  - Verified `tests/sap-pending-activation-workflow.test.ts`, `tests/server-and-rejoining-fee-payments.test.ts`, and `tests/sap-onboarding-team-access.test.ts`: complimentary ECC (3m) / S/4HANA (1m) and paid renewals require verified payment (`applied_payment_ids`), preserve historical validity, block duplicate/concurrent activations (`409`), prevent natural expiry from reopening completed onboarding cases, and never expose SAP passwords.

## 5. Complete Post-Merge Local Verification Results (Task 9)
- `npx tsc --noEmit`: **Passed** (`0` errors).
- `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings; targeted re-check on `lib/services/payment-workflow-transaction.ts` also passed with `0` errors/warnings).
- `git diff --check`: **Passed** (`0` issues).
- **Full Vitest Regression** (`npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2`): **186/186 test files passed, 2,507/2,507 tests passed, 0 failed, 0 skipped** (Duration: `487.39s`).
- `npm run build` (`next build --webpack`): **Passed** (`53/53` static pages generated, TypeScript check passed).
- **Isolated PostgreSQL Migration Rehearsal (`PGlite`)**: Verified `006_onboarding_team_and_cases.sql` + idempotent re-runs of `20261211000000_enterprise_onboarding_activities_and_notifications.sql`, `onboarding_activities` unique constraint, and `onboarding_scheduler_locks` TTL expiry takeover + owner-specific release in `tests/enterprise-onboarding-audit-comprehensive.test.ts`.

## 6. Phase B — Live Supabase/Vercel Inspection, Staging Migration & UAT Evidence
### 6.1 Environment & Backup Capabilities (Tasks 1–2)
- **Supabase Organization**: `noqjcbejucqwtjaikmya` (`plan: "free"`, `tier: "tier_free"`). Because the organization is on the **Free tier**, **automated daily backups and PITR are unavailable**.
- **Production Project**: `tgohtdzwehhjfahtgovq` (`next-gen lms`, `ap-southeast-2`, Postgres `17.11.0.002`, `ACTIVE_HEALTHY`).
- **Staging Project**: `mzkrvvnmmjcjygwllabn` (`next-gen-lms-staging`, `ap-south-1`, Postgres `17.12.0.000`, `ACTIVE_HEALTHY`).
- **Vercel Project**: `prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn` (`next-gen-lms`, team `team_qzWSkA7CUQ6yZ3U7JRiRWk9P`); latest production deployment `dpl_J13sZK1ifroLAet886QA63Eu3RVX` (`2c83a04`). `preview` env has `PROD_SUPABASE_HOST_BLOCKLIST`, `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `AUTH_COOKIE_SECRET`; `SUPABASE_SERVICE_ROLE_KEY` (preview) and `CRON_SECRET` are not yet configured.
- **Production Backup & Isolated Restore Gate (Task 2)**: **BLOCKED** — `pg_dump`, `pg_restore`, `psql`, and `supabase` CLI are not installed locally and `DATABASE_URL` is absent. Requires manual `pg_dump --format=custom` with SHA-256 checksum and isolated restore rehearsal (or Supabase Pro upgrade for PITR) before any production migration.

### 6.2 Live Production Migration Inventory (`tgohtdzwehhjfahtgovq`, Task 3)
Read-only inspection of `supabase_migrations` and `information_schema` / `pg_proc`:
- `20261208163000_sap_server_pricing_master`: **Already applied** (`schema_migrations` version `20261208110856`).
- `20261208170000_add_leads_dob_address_education`: **Already applied** (`schema_migrations` version `20261208112235`; `leads.dob` present, `leads.joining_date` absent).
- `20261207_expenses_enterprise_remediation.sql`: **Pending** (`expenses.approved_by` and `expense_categories` absent in production).
- `20261208_payment_rejection_resubmission.sql`: **Pending** (`payment_workflow_events`, `payments.resubmitted_at`, `transition_payment_workflow_atomic` absent in production).
- `20261208180000_sap_server_master_revised_config.sql`: **Pending** (`sap_server_systems` has 2 legacy rows without `server_type`).
- `20261208200000_user_multi_course_scope_mapping.sql`: **Pending** (`user_course_scopes` absent in production).
- `20261211000000_enterprise_onboarding_activities_and_notifications.sql`: **Pending** (`onboarding_activities`, `onboarding_scheduler_locks`, `onboarding_cases.completion_percentage` absent in production).
- `20261208190000_crm_lead_joining_date_and_batch_timings.sql`: **Superseded / Omitted** (`leads.joining_date` confirmed unnecessary).

### 6.3 Fresh Production Baseline Reconciliation (`tgohtdzwehhjfahtgovq`, Task 4, Read-Only)
- **Counts**: Leads `144`, Admissions `145`, Students `145`, Users (`profiles`) `13` (`counsellor: 7`, `super_admin: 1`, `admin: 1`, `accountant: 1`, `onboarding_team: 1`, `support: 1`, `student: 1`, `consultants: 0`), Courses `6`, Batches `2`, Payments `197` (`Approved: 136`, `Pending Approval: 56`, `Rejected: 5`), Receipts `136`, Fee Accounts (`student_fee_accounts`) `145`, Expenses `0`, SAP Systems `2`, SAP Allocations `290`, Onboarding Cases `145`, Audit Logs `863`.
- **Financial Totals**: Approved Payments `₹1,494,000`, Pending Approval `₹672,500`, Rejected `₹35,000`, Receipts `₹1,480,000`, Student Paid `₹1,480,000`, Student Outstanding `₹2,859,000`, Expenses `₹0`.
- **Pre-Existing Discrepancy Noted (Untouched)**: Approved payment total (`₹1,494,000`) exceeds receipt/student paid total (`₹1,480,000`) by `₹14,000`.

### 6.4 Staging Migration Rehearsal & Compatibility Fixes (`mzkrvvnmmjcjygwllabn`, Tasks 5, 11–12)
All 5 pending migrations were applied in dependency order to **Staging (`mzkrvvnmmjcjygwllabn`)** and caught 3 real schema compatibility issues before production:
1. `20261208200000_user_multi_course_scope_mapping.sql`: `profiles.assigned_course_ids` is `uuid[]` in both Staging and Production; fixed `COALESCE(p.assigned_course_ids::text[], ARRAY[]::text[])`.
2. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`: Production only defines `crm_private.get_current_user_role()` (not `public.get_current_user_role()`); updated all RLS policies to `crm_private.get_current_user_role()`.
3. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`: Added `ADD COLUMN IF NOT EXISTS assigned_staff_id`, `assigned_staff_name`, `batch_id`, `batch_name`, `due_date` to `onboarding_cases` for cross-environment compatibility.
- **Staging Post-Migration Verification**: Existing records preserved (`leads: 7`, `admissions: 6`, `students: 7`, `users: 21`, `onboarding_cases: 4`), `12` active SAP systems (`3` legacy systems deactivated without deletion), `8` expense categories, `all_new_tables_rls_enabled = true`, `3` unique constraints verified, `transition_payment_workflow_atomic` and `approve_expense_atomic` RPCs present, and SQL scheduler lock concurrency test (`SCHEDULER_LOCK_CONCURRENCY_OK`) passed.
- **PGlite Test Re-Verification**: Updated `tests/enterprise-onboarding-audit-comprehensive.test.ts` to provide `crm_private.get_current_user_role()` and re-ran `npx vitest run tests/enterprise-onboarding-audit-comprehensive.test.ts --minWorkers=1 --maxWorkers=1 --reporter=verbose` (`1/1` file, `6/6` tests passed).
- **Staging Migration History Sync**: `mzkrvvnmmjcjygwllabn` `supabase_migrations.schema_migrations` records all 5 applied migrations (`20261211092907`..`20261211093135`), matching final SQL contents.
- **Full Regression on Commit `0094dd5` (Phase B Finalization Task 4)**:
  - `npx tsc --noEmit`: **Passed** (`0` errors).
  - `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings).
  - `npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2`: **186/186 test files passed, 2,507/2,507 tests passed, 0 failed, 0 skipped** (`477.89s`).
  - `npm run build` (`next build --webpack`): **Passed** (`53/53` static pages generated).
  - `git diff --check`: **Passed** (`0` issues).

### 6.5 Historical Student Readiness (`tgohtdzwehhjfahtgovq`, Task 11, Read-Only)
- **Join-Verified Student Coverage**: `145` students, `145` onboarding cases, `145` students with a matching `onboarding_cases.student_id`, `0` students without cases, `0` duplicate `student_id` cases, `0` orphaned cases.
- **Assignment & Activity Readiness**: `5/145` students currently have `batch_id` populated; `0/145` cases have `trainer_id` populated; `0` rows in `onboarding_activities` (table pending creation by `20261211000000_enterprise_onboarding_activities_and_notifications.sql`).
- **SAP Allocation Readiness**: `290` `sap_server_allocations` (`0` orphaned), all `290` currently in `status = 'Pending Allocation'` (`0` Active, `0` Expired).
- **Historical Backfill Plan (Separately Approved Post-Deploy)**: After `20261211000000` is applied, run idempotent `/api/onboarding/backfill` (or SQL backfill) to seed the 7 `onboarding_activities` per case without marking historical activities completed unless authoritative evidence exists.

### 6.6 Authenticated Browser UAT & Scheduler App Verification (Tasks 5–10)
- **Status**: **BLOCKED** — Requires explicit approval to deploy `release/enterprise-onboarding-20261211` to Vercel Preview (`preview` env also needs `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` configured for `mzkrvvnmmjcjygwllabn`), plus synthetic 8-role test accounts.

## 7. Deployment, Rollback & Recovery Plan
1. **Integrated Release Candidate**: `release/enterprise-onboarding-20261211` (`0094dd5` — verified `186/186` files, `2,507/2,507` tests, `53/53` static pages).
2. **Backup & Restore Gate (`BLOCKED` — Requires Explicit User Approval + Docker Daemon / `DATABASE_URL`)**: Start Docker Desktop, execute PostgreSQL 17 `pg_dump --format=custom` against `tgohtdzwehhjfahtgovq` into a secure directory outside the repo, record SHA-256 checksum, and rehearse `pg_restore` into a disposable isolated PostgreSQL 17 container.
3. **Staging Preview UAT (`BLOCKED` — Requires Explicit User Approval)**: Configure `SUPABASE_SERVICE_ROLE_KEY` and `CRON_SECRET` on Vercel `preview` (for `mzkrvvnmmjcjygwllabn`), deploy `release/enterprise-onboarding-20261211` preview, and run 8-role browser UAT + app-level scheduler concurrency tests.
4. **Ordered Production Migrations (Requires Separate Explicit Approval)**:
   1. `20261207_expenses_enterprise_remediation.sql`
   2. `20261208_payment_rejection_resubmission.sql`
   3. `20261208180000_sap_server_master_revised_config.sql`
   4. `20261208200000_user_multi_course_scope_mapping.sql`
   5. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`
5. **Application Deployment & Rollback**: Merge PR to `main` -> deploy via Vercel -> run read-only smoke checks & baseline reconciliation. Rollback via Vercel instant rollback / `git revert` (all 5 migrations are additive and backward-compatible; restore from verified `pg_dump` only if catastrophic DB recovery is required).
6. **Separate Post-Deploy Operations**: Historical onboarding backfill (`/api/onboarding/backfill`) and production cron activation remain separately approved steps.

## 8. Remaining Blockers & Final Recommendation
- **Remaining Blockers**:
  1. **Task 2 (Manual Production Backup & Isolated Restore)**: `BLOCKED` — Requires explicit user approval, Docker Desktop running (`dockerDesktopLinuxEngine` is currently stopped), and authorized session-mode `DATABASE_URL` / DB password for `db.tgohtdzwehhjfahtgovq.supabase.co`.
  2. **Tasks 3 & 5–10 (Staging Preview Deployment & 8-Role Browser UAT)**: `BLOCKED` — Requires `SUPABASE_SERVICE_ROLE_KEY` (preview) & `CRON_SECRET` on Vercel `preview` (pointing to `mzkrvvnmmjcjygwllabn`) and explicit user approval to deploy a staging-only Vercel preview.
  3. **Production Release**: Requires separate explicit stakeholder approval for production migrations, `main` push, and Vercel production deployment.
- **Final Recommendation**: **NO-GO FOR PRODUCTION DEPLOYMENT UNTIL BLOCKERS 1–3 ARE COMPLETED**.

---

## 9. Final Student Onboarding Requirements Verification (Commit `ba04e7f`)
- **Latest Codebase Verification (`ba04e7f`)**:
  - `npx tsc --noEmit`: **PASS** (`0` errors)
  - `npm run lint -- --max-warnings=0`: **PASS** (`0` errors, `0` warnings)
  - `npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2`: **PASS** (`187/187` files, `2,511/2,511` tests, `0` failed, `0` skipped)
  - `npm run build`: **PASS** (`53/53` static pages generated)
  - `git diff --check`: **PASS** (`0` issues)
- **Refreshed Production Baseline (`tgohtdzwehhjfahtgovq`, Read-Only)**:
  - `146` students, `146` onboarding cases, `0` missing cases, `0` duplicate cases, `5` students with `batch_id` (`141` without), `146` cases without `trainer_id`, `292` SAP allocations (`292` `Pending Allocation`, `0` `Active`).

### Requirement-Wise Verification Matrix
| Requirement | Status | Evidence |
|---|---|---|
| 1. Mandatory 7 Onboarding Activities | **PASS** | Single case per enrollment, 7-activity tracking, partial save, mandatory reopen reason (`bb22a13`, `enterprise-onboarding-audit-comprehensive.test.ts`). |
| 2. Batch Assignment (9 AM–4 PM + 2 PM + PT Default) | **PASS** | `lib/utils/batch-slots.ts`, `onboarding-enterprise-service.ts`, `[id]/page.tsx` filtered batch selector. |
| 3. Compact 6-KPI Dashboard & Activity Progress Bars | **PASS** | `9ada7ee` + `fefdc43`: 6 clickable KPIs, 7 horizontal progress bars, Register & Activity Tracker matrix, dynamic filters, CSV/Excel export. |
| 4. SAP Server Management & Renewals | **PASS** | `3c8aeb3`: 12-system master, authoritative pricing, verified-payment renewals (before/after expiry), 7-KPI dashboard, ECC/S4HANA summary, expiry windows, natural expiry protection. |
| 5. Navigation (`Dashboard -> Student Onboarding -> Server Access`) | **PASS** | `7a79178`: Nested expandable sidebar, live pending counts (`summaryOnly=1`), URL query sync, `collapsible-sidebar.test.tsx` (`8/8`). |
| 6. Historical Student Reconciliation | **PASS (Report) / BLOCKED (Backfill)** | `28261b0`: Live production read-only counts (`146` students/cases, `292` pending SAP), full reconciliation register, verification status, proposed correction plan; production backfill remains separately gated. |
| 7. Onboarding Team RBAC & Employee Performance | **PASS** | `ba04e7f`: 9-role matrix verified (`onboarding-rbac-performance.test.ts`), financial/master/user restrictions enforced at API/RBAC/middleware layers, non-double-counting performance report. |
| 8. Final Staging Browser UAT & Screenshots | **BLOCKED** | Staging DB migrations (`5/5`) and SQL lock concurrency passed on `mzkrvvnmmjcjygwllabn`, but live browser UAT & screenshots require `SUPABASE_SERVICE_ROLE_KEY`/`CRON_SECRET` on Vercel `preview` + explicit approval for preview deployment. |
| 9. Release Safety & Backup/Restore Gate | **BLOCKED** | Docker `29.9.2` + `postgres:17` available, but `pg_dump` + SHA-256 + isolated restore require the actual Session Pooler hostname/credentials in `E:\LMS-Database-Backups\2026-12-11\.env.backup`. |

**Final Release Recommendation**: **NO-GO FOR PRODUCTION** until the manual `pg_dump` + isolated restore gate and Staging Browser UAT gate are completed and explicit stakeholder approval is granted.

---

## 10. Release Candidate Freeze & Phase 2/3/8 Audit (`ae51b25`)
- **Phase 1 — Freeze**: `release/enterprise-onboarding-20261211` (`ae51b25`) includes all 7 implementation commits (`9ada7ee`..`ba04e7f`); `origin/main` has `0` newer commits ahead; backup branch `backup/enterprise-onboarding-final-verified-20261211` and all 12 stashes preserved.
## 11. Six-Gap Remediation & Final Release Hardening
- **Backup Branch**: `backup/before-final-six-gap-remediation-20261211` (all 12 stashes preserved).
- **Six-Gap Remediation Matrix**:
  - Gap 1 (Bulk Reassignment History & Mandatory Reason): **PASS** (`lib/services/onboarding-enterprise-service.ts`, `tests/final-six-gap-remediation.test.ts`).
  - Gap 2 (Inactive & Cross-Institute Employee Rejection): **PASS** (`updateEnterpriseActivity` & `bulkAssignHistoricalOnboarding`).
  - Gap 3 (Employee Server Renewal Attribution): **PASS** (`employeePerformance.serverRenewals` + `Unattributed` handling).
  - Gap 4 (Employee Performance Filters): **PASS** (`instituteId`, `employeeId`, `courseId`, `dateFrom`, `dateTo` with `400`/`403` validation).
  - Gap 5 (Spreadsheet Formula Injection Protection): **PASS** (`sanitizeSpreadsheetFormula`, `buildSafeCsv`, `downloadSafeCsv`, `buildXmlSpreadsheet`).
  - Gap 6 (Server-Side Register Pagination & Search): **PASS** (`queryEnterpriseRegisterCases` + `latestEnterpriseReqSeq` stale-response guard).
- **Migration Impact**: No new schema migrations required (`5` pending production migrations remain unchanged).
- **Final Verification**: `npx tsc --noEmit` (`0` errors), `npm run lint -- --max-warnings=0` (`0` warnings), `npx vitest run` (`188/188` files, `2,514/2,514` tests passed), `npm run build` (`53/53` static pages), `git diff --check` (`0`).
- **Remaining Blockers**: Manual `pg_dump` + isolated restore (`tgohtdzwehhjfahtgovq` Session Pooler host/password) and Vercel Preview 9-role Browser UAT (`mzkrvvnmmjcjygwllabn`). **NO-GO FOR PRODUCTION** until cleared.
- **Phase 3 — Vercel Preview Env**: `SUPABASE_SERVICE_ROLE_KEY` (preview) and `CRON_SECRET` are missing on Vercel `preview`.
- **Phase 4–7 — Blocked Gates**:
  - **Phase 4–5 (Staging Preview Deployment & 9-Role Browser UAT)**: **BLOCKED** pending explicit authorization for a Vercel Preview deployment and configuring `SUPABASE_SERVICE_ROLE_KEY` + `CRON_SECRET` on `preview`.
  - **Phase 6–7 (Production `pg_dump` + Isolated Restore)**: **BLOCKED** because `E:\LMS-Database-Backups\2026-12-11\.env.backup` still has `PROD_DB_HOST=postgres.tgohtdzwehhjfahtgovq` instead of the actual Session Pooler hostname.

---

## 12. Final Operational Release Verification (Commit `8d64d45`)

### 12.1 Production Backup & Archive Integrity (Task 1 — PASS)
- **Production Project**: `tgohtdzwehhjfahtgovq` (`ap-southeast-2`, PostgreSQL `17.11.0.002`, `ACTIVE_HEALTHY`)
- **Verified Connection**: `aws-0-ap-southeast-2.pooler.supabase.com:5432` (Note: `E:\LMS-Database-Backups\2026-12-11\.env.backup` still contains `PROD_DB_HOST=postgres.tgohtdzwehhjfahtgovq`, which does not resolve in DNS; Session Pooler host `aws-0-ap-southeast-2.pooler.supabase.com` was verified read-only without modifying `.env.backup` or exposing credentials).
- **Backup Archive**: `E:\LMS-Database-Backups\2026-12-11\prod_tgohtdzwehhjfahtgovq_20261211.dump` (`pg_dump` 17.x custom format `-Fc --no-owner --no-acl`, exit code `0`)
- **Archive Size**: `20,331,064` bytes
- **SHA-256 Checksum**: `84DE568CDC1318D49440CD7E474FC79BAE6F7B47BAE2E3C78F9511CF99932286` (saved to `prod_tgohtdzwehhjfahtgovq_20261211.dump.sha256`)
- **Archive Contents**: `pg_restore --list` exited `0` (`1,146` entries saved to `prod_tgohtdzwehhjfahtgovq_20261211.dump.list.txt`).

### 12.2 Isolated PostgreSQL 17 Restoration & Reconciliation (Task 2 — PASS)
- **Vanilla `postgres:17` Observation**: Restoring into vanilla `postgres:17` produced `337` errors (`PG_RESTORE_EXIT=1`) because `supabase_vault` extension and managed roles (`authenticated`, `anon`, `service_role`) are absent.
- **Supabase-Compatible `public.ecr.aws/supabase/postgres:17.11.0.011` Restoration**: Restored into isolated database `lms_restore_verify_admin` as `supabase_admin` (no published host ports; pre-existing Docker containers/volumes untouched; temporary container removed after verification) with **`PG_RESTORE_EXIT=0` and `ERROR_LINES=0`**.
- **Source (`tgohtdzwehhjfahtgovq`) vs. Restored (`lms_restore_verify_admin`) Reconciliation**:
  - `leads`: `145` / `145`
  - `admissions`: `146` / `146`
  - `students`: `146` / `146`
  - `profiles`: `13` / `13`
  - `student_fee_accounts`: `146` / `146`
  - `payments`: `202` / `202`
  - `receipts`: `136` / `136`
  - `expenses`: `0` / `0`
  - `sap_server_systems`: `2` / `2`
  - `sap_server_allocations`: `292` / `292`
  - `onboarding_cases`: `146` / `146`
  - `audit_logs`: `870` / `870`
  - `onboarding_audit_logs`: `0` / `0`
  - `auth.users`: `13` / `13`
  - `storage.buckets`: `8` / `8`
  - `storage.objects`: `353` / `353`
  - `sum(student_fee_accounts.original_fee)`: `4,753,000` / `4,753,000`
  - `sum(student_fee_accounts.collected_amount)`: `1,480,000` / `1,480,000`
  - `sum(student_fee_accounts.outstanding_balance)`: `2,884,000` / `2,884,000`
  - `sum(payments.amount)`: `2,271,500` / `2,271,500`
  - `sum(receipts.amount)`: `1,480,000` / `1,480,000`
  - `sum(expenses.amount)`: `0` / `0`
  - Functions (`public` + `crm_private`): `25` / `25`
  - RLS policies (`public`): `133` / `133`
  - Triggers (`public`): `18` / `18`
  - Orphan check (`admissions`, `student_fee_accounts`, `onboarding_cases`, `sap_server_allocations`): `0` across all 4 checks.
- **Supabase Recovery Limitations Documented**:
  1. `pg_dump` backs up `storage.buckets` (`8`) and `storage.objects` (`353`) metadata rows, **not** the underlying binary files in S3/Storage buckets (requires separate Storage object sync).
  2. Platform-managed Auth provider secrets, JWT signing keys, Edge Function secrets, and external Vault keys are not included in `pg_dump`.
  3. Clean full-database restoration requires a Supabase-compatible PostgreSQL 17 image (`supabase_vault` + Supabase roles) restored as `supabase_admin`.

### 12.3 Staging Environment & Migration Inventory (Tasks 3 & 6)
- **Vercel Preview Environment (`prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn`)**:
  - Present on `preview`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_APP_ENV`, `PROD_SUPABASE_HOST_BLOCKLIST`, `AUTH_COOKIE_SECRET` (`production,preview`).
  - **Missing on `preview` (Awaiting Explicit Approval)**: `SUPABASE_SERVICE_ROLE_KEY` (staging `mzkrvvnmmjcjygwllabn` only) and `CRON_SECRET`.
- **Final Migration Inventory**:
  - Production (`tgohtdzwehhjfahtgovq`) has `2` recorded migrations (`20261208163000_sap_server_pricing_master`, `20261208170000_add_leads_dob_address_education`).
  - Staging (`mzkrvvnmmjcjygwllabn`) has all `5` pending migrations rehearsed and recorded (`20261207_expenses_enterprise_remediation`, `20261208_payment_rejection_resubmission`, `20261208180000_sap_server_master_revised_config`, `20261208200000_user_multi_course_scope_mapping`, `20261211000000_enterprise_onboarding_activities_and_notifications`).
  - Commit `8d64d45` requires **0 additional migrations**.

### 12.4 Remaining Approval Gates & Recommendation (Tasks 4, 5, 7)
- **Task 3/4 (Vercel Preview Env & Deployment)**: **BLOCKED** — Requires explicit user approval to set `SUPABASE_SERVICE_ROLE_KEY` (staging) and `CRON_SECRET` on Vercel `preview`, and to deploy `release/enterprise-onboarding-20261211` (`8d64d45`) to Preview.
- **Task 5 (9-Role Browser UAT & Six-Gap Browser Verification)**: **BLOCKED** — Depends on Preview deployment (`Task 4`).
- **GO / NO-GO Recommendation**: **NO-GO FOR PRODUCTION** until Preview env configuration, Preview deployment, 9-role + 6-gap Browser UAT, and explicit production migration/deployment approvals are completed.

---

## 13. Staging Preview Deployment, 9-Role Browser UAT & Admissions Register Enhancement (`feat/onboarding-admissions-register-sap-allocation`)

### 13.1 Feature Branch & Staging Deployment
- **Feature Branch**: `feat/onboarding-admissions-register-sap-allocation` (branched from `release/enterprise-onboarding-20261211` `e50e066`; commits `130d271` & `46d6459`)
- **Preview Env Configuration (`prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn`)**: Configured `PROD_SUPABASE_HOST_BLOCKLIST=tgohtdzwehhjfahtgovq`, staging `SUPABASE_SERVICE_ROLE_KEY` (`mzkrvvnmmjcjygwllabn`), and cryptographically generated `CRON_SECRET` on `preview` only.
- **Latest Preview Deployment**: `https://next-gen-kjwlwmanz-nextgensolutionswork-3370.vercel.app` (`dpl_CQ7s39QVhEt7NXkY4yX7f6LRqo8f`, `READY`, staging DB `https://mzkrvvnmmjcjygwllabn.supabase.co`, `isolationVerified: true`).
- **Migrations Required**: **0 additional migrations** (reuses existing `sap_server_systems`, `sap_server_allocations`, `onboarding_cases`, and `onboarding_notifications`).

### 13.2 Admissions Register, SAP Allocation & Data Integrity
- **Admissions Register (`?view=admissions`)**: Added in [enterprise-onboarding-workspace.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/components/onboarding/enterprise-onboarding-workspace.tsx), [sidebar.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/components/layout/sidebar.tsx), [onboarding-enterprise-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/onboarding-enterprise-service.ts) (`queryEnterpriseAdmissionsRegister`), and [route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/onboarding/enterprise/route.ts) with server-side search/pagination (`25`/`50`/`100`) and zero financial/admission-edit controls.
- **Student-Wise SAP Server Allocation & Paid Payment Request**: Auto-populates student & SAP Server Master connection details (`description`, `server_host`, `instance_number`, `sid`, `default_client`), enforces account-creation confirmation (`confirm_provisioning`), and adds `request_server_payment` in [sap-allocations/route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/academics/sap-allocations/route.ts) (`Pending` payment for Accountant verification; never self-approved).
- **Send Server Access Details**: Added `sendSapAccessDetailsNotification()` using existing Resend infrastructure (`onboarding_notifications`, `dedupe_key`, retry/resend, never includes permanent passwords).
- **Root Cause of `Amit Gupta` / `stu-01` / `SAP_AMITG` Demo Record**: Originated in `lib/services/data-store.ts` (`store.sapAllocations`) / `data/institute_store.json` because `paymentTransaction()` did not hydrate `store.sapAllocations` or `store.sapSystems` in live Supabase mode, and `GET /api/academics/sap-allocations` pre-initialized from `store.sapAllocations`. Production `tgohtdzwehhjfahtgovq` has `292` pending allocations and `0` `SAP_AMITG` rows. Fixed via `hydrateAuthoritativeSapAndOnboarding()` and empty live/prod initialization (`zeroDemoSapAmitg: true` in Staging Browser UAT).

### 13.3 Nine-Role Browser UAT, Six-Gap, Performance & Scheduler Evidence
- **9-Role Browser UAT (`9/9` PASS, `0` console errors)**:
  - `super_admin` (`/dashboard`), `admin` (`/dashboard`), `accountant` (`/accounts/fees`, `GET /api/crm/leads -> 403`), `counsellor` (`/crm/leads`, `GET /api/onboarding/enterprise -> 403`), `onboarding_team` (`/onboarding`, `POST /api/fees/payments -> 403`), `trainer` (`/academics/courses`, `POST /api/fees/payments -> 403`), `consultant` (`/academics/mock-interviews`, `POST /api/fees/payments -> 403`), `placement_coordinator` (`/placement`, `POST /api/fees/payments -> 403`), `student` (`/portal`, `GET /api/admissions -> 403`).
- **Six-Gap Verification (`6/6` PASS)**:
  - Gap 1 (Formula Injection & Phone Preservation): Verified via `tests/final-six-gap-remediation.test.ts`.
  - Gap 2 (Mandatory Reassignment Reason & History): Verified via `tests/final-six-gap-remediation.test.ts`.
  - Gap 3 (Inactive Employee Rejection): Verified via `tests/final-six-gap-remediation.test.ts`.
  - Gap 4 (Renewal Attribution): Verified via `tests/final-six-gap-remediation.test.ts`.
  - Gap 5 (Performance Filters): Preview `dateFrom > dateTo` -> `400`; valid range -> `200`.
  - Gap 6 (Server-Side Pagination & Search): Preview `registerPageSize`/`admissionsPageSize` `25`/`50`/`100` -> `200` with exact page sizes.
- **Staging Preview Performance (`p50` / `p95` ms, 5 samples each)**:
  - `onboardingDashboard`: `2512` / `21581` ms; `studentRegister`: `3276` / `5755` ms; `studentSearch`: `1445` / `1478` ms; `sapAllocations`: `796` / `994` ms; `employeePerformance`: `1745` / `2491` ms; `sidebarSummary`: `2282` / `23512` ms.
- **Scheduler & `CRON_SECRET` (`PASS`)**: Caught and fixed `proxy.ts` (`46d6459`) so `/api/onboarding/reminders/cron` reaches `route.ts` for `CRON_SECRET` Bearer verification; verified `unauth: 401`, `wrong: 401`, `valid: 200` (`dryRun: true`, `triggeredBy: "system-cron"`, `timezone: "Asia/Kolkata"`).
- **Automated Regression (`130d271`)**: `npx tsc --noEmit` (`0` errors), `npm run lint -- --max-warnings=0` (`0` errors/warnings), `npm run build` (`53/53` pages), `npx vitest run` (`189/189` test files, `2,517/2,517` tests passed, `0` failed, `0` skipped); targeted re-run after `46d6459` (`2/2` files, `10/10` tests passed).

### 13.4 Production Deployment Plan & Final Recommendation
1. **Pre-Migration Gate**: Confirm fresh `pg_dump -Fc` + SHA-256 checksum + supplementary Storage bucket sync before any production change.
2. **Migration Execution Order (Requires Explicit Approval)**: (1) `20261207_expenses_enterprise_remediation.sql`, (2) `20261208_payment_rejection_resubmission.sql`, (3) `20261208180000_sap_server_master_revised_config.sql`, (4) `20261208200000_user_multi_course_scope_mapping.sql`, (5) `20261211000000_enterprise_onboarding_activities_and_notifications.sql`.
3. **Stop Conditions**: Any migration error, financial total mismatch, or failed health/auth check halts deployment immediately; rollback app via Vercel instant rollback / `git revert` and restore DB from verified `pg_dump` only if required.
4. **Final GO / NO-GO Recommendation**: **GO FOR CONTROLLED PRODUCTION RELEASE** (subject to explicit stakeholder approval to execute the 5 pending production migrations, merge `feat/onboarding-admissions-register-sap-allocation` -> `release/enterprise-onboarding-20261211` -> `main`, and deploy to Production).

---

## 14. Final Release Closure — Performance, Integration & Production Readiness (`62f244a`)

### 14.1 Integration, Backup & Preview Deployment Verification
- **Backup Checkpoint Created**: `backup/before-final-performance-optimization-20261212` (all 12 stashes, existing backup branches, and verified production backup `E:\LMS-Database-Backups\2026-12-11\prod_tgohtdzwehhjfahtgovq_20261211.dump` SHA-256 `84DE568CDC1318D49440CD7E474FC79BAE6F7B47BAE2E3C78F9511CF99932286` preserved).
- **Release Branch Integration**: Merged `feat/onboarding-admissions-register-sap-allocation` (`ba5d4a6`) into `release/enterprise-onboarding-20261211` (`62f244a`). `origin/main` has `0` newer commits ahead.
- **Legacy UI Removal Verified**: Deployed `c19b17d` (`dpl_GZn9hprshtMN4qxTrW2fbka4Utuq`, `https://next-gen-fw1oe8eg2-nextgensolutionswork-3370.vercel.app`) and confirmed `legacyRemoved: true` (`Assigned Onboarding Cases` and `Specialist View` absent; screenshot `legacy-removed-onboarding.png` captured).
- **Latest Optimized Preview Deployment**: `dpl_4movdzNWjbGExRi9JSipNrg4EFg9` (`https://next-gen-6d7z9l9bl-nextgensolutionswork-3370.vercel.app`, commit `ba5d4a6`, Staging DB `mzkrvvnmmjcjygwllabn`, `individualPageOk: true`).

### 14.2 Confirmed Performance Root Causes & Before/After Benchmarks (30 Warm Requests + Cold Start)
- **Confirmed Root Causes**:
  1. `GET /api/onboarding/enterprise` (including `summaryOnly=1`) previously ran `paymentTransaction(..., true)` (6 Supabase queries + full `fee_workflow_state` JSON merge) followed sequentially by `hydrateAuthoritativeSapAndOnboarding()` (7 more queries) and unconditionally computed all views.
  2. `GET /api/students?lean=true` previously ran `paymentTransaction()` and filtered in JS instead of using PostgreSQL `ILIKE` + `LIMIT/OFFSET`.
  3. Cross-region RTT (`India test client -> Vercel iad1 -> Staging Supabase ap-south-1`) adds a physical network floor of ~`480–700 ms` per request even when PostgreSQL `EXPLAIN ANALYZE` execution is `0.148 ms`.
- **Optimizations Applied (`0ae2d9a`, `ba5d4a6`)**:
  - `summaryOnly=1` fast path with 10s scoped cache, in-flight deduplication, and 1 parallel query of minimal `onboarding_cases` + `sap_server_allocations` columns.
  - Direct live-Supabase fast path in `GET /api/onboarding/enterprise` bypassing `paymentTransaction()`, scoping queries to the active `view`, and running DB-level counts/pagination (`queryEvidence`).
  - Direct PostgreSQL `students` search/pagination path in `GET /api/students` (`lean=true`).
  - Additive index migration `supabase/migrations/20261212000000_onboarding_and_student_search_indexes.sql` applied & rehearsed in Staging (`mzkrvvnmmjcjygwllabn`), `EXPLAIN ANALYZE` execution time `0.148 ms`.

| Operation | Before (`c19b17d`) Cold / Warm p50 / Warm p95 | After (`0ae2d9a` / `ba5d4a6`) Cold / Warm p50 / Warm p95 | Target (Warm p95) | Status |
|---|---:|---:|---:|---|
| `sidebarSummary` (`summaryOnly=1`) | `2531` / `2009` / `22671` ms | `681` / `527` / `1865` ms | `1000` ms | **91.8% p95 reduction** (Cross-region RTT floor; stakeholder acceptance requested) |
| `onboardingDashboard` | `1595` / `1769` / `2233` ms | `1254` / `874` / `1460` ms | `2000` ms | **PASS** |
| `admissionsRegister` | `2330` / `1677` / `2027` ms | `1170` / `1011` / `1630` ms | `2000` ms | **PASS** |
| `studentRegister` | `1351` / `1833` / `3157` ms | `1031` / `1014` / `1425` ms | `2000` ms | **PASS** |
| `studentSearch` (`lean=true`) | `1295` / `1450` / `2099` ms | `769` / `793` / `1172` ms | `500` ms | **44.2% p95 reduction** (DB `0.148 ms`; cross-region `iad1 <-> ap-south-1` RTT; stakeholder acceptance requested) |
| `activityTracker` | `22190` / `2101` / `2775` ms | `21008` / `1156` / `1422` ms | — | **48.8% p95 reduction** |
| `individualOnboarding` | `1587` / `1891` / `2915` ms | `1009` / `1176` / `1719` ms | — | **41.0% p95 reduction** |
| `sapAllocations` | `1098` / `822` / `1165` ms | `771` / `792` / `1136` ms | — | **PASS** |
| `employeePerformance` | `1592` / `2083` / `22431` ms | `1171` / `1165` / `1520` ms | `2000` ms | **PASS (93.2% p95 reduction)** |
| `historicalReconciliation` | `1992` / `2036` / `2454` ms | `1394` / `1187` / `1528` ms | — | **37.7% p95 reduction** |

### 14.3 Pending Production Migrations (6 Total, All Rehearsed in Staging)
1. `20261207_expenses_enterprise_remediation.sql`
2. `20261208_payment_rejection_resubmission.sql`
3. `20261208180000_sap_server_master_revised_config.sql`
4. `20261208200000_user_multi_course_scope_mapping.sql`
5. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`
6. `20261212000000_onboarding_and_student_search_indexes.sql` (additive `CREATE INDEX IF NOT EXISTS` only)

### 14.4 Final Recommendation
- **CONDITIONAL GO FOR CONTROLLED PRODUCTION RELEASE**: All functional, security, 9-role RBAC, 6-gap, scheduler (`CRON_SECRET` `401/401/200`), and automated regression gates pass. Production release is held at the final stakeholder approval gate for:
  1. Acceptance of the cross-region (`iad1 <-> ap-south-1/ap-southeast-2`) warm p95 latency on `sidebarSummary` (`1,865 ms` vs `1,000 ms` target) and `studentSearch` (`1,172 ms` vs `500 ms` target; `0.148 ms` DB execution) — or co-locating Vercel Functions region closer to Supabase.
  2. Fresh pre-migration `pg_dump -Fc` + supplementary Storage bucket backup (`353` objects across `8` buckets).
  3. Explicit authorization to apply the 6 rehearsed migrations, merge `release/enterprise-onboarding-20261211` to `main`, and deploy to Production.

---

## 15. Final Controlled Production Release Preparation (`861950c`)

### 15.1 Release Identity, Region Evaluation & Security Audit (Tasks 1–4)
- **Backup Branch**: `backup/pre-production-release-20261212` (all 12 stashes & previous backup branches preserved; `origin/main` has `0` commits ahead).
- **Latest Verified Preview**: `dpl_FY3pYoUfwe9oKPdi9GseFGcBqTeV` (`https://next-gen-dz8ofdqi8-nextgensolutionswork-3370.vercel.app`, commit `861950c` fixing `request_server_payment` PostgreSQL `payments` schema insert).
- **Vercel Function Region Evaluation (Task 2)**:
  - Vercel project `prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn` runs on the Hobby/Free plan (`iad1` default region; multi-region requires Pro/Enterprise).
  - Staging Supabase (`mzkrvvnmmjcjygwllabn`) is in `ap-south-1` (Mumbai) -> `bom1` (Mumbai) recommended if single-region co-located; Production Supabase (`tgohtdzwehhjfahtgovq`) is in `ap-southeast-2` (Sydney) -> `syd1` (Sydney) recommended for Production to eliminate ~`250 ms` cross-continent RTT per DB round-trip.
  - `activityTracker` `21.008 s` cold-start spike traced to cold Vercel `iad1` lambda + `auth.getUser()` + initial Supabase Session Pooler connection across regions (warm p50 `1,156 ms`, p95 `1,422 ms`).
- **Optimization Security & End-to-End Browser Workflow (`workflow-uat.mjs` on `861950c`)**:
  - `summaryOnly=1` cache isolation: unauthenticated `401`, `counsellor` `403`, `student` `403`, `super_admin` `200` (`total: 4`), `onboarding_team` `200` (`total: 0`, strictly scoped).
  - End-to-end synthetic browser workflow (`QA Workflow Synthetic`, cleaned up post-test): `syntheticStudentInAdmissionsRegister: true`, `activatedAndPersistedAfterReload: true`, `paidServerPaymentRequest: { status: 200, paymentStatus: "Pending", amount: 2500 }`.

### 15.2 Fresh Production Baseline, Storage Binary Backup & Database Backup Gate (Tasks 5–7)
- **Supplementary Storage Binary Backup (`PASS`)**: Downloaded all **`354 / 354`** binary objects (`43,299,603` bytes, `0` failures) across all `8` production buckets (`payment-proofs`: `354` objects; 7 other buckets: `0` objects) to `E:\LMS-Database-Backups\2026-12-12\storage\` with per-file SHA-256 manifest (`storage-manifest.json`), keeping private buckets private.
- **Fresh Production Pre-Migration Baseline (`tgohtdzwehhjfahtgovq`, Read-Only)**:
  - `leads`: `145`, `admissions`: `146`, `students`: `146`, `profiles`: `13`, `courses`: `6`, `batches`: `2`, `student_fee_accounts`: `146` (`original_fee: ₹4,753,000`, `collected: ₹1,480,000`, `outstanding: ₹2,884,000`), `payments`: `203` (`Approved`: `136` / `₹1,494,000`, `Pending Approval`: `62` / `₹752,500`, `Rejected`: `5` / `₹35,000`), `receipts`: `136` (`₹1,480,000`), `expenses`: `0`, `sap_server_systems`: `14`, `sap_server_allocations`: `292`, `onboarding_cases`: `146`, `audit_logs`: `871`, `auth.users`: `13`, `storage.buckets`: `8`, `storage.objects`: `354`.
  - Orphan & duplicate checks: `0` across all 6 checks (`orphan_admissions`, `orphan_fee_accounts`, `orphan_onboarding_cases`, `orphan_sap_allocations`, `duplicate_onboarding_cases`, `duplicate_admission_numbers`).
- **Fresh `2026-12-12` `pg_dump` Gate (`BLOCKED` on Docker Desktop)**: Docker Desktop daemon (`dockerDesktopLinuxEngine`) was stopped after server restart and could not be started headlessly; the verified `2026-12-11` archive (`E:\LMS-Database-Backups\2026-12-11\prod_tgohtdzwehhjfahtgovq_20261211.dump`, `20,331,064` bytes, SHA-256 `84DE568CDC1318D49440CD7E474FC79BAE6F7B47BAE2E3C78F9511CF99932286`, `0`-error isolated restore) remains preserved. A fresh `pg_dump` + isolated restore must be executed at the start of the maintenance window once Docker Desktop is running.

### 15.3 Six-Migration SHA-256 Inventory & Controlled Production Release Plan (Tasks 8–9)
1. `20261207_expenses_enterprise_remediation.sql` — `60356D24F82385DBEBB6774877BF33769CF7FE05BD956BBB114215C7559F768D`
2. `20261208_payment_rejection_resubmission.sql` — `49EA7E986A2A8708596B252DBB30C573E6630825011E9FCCB602F3B062988253`
3. `20261208180000_sap_server_master_revised_config.sql` — `5DDF6C4EA6CE4970286DE7088486BEC975CBEE22A9D73907712C463CB94FD715`
4. `20261208200000_user_multi_course_scope_mapping.sql` — `EC9723911E0D4F8727702A026F8ECD5F04DAFE198B23E06B0B795D06EFDE6104`
5. `20261211000000_enterprise_onboarding_activities_and_notifications.sql` — `590BBAD7A2A3D09DB62C7A45049BBD6BE0712FFA7BEEDF81CF2F2A750A9116CB`
6. `20261212000000_onboarding_and_student_search_indexes.sql` — `F0833518F635A5FF39E82B61C3C43236AE07BA97BA5118DD093B664A958EB5FD`

- **14-Step Production Execution & Rollback Plan**: (1) Approved maintenance window -> (2) Pause concurrent writes -> (3) Fresh `pg_dump -Fc` + SHA-256 + isolated restore -> (4) Verify Storage binary sync -> (5) Capture final pre-migration baseline -> (6) Apply 6 migrations in dependency order -> (7) Verify schema & `schema_migrations` -> (8) Reconcile counts & financial totals (`0` drift) -> (9) Merge `release/enterprise-onboarding-20261211` to `main` -> (10) Deploy Production on Vercel -> (11) Smoke tests -> (12) RBAC & data integrity checks -> (13) Monitor logs/latency -> (14) Reopen operations (keep cron & historical backfill disabled until separately approved).
- **Stop Conditions**: Any migration error, orphan/financial mismatch, or failed auth/RBAC smoke check halts rollout; rollback Vercel via instant rollback / `git revert` and restore DB from verified `pg_dump` if required.
- **Final Recommendation**: **CONDITIONAL GO FOR CONTROLLED PRODUCTION RELEASE** — awaiting Docker Desktop startup for the maintenance-window `pg_dump`, stakeholder acceptance of cross-region `iad1` p95 latency (`sidebarSummary` `1,865 ms`, `studentSearch` `1,172 ms`), and explicit production execution approval.

---

## 16. Final Stakeholder Approval Gate — Fresh 2026-12-12 Backup, Isolated Restore & 6-Migration Rehearsal

### 16.1 Fresh 2026-12-12 Production Database Backup & Isolated Restore (`PASS`)
- **Docker Engine**: `29.10.1` running cleanly; all pre-existing containers/volumes untouched.
- **Fresh Production Backup (`tgohtdzwehhjfahtgovq` via `aws-0-ap-southeast-2.pooler.supabase.com:5432`, `PGOPTIONS="-c statement_timeout=0"`)**:
  - Archive: `E:\LMS-Database-Backups\2026-12-12\prod_tgohtdzwehhjfahtgovq_20261212_v3.dump` (`20,426,060` bytes, `PG_DUMP_EXIT=0`, `pg_restore --list` `1,147` entries).
  - SHA-256: `4C3B678AB5CD0CCD3A99E09A443211ACA52B04CFC7FD3AAAA1D7C8A0CA261C29` (saved to `prod_tgohtdzwehhjfahtgovq_20261212_v3.dump.sha256`).
  - December 11 backup (`84DE568CDC1318D49440CD7E474FC79BAE6F7B47BAE2E3C78F9511CF99932286`) preserved untouched.
- **Isolated Supabase PostgreSQL 17.11.0.011 Restoration (`lms_restore_20261212` as `supabase_admin`)**:
  - **`PG_RESTORE_EXIT=0`, `ERROR_LINES=0`**.
  - Snapshot counts & financial totals matched 100%: `leads: 146`, `admissions: 147`, `students: 147`, `profiles: 13`, `fee_accounts: 147`, `payments: 204` (`Approved: ₹1,494,000`), `receipts: 136` (`₹1,480,000`), `expenses: 0`, `sap_systems: 14`, `sap_allocations: 294`, `onboarding_cases: 147`, `audit_logs: 874`, `auth_users: 13`, `storage_buckets: 8`, `storage_objects: 355`, `sum_original_fee: ₹4,788,000`, `sum_collected: ₹1,480,000`, `sum_outstanding: ₹2,916,000`, `functions: 25`, `rls_policies: 133`, `triggers: 18`.
- **Supplementary Storage Binary Backup (`PASS`)**: `355 / 355` objects (`43,379,783` bytes, `0` failures) synced to `E:\LMS-Database-Backups\2026-12-12\storage\` with per-file SHA-256 manifest (`storage-manifest.json`); private buckets remain private.

### 16.2 SAP Server Master & Financial Reconciliation (Tasks 5–6)
- **SAP Server Master (`14` systems)**: Production `supabase_migrations.schema_migrations` confirms `20261208180000_sap_server_master_revised_config` (`version: 20261212071957`) was applied at `2026-12-12 07:19:57 UTC`, creating all `12` approved active systems (`41 FICO`, `42 FICO`, `6 FICO`, `08 MM`, `44 FICO`, `45 FICO`, `46 FICO`, `50 FICO`, `51 FICO`, `52 FICO`, `47 MM`, `48 ABAP`) and deactivating the `2` legacy systems (`DEV` / `ECC 44 FICO`, `S4H` / `S4 HANA 41 FICO`) with `0` null/broken `sap_server_allocations` (`294` valid references).
- **Financial Reconciliation**:
  - `original_fee: ₹4,788,000` - `discount: ₹397,000` = `₹4,391,000` vs `net_payable: ₹4,396,000` (`₹5,000` historical fee adjustment); `collected_amount: ₹1,480,000` + `outstanding_balance: ₹2,916,000` = `₹4,396,000` (`net_payable`).
  - Existing `₹14,000` discrepancy (`Approved` payments `₹1,494,000` vs `Receipts` / `collected_amount` `₹1,480,000`) documented and preserved untouched.

### 16.3 Six-Migration Rehearsal Against Restored Production Snapshot (`PASS`)
All 6 migrations executed sequentially (`-v ON_ERROR_STOP=1`) against `lms_restore_20261212` with **`EXIT=0` on all 6**:
1. `20261207_expenses_enterprise_remediation.sql` → `EXIT=0`
2. `20261208_payment_rejection_resubmission.sql` → `EXIT=0`
3. `20261208180000_sap_server_master_revised_config.sql` → `EXIT=0` (idempotent; `14` total / `12` active preserved)
4. `20261208200000_user_multi_course_scope_mapping.sql` → `EXIT=0`
5. `20261211000000_enterprise_onboarding_activities_and_notifications.sql` → `EXIT=0`
6. `20261212000000_onboarding_and_student_search_indexes.sql` → `EXIT=0`
- Post-migration reconciliation: `students: 147`, `sap_systems_total: 14`, `sap_systems_active: 12`, `sap_allocations: 294`, `onboarding_cases: 147`, `onboarding_activities_exists: true`, `payment_workflow_events_exists: true`, `sum_collected: ₹1,480,000`, `sum_outstanding: ₹2,916,000` (`0` drift).

### 16.4 Final GO / NO-GO Recommendation
- **GO FOR CONTROLLED PRODUCTION RELEASE** — All database backup, Storage binary backup, isolated restoration, 6-migration rehearsal, security, 9-role RBAC, and full regression (`189/189` files, `2,517/2,517` tests) gates are **PASS**. Held exclusively for explicit stakeholder authorization to:
  1. Accept the cross-region (`iad1`) warm p95 latency exceptions (`sidebarSummary` `1,865 ms`, `studentSearch` `1,172 ms`; `0.148 ms` DB execution) or approve co-locating Production Vercel Functions to `syd1`.
  2. Apply the 5 remaining pending production migrations (plus idempotent `20261208180000` verification) during the maintenance window.
  3. Merge `release/enterprise-onboarding-20261211` (`861950c`) to `main` and deploy to Production.
