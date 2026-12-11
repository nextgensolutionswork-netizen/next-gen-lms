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

## 6. Deployment & Rollback Plan (Task 10)
1. **Integrated Local Checkpoint**: `release/enterprise-onboarding-20261211` has integrated `origin/main` (`c124a78`) via a reviewed local merge commit (`merge: reconcile latest main with enterprise onboarding release candidate`).
2. **Backup Gate (`BLOCKED`)**: Take verified PITR snapshot + `pg_dump` backup and rehearse restore on isolated DB.
3. **Staging Rollout (`BLOCKED`)**: Verify `supabase_migrations` history in target DBs, apply pending migrations to Staging, run authenticated 8-role browser UAT + screenshot capture + concurrent scheduler test, and capture fresh production baseline counts.
4. **Production Rollout (Requires Explicit Approval)**: Apply ordered migrations -> merge PR to `main` -> deploy via Vercel -> run post-deployment read-only smoke tests + reconciliation.
5. **Separate Operations**: Historical onboarding backfill (`/api/onboarding/backfill`) and production cron activation remain separately approved post-deploy steps.
6. **Rollback Procedure**: Revert application release via Vercel / `git revert` (database migrations are additive and backward-compatible; do not run destructive down-migrations).

## 7. Remaining Blockers & Final Recommendation
- **Remaining Blockers**:
  1. Live Supabase PITR + `pg_dump` backup & isolated restore verification (`BLOCKED` — no live Supabase credentials/access in this session).
  2. Live `supabase_migrations` verification & fresh read-only production baseline counts (`BLOCKED`).
  3. Staging migration execution + authenticated 8-role browser UAT with screenshots (`BLOCKED`).
  4. Explicit stakeholder approval for migrations, `main` push, and Vercel deployment.
- **Final Recommendation**: **NO-GO FOR PRODUCTION DEPLOYMENT UNTIL ITEMS 1–4 ARE COMPLETED** (Local post-merge codebase & automated verification are **100% GREEN**: `186/186` files, `2,507/2,507` tests, `53/53` static pages built, `0` TS/ESLint errors/warnings).
