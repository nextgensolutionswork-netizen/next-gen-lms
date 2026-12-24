# Phase 1 — Staff Leave Management: Existing Database & Codebase Audit

**Project:** Next-Gen LMS & CRM  
**Database:** Supabase PostgreSQL (`tgohtdzwehhjfahtgovq`)  
**Audit Type:** Read-Only Schema, RBAC, and Architecture Assessment  
**Date:** 2026-12-24  

---

## 1. Verified Existing Database Schema

Read-only inspection of `public` schema tables in Supabase (`tgohtdzwehhjfahtgovq`) and `supabase/migrations/` confirms:

- **No existing leave or staff attendance tables exist** (`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND (table_name ILIKE '%leave%' OR table_name ILIKE '%attendance%' OR table_name ILIKE '%holiday%' OR table_name ILIKE '%staff%')` returned `0` rows).
- **Verified core tables inspected:**
  - `public.profiles` (232 rows, RLS enabled): `id` (`uuid`), `email`, `full_name`, `role`, `phone`, `avatar_url`, `is_active`, `branch_id`, `assigned_course_ids`, `tenant_id`, `institute_id`, `allowed_institutes` (`ARRAY`), `tenant_wide_access` (`boolean`), `created_at`, `updated_at`.
  - `public.system_settings` (1 row, RLS enabled): `id`, `institute_name`, `tagline`, `address`, `phone`, `email`, `gst_number`, `default_currency`, `academic_year`, `receipt_prefix`, `invoice_prefix`, `timezone`, `enable_email_notifications`, `enable_sms_notifications`, `updated_at`, `authorized_bank_accounts` (`jsonb`).
  - `public.notifications` (16 rows, RLS enabled): `id`, `user_id`, `title`, `message`, `type`, `is_read`, `link`, `created_at`, `category`, `action_url`.
  - `public.audit_logs` (2,038 rows, RLS enabled): `id`, `user_id`, `user_email`, `module`, `action`, `record_id`, `payload` (`jsonb`), `ip_address`, `created_at`.
  - `public.consultant_timesheet_submissions` (0 rows, RLS enabled): `id`, `tenant_id`, `consultant_user_id`, `reporting_date`, `status`, `total_entries`, `total_minutes`, `submitted_at`, `reviewed_at`, `reviewed_by`, `reviewed_by_name`, `return_reason`, `idempotency_key`, `created_at`, `updated_at`.
  - `public.fee_workflow_state` (1 row, RLS enabled): `tenant_id`, `revision`, `snapshot` (`jsonb`), `updated_at` (explicitly dedicated to financial dual-ledger adapter — **must not** be mixed with staff leave data).
  - `public.student_access_rejoin_cases` (0 rows, RLS enabled): student-specific access revocation/rejoin workflow.
- **Verified RLS Policies (`pg_policies`):**
  - `profiles`: `profile_tenant_boundary`, `profiles_read_own_login`, `Staff can view staff profiles`, `Super Admins can manage all profiles`, `Users can view their own profile`.
  - `notifications`: `Users view own notifications` (`ALL`, `{public}`).
  - `audit_logs`: `Anyone can insert audit logs`, `Super Admin can view audit logs`, `crm_audit_anon_boundary`, `crm_audit_boundary`, `crm_audit_read`.
  - `system_settings`: `Public can view settings`, `Super Admin manage settings`.

---

## 2. Existing Table and Column Mapping

| Required Leave Field | Existing Table / Column | Assessment |
|---|---|---|
| Employee ID | `public.profiles.id` (`uuid`) | **REUSE AS-IS** (FK target) |
| Tenant ID | `public.profiles.tenant_id` (`text`) | **REUSE AS-IS** |
| Institute ID | `public.profiles.institute_id` / `allowed_institutes` | **REUSE AS-IS** (with `institute-service.ts`) |
| Leave Type | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| From Date & To Date | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Full-Day / Half-Day Leave | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Total Leave Days | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Leave Reason | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Application Date | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Approval Status | *None* (pattern in `consultant_timesheet_submissions.status`) | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Approved / Rejected By | `public.profiles.id` (FK) | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Approval Date & Remarks | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Cancellation Details | *None* | **NEW STRUCTURE ABSOLUTELY REQUIRED** |
| Holiday Exclusion / Calendar | `store.holidays` (`HolidayRecord` in `data-store.ts`) | **REUSE EXISTING SERVICE** (or `public.holidays` if persisted in DB) |

**Why existing tables cannot be reused for mutable leave requests:**
- `public.audit_logs` is append-only/immutable and cannot store mutable approval state (`Pending` → `Approved` / `Rejected` / `Cancelled`) or support indexed date-overlap queries.
- `public.fee_workflow_state` is strictly for financial ledgers.
- `public.system_settings` only stores single-row institute configuration.
- `public.consultant_timesheet_submissions` is scoped to consultant daily timesheets (`consultant_user_id`, `reporting_date`, `total_minutes`).

---

## 3. Reusable Application Services

