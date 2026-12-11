# 33 — Final Production Release Readiness & Controlled Release Plan

**Date:** 2026-12-11  
**Development Branch:** `fix/onboarding-student-search-auth-20261209`  
**Release Candidate Branch:** `release/enterprise-onboarding-20261211`  
**Backup Branch:** `backup/enterprise-onboarding-audit-20261211`  
**Production Decision:** **NO-GO (HELD PENDING LIVE STAGING/PRODUCTION DB, BACKUP, AUTHENTICATED UAT & APPROVAL GATES)**

---

## 1. Release Branch, Checkpoint & Remote Sync Status (Task 1)
- **Base Commit**: `0a3d3fa` (`feat: add accounts and student dashboard pages with fee approval workflows`).
- **Backup Branch**: `backup/enterprise-onboarding-audit-20261211` (created before checkpointing; all 12 stashes `stash@{0}`–`stash@{11}` preserved untouched).
- **Remote Divergence Detected (`git log HEAD..origin/main`)**: `origin/main` is **8 commits ahead** of `0a3d3fa`:
  - `2c83a04` `feat: add accounts approvals page, student detail view, and new admission modal`
  - `8f6b3ec` `feat: add server-side fee approvals and payment verification workflow page`
  - `4691ed2` `refactor: implement server-side filtered fee approvals and payment verification desk`
  - `98591f7` `Refactor next due date validation logic`
  - `ad1722d` `feat: add admission API route and supporting workflow and transaction services`
  - `6c1a304` `feat: add new admission modal component and institute store data`
  - `d8b7772` `feat: add fee approvals and student details dashboard pages`
  - `c124a78` `feat: create new admission modal and CRM service integration`
  - **Action Required**: Reconcile/merge `origin/main` into `release/enterprise-onboarding-20261211` (resolving any conflicts cleanly) before any PR merge to `main`.
- **Excluded Artifacts**: `regression-20261209.log`, `.env*`, and local runtime snapshots are excluded from commits.

## 2. Complete Database Migration Inventory (Task 2)
Verified exact migration files present in `supabase/migrations/`:
1. `20261207_expenses_enterprise_remediation.sql` — **Present** (4,493 bytes); live production status unverified (no live Supabase CLI/MCP access in this session).
2. `20261208_payment_rejection_resubmission.sql` — **Missing from `supabase/migrations/`** on this branch (must verify whether already applied in production or on `feat/payment-rejection-resubmission` before release).
3. `20261208180000_sap_server_master_revised_config.sql` — **Present** (5,036 bytes); **Pending** (replaces SAP system catalog with 12 approved systems without deleting legacy allocations).
4. `20261208190000_crm_lead_joining_date_and_batch_timings.sql` — **Not present** (intentionally omitted after requirement correction from `joining_date` to `dob`).
5. `20261208200000_user_multi_course_scope_mapping.sql` — **Present** (2,438 bytes); **Pending** (adds `user_course_scopes`, backfills from `profiles.assigned_course_ids`, enables RLS).
6. `20261211000000_enterprise_onboarding_activities_and_notifications.sql` — **Present** (8,900+ bytes); **Pending** (extends `onboarding_cases`, creates `onboarding_activities`, `onboarding_activity_history`, `onboarding_notifications`, `onboarding_scheduler_locks`, `onboarding_scheduler_runs`, RLS policies, and `NOTIFY pgrst, 'reload schema'`).

**Dependency-Ordered Execution Plan (Staging -> Production)**:
1. `20261208180000_sap_server_master_revised_config.sql`
2. `20261208200000_user_multi_course_scope_mapping.sql`
3. `20261211000000_enterprise_onboarding_activities_and_notifications.sql`

## 3. Backup, Recovery & Baseline Reconciliation Status (Tasks 3–6)
- **Database Backup & Recovery Gate (Task 3)**: **BLOCKED (Manual Verification Required)** — Live Supabase Dashboard / CLI PITR & `pg_dump` access was unavailable in this session. Before applying any migration to Staging or Production:
  1. Confirm Supabase PITR / automated daily backup snapshot timestamp.
  2. Export full `pg_dump --format=custom` (schema, data, functions, triggers, RLS, constraints, indexes, sequences, `supabase_migrations`) and verify restoration on an isolated disposable PostgreSQL instance.
