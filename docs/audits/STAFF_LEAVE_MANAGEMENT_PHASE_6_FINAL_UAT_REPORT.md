# Phase 6 — Staff Leave Management & Holiday Calendar Final UAT Report

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Date:** 2026-12-24  

---

## 1. Executive Summary
- Completed end-to-end role-wise UAT, PostgreSQL RLS & advisory-lock concurrency validation (PGlite), notification & report reconciliation, CSV formula-injection hardening, Playwright browser screenshot capture, and full regression testing.
- **No P0 or P1 defects remain** in Staff Leave Management or Holiday Calendar.

## 2. Test Environment Details
- **Application:** Next.js 16.4.6 (`next build --webpack`, `next start -p 3099`), TypeScript 5.7.3.
- **Test Runners:** Vitest 5.1.2, `@electric-sql/pglite` 0.6.0 (PostgreSQL WASM), Playwright 1.64.1 + Google Chrome.
- **Database:** Production Supabase (`tgohtdzwehhjfahtgovq`) was **not** modified; migration `20261224110000_staff_leave_requests.sql` remains unexecuted on production.

## 3. Complete Role-wise Permission Matrix (Verified)
| Role | My Leaves | Apply / Cancel | Leave Approvals | Leave Reports | View Holidays | Modify Holidays |
|---|---|---|---|---|---|---|
| `super_admin` | PASS | PASS | PASS | PASS | PASS | PASS |
| `admin` | PASS | PASS | PASS | PASS | PASS | BLOCKED (403) |
| `counsellor` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `accountant` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `trainer` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `placement_coordinator` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `support` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `onboarding_team` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `consultant` | PASS | PASS | BLOCKED (403) | BLOCKED (403) | PASS | BLOCKED (403) |
| `student` | BLOCKED (403) | BLOCKED (403) | BLOCKED (403) | BLOCKED (403) | BLOCKED (403) | BLOCKED (403) |

## 4. Role-wise & E2E UAT Results
- **Super Admin UAT:** PASS (`tests/staff-leave-phase6-uat.test.ts`, `tests/holiday-calendar.test.ts`, `tests/staff-leave-phase5-validation.test.ts`).
- **Admin UAT:** PASS (views & approves/rejects within institute/tenant scope; self-approval blocked 403; holiday writes blocked 403).
- **All 7 Non-Approver Staff Roles UAT:** PASS (verified individually in `tests/staff-leave-phase6-uat.test.ts` — apply, view own, cancel pending, view holidays; blocked 403 from `/api/admin/leaves`, `/api/admin/leaves/summary`, and holiday writes).
- **Student UAT:** PASS (sidebar hidden, `/staff/leaves` & `/holidays` guarded, all leave & holiday APIs return 403, 0 leave/holiday notifications, RLS blocks direct SQL read/insert).
- **Complete E2E Workflow:** PASS (Consultant apply → PENDING → Admin approve → Calendar & Reports reflect APPROVED → Super Admin duplicate approve blocked 409; Rejection & Pending Cancel verified).

## 5. Database, RLS & Distributed Concurrency Results
- **PGlite PostgreSQL RLS (`tests/staff-leave-postgres-rls.test.ts`):** PASS (all 6 RLS policies, `CHECK` constraints, `trg_slr_prevent_overlap` advisory-lock overlap trigger, and clean `DROP TABLE`/`DROP FUNCTION` rollback verified).
- **Concurrent Approvals:** PASS (`Promise.all` returns `[200, 409]`).
- **Multi-Connection Live Staging Supabase:** **BLOCKED** — no separate staging Supabase project/branch is configured in this workspace.

## 6. Migration & Rollback Validation
- `supabase/migrations/20261224110000_staff_leave_requests.sql` creates only `public.staff_leave_requests` (+ `crm_private.prevent_overlapping_staff_leave()` trigger). Does not touch financial or consultant timesheet tables.
- Rollback verified in PGlite (`DROP TRIGGER`, `DROP FUNCTION`, `DROP TABLE` -> `to_regclass` = `null`).

## 7. Notification, Reports & CSV Validation
- **Notifications:** PASS (all 7 events verified; students excluded; confidential reasons/remarks omitted; duplicates prevented).
- **Reports & KPIs:** PASS (all 14 report views & KPI cards reconcile; half-day = `0.5`; distinct `staffOnLeaveToday`).
- **CSV Export & Timesheet Regression:** PASS (`buildCsvString` fixed in `lib/utils/timesheet-utils.ts` so numeric `-15.5` stays `-15.5`, leading zeros `'00123'` preserved, multiline text quoted, and `=SUM(A1:A2)` neutralized; `tests/consultant-timesheet.test.ts` 7/7 passed).

