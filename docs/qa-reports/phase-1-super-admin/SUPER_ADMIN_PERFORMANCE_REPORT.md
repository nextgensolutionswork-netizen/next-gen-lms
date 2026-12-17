# SUPER ADMIN PERFORMANCE REPORT (PHASE 1)

**Date:** 2026-12-17  
**Environment:** Local `next dev --webpack` (`http://localhost:3000`) connected to remote Supabase (`ap-southeast-2`)  

> **Note:** Page load timings below were captured on `next dev` (which includes first-hit route compilation) over a remote cloud database (`ap-southeast-2`). API latencies reflect warm/subsequent route calls to remote Supabase.

---

## 1. Key Performance Bottlenecks Identified

1. **Large Unpaginated API Payloads:**
   - `/api/onboarding` and `/api/onboarding/cases`: **434,093 bytes** (~434 KB) per request (`9,553 ms` / `8,553 ms`).
   - `/api/academics/sap-allocations`: **383,447 bytes** (~383 KB) per request (`3,595 ms`).
   - `/api/fees/receipts`: **166,081 bytes** (~166 KB) per request (`4,698 ms`).
   - `/api/dashboard/enhancements`: **44,470 bytes** (`15,471 ms` — slowest API endpoint!).
2. **Duplicate API Calls on Page Mount:**
   - `/crm/followups`: Calls `GET /api/counsellors?tenant=default` **3 times** on initial render.
   - `/ticketing`: Calls `GET /api/staff?roles=placement_coordinator,admin,super_admin,counsellor` **2 times** on initial render.
   - `/settings`: Calls `GET /api/users` **2 times** on initial render.
3. **Slow Health / Dashboard Endpoints:**
   - `/api/dashboard/enhancements`: `15,471 ms`
   - `/api/database/health`: `11,168 ms` (also `12,372 ms` when unauthenticated before returning `401` — health check runs DB work or cold-compiles before auth or slow auth check!)
   - `/api/dashboard/accountant`: `10,797 ms`
   - `/api/dashboard/metrics`: `8,658 ms`
4. **React Render-Loop / Effect Issues:**
   - `/academics/schedule`: `Maximum update depth exceeded` (4x) in `useEffect` causes repeated re-renders.
5. **Database Indexing & RLS Performance (Supabase Advisor):**
   - **85** unindexed foreign keys across `public.*` tables.
   - **62** RLS policies re-evaluating `auth.<fn>()` / `current_setting()` per row (`auth_rls_initplan`).

---

## 2. Recommendations
1. Add server-side pagination/projections to `/api/onboarding/cases`, `/api/academics/sap-allocations`, and `/api/fees/receipts` (reduce 166–434 KB payloads).
2. Deduplicate mount-time fetches in `/crm/followups`, `/ticketing`, and `/settings` (lift shared fetch or use SWR/React Query/request deduplication).
3. Fix `useEffect` dependency loop in `/academics/schedule`.
4. Add covering indexes for high-traffic foreign keys (`admissions`, `payments`, `onboarding_cases`, `sap_server_allocations`, `audit_logs`) and wrap `auth.uid()` in `(select auth.uid())` in RLS policies.
