# Phase 4 — Staging Readiness & Egress Verification Report

**Application:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Base Commit (Rollback Target):** `6edb4a95089f21b9ada4461239f8c72cf7dd55f6` (`6edb4a9`)  
**Staging Supabase Project:** `ltxlvevhjnnwfpyoegzr`  
**Protected Production Project:** `tgohtdzwehhjfahtgovq`  
**Date:** 2026-12-28  
**Release State:** Local validation complete — **NOT committed, pushed, merged, or deployed.**

---

## Executive Recommendation

| Environment | Recommendation | Basis |
|---|---|---|
| **Staging (`ltxlvevhjnnwfpyoegzr`)** | **GO (pending explicit deployment approval)** | All local checks pass (`typecheck` exit `0`, `build` exit `0` in `1m39s`, **205/205** regression/boundary/RBAC/RLS/PGlite tests pass, 0 secrets/DDL in diff, fail-closed SSE hardening complete). |
| **Production (`tgohtdzwehhjfahtgovq`)** | **NO-GO until Staging 48–72h Egress & Smoke Sign-Off** | Requires deployed staging verification of actual Supabase Dashboard Egress, read-only smoke verification of all core modules, and separate review of the pre-existing `consultant_timesheet_timers` pause-column drift. |

---

## 1. Exact Release File Manifest

### A. Phase 1–4 Optimization Changes (Include in Staging Release)
**Projections & Auth/Session**
- `lib/db/projections.ts`
- `lib/auth/payment-session.ts`
- `lib/auth/credentials.ts`

**API Routes**
- `app/api/academics/mock-interviews/route.ts`
- `app/api/academics/modules/route.ts`
- `app/api/fees/statements/[id]/route.ts` *(explicit `student_fee_accounts` + `installments` only; `payments`/`receipts` untouched)*
- `app/api/realtime/stream/route.ts` *(fail-closed SSE authorization; polling unchanged)*
- `app/api/students/[id]/route.ts`
- `app/api/students/[id]/tickets/route.ts`
- `app/api/ticketing/route.ts`
- `app/api/ticketing/[id]/route.ts`

**UI Components**
- `components/layout/sidebar.tsx` *(60s visible-tab-only ticket badge polling + `visibilitychange` + `ticketing:updated`, removed `pathname` dep)*

**Services & Repositories**
- `lib/services/academics-service.ts`
- `lib/services/doubt-service.ts`
- `lib/services/external-sap-server-service.ts`
- `lib/services/finance-service.ts` *(explicit `student_fee_accounts` only; `payments`/`receipts`/`expenses`/`vendors` untouched)*
- `lib/services/idempotency-service.ts`
- `lib/services/leave-service.ts`
- `lib/services/mock-interview-service.ts`
- `lib/services/mock-interview-slot-service.ts`
- `lib/services/placement-service.ts`
- `lib/services/realtime-service.ts` *(`canDeliverRealtimeEvent()` fail-closed helper)*
- `lib/services/sap-lab-service.ts`
- `lib/services/student-dashboard-service.ts`
- `lib/services/student-sync-service.ts`
- `lib/services/timesheet-service.ts`
- `lib/supabase/db-service.ts`
- `lib/supabase/repository.ts`
- `lib/supabase/sync-service.ts`

**Tests & Reports**
- `tests/p12-column-projections.test.tsx`
- `tests/bug-23-remove-preset-accounts.test.tsx`
- `tests/phase3-closure-validation.test.ts` *(untracked — add with release)*
- `PHASE_3_RELEASE_READINESS_REPORT.md` *(documentation)*
- `PHASE_4_STAGING_READINESS_REPORT.md` *(documentation)*

### B. Pre-Existing Uncommitted Files (Preserved Untouched — Exclude or Confirm Separately)
- `app/api/academics/courses/route.ts`
- `app/api/academics/sap-systems/route.ts`
- `app/api/consultant/placement/route.ts`
- `app/api/dashboard/consultant/route.ts`
- `app/api/students/[id]/move-to-placement/route.ts`

### C. Concurrent / Other Working-Tree Changes (Not Modified in This Session — Confirm Before Committing)
- `components/dashboard/consultant-dashboard.tsx`
- `components/layout/dashboard-shell.tsx`
- `components/layout/notification-bell.tsx`
- `components/providers/auth-provider.tsx`
- `lib/services/ticketing-service.ts`
- `supabase/proposed/` *(untracked)*

