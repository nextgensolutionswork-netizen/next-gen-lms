# Onboarding Role Redesign — Implementation & Verification Evidence Report

**Feature Branch:** `feature/onboarding-role-redesign`  
**Backup Branch:** `backup/before-onboarding-role-redesign-20261212` (`8a12588`)  
**Date:** 2026-12-12  
**Production Status:** **NO-GO** (Feature branch verified locally + Staging DB migration rehearsed; awaiting Preview UAT & explicit Production approval before merge/deploy)

---

## 1. Root-Cause Resolution of Data Discrepancies (Phase 16)

Live read-only production inspection (`tgohtdzwehhjfahtgovq`) confirmed:
- `students`: 147, `admissions`: 147, `onboarding_cases`: 147 (`145 pending`, `2 in_progress`, `0 completed`, `0 with assigned_staff_id`, `0 with due_date`)
- `onboarding_activities`: 0 rows
- `sap_server_allocations`: 294 rows (all `Pending Allocation`, `0` with `activated_at`, `0` with `valid_to`)

Fixes implemented:
1. **`canAccessOnboardingCase` (`lib/auth/rbac.ts`):** `onboarding_team` now accesses unassigned institute-scoped cases (`!caseRecord.assigned_staff_id || caseRecord.assigned_staff_id === user.id`) while still blocking cases assigned to other staff or other institutes.
2. **Never-Activated Servers Excluded from Renewals/Expired (`lib/services/onboarding-enterprise-service.ts`, `app/api/onboarding/enterprise/route.ts`):**
   - Fixed `remainingDays` defaulting to `0` when `valid_to` was empty, which previously caused all `Pending Allocation` rows to be counted as `upcomingServerRenewals`.
   - Fixed `summaryOnly=1` setting `totalServerRenewals: visibleAllocs.length` (294); now reads actual `sap_server_renewal_history` / `renewal_count`.
3. **Unique Customers vs Subscriptions:** Dashboard KPIs now report `uniqueServerCustomers`, `totalServerSubscriptions`, `serverOnlyCustomers`, `unassigned`, and `expiringToday` / `expiringIn3Days` / `expiringIn7Days`.

---

## 2. Additive Database Migration (Staging Applied Only)

- **Migration File:** `supabase/migrations/20261212160000_onboarding_canonical_server_customers.sql`
- **Staging Applied:** `mzkrvvnmmjcjygwllabn` via `apply_migration` (`{"success": true}`)
- **Production Applied:** **NO** (protected until explicit approval + backup window)
- **Changes:**
  - `public.sap_server_customers`: Canonical customer directory (`training_student` linked to `students(id)`, and `server_only` customers) with normalized mobile/email indexes for duplicate prevention.
  - `public.sap_server_allocations`: Nullable `student_id`, plus `customer_id`, `customer_type`, `customer_mobile`, `customer_email`, `sap_module`, `validity_package`, `renewal_count`, `payment_verified`, `payment_amount`, `assigned_staff_id/name`, `remarks`.
  - `public.sap_server_renewal_history`: Authoritative log of server activations, extensions, and renewals.
  - RLS policies using `crm_private.get_current_user_role()`.

---

## 3. Replaced UI, Sidebar, Services & Removed Obsolete Files

- **Removed:**
  - `components/onboarding/enterprise-onboarding-workspace.tsx`
  - `lib/services/onboarding-client.ts`
- **Added / Replaced:**
  - `lib/services/sap-server-customer-service.ts` (`identifyServerCustomer`, `createOrGetServerCustomer`, `createServerOnlyAllocation`)
  - `components/onboarding/types.ts`
  - `components/onboarding/onboarding-dashboard-view.tsx` (Sections A–D + Global Filters)
  - `components/onboarding/training-onboarding-view.tsx` (Student Register, Admissions Register, 7-Activity Matrix, Historical Reconciliation + `<Pagination>` + `downloadSafeCsv`)
  - `components/onboarding/server-management-view.tsx` (Canonical Customer Lookup, Server-Only Customer & Allocation Modal, Provision/Activate Modal, Send Details, CSV Export)
  - `components/onboarding/onboarding-tasks-and-reports-views.tsx` (`OnboardingTasksView`, `OnboardingReportsView`)
  - `components/onboarding/onboarding-workspace-shell.tsx`
  - `app/(dashboard)/onboarding/page.tsx`
  - `components/layout/sidebar.tsx` (Dark navy two-workflow navigation)

---

## 4. Verification Evidence

- **TypeScript (`npx tsc --noEmit`):** `0` errors
- **ESLint (`npm run lint -- --max-warnings=0`):** `0` errors, `0` warnings
- **Targeted Suites:** `5/5` files, `41/41` tests passed (`tests/onboarding-role-redesign.test.ts`, `tests/onboarding-api.test.ts`, `tests/onboarding-rbac-performance.test.ts`, `tests/global-pagination.test.ts`, `tests/super-admin-uat-stabilization.test.ts`)
- **Full Vitest Suite:** `189/190` files, `2,519/2,520` tests passed; 1 timing assertion (`HARDEN-PERF-02` p50 `121.97ms` vs `< 100ms` during parallel run; `103.55ms` vs `< 100ms` standalone on local Windows laptop CPU)
- **Production Build (`npm run build`):** Passed (`52/52` static pages + dynamic `/onboarding`, `/onboarding/[id]`, `/api/onboarding/enterprise`)
- **Git Diff Check (`git diff --check`):** Passed (`0` issues)
