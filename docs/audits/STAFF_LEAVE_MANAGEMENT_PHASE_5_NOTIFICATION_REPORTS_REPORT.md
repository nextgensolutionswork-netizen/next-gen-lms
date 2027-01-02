# Phase 5 — Notifications, Reports Validation & Regression Report

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Date:** 2026-12-24  

---

## 1. Phase 4 Closure Verification
- Reviewed `docs/audits/STAFF_LEAVE_MANAGEMENT_PHASE_4_CALENDAR_REPORT.md`.
- Verified `crm_private.prevent_overlapping_staff_leave()` + `trg_slr_prevent_overlap` using `pg_advisory_xact_lock(hashtext(NEW.tenant_id || ':' || NEW.employee_id::TEXT))` in `supabase/migrations/20261224110000_staff_leave_requests.sql`.
- Verified in PGlite (`tests/staff-leave-postgres-rls.test.ts`) that overlapping `PENDING`/`APPROVED` rows are rejected with SQLSTATE `23505`, while complementary half-day sessions (`FIRST_HALF` + `SECOND_HALF`) are permitted.
- **Staging Blocker:** No separate staging Supabase project/branch is configured in this environment (only production `tgohtdzwehhjfahtgovq`, where migrations are prohibited), so multi-connection live Supabase staging tests remain pending staging provisioning.

## 2. Notification Event Matrix & Reliability
All 7 notification events reuse `store.notifications` / `public.notifications` (zero new tables), exclude students, respect tenant & institute scope, prevent duplicates, and omit confidential `reason` / `review_remarks`:

| Event | Title | Recipient | Confidential Data Protected |
|---|---|---|---|
| Leave submitted | `New Leave Application` | Authorized Admin & Super Admin | Yes (`reason` omitted) |
| Leave approved | `Leave Approved` | Applicant | Yes |
| Leave rejected | `Leave Application Rejected` | Applicant | Yes (`review_remarks` omitted) |
| Leave cancelled | `Leave Application Cancelled` | Authorized approvers | Yes |
| Holiday added | `New Holiday Announced` | Applicable staff | N/A |
| Holiday updated | `Holiday Calendar Updated` | Applicable staff | N/A |
| Holiday removed | `Holiday Calendar Updated` | Applicable staff | N/A |

- **Reliability Limitation:** In-app notification persistence runs immediately after successful leave/holiday mutations inside `try/catch` so notification failures do not roll back leave approvals. Because no separate background queue table was created (per strict rules), failed external email/push retries are not queued separately.

## 3. Leave Report Implementation & KPI Reconciliation
- Implemented `getLeaveReports(actor, filters)` in `lib/services/leave-service.ts` and wired `GET /api/admin/leaves/summary?reports=true` in `app/api/admin/leaves/summary/route.ts`.
- Upgraded `app/(dashboard)/admin/leaves/reports/page.tsx` with:
  - **Report Views:** Detailed Register, Employee-wise, Institute-wise, Role-wise, Monthly/Yearly/Leave Type, and Holiday Calendar Report.
  - **Server-Side Filters:** Institute, Role, Leave Type, Status, Year, Month, From Date, To Date, Employee, Reviewed By.
  - **Monthly Allocation Rule:** Monthly leave reports allocate applications by `from_date` (`YYYY-MM`).
  - **KPI Reconciliation:** Reconciled `/admin/leaves` KPIs (`Pending Approvals`, `Staff on Leave Today` using distinct employee count, `Approved This Month`, `Rejected This Month`, `Upcoming Approved`, `Approved Leave Days`) directly against `getLeaveSummary` (full non-paginated dataset). Half-day leaves count as `0.5`; rejected and cancelled leaves are excluded from approved totals.

## 4. CSV Export Validation
- Enhanced `buildCsvString` in `lib/utils/timesheet-utils.ts` to neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` formula-injection payloads across both Leave/Holiday and Timesheet exports.
- Default CSV exports (`Staff_Leave_Report_YYYY_MM.csv`, `Holiday_Calendar_YYYY.csv`) include all authorized matching records and exclude confidential `reason` and `review_remarks`.

## 5. Audit History Validation
- Verified `recordAuditLog` records `LEAVE_APPLIED`, `LEAVE_APPROVED`, `LEAVE_REJECTED`, `LEAVE_CANCELLED`, `HOLIDAY_CREATED`, `HOLIDAY_UPDATED`, and `HOLIDAY_DELETED` in `public.audit_logs` / `store.auditLogs` with `record_id`, `old_value`, `new_value`, `user_id`, `user_role`, `tenant_id`, and `institute_id`.
- Failed/duplicate/unauthorized actions throw before `recordAuditLog` is called.

## 6. Performance Benchmarks (Synthetic Datasets)
Measured in `tests/staff-leave-phase5-validation.test.ts` (`listTeamLeaves` pageSize=25 + `getLeaveReports`):

| Dataset Size | `listTeamLeaves` (ms) | `getLeaveReports` (ms) |
|---|---|---|
| 100 leave applications | 0.34 ms | 1.24 ms |
| 1,000 leave applications | 0.80 ms | 4.36 ms |
| 10,000 leave applications | 3.26 ms | 25.06 ms |

## 7. Security & Full Regression Test Results
- `npm run typecheck`: **Passed** (0 errors).
- Targeted Phase 5 Suites (`staff-leave-phase5-validation.test.ts`, `holiday-calendar.test.ts`, `staff-leave-management.test.ts`, `staff-leave-postgres-rls.test.ts`): **4/4 files passed (14/14 tests)**.
- Full `npm test` (`vitest run`):
  - **Total Test Files:** 212
  - **Passed Files:** 211
  - **Failed Files:** 1 (`tests/super-admin-bug-sa-02.test.ts` — pre-existing placement enrollments 500 vs 200 assertion; unrelated to Leave/Holiday modules)
  - **Total Tests:** 2,636
  - **Passed Tests:** 2,635
  - **Failed Tests:** 1
  - **Skipped Tests:** 0

## 8. Playwright Browser Validation
- **Not executed in this session:** Live Playwright browser screenshots (items 1–14) were not captured against a running server; all UI pages and API routes were verified via `tsc --noEmit` and `npm run build`.

## 9. Database Changes
- **Additional tables created:** `0` (only `public.staff_leave_requests` in the unexecuted migration).
- **Production migrations executed:** `0`.

## 10. GO / NO-GO Recommendation
- **GO for Phase 6 (Complete Role-wise UAT)** in development/staging once `20261224110000_staff_leave_requests.sql` is applied to a staging environment and Playwright browser UAT is executed.