### Diff Hygiene Check
- `SUPABASE_SERVICE_ROLE` / `SUPABASE_SECRET` leaked in diff: **0**
- `console.log` / `debugger` introduced in diff: **0**
- DDL (`CREATE TABLE`, `ALTER TABLE`, `DROP TABLE`, migrations) introduced in diff: **0**

---

## 2. Completed Local Validation

| Validation Check | Command / Scope | Result | Duration |
|---|---|---|---|
| TypeScript | `npm run typecheck` | **PASS** (`exit 0`) | `1m3s` |
| Production Build | `npm run build` | **PASS** (`exit 0`, webpack `28.4s`, TS `38.4s`, 22/22 static pages) | `1m39s` |
| Phase 4 Test Suite | 18 test files (`--maxWorkers=1`) | **PASS** (`18/18` files, **`205/205` tests**) | `50.49s` (+ `2.56s` re-run after assertion property rename) |

### Test Breakdown (All Passing)
- `tests/phase3-closure-validation.test.ts` (**11/11**):
  - `submitDailyTimesheet` submits **25, 100, 101, 500, and 1,000** `SAVED` entries with exact `total_minutes` and zero silent truncation.
  - `submitDailyTimesheet` rejects **1,001** entries with `TimesheetError` (`statusCode: 422`) and **zero partial submissions**.
  - `listTimesheetEntries` retains UI pagination cap of `100` (150 rows → pageSize 100, 2 pages).
  - Cross-tenant and cross-institute exclusion verified.
  - SSE topic authorization blocks students/consultants from unauthorized topics.
  - **Fail-closed** `canDeliverRealtimeEvent()` blocks missing `tenant_id`, cross-tenant, cross-institute, missing/mismatched `user_id` on `notifications`, and missing/mismatched `assigned_to_id` on consultant `doubts`.
- `tests/consultant-timesheet.test.ts` (**7/7**)
- `tests/consultant-ticketing.test.ts` (**5/5**)
- `tests/staff-leave-management.test.ts` (**5/5**)
- `tests/staff-leave-phase5-validation.test.ts` (**3/3**) — includes 100 / 1,000 / 10,000 synthetic leave report benchmark (`listMs: 5.04ms`, `reportMs: 18.61ms` at 10k rows)
- `tests/staff-leave-phase6-uat.test.ts` (**3/3**)
- `tests/module-mock-interviews.test.ts` (**5/5**)
- `tests/final-mock-to-placement.test.ts` (**4/4**)
- `tests/placement-80-scenarios.test.ts` (**80/80**)
- `tests/placement-role-6-rbac-integrity.test.ts` (**12/12**)
- `tests/p12-column-projections.test.tsx` (**5/5**)
- `tests/bug-23-remove-preset-accounts.test.tsx` (**9/9**)
- `tests/rls-policies.test.ts` (**22/22**)
- `tests/auth-security-hardening.test.ts` (**6/6**)
- `tests/p0-receipt-issuer-security.test.ts` (**2/2**, PGlite)
- `tests/staff-leave-postgres-rls.test.ts` (**2/2**, PGlite)
- `tests/crm-ownership-migration.test.ts` (**19/19**, PGlite)
- `tests/phase-2d-atomic-transactions-pglite.test.ts` (**5/5**, PGlite)

---

## 3. Blocked / Not-Yet-Executed Tests (Pending Staging Deployment Approval)

The following live tests are **blocked** until explicit approval is granted to deploy to Staging (`ltxlvevhjnnwfpyoegzr`):
- Deployed E2E smoke tests across: Login, Dashboard, Admissions, Enrolled Students, Consultant Timesheet, Staff Leave Management, Student Ticketing, Mock Interviews, Placement, and Accounts/Receipts/Reconciliation (read-only).
- Live 48–72 hour Supabase Dashboard Egress measurement.

*(No local tests are failing.)*

---

## 4. Supabase Timer Schema Verification (Read-Only Parity Check)

Executed read-only PostgREST `limit=0` metadata probes against both projects (zero rows read or written):

| Column | Staging (`ltxlvevhjnnwfpyoegzr`) | Production (`tgohtdzwehhjfahtgovq`) | `supabase/migrations/` | `types/index.ts` |
|---|---|---|---|---|
| `paused_at` | **MISSING** (`400`/`42703`) | **MISSING** (`400`/`42703`) | Missing | Present |
| `is_paused` | **MISSING** (`400`/`42703`) | **MISSING** (`400`/`42703`) | Missing | Present |
| `accumulated_paused_seconds` | **MISSING** (`400`/`42703`) | **MISSING** (`400`/`42703`) | Missing | Present |
| `started_at` | **EXISTS** | **EXISTS** | Present | Present |
| `ended_at` | **EXISTS** | **EXISTS** | Present | Present |
| `is_active` | **EXISTS** | **EXISTS** | Present | Present |