- **Authentication & Session:** `authenticateApiRequest`, `getAuthenticatedUserFromRequest` (`lib/auth/server-session.ts`), `tenantId` (`lib/auth/tenant.ts`).
- **RBAC:** `hasPermission`, `isUserActive`, `ROLE_PERMISSIONS` (`lib/auth/rbac.ts`).
- **Approval Workflow Pattern:**
  - `app/api/fees/approvals/route.ts` and `lib/services/fee-approvals-query-service.ts` (server-side pagination, filtering, and RBAC — reuse pattern only, zero financial table coupling).
  - `reviewTimesheetSubmission` (`lib/services/timesheet-service.ts`) for atomic status transitions, mandatory rejection/return reasons, and notification dispatch.
- **Notifications:** `notification-service.ts` (`createNotification` / `notifications` table + `realtime-service.ts`).
- **Audit Logging:** `recordAuditLog` (`lib/services/audit-service.ts` -> `public.audit_logs`).
- **Date & Timezone Utilities:** `isValidYmd`, `getKolkataTodayYmd`, `resolveKolkataDateRange` (`lib/utils/kolkata-date.ts`).
- **Holiday & Institute Services:** `listHolidays` (`lib/services/holiday-service.ts`), `getInstitutes` / `resolveActiveInstitute` (`lib/services/institute-service.ts`).
- **UI & Sidebar:** `AppPageContainer`, `AppPageHeader`, `AppFilterBar`, `AppStatCard`, `AppEmptyState` (`components/ui/app-design-system.tsx`), `Modal` (`components/ui/modal.tsx`), `sidebar.tsx` (`components/layout/sidebar.tsx`).

---

## 4. Existing Role and Permission Mapping

Verified canonical roles in `lib/auth/rbac.ts` (`UserRole`):
- `super_admin`, `admin`, `accountant`, `counsellor`, `trainer`, `placement_coordinator`, `support`, `onboarding_team`, `consultant`, `student`.

**Verified Holiday Calendar Permissions (already implemented in `lib/auth/rbac.ts`):**
- `holidays:read`: All 9 internal staff roles (`super_admin`, `admin`, `accountant`, `counsellor`, `trainer`, `placement_coordinator`, `support`, `onboarding_team`, `consultant`).
- `holidays:write`: `super_admin` only.
- `student`: Neither `holidays:read` nor `holidays:write`.

**Required Leave Permissions (to be added to `Permission` & `ROLE_PERMISSIONS`):**
- `leave:apply` / `leave:read_own`: All 9 internal staff roles (`super_admin`, `admin`, `accountant`, `counsellor`, `trainer`, `placement_coordinator`, `support`, `onboarding_team`, `consultant`). Denied to `student`.
- `leave:read_team` / `leave:approve`: `admin` and `super_admin` only. Denied to all other staff and `student`.

---

## 5. Missing Functionality

1. Dedicated PostgreSQL persistence (`staff_leave_requests`) for durable multi-user leave applications, date-overlap checks, and approval/rejection/cancellation state.
2. Leave service (`lib/services/leave-service.ts`) with working-day / holiday-aware day-count calculation (`total_leave_days`), half-day validation, overlap prevention, and cancellation rules.
3. Leave API endpoints (`/api/leaves`, `/api/leaves/[id]`, `/api/leaves/[id]/review`).
4. Leave UI pages: Staff Leave Application & History (`/leaves` or `/staff/leaves`) and Admin/Super Admin Leave Approval Queue.
5. Sidebar navigation item for Leave Management (visible to all 9 staff roles, hidden from `student`).
6. Leave balance / holiday-exclusion integration (excluding configured holidays from `total_leave_days` when computing leave duration).

---

## 6. Recommended Leave Management Architecture

- **Service Layer:** `lib/services/leave-service.ts` enforcing:
  - Server-derived `employee_id = actor.id`, `tenant_id = tenantId(actor)`, `institute_id = actor.institute_id`.
  - Date validation (`from_date <= to_date`, `YYYY-MM-DD` in `Asia/Kolkata`).
  - Half-day rule (`is_half_day = true` requires `from_date === to_date` and counts as `0.5` days).
  - Overlap check against existing `PENDING` or `APPROVED` leaves for the same employee.
  - Status lifecycle: `PENDING` → `APPROVED` | `REJECTED` (Admin/Super Admin only, with mandatory remarks on rejection) and `PENDING` → `CANCELLED` (applicant only).
  - Notification dispatch to Admin/Super Admin on application and to applicant on approval/rejection.
  - Audit logging via `recordAuditLog` (`module: 'LeaveManagement'`).
- **API Layer:**
  - `GET /api/leaves`: Staff sees own leaves; Admin/Super Admin can filter team leaves within tenant/institute scope; `student` receives `403`.
  - `POST /api/leaves`: Any active non-student staff role; `student` receives `403`.
  - `PATCH /api/leaves/[id]` (cancel own pending leave) & `POST /api/leaves/[id]/review` (`APPROVE` / `REJECT`, `admin` and `super_admin` only; `403` for all other roles).