## 8. Performance Benchmarks (Synthetic In-Memory)
- 100 records: `0.37ms` list / `1.61ms` report
- 1,000 records: `1.25ms` list / `5.21ms` report
- 10,000 records: `3.58ms` list / `28.54ms` report
- *Note:* Live PostgreSQL HTTP latency benchmarks require a staging Supabase deployment.

## 9. BUG-SA-02 Baseline Investigation
- **Failing Test:** `tests/super-admin-bug-sa-02.test.ts > verifies that GET /api/placement/enrollments exists and does NOT return 404`
- **Expected vs Actual:** Expected `200`, received `500`.
- **Root Cause:** `app/api/placement/enrollments/route.ts` line 40 calls `await createServerSupabaseClient()` unconditionally, which invokes `cookies()` from `next/headers` outside a Next.js request async context during Vitest execution, throwing into the `catch` block (`500`).
- **Baseline Comparison:** Pre-existing baseline failure present before any Staff Leave Management changes.
- **Proposed Fix (Outside Leave Scope — Not Applied):** Guard `createServerSupabaseClient()` with `isLiveSupabaseEnabled()` (passing `undefined` when false) in `app/api/placement/enrollments/route.ts`.

## 10. Complete Regression Test Results
- `npm run typecheck`: **PASS** (0 errors)
- `npm test` (`vitest run`): **212 / 213 files passed (2,639 passed, 1 failed, 0 skipped)** — only `tests/super-admin-bug-sa-02.test.ts` failed (pre-existing).
- `npm run build`: **PASS** (verified in final build run).

## 11. Playwright Browser UAT Screenshots
12 real Chrome Playwright screenshots captured in `docs/audits/screenshots/phase6/` against `next start -p 3099`:
- `01-staff-my-leaves.png` (Consultant sidebar & My Leaves dashboard)
- `02-apply-leave-modal.png` (Apply for Leave modal)
- `03-admin-leave-approvals.png` (Admin sidebar & Leave Approvals)
- `04-super-admin-leave-approvals.png` (Super Admin Leave Approvals)
- `05-leave-reports-dashboard.png` (Leave Reports dashboard)
- `06-staff-holiday-calendar.png` (Staff read-only Holiday Calendar)
- `07-super-admin-holiday-calendar.png` (Super Admin Holiday Calendar with `+ Add Holiday` & legend)
- `08-add-holiday-modal.png` (Add Holiday modal)
- `09-student-sidebar-no-leave.png` (Student portal without Leave Management sidebar)
- `10-mobile-my-leaves.png`, `11-mobile-leave-approvals.png`, `12-mobile-holiday-calendar.png` (390x844 mobile views)
- *Note:* In `next start` with `.env.local` live Supabase enabled, synthetic Playwright cookies were rejected by live Supabase `profiles` lookup (`Unauthorized`), confirming fail-closed API security; full authenticated data-populated browser interactions require a staging Supabase user session.

## 12. Defect Register
| ID | Severity | Module | Issue | Status |
|---|---|---|---|---|
| `DEF-P6-01` | P2 | `lib/utils/timesheet-utils.ts` | `buildCsvString` prefixed `'` onto negative numbers (`-15.5`) | **Fixed & Retested** (`tests/staff-leave-phase6-uat.test.ts`) |
| `BUG-SA-02` | P2 (Baseline) | `app/api/placement/enrollments/route.ts` | `createServerSupabaseClient()` calls `cookies()` outside Next.js request scope in Vitest | **Documented (Outside Leave Scope)** |

## 13. Remaining Blockers & Production Readiness GO / NO-GO
- **Blockers:**
  1. `supabase/migrations/20261224110000_staff_leave_requests.sql` must be applied to staging/production Supabase.
  2. Live multi-connection Supabase staging RLS & authenticated browser E2E test requires a staging Supabase environment.
  3. Pre-existing `BUG-SA-02` test failure in placement enrollments.
- **Recommendation:** **CONDITIONAL GO for Phase 7 (Production Release Preparation)** — all Staff Leave Management & Holiday Calendar code, security, tests, and build checks are complete; resolve staging migration validation and `BUG-SA-02` sign-off prior to production cutover.