**Findings:**
- Staging and production schemas are **identical** on `consultant_timesheet_timers` (zero environment drift).
- Keeping all 5 `.select('*')` calls on `consultant_timesheet_timers` prevents runtime `42703` errors in both environments.
- **Pre-existing latent defect:** `pauseTimer()` / `resumeTimer()` reference the 3 missing pause columns. Do **not** alter the schema in this release; track as a separate approved migration task.

---

## 5. Egress Monitoring Plan (Staging 48–72h & Post-Release Production)

### Actual Measured Values vs Modeled Estimates
- **Actual live Supabase Dashboard Egress:** *Not yet measured (staging deployment not yet approved).*
- **Modeled estimate (Phases 1–3, non-overlapping):** **~4.5 – 10.3 GB/month** (see `PHASE_3_RELEASE_READINESS_REPORT.md` for assumptions).
- **Real wildcard reduction (measured in source):** `155` → **`70`** (**-54.8%**, exact sum `34 + 17 + 5 + 8 + 2 + 4 = 70`).

### Staging 48–72h Monitoring Checklist (Post-Deploy)
Record baseline **before** deploying, then sample at **T+24h, T+48h, T+72h** in Supabase Dashboard (`ltxlvevhjnnwfpyoegzr` → Reports / Usage):
1. **Database Egress** (GB/day, normalized per 1,000 API requests)
2. **Cached vs Uncached Egress**
3. **API Request Frequency** — specifically `/api/ticketing?count_only=true`, `/api/consultant/timesheets`, `/api/staff/leaves`, `/api/admin/leaves`
4. **Representative Response Payload Sizes** (bytes from DevTools / Vercel Runtime Logs):
   - `/api/ticketing?count_only=true`
   - `/api/consultant/timesheets?page=1&pageSize=25`
   - `/api/consultant/timesheets?search=...&page=1&pageSize=25`
   - `/api/staff/leaves?page=1&pageSize=25`
5. **Database Error Rate** (especially watch for any `42703` undefined-column errors)
6. **User-facing 4xx/5xx Application Failures**

### Production Post-Release Monitoring Plan (After Approved Prod Deploy)
- Mirror the same 6 metrics on `tgohtdzwehhjfahtgovq` at T+1h, T+6h, T+24h, T+72h, and T+7d.
- Alert thresholds: any new `42703` error > 0, 5xx rate > 0.5% over 5 minutes, or unexpected spike in `/api/ticketing?count_only=true` RPM.

---

## 6. Remaining Risks

1. **Pre-existing timer pause-column drift (`consultant_timesheet_timers`):** Missing `paused_at`, `is_paused`, `accumulated_paused_seconds` in both staging and production. Separate migration required if pause/resume is used.
2. **Financial wildcards (34):** Left untouched intentionally until dedicated reconciliation regression coverage is approved.
3. **Admission/revoke wildcards (17):** Left untouched intentionally pending live column verification.
4. **SSE cross-instance delivery:** `realtimeHub` is in-memory per serverless instance with no `Last-Event-ID` replay; 60s visible-tab polling remains the authoritative badge update mechanism.

---

## 7. Rollback Procedure

- **Exact Rollback Base Commit:** `6edb4a95089f21b9ada4461239f8c72cf7dd55f6` (`6edb4a9`) on branch `bharradwaz-changes`.
- **Database Rollback:** **Not required** — zero schema changes, zero migrations, zero RLS changes, and zero data changes were made.
- **Application Rollback Steps (Staging or Production):**
  1. In Vercel Dashboard → Deployments → select the previous healthy deployment built from `6edb4a95089f21b9ada4461239f8c72cf7dd55f6` → **Promote to Production / Instant Rollback**.
  2. Alternatively via Git (only after approval): revert the Phase 1–4 release commit(s) and redeploy `6edb4a9`.
  3. Verify `/login`, `/dashboard`, `/ticketing`, `/consultant/timesheet`, and `/staff/leaves` return HTTP 200 with zero `42703` logs.

---

## 8. Approval Gate

All locally possible Phase 4 validations are complete. **No commit, push, merge, migration, or deployment has been executed.**

Please confirm if you approve:
1. Staging deployment of the manifest files in Section 1A (and whether to exclude Section 1B/1C files).
2. Executing the read-only staging smoke tests and 48–72h Supabase Egress monitoring on `ltxlvevhjnnwfpyoegzr`.
