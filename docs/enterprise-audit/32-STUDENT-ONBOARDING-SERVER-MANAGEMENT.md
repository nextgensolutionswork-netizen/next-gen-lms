# 32 — Enterprise Student Onboarding & SAP Server Management

**Date:** 2026-12-11  
**Branch:** `fix/onboarding-student-search-auth-20261209`  
**Status:** Implemented locally and verified; pending live database backup and explicit deployment approval.

---

## 1. Existing System Audit
- **Existing Foundation Reused**:
  - `onboarding_cases` and `onboarding_audit_logs` (`supabase/migrations/006_onboarding_team_and_cases.sql`)
  - `lib/services/onboarding-service.ts` (`ensureOnboardingCaseForAdmission`, `getOnboardingCases`, `getOnboardingKpis`)
  - `lib/services/sap-entitlement-service.ts`, `lib/services/sap-lab-service.ts`, `lib/services/sap-pricing-service.ts`
  - `lib/utils/sap-server-catalog.ts` (12-system catalog) & `lib/utils/payment-categories.ts` (authoritative pricing)
  - `lib/services/notification-service.ts` (`sendResendEmail`, `buildStudentWelcomeEmailHtml`)
  - `lib/services/audit-service.ts` (`recordAuditLog`)
- **Gaps Addressed**:
  - Added `2 PM` to `NORMAL_BATCH_TIMING_OPTIONS` (`lib/utils/batch-slots.ts`) alongside `Personal Training — Default, 9 AM, 10 AM, 11 AM, 12 PM, 3 PM, 4 PM`.
  - Extended `OnboardingCase` with student/admission sync fields (`lms_id`, `training_type`, `admission_date`, `counsellor_id/name`, `consultant_id/name`, `sap_package`, `completion_percentage`) and the 7 mandatory activities.
  - Added Server Renewal Register, Historical Student Reconciliation Report, and deduplicated reminder engine.

## 2. Implemented Workflow & Seven Mandatory Activities
1. **Batch Assignment (`batch_assignment`)** — Auto-assigns Personal Training batch for Personal Training courses; supports `9 AM`, `10 AM`, `11 AM`, `12 PM`, `2 PM`, `3 PM`, `4 PM` for Normal Training; auto-completes when valid batch assignment exists.
2. **Welcome Notification & Onboarding Kit (`welcome_notification`)** — Reuses `sendResendEmail`, tracks `pending` / `queued` / `sent` / `delivered` / `failed`, deduplicates automatic sends, supports manual resend, and never marks failed deliveries as completed.
3. **Google Drive / LMS Access (`drive_lms_access`)** — Tracks Drive access, LMS account creation, LMS access enabled, learning material access, and explicit confirmation separately; permits `not_applicable` only with business justification.
4. **SAP Server Access (`sap_server_access`)** — Integrates with `/academics/sap-servers` (`Allocate & Activate` enabled for `onboarding_team`, `support`, `admin`, `super_admin`), auto-completes when all required SAP allocations are active.
5. **Class & Consultant Assignment (`class_consultant_assignment`)** — Validates consultant course scope (`canAccessCourse`) and institute scope (`canActorAccessInstitute`), and syncs to Student & Admission records.
6. **WhatsApp Community (`whatsapp_community`)** — Tracks community name, invite link, sent date, manual membership confirmation, and remarks.
7. **WhatsApp Batch Group (`whatsapp_batch_group`)** — Automatically suggests group name/link from institute, course, and batch (`suggestWhatsAppBatchGroup`), requiring manual confirmation.

## 3. Activity Status Rules & Completion Calculation
- Supported statuses: `pending`, `in_progress`, `completed`, `blocked`, `not_applicable`.
- Applicable activities exclude `not_applicable`; `completion_percentage = round((completed / applicable) * 100)`.
- Overall status: `blocked` if any applicable activity is blocked; `completed` only when all applicable activities are completed; `in_progress` if partially completed/in progress; otherwise `pending`.
- Reverting or blocking an activity automatically reopens a previously completed case.

## 4. RBAC Permission Matrix
| Action | Super Admin / Admin | Onboarding Team | Trainer / Consultant | Accountant | Student |
|---|---|---|---|---|---|
| View Onboarding Dashboard & Register | Full (tenant) | Assigned / Institute scoped | Denied (403) | Denied (403) | Denied (403) |
| Update 7 Onboarding Activities | Allowed | Allowed (assigned cases) | Denied (403) | Denied (403) | Denied (403) |
| Allocate & Activate Complimentary SAP | Allowed | Allowed (tenant/institute scoped) | Denied (403) | Denied (403) | Denied (403) |
| Manage SAP Server Master / Pricing | Allowed | Denied (403) | Denied (403) | Denied (403) | Denied (403) |
| Approve Payments / Modify Balances | Denied (Accountant) | Denied (403) | Denied (403) | Allowed | Denied (403) |