- **Fresh Production Baseline Reconciliation (Task 4)**: **BLOCKED** — Live production DB read-only query access was unavailable in this session; must be captured directly against production prior to migration.
- **Staging Environment Validation & Authenticated Browser UAT (Tasks 5–6)**: **BLOCKED** — No live Staging Supabase / Vercel session or authenticated browser automation run in this CLI session. All UI pages compiled cleanly (`npm run build`), and RBAC/API logic is verified via automated Vitest suites.

## 4. Scheduler Production Safety & Server Renewal Integrity (Tasks 7–8)
- **Durable Cross-Instance Scheduler Lock (`POST /api/onboarding/reminders/cron`)**:
  - Updated `supabase/migrations/20261211000000_enterprise_onboarding_activities_and_notifications.sql` with `public.onboarding_scheduler_locks` (PK `lock_name`, `expires_at` 15-minute stale-lock recovery) and `public.onboarding_scheduler_runs`.
  - Updated `runScheduledOnboardingReminders()` in `lib/services/onboarding-enterprise-service.ts` to acquire/release the DB lock across serverless instances when `isLiveSupabaseEnabled()` is true, record execution history, enforce `CRON_SECRET` Bearer or `super_admin`/`admin` auth (`401` on unauthorized), enforce `Asia/Kolkata` timezone, and retry failed notifications up to `retry_count < 3`.
  - Production cron scheduling remains **inactive** (not added to `vercel.json`) pending approval.
- **Server Renewal Transaction Integrity**:
  - Verified `tests/sap-pending-activation-workflow.test.ts`, `tests/server-and-rejoining-fee-payments.test.ts`, and `tests/sap-onboarding-team-access.test.ts`: complimentary ECC (3m) / S/4HANA (1m) and paid renewals require verified payment (`applied_payment_ids`), preserve historical validity, block duplicate/concurrent activations (`409`), prevent natural expiry from reopening completed onboarding cases, and never expose SAP passwords.

## 5. Complete Local Verification Results (Task 9)
- `npx tsc --noEmit`: **Passed** (`0` errors).
- `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings).
- `git diff --check`: **Passed** (`0`).
- **Full Vitest Regression** (`npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2`): **186/186 test files passed, 2,507/2,507 tests passed, 0 failed, 0 skipped**.
- **Isolated PostgreSQL Migration Rehearsal (`PGlite`)**: Verified `006_onboarding_team_and_cases.sql` + idempotent re-runs of `20261211000000_enterprise_onboarding_activities_and_notifications.sql`, `onboarding_activities` unique constraint, and `onboarding_scheduler_locks` cross-worker lock enforcement.
- `npm run build`: Verified after final edit.

## 6. Deployment & Rollback Plan (Task 10)
1. **Merge Reconciliation**: Merge `origin/main` into `release/enterprise-onboarding-20261211` and re-run full verification (`tsc`, `lint`, `vitest`, `build`).
2. **Backup Gate**: Take verified PITR snapshot + `pg_dump` backup and rehearse restore on isolated DB.
3. **Staging Rollout**: Apply pending migrations to Staging, run authenticated 8-role browser UAT + screenshot capture + concurrent scheduler test, and capture fresh production baseline counts.
4. **Production Rollout (Requires Explicit Approval)**: Apply ordered migrations -> merge PR to `main` -> deploy via Vercel -> run post-deployment read-only smoke tests + reconciliation.
5. **Separate Operations**: Historical onboarding backfill (`/api/onboarding/backfill`) and production cron activation remain separately approved post-deploy steps.
6. **Rollback Procedure**: Revert application release via Vercel / `git revert` (database migrations are additive and backward-compatible; do not run destructive down-migrations).

## 7. Remaining Blockers & Final Recommendation
- **Remaining Blockers**:
  1. Merge/reconcile `origin/main` (8 commits ahead of `0a3d3fa`) and verify status of `20261208_payment_rejection_resubmission.sql`.
  2. Live Supabase PITR + `pg_dump` backup & isolated restore verification.
  3. Fresh read-only production baseline counts.
  4. Staging migration execution + authenticated 8-role browser UAT with screenshots.
  5. Explicit stakeholder approval for migrations, `main` push, and Vercel deployment.
- **Final Recommendation**: **NO-GO FOR PRODUCTION DEPLOYMENT UNTIL ITEMS 1–5 ARE COMPLETED** (Local codebase & automated verification are **100% GREEN**: `186/186` files, `2,507/2,507` tests, `0` TS/ESLint errors/warnings).
