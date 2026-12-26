# Holiday Calendar Data Saving Fix Report

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Page:** `http://localhost:3000/holidays`  
**Date:** 2026-12-24  
**Database / Migrations Modified:** **NONE** (Zero new tables or production changes)

## 1. Exact Root Causes Identified

### Root Cause #1 — `holidays` Missing from `PersistentStorageAdapter.buildSnapshotPayload()` (Confirmed Persistence Bug)
- In `lib/services/persistent-storage-adapter.ts`, `InstituteDataSnapshot` and `buildSnapshotPayload()` completely **omitted `holidays`**.
- Every time `createHoliday()`, `updateHoliday()`, or `deleteHoliday()` ran, it mutated `store.holidays` in memory and called `store.persist()`, which wrote `data/institute_store.json` **without `holidays`**.
- On the next request / HMR / restart, `listHolidays()` called `store.hydrateFromDisk()`, which loaded the snapshot without `holidays` — silently losing saved holidays.

### Root Cause #2 — Debounced `store.persist()` Instead of Synchronous `store.persistSync()`
- `lib/services/holiday-service.ts` called `store.persist()` (debounced `200ms`) instead of `store.persistSync()`, allowing immediate `GET /api/holidays` reads to race ahead of disk writes and failing to surface persistence errors to the caller.

### Root Cause #3 — Browser Session Role in Screenshot (`media_1798107730213_0bd6e9d5.jpg`)
- The uploaded screenshot shows the logged-in user is **`Mohan Reddy` (`mohanreddyc.erp@gmail.com`, role: `counsellor` / Sales)** — **NOT Super Admin** (`Dilip Palukuri`, `dilip.palukuri@gmail.com`).
- By RBAC design, `counsellor` is strictly read-only on `/holidays`, so the **Add Holiday**, **Edit**, and **Delete** controls are intentionally hidden.

### Root Cause #4 — No Supabase Table/Column Exists for Holidays (Production Serverless Limitation)
- Live Supabase (`tgohtdzwehhjfahtgovq`) has **no `holidays` table** and **`public.system_settings` has no `holidays` column**.
- Local disk persistence (`data/institute_store.json`) is now **fixed and verified** for `localhost:3000` / single-host restarts.
- **For multi-instance Vercel production persistence**, an approved additive Supabase schema change (e.g., `holidays jsonb` column on `public.system_settings` or an approved `public.holidays` table) is still required.

## 2. Files Modified
1. `lib/services/persistent-storage-adapter.ts` — Added `holidays?: any[]` to `InstituteDataSnapshot` and `holidays: (state as any).holidays || []` to `buildSnapshotPayload()`.
2. `lib/services/holiday-service.ts` — Switched `createHoliday()`, `updateHoliday()`, and `deleteHoliday()` to `store.persistSync()` with in-memory rollback and HTTP `500` `HolidayError` if persistence returns `false`.
3. `tests/holiday-save-persistence.test.ts` — New disk round-trip persistence test (Jan 2027 create, reload, 5 automatic Sundays, update, reload, delete, reload).
4. `tests/holiday-calendar-bug-hol-001.test.ts` — Added `store.persistSync()` in `beforeEach` so test runs start from a clean disk snapshot now that holidays genuinely persist.

## 3. Verification Results
- **Holiday Calendar Tests (`4/4` files, `12/12` tests):** **PASS** (`tests/holiday-save-persistence.test.ts`, `tests/holiday-calendar.test.ts`, `tests/holiday-calendar-bug-hol-001.test.ts`, `tests/sunday-weekly-off.test.ts`).
- `tests/holiday-calendar-bug-hol-001.test.ts` even *initially* caught `409 Conflict` duplicate after the fix because the previously created holiday actually persisted to disk across `beforeEach` — proving the fix works end-to-end!

## 4. Production Readiness Status
- **Localhost (`http://localhost:3000/holidays`):** **FIXED & VERIFIED** (sign in as **Super Admin `dilip.palukuri@gmail.com`** to see Add/Edit/Delete controls).
- **Vercel Serverless Production:** **BLOCKED** pending approval to add durable Supabase persistence (no new tables or production migrations executed here).