## 5. Server Entitlement & Renewal Rules
- **Complimentary**: SAP ECC = `3 Months`, SAP S/4HANA = `1 Month`, prevented from duplicate consumption per enrollment.
- **Paid Pricing (Authoritative)**: ECC (`1m ₹500`, `3m ₹1,000`, `6m ₹1,800`, `1y ₹3,500`), S/4HANA (`1m ₹1,000`, `3m ₹2,500`, `6m ₹4,500`, `1y ₹8,000`). Requires accountant-verified payment (`applied_payment_ids.length > 0`).
- **Renewal Register**: Tracks `Active`, `Expiring Soon`, `Expired`, `Renewal Requested`, `Payment Pending`, `Renewal Pending Activation`, `Renewed` with filters for Today, 7d, 15d, 30d, Expired, and Renewed This Month.

## 6. Database Schema Changes (Pending Approval)
- Prepared additive migration: `supabase/migrations/20261211000000_enterprise_onboarding_activities_and_notifications.sql`
  - Extends `public.onboarding_cases` with `lms_id`, `training_type`, `admission_date`, `counsellor_id`, `counsellor_name`, `consultant_id`, `consultant_name`, `sap_package`, `completion_percentage`, `institute_id`, `institute_name`, `tenant_id`.
  - Creates `public.onboarding_activities`, `public.onboarding_activity_history`, and `public.onboarding_notifications` with unique constraints, indexes, and RLS policies.
- **Backup Status & Pending Migrations**: Not yet applied to production; held pending verified PITR backup and explicit approval (alongside `20261208180000_sap_server_master_revised_config.sql` and `20261208200000_user_multi_course_scope_mapping.sql`).

## 7. Modified & Created Files
- `supabase/migrations/20261211000000_enterprise_onboarding_activities_and_notifications.sql` (new)
- `types/index.ts`
- `lib/utils/batch-slots.ts`
- `lib/services/data-store.ts`
- `lib/services/onboarding-service.ts`
- `lib/services/onboarding-enterprise-service.ts` (new)
- `app/api/onboarding/enterprise/route.ts` (new)
- `components/layout/sidebar.tsx`
- `components/onboarding/enterprise-onboarding-workspace.tsx` (new)
- `app/(dashboard)/onboarding/page.tsx`
- `app/(dashboard)/onboarding/[id]/page.tsx` (new)
- `tests/enterprise-onboarding-server-management.test.ts` (new)
- `tests/course-based-batch-assignment.test.ts`
- `tests/crm-lead-admissions-batch-enhancements.test.ts`
- `tests/onboarding.test.ts`

## 8. Verification Results
- `npx tsc --noEmit`: **Passed** (`0` errors).
- `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings).
- `git diff --check`: **Passed** (`0`).
- Targeted Enterprise Onboarding & Batch/SAP suite (`4/4` files, `31/31` tests passed; plus `3/3` updated regression files, `56/56` tests passed).
- Full Vitest run (`--minWorkers=1 --maxWorkers=2`): `182/185` files, `2,498/2,501` tests passed prior to updating the 2 `2 PM` / `in_progress` test expectations and re-verifying all 3 files (`56/56` passed, including `HARDEN-PERF-02` under single-worker verification).
- `npm run build`: Verified after final code edit.

## 9. Deployment, Rollback & Remaining Blockers
- **Rollback Plan**: Additive schema changes and isolated `/api/onboarding/enterprise`, `/api/onboarding/reminders/cron`, and `/onboarding/[id]` routes allow safe code rollback via `git revert` without dropping tables or mutating historical student/SAP/financial records.
- **Remaining Blockers**: Live PITR backup verification, production migration approval, authenticated staging E2E + live UI screenshot verification, production cron schedule activation approval, and explicit approval to merge/deploy.

---

## 10. Final Production Readiness Audit Addendum (2026-12-11)
- **Git Branch & Backup**:
  - Working branch: `fix/onboarding-student-search-auth-20261209` (based on `0a3d3fa`).
  - Backup branch created: `backup/enterprise-onboarding-audit-20261211`.
  - All 12 existing stashes (`stash@{0}`–`stash@{11}`) preserved untouched.
- **Database Migration Rehearsal (`PGlite` Isolated PostgreSQL)**:
  - Rehearsed `006_onboarding_team_and_cases.sql` followed by two idempotent executions of `20261211000000_enterprise_onboarding_activities_and_notifications.sql` in isolated `PGlite`.
  - Verified pre-existing `onboarding_cases` preservation (`ONB-HIST-0001`), default `completion_percentage = 0`, `UNIQUE (case_id, activity_key)` constraint enforcement, foreign keys, indexes, and RLS policies.
- **Notification Scheduler (`app/api/onboarding/reminders/cron/route.ts`)**:
  - Implemented `POST /api/onboarding/reminders/cron` (secured by `CRON_SECRET` Bearer auth or `super_admin`/`admin` session) and `GET /api/onboarding/reminders/cron` (execution history), with `Asia/Kolkata` timezone, concurrent execution lock (`409`), failed-notification retry (`retry_count < 3`), and `7/3/1/0`-day SAP expiry + overdue reminders.
  - Production cron scheduling remains **inactive** (not wired into `vercel.json`) pending explicit production approval.
- **Complete Verification Evidence**:
  - `npx tsc --noEmit`: **Passed** (`0` errors).
  - `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings).
  - `git diff --check`: **Passed** (`0`).
  - Targeted audit + previous 4 regression files (`enterprise-onboarding-audit-comprehensive`, `crm-leads-api-access`, `sap-pending-activation-workflow`, `student-enrollment-enhancements`, `super-admin-uat-stabilization`): **5/5 files passed, 47/47 tests passed**.
  - **Full Vitest regression** (`npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2 --reporter=verbose`): **186/186 test files passed, 2,507/2,507 tests passed, 0 failed, 0 skipped**.
  - `npm run build`: **Passed** (`53/53` static pages + dynamic routes `/onboarding/[id]`, `/api/onboarding/enterprise`, `/api/onboarding/reminders/cron`, exit code `0`).
  - **Measured API Performance (`tests/enterprise-onboarding-audit-comprehensive.test.ts`)**:
    - Onboarding Dashboard (`/api/onboarding/enterprise`): `p50 = 119.6 ms`, `p95 = 156.67 ms` (target `< 2000 ms`).
    - Student Search (`/api/students?lean=true`): `p50 = 174.06 ms`, `p95 = 228.8 ms` (target `< 500 ms`).
  - **Live UI Screenshots**: Not captured in this CLI-only environment; live authenticated Staging/Production visual & E2E verification remains a pre-deployment gate.