---

## 7. Holiday Calendar Integration Approach

- Reuse `listHolidays(actor, ...)` from `lib/services/holiday-service.ts` to:
  1. Display upcoming holidays on the Leave Application form so staff do not apply on non-working holidays.
  2. Optionally exclude matching holiday dates (scoped by `tenant_id` and `institute_id`) when calculating `total_leave_days` for full-day multi-day leave ranges.
- Keep `holidays:write` strictly restricted to `super_admin`, while `admin` and all other staff retain read-only access and `student` remains completely blocked.

---

## 8. Database Changes Required (Proposal Only — NOT Executed)

**Classification:** `NEW STRUCTURE ABSOLUTELY REQUIRED` for `staff_leave_requests` (and optionally `holidays` if PostgreSQL persistence is approved for Holiday Calendar).

- **Proposed Table Name:** `public.staff_leave_requests`
- **Minimum Required Columns:**
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `tenant_id TEXT NOT NULL DEFAULT 'default'`
  - `institute_id TEXT`
  - `employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
  - `employee_name TEXT NOT NULL`
  - `leave_type TEXT NOT NULL CHECK (leave_type IN ('CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'))`
  - `from_date DATE NOT NULL`
  - `to_date DATE NOT NULL`
  - `is_half_day BOOLEAN NOT NULL DEFAULT false`
  - `half_day_session TEXT CHECK (half_day_session IS NULL OR half_day_session IN ('FIRST_HALF', 'SECOND_HALF'))`
  - `total_days NUMERIC(4,1) NOT NULL CHECK (total_days > 0)`
  - `reason TEXT NOT NULL`
  - `status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'))`
  - `reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL`
  - `reviewed_by_name TEXT`
  - `reviewed_at TIMESTAMPTZ`
  - `review_remarks TEXT`
  - `cancelled_at TIMESTAMPTZ`
  - `cancellation_reason TEXT`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- **Required Indexes:**
  - `(tenant_id, employee_id, status, from_date DESC)`
  - `(tenant_id, status, created_at DESC)`
  - `(tenant_id, institute_id, from_date, to_date)`
- **RLS Requirements:**
  - `SELECT`: `employee_id = auth.uid()` OR (`crm_private.get_current_user_role() IN ('admin', 'super_admin')` within tenant/institute scope); explicitly deny `student`.
  - `INSERT`: `employee_id = auth.uid()` AND `crm_private.get_current_user_role() <> 'student'`.
  - `UPDATE`: Applicant can cancel own `PENDING` request; `admin`/`super_admin` can `APPROVE`/`REJECT` `PENDING` requests within tenant/institute scope.
- **Migration & Rollback Strategy:**
  - Additive `CREATE TABLE IF NOT EXISTS` + `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` migration; rollback via `DROP TABLE IF EXISTS public.staff_leave_requests;`.

---

## 9. Security and Performance Risks

- **Self-Approval Risk:** Prevent `admin` from approving their own leave request if business policy requires peer/Super Admin review (or enforce `actor.id !== leave.employee_id` for `admin`, allowing `super_admin` override if needed).
- **Institute Scope Bypass:** Non-`super_admin` `admin` users with `institute_id` set must only view/approve leave requests belonging to their `institute_id` (and `tenant_id`).
- **Student Leakage:** Enforce `role !== 'student'` in RBAC, API routes, sidebar, page component, and RLS.
- **Performance:** Use indexed `(tenant_id, employee_id, from_date, to_date)` overlap checks and server-side pagination (default 25 rows/page) for the approval queue.

---

## 10. Proposed Implementation Phases

1. **Phase 2A (Database Migration — Pending Approval):** Approve and apply `public.staff_leave_requests` (and optionally `public.holidays`) with RLS and indexes.
2. **Phase 2B (RBAC & Service Layer):** Add `leave:*` permissions to `types/index.ts` and `lib/auth/rbac.ts`; implement `lib/services/leave-service.ts` with holiday-aware day calculation, overlap checks, notifications, and audit logging.
3. **Phase 2C (APIs & UI):** Implement `/api/leaves`, `/api/leaves/[id]`, `/api/leaves/[id]/review`, sidebar navigation, Staff Leave portal, and Admin/Super Admin Approval Queue.
4. **Phase 2D (Testing & Verification):** Add Vitest RBAC/isolation/workflow tests and run `typecheck`, `test`, and `build`.

---

## 11. GO / NO-GO Recommendation

**CONDITIONAL GO (Pending Schema Approval):**  
- **GO** for implementing the RBAC, service layer, APIs, and UI using existing auth, audit, notification, and Holiday Calendar services **once** the `public.staff_leave_requests` table migration is approved.
- **NO-GO** for persisting live multi-user leave approvals into any existing core LMS table (`audit_logs`, `system_settings`, `fee_workflow_state`, or `consultant_timesheet_submissions`), as none of them can safely store mutable staff leave records without corrupting their original purpose.
