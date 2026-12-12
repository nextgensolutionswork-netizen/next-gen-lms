# Phase 1 Audit & Dependency Impact Report — Onboarding Role Redesign

**Branch:** `feature/onboarding-role-redesign`  
**Backup Branch:** `backup/before-onboarding-role-redesign-20261212` (`8a12588`)  
**Date:** 2026-12-12

---

## 1. Live Production Data Discrepancy Root-Cause Analysis (Read-Only)

Observed on production `tgohtdzwehhjfahtgovq`:
- `students`: **147**
- `admissions`: **147**
- `onboarding_cases`: **147** (`145 pending`, `2 in_progress`, `0 completed`, `0 with assigned_staff_id`, `0 with due_date`)
- `onboarding_activities`: **0**
- `sap_server_allocations`: **294** (ALL `294` are `Pending Allocation`, `0` with `activated_at`, `0` with `valid_to`, `0 Active`)
- `sap_server_systems`: **12 active** (4 S/4HANA + 8 ECC)

### Exact Root Causes of Reported Contradictions

1. **Total Assigned (147) vs Total Students (0) & Pending Start (145) vs Pending Onboarding (0) & Overdue (125) vs Sidebar (0):**
   - `lib/auth/rbac.ts` `canAccessOnboardingCase()` restricted `onboarding_team` strictly to `Boolean(caseRecord.assigned_staff_id && caseRecord.assigned_staff_id === user.id)`.
   - Because all `147` cases had `assigned_staff_id = NULL`, `/api/onboarding/enterprise` returned `0` visible cases for `onboarding_team`, while the legacy `/api/onboarding/analytics` (`getOnboardingKpis`) or `admin` view returned `147` / `145` / `125` (computing overdue from `created_at` age rather than `due_date`).
2. **Pending Server Access (290/294) vs Total Server Renewals / Upcoming Renewals (290/294):**
   - `app/api/onboarding/enterprise/route.ts` line 220 set `totalServerRenewals: visibleAllocs.length` — counting every `sap_server_allocations` row (including never-activated `Pending Allocation` rows) instead of actual renewal records.
3. **Activity Tracker Showing Zero Counts:**
   - `onboarding_activities` table has `0` rows in production because historical cases had not been hydrated into `onboarding_activities` rows; queries reading raw `onboarding_activities` without hydration returned `0`.

---

## 2. File & Symbol Classification (`REMOVE` / `REPLACE` / `REUSE` / `PRESERVE`)

| Category | File / Asset | Reason & Dependency Impact |
|---|---|---|
| **REMOVE** | `components/onboarding/enterprise-onboarding-workspace.tsx` | Legacy monolithic workspace (1,976 lines). Replaced by modular components under `components/onboarding/`. Zero external consumers outside `app/(dashboard)/onboarding/page.tsx` and `tests/super-admin-uat-stabilization.test.ts` (update test). |
| **REMOVE** | `lib/services/onboarding-client.ts` | Legacy client wrapper for `/api/onboarding/analytics`, `/api/onboarding/backfill`, `/api/onboarding/cases/[id]`. Only imported by `app/(dashboard)/onboarding/page.tsx`. |
| **REPLACE** | `app/(dashboard)/onboarding/page.tsx` | Replace legacy dual-API page with unified Onboarding Team Workspace entry page. Preserve `/onboarding` URL. |
| **REPLACE** | `app/(dashboard)/onboarding/[id]/page.tsx` | Replace with redesigned Individual Student Onboarding Detail & 7-Activity Checklist page. |
| **REPLACE** | `components/layout/sidebar.tsx` (Onboarding section) | Replace Onboarding Team sidebar navigation with clean dark-navy two-workflow hierarchy (`Dashboard`, `Student Onboarding`, `SAP Server Management`, `Tasks & Reminders`, `Reports`). |
| **REUSE (Enhanced)** | `app/api/onboarding/enterprise/route.ts` & `lib/services/onboarding-enterprise-service.ts` | Reuse as the authoritative backend API & service for Training Onboarding, Server Management, Canonical Customer Identification, Tasks, and Reports; fix KPIs, `onboarding_team` institute-wide access, activity hydration, and renewal counting. |
| **REUSE (Enhanced)** | `lib/auth/rbac.ts` (`canAccessOnboardingCase`) | Allow `onboarding_team` to access authorized institute-scoped onboarding cases (including unassigned queue) instead of returning 0 when `assigned_staff_id` is NULL. |
| **REUSE** | `lib/services/onboarding-service.ts`, `app/api/onboarding/*` | Keep intact for `admission-service.ts`, `fee-workflow-service.ts`, cron reminders, and existing regression tests. |
| **REUSE** | `lib/services/sap-entitlement-service.ts`, `sap-lab-service.ts`, `sap-pricing-service.ts`, `app/api/academics/sap-allocations/route.ts`, `app/api/academics/sap-systems/route.ts` | Reuse 12-system catalog, pricing master, credential security, and provisioning/renewal logic; extend with server-only customer support. |
| **PRESERVE** | All DB tables & records (`students`, `admissions`, `onboarding_cases`, `sap_server_allocations`, `sap_server_systems`, `sap_server_pricing_master`, `payments`, `receipts`, `audit_logs`, `profiles`) | Zero deletions, zero resets; additive migration only. |