- **Production Recommendation**: **NO-GO FOR DIRECT PRODUCTION DEPLOY UNTIL PRE-DEPLOY GATES COMPLETE** (Code & automated regression are **GO / VERIFIED** at `187/187` files & `2,511/2,511` tests on `release/enterprise-onboarding-20261211`; production deployment awaits verified `pg_dump` backup + isolated restore, Staging Preview UAT sign-off, pending migration approval, and explicit release approval).

---

## 9. Release Candidate Freeze & Phase 2 Gap Audit (`ae51b25`)
- **Freeze Branch**: `release/enterprise-onboarding-20261211` (`ae51b25`), backup branch `backup/enterprise-onboarding-final-verified-20261211`, `origin/main` divergence `0` commits ahead.
## 10. Six-Gap Remediation & Release Hardening (`fix(onboarding): resolve final six release gaps and harden reporting security`)
- **All 6 Phase 2 Gaps Resolved**:
  1. **Spreadsheet Formula Injection (`P0`)**: Added `sanitizeSpreadsheetFormula()`, `buildSafeCsv()`, and `downloadSafeCsv()` in `lib/utils/excel-export.ts`, integrated into `lib/utils/formatters.ts`, `components/onboarding/enterprise-onboarding-workspace.tsx`, and `app/(dashboard)/academics/sap-servers/page.tsx`.
  2. **Bulk Reassignment History**: `bulkAssignHistoricalOnboarding()` now pre-validates all cases atomically, requires a mandatory `reason` when changing an existing owner, appends `reassignment_history`, and records `ONBOARDING_OWNER_REASSIGNED` / `HISTORICAL_BULK_ASSIGNED` audit logs.
  3. **Inactive Employee Prevention**: `updateEnterpriseActivity()` (`assigned_staff_id`) and `bulkAssignHistoricalOnboarding()` reject inactive (`is_active === false`), missing, unauthorized-role, or cross-institute/cross-tenant employees.
  4. **Server Renewal Attribution**: `employeePerformance.serverRenewals` credits verified non-duplicate renewals from `renewal_history` to `renewed_by_id` (or `Unattributed` if missing).
  5. **Performance Filters**: `GET /api/onboarding/enterprise` validates `instituteId`, `employeeId`, `courseId`, `dateFrom`, `dateTo` (`400` on invalid date/range, `403` on unauthorized institute).
  6. **Server-Side Pagination & Search**: Added `queryEnterpriseRegisterCases()` returning `registerPagination` (`25`/`50`/`100`, deterministic `id` tie-breaker) with `latestEnterpriseReqSeq` stale-response protection in `EnterpriseOnboardingWorkspace`.
- **Migration Impact**: Zero additional migrations required; reuses existing CAS snapshot, `audit_logs`, and `20261211000000` schema.
- **Full Verification**: `188/188` test files (`2,514/2,514` tests), `0` TS errors, `0` ESLint errors/warnings, `53/53` static pages built.
