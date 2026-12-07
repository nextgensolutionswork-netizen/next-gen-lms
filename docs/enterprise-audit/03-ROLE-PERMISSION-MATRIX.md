# 03 — Role-Permission Matrix & Authentication Audit (Phase 2)

**Branch Audited:** `main` (`7a41a2d`)  
**Primary Sources:** `lib/auth/rbac.ts`, `middleware.ts`, `components/layout/sidebar.tsx`, `app/api/auth/login/route.ts`, `lib/auth/credentials.ts`, `lib/auth/server-session.ts`, `lib/auth/payment-session.ts`

---

## 1. Discovered Roles (11 Total)

In addition to the 10 expected roles, **`consultant`** is configured in `lib/auth/rbac.ts`, `middleware.ts`, `components/layout/sidebar.tsx`, and `supabase/migrations/20261204_module_mock_interviews.sql`:

1. `super_admin`
2. `admin`
3. `counsellor_lead`
4. `counsellor`
5. `accountant`
6. `onboarding_team`
7. `support`
8. `trainer`
9. `placement_coordinator`
10. `student`
11. `consultant` *(discovered in codebase & DB constraint)*

---

## 2. Role-Permission Matrix (Expected vs. Actual Implementation)

| Role | Expected Access | Middleware Route Gate (`middleware.ts`) | RBAC (`lib/auth/rbac.ts`) | API Enforcement & Discrepancies |
|---|---|---|---|---|
| **Super Admin** (`super_admin`) | Full system, settings, users, finance, audit, `/todos` | Full access including `/todos`, `/settings`, `/users`, `/audit-logs` | `all:manage` + bypass in `hasPermission` & `authenticateApiRequest` | **Verified** in code & Vitest. |
| **Admin** (`admin`) | Full operational & user management (no `/todos`, cannot create/reset `super_admin`) | Blocked from `/todos`; allowed `/settings`, `/users`, `/audit`, `/accounts`, `/crm`, `/admissions`, `/onboarding`, `/academics`, `/placement`, `/support` | Full operational permissions; lacks `accounts:write`, `payments:create`, `expenses:*`, `all:manage` | **Note:** `admin` can access `/accounts/approvals` in middleware, and `payments/route.ts` allows `admin` to approve/reject/record payments despite `accounts:write` not being in `ROLE_PERMISSIONS.admin`. |
| **Counsellor Lead** (`counsellor_lead`) | CRM leads (team-scoped), admissions, operational fee collection, bank presets | Allowed `/crm`, `/admissions`; **BLOCKED** from `/accounts/*` (`middleware.ts:339` only checks `userRole === 'counsellor'`) | `crm:read/write/convert`, `admissions:read/write`, `courses:read`, `batches:read`, `students:read` (lacks `accounts:read`, `payments:create`) | **DEFECT (AUD-RBAC-01):** `counsellor_lead` is omitted from `middleware.ts:339` (`/accounts/*` operational desks) and `/api/settings/bank-accounts` (`allowedRoles` omits `counsellor_lead`). |
| **Counsellor** (`counsellor`) | Own CRM leads, admissions, operational fee entry (no approvals/expenses/reports) | Allowed `/crm`, `/admissions`, operational `/accounts/*`; 403 on `/accounts/approvals`, `/expenses`, `/vendors`, `/reports` | `crm:*`, `admissions:read/write`, `accounts:read`, `payments:create`, `students:read`, `courses:read`, `batches:read` | **Verified:** Separation of duties blocks counsellor from approving own payment (`payments/route.ts:171`). |
| **Accountant** (`accountant`) | Full `/accounts/*`, fee approvals, receipts, expenses, reports, SAP servers | Allowed `/accounts/*`, `/academics/sap-servers`; blocked from `/crm`, `/admissions`, `/onboarding`, `/placement`, `/settings` | `accounts:*`, `payments:create`, `receipts:*`, `expenses:read/write`, `vendors:*`, `reports:read`, `students:read` | **Note:** `expenses:approve` is only in `super_admin` in `ROLE_PERMISSIONS`. |
| **Onboarding Team** (`onboarding_team`) | `/onboarding` and `/academics/sap-servers` | Locked to `/onboarding/*`, `/academics/sap-servers`, `/certificate/verify` | `onboarding:read/write/activate/complete`, `students:read`, `courses:read`, `batches:read` | **DEFECT (AUD-RBAC-02):** `app/api/dashboard/metrics/route.ts:47` allows `onboarding_team` to fetch executive financial metrics even though middleware blocks them from `/dashboard`. |
| **Academic Support** (`support`) | `/support` doubts & `/academics/sap-servers` | Allowed `/support`, `/academics/sap-servers`; blocked from other `/academics/*`, `/accounts/*`, `/crm`, `/placement` | `doubts:*`, `support:reply`, `students:read`, `courses:read`, `batches:read`, `schedule:read` | **Verified** in middleware & `sap-allocations/route.ts`. |
| **Trainer** (`trainer`) | `/academics/*`, `/support` | Allowed `/academics/*`, `/support`; blocked from `/accounts/*`, `/crm`, `/admissions`, `/placement`, `/onboarding` | `courses:read`, `batches:read`, `schedule:*`, `attendance:*`, `assignments:*`, `assessments:*`, `doubts:*`, `mock_interviews:*` | **Risk:** `/api/attendance/sync-meeting` and `/api/conference/create-meeting` lack handler-level role checks. |
| **Placement** (`placement_coordinator`) | `/placement/*`, `/academics/mock-interviews` | Allowed `/placement/*`, `/academics/mock-interviews`; blocked from other `/academics/*`, `/accounts/*`, `/crm`, `/admissions` | `placements:*`, `placement:*`, `students:read`, `certificates:read/issue`, `mock_interviews:*` | **Verified** in `placement/jobs` & `placement/enrollments`. |
| **Consultant** (`consultant`) | `/academics/mock-interviews` | Allowed `/academics/mock-interviews`; blocked from other `/academics/*`, `/accounts/*`, `/crm`, `/placement` | `students:read`, `courses:read`, `batches:read`, `attendance:read`, `assignments:read`, `assessments:read`, `mock_interviews:*` | **Verified** in `mock-interviews/route.ts`. |
| **Student** (`student`) | `/portal`, own receipts/statements, `/certificate/verify` | Locked to `/portal/*`, `/accounts/receipts/[id]`, `/accounts/statements/[id]`, `/certificate/verify`; LMS access gated by `student_lms_access.enabled === true` | Read-only portal permissions + `doubts:write` | **DEFECT (AUD-FUNC-01/02):** In live Supabase serverless mode, `/api/academics/mock-interviews` (`route.ts:52`) and `/api/placement/enrollments` (`route.ts:34`) look up `store.students` in memory instead of querying Supabase, returning empty records or mismatched IDs for students. |

---

## 3. Authentication & Session Controls Summary

- **Login (`POST /api/auth/login`):** Validates CSRF origin (`validateCsrfOrigin`), delegates to `verifyUserCredentials`, issues `next_gen_auth_user` (`httpOnly: false`, `sameSite: 'lax'`, `secure: isProduction`) + HMAC-SHA256 `next_gen_auth_user_sig` (`httpOnly: true`).
- **Missing Login Rate Limit (AUD-SEC-02):** `POST /api/auth/login` does **not** call `checkRateLimit`.
- **Disabled / Pending Users:** `validateLoginPreflight` (`lib/auth/credentials.ts:5-15`), `middleware.ts:108`, and `authenticateApiRequest` (`lib/auth/server-session.ts:59`) all enforce `is_active !== false`.
- **Live E2E Role Logins:** **BLOCKED** — Staging Supabase `SUPABASE_SERVICE_ROLE_KEY` and test account credentials are not present in `.env.local`; production write/login tests were not executed per safety rules.
