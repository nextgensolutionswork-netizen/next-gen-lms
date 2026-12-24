# Phase 2 — Staff Leave Management Backend Implementation Report

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Date:** 2026-12-24  

---

## 1. Migration SQL (Prepared Only — NOT Executed on Production)
- File: `supabase/migrations/20261224110000_staff_leave_requests.sql`
- Creates **only one** table (`public.staff_leave_requests`) with `CHECK` constraints (`chk_slr_valid_dates`, `chk_slr_half_day`, `chk_slr_no_self_review`, `chk_slr_reject_remarks`), 3 performance indexes, and 6 RLS policies using `crm_private.get_current_user_role()` and `crm_private.get_current_user_tenant_id()`.

## 2. Final Table Structure (`public.staff_leave_requests`)
- `id` (`UUID PK`), `tenant_id` (`TEXT`), `institute_id` (`TEXT`), `employee_id` (`UUID FK -> profiles.id`), `employee_name` (`TEXT`), `employee_role` (`TEXT`)
- `leave_type` (`CASUAL | SICK | EARNED | UNPAID | OTHER`)
- `from_date` (`DATE`), `to_date` (`DATE`), `is_half_day` (`BOOLEAN`), `half_day_session` (`FIRST_HALF | SECOND_HALF | NULL`), `total_days` (`NUMERIC(4,1)`), `reason` (`TEXT`)
- `status` (`PENDING | APPROVED | REJECTED | CANCELLED`)
- `reviewed_by` (`UUID FK -> profiles.id`), `reviewed_by_name` (`TEXT`), `reviewed_at` (`TIMESTAMPTZ`), `review_remarks` (`TEXT`)
- `cancelled_at` (`TIMESTAMPTZ`), `cancellation_reason` (`TEXT`), `created_at` (`TIMESTAMPTZ`), `updated_at` (`TIMESTAMPTZ`)

## 3. RLS Policies
1. `Staff view own leave requests` (`SELECT`, `employee_id = auth.uid()`, same tenant, `role <> 'student'`)
2. `Staff view approved leave calendar` (`SELECT`, `status = 'APPROVED'`, same tenant, `role <> 'student'`)
3. `Staff apply own leave request` (`INSERT`, `employee_id = auth.uid()`, same tenant, `role <> 'student'`, `status = 'PENDING'`)
4. `Staff cancel own pending leave request` (`UPDATE`, `PENDING -> CANCELLED` for owner only, `role <> 'student'`)
5. `Management view tenant leave requests` (`SELECT`, `role IN ('super_admin', 'admin')`, same tenant)
6. `Management review pending leave requests` (`UPDATE`, `PENDING -> APPROVED | REJECTED`, `role IN ('super_admin', 'admin')`, `employee_id <> auth.uid()`)

## 4. Index Definitions
- `idx_slr_tenant_employee_status_date ON public.staff_leave_requests (tenant_id, employee_id, status, from_date DESC)`
- `idx_slr_tenant_status_created ON public.staff_leave_requests (tenant_id, status, created_at DESC)`
- `idx_slr_tenant_institute_dates ON public.staff_leave_requests (tenant_id, institute_id, from_date, to_date)`

## 5. Existing Services Reused
- `authenticateApiRequest` (`lib/auth/server-session.ts`)
- `hasPermission`, `isUserActive` (`lib/auth/rbac.ts`)
- `tenantId` (`lib/auth/tenant.ts`)
- `isValidYmd` (`lib/utils/kolkata-date.ts`)
- `recordAuditLog` (`lib/services/audit-service.ts`)
- `createAdminClient`, `isLiveSupabaseEnabled` (`lib/supabase/admin.ts`, `lib/supabase/db.ts`)
- `store` (`lib/services/data-store.ts`) & `store.holidays` (`lib/services/holiday-service.ts`)

## 6. API Endpoints Implemented
- `POST /api/staff/leaves` & `GET /api/staff/leaves`
- `GET /api/staff/leaves/[id]`
- `PATCH /api/staff/leaves/[id]/cancel`
- `GET /api/staff/leaves/calendar`
- `GET /api/admin/leaves`
- `POST /api/admin/leaves/[id]/approve`
- `POST /api/admin/leaves/[id]/reject`
- `GET /api/admin/leaves/summary`

## 7. Files Created and Modified
- **Migration:** `supabase/migrations/20261224110000_staff_leave_requests.sql`
- **Modified:** `types/index.ts`, `lib/auth/rbac.ts`, `lib/services/data-store.ts`
- **Created:** `lib/services/leave-service.ts`, 8 route files under `app/api/staff/leaves/*` and `app/api/admin/leaves/*`, `tests/staff-leave-management.test.ts`

## 8. Security Test Results
- `tests/staff-leave-management.test.ts`: **5/5 test blocks passed** (staff apply, admin/super_admin approve & reject with mandatory remarks, staff approval 403, self-approval 403, student 403, duplicate/overlap/invalid date blocks, holiday exclusion, half-day `0.5`, pending cancel, approved cancel 409, cross-tenant 404, cross-institute 403, concurrent approval `[200, 409]`, duplicate notification prevention, audit logging).
- `tests/holiday-calendar.test.ts`: **4/4 passed**.

## 9. Regression Test Results
- `npm run typecheck`: **Passed** (0 errors).
- `tests/consultant-timesheet.test.ts`: **7/7 passed**.
- `tests/fee-approval-desk-data-mapping.test.ts`: **25/25 passed**.
- `npm run build`: **Passed** (all routes compiled cleanly).

## 10. Performance Observations
- Server-side pagination (`range(start, start + pageSize - 1)` with max 100 rows/page) avoids full-table hydration.
- Atomic conditional updates (`.eq('status', 'PENDING')`) and per-ID mutex prevent concurrent approval races.

## 11. Migration Rollback Instructions
```sql
BEGIN;
DROP TABLE IF EXISTS public.staff_leave_requests;
NOTIFY pgrst, 'reload schema';
COMMIT;
```

## 12. Known Issues and Blockers
- **Pending Production Migration Execution:** `supabase/migrations/20261224110000_staff_leave_requests.sql` is prepared and ready, but has **not** been executed on production (`tgohtdzwehhjfahtgovq`) per the stop condition.

## 13. GO / NO-GO Recommendation
- **GO for Phase 3 (Frontend Dashboard & UI Implementation)** against the verified backend APIs.
- **Apply `20261224110000_staff_leave_requests.sql` to staging/production** when ready to enable live PostgreSQL persistence.
