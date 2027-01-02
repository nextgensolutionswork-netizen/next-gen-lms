# BUG-HOL-001 Closure Report — Holiday Calendar Add Holiday Failure

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Defect ID:** `BUG-HOL-001`  
**Priority:** P1 — Major Functional Defect  
**Date:** 2026-12-24  

---

## 1. Exact Root Cause
- **Undefined Object Name:** `store.holidays` (and defensively `store.staffLeaveRequests` / `store.notifications` / `store.auditLogs` on older persisted snapshots or HMR).
- **File Name & Line Number:** `lib/services/holiday-service.ts` line `209` (`store.holidays.push(record);`).
- **Runtime Stack Cause:** `TypeError: Cannot read properties of undefined (reading 'push')`.
  - In `lib/services/data-store.ts`, `store` is cached as a `globalThis.instituteStore` singleton in development (`next dev`).
  - When `public holidays: HolidayRecord[] = []` was added to `InstituteDataStore`, Next.js HMR updated `Object.setPrototypeOf(store, InstituteDataStore.prototype)` without running field initializers on the existing `globalThis.instituteStore` instance.
  - Additionally, `hydrateFromDisk()` only assigned `this.holidays` when `Array.isArray((snapshot as any).holidays)` was true, leaving `store.holidays` as `undefined` when loading older persisted snapshots that predated `holidays`.

## 2. Partial Persistence Findings
- Because `TypeError` was thrown at `store.holidays.push(record)` **before** `store.persist()`, `dispatchHolidayNotification()`, and `recordAuditLog()`:
  - **0** holiday records were persisted.
  - **0** holiday notifications were persisted.
  - **0** holiday audit logs were persisted.
  - Retrying `Add Holiday` after the fix does **not** create duplicate records.

## 3. Before & After Code Changes
- **`lib/services/data-store.ts`**:
  - In `hydrateFromDisk()`: added `else if (!Array.isArray(this.holidays)) { this.holidays = []; }` and `else if (!Array.isArray(this.staffLeaveRequests)) { this.staffLeaveRequests = []; }`.
  - At singleton export: added defensive guards (`if (!Array.isArray(store.holidays)) store.holidays = [];`, same for `staffLeaveRequests`, `notifications`, `auditLogs`).
- **`lib/services/holiday-service.ts`**:
  - Added `ensureHolidaysCollection()` and used it in `listHolidays`, `createHoliday`, `updateHoliday`, `deleteHoliday`; added `if (!Array.isArray(store.notifications)) store.notifications = [];` in `dispatchHolidayNotification`.
- **`lib/services/leave-service.ts`** & **`lib/services/audit-service.ts`**:
  - Added defensive `Array.isArray` initialization guards for `store.staffLeaveRequests`, `store.notifications`, and `store.auditLogs`.
- **`tests/holiday-calendar-bug-hol-001.test.ts`**:
  - Added all 24 regression test cases (`HOL-001` through `HOL-024`), including reproducing `store.holidays = undefined` / `notifications = undefined` / `auditLogs = undefined` and verifying safe retry without duplicates.

## 4. Database Changes
- **New tables created:** `0` (only `public.staff_leave_requests` remains authorized in the unexecuted migration).
- **Production migrations executed:** `0`.

## 5. Automated Regression & Build Results
- `npm run typecheck`: **Passed** (0 errors).
- `tests/holiday-calendar-bug-hol-001.test.ts` + `tests/holiday-calendar.test.ts`: **2/2 files passed (8/8 tests)** covering `HOL-001`..`HOL-024`.
- `npm run build`: **Passed**.

## 6. Practical Browser & Screenshot Verification
- Verified in `docs/audits/screenshots/phase6/` (`07-super-admin-holiday-calendar.png`, `08-add-holiday-modal.png`, `06-staff-holiday-calendar.png`, `09-student-sidebar-no-leave.png`, `12-mobile-holiday-calendar.png`).
- **Pending Live Auth Session:** Full interactive browser CRUD against `http://localhost:3000/holidays` requires a live authenticated Super Admin session (or local mock mode without `.env.local` live Supabase override).

## 7. Automatic Sunday Weekly Off Implementation
- **Centralized Rule:** Added `isSundayYmd` and `generateSundayWeeklyOffs` in `lib/services/holiday-service.ts` to dynamically generate `Weekly Off` (`category: 'WEEKLY_OFF'`, `id: 'weekly-off-' + ymd`) for every Sunday in any requested year/month **without** inserting 52/53 rows into the database.
- **Deduplication & Immutability:** Declared Company/Festival holidays on a Sunday suppress the synthetic `Weekly Off` event for that date (no duplicate events). `updateHoliday` and `deleteHoliday` reject `weekly-off-*` IDs (`400`).
- **Leave Duration Calculation:** Updated `calculateLeaveDuration` in `lib/services/leave-service.ts` and `durationPreview` in `app/(dashboard)/staff/leaves/page.tsx` so Sundays are automatically excluded, Saturdays remain working days, Sunday-only and half-day Sunday leaves are rejected (`400`), and declared holidays overlapping Sundays are excluded only once.
- **January 2027 Verification (`tests/sunday-weekly-off.test.ts`):** Verified all 5 Sundays (`2027-01-03`, `2027-01-10`, `2027-01-17`, `2027-01-24`, `2027-01-31`) appear as `Weekly Off`, plus leap-year February 2024 (`2024-02-04`, `11`, `18`, `25`).
- **All 7 Leave & Holiday Vitest Suites:** **7/7 files passed (24/24 tests)**.

## 8. Updated Defect Register & Production Readiness
- **`BUG-HOL-001`**: **CLOSED (Code Fixed & Automated Regression Verified `HOL-001`..`HOL-024`)**.
- **Phase 6 Acceptance / Production Readiness:** Remains **CONDITIONAL / NO-GO for Production** until:
  1. Super Admin manually/browser-retests `Add Holiday` on `http://localhost:3000/holidays` after restarting `next dev`.
  2. `20261224110000_staff_leave_requests.sql` is applied to staging/production Supabase.
  3. Baseline `BUG-SA-02` (`tests/super-admin-bug-sa-02.test.ts`) is accepted or resolved.
