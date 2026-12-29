# PHASE 7 — Staff & Roles (DEF-1) + Optimistic Concurrency (DEF-3) Report

**Repository:** `next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Production Supabase (`tgohtdzwehhjfahtgovq`):** **NOT accessed or modified**  
**Staging Supabase (`ltxlvevhjnnwfpyoegzr`):** **No migration executed** (proposed SQL kept unexecuted per instructions)  
**Git / Deploy:** No commit, push, merge, or deployment performed.  

---

## 1. Executive Summary

| Item | Status | Notes |
| --- | --- | --- |
| **DEF-1 (Staff & Roles — HIGH)** | **PASS** | UI buttons renamed to **Add Member**, default `'trainer'` removed, empty placeholder **Select User Role** enforced, inline validation + disabled submit, and `POST /api/users` rejects missing/empty/invalid roles with HTTP `400` and unauthorized `super_admin` escalation with HTTP `403`. |
| **DEF-3 (Optimistic Concurrency — MEDIUM)** | **PASS (Code + PGlite)** | Added `expected_updated_at` check (millisecond precision) in `admission-update-service.ts`, wired from `new-admission-modal.tsx`, with exact `409 Conflict` message. Prepared unexecuted SQL migration `supabase/proposed/20261229_phase7_transition_admission_course_atomic_occ.sql` that drops the old 15-arg overload and creates the single 16-arg `SECURITY INVOKER` function. |
| **TypeScript (`npm run typecheck`)** | **PASS** | Exit `0`, zero errors. |
| **Production Build (`npm run build`)** | **PASS** | Exit `0`, compiled in `31.2s`, `22/22` static pages generated. |
| **Regression Tests** | **PASS (39/39)** | `phase7-staff-roles-and-occ.test.ts` (10/10), `course-upgrade-downgrade-pricing.test.ts` (11/11), `phase3-course-transition-atomic-pglite.test.ts` (3/3), `admission-update-conversion.test.ts` (1/1), `admission-to-student-sync.test.ts` (14/14). |
| **Production Recommendation** | **NO-GO** | **DEF-2** (Vercel fair-use limit block) and **DEF-4** (authenticated 6-role browser UAT) remain open, and the Phase 7 SQL migration awaits approval for staging execution. |

---

## 2. Changed Files

1. [app/(dashboard)/users/page.tsx](file:///e:/my%20erp%20hub/next-gen-lms/app/(dashboard)/users/page.tsx)
   - Header button: `Add Staff Member` → **`Add Member`**.
   - Modal submit button: `Create User Account` → **`Add Member`**, disabled when `!role`.
   - Initial `role` state changed from `'trainer'` to `''` (`useState<UserRole | ''>('')`), reset to `''` on modal open and after creation.
   - Added `<option value="" disabled>Select User Role</option>`, `required`, and inline `roleError` message.
   - Guarded `isCourseRestrictedRole(role)` calls with `role &&`.
   - Existing role options, permissions, and Edit Member (`editRole`) unchanged.
2. [app/api/users/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/users/route.ts)
   - Added `VALID_USER_ROLES` set matching `types/index.ts`.
   - Removed all three `'trainer'` fallbacks (`role || 'trainer'`).
   - Returns HTTP **`400`** when `role` is missing, empty/whitespace, or not in `VALID_USER_ROLES`.
   - Preserves HTTP **`403`** when a non-`super_admin` attempts to create a `super_admin`.
3. [lib/services/admission-update-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/admission-update-service.ts)
   - Added `expected_updated_at?: string | null` to `AdmissionUpdatePayload`.
   - Exported `CONFLICT_STALE_ADMISSION_MESSAGE`:  
     `This admission was updated by another user. Refresh the admission and review the latest details before saving again.`
   - Added `isSameTimestampMs()` comparison **after** idempotency lookup (so identical completed retries still return prior result) and **before** any store mutation.
   - Computed monotonic `now = Math.max(Date.now(), prevUpdatedMs + 1)` so `admissions.updated_at` always advances.
   - Passed `p_expected_updated_at` to `transition_admission_course_atomic` and mapped `P0409` version conflicts to HTTP `409 Conflict` with `ADMISSION_VERSION_CONFLICT`.
   - Propagated `updated_at` returned by the RPC onto `updatedAdmission`.
4. [components/admissions/new-admission-modal.tsx](file:///e:/my%20erp%20hub/next-gen-lms/components/admissions/new-admission-modal.tsx)
   - Sends `expected_updated_at: editAdmission?.updated_at || null` on admission update PUT.
   - Handles HTTP `409` explicitly with the clear conflict refresh message.
5. [supabase/proposed/20261229_phase7_transition_admission_course_atomic_occ.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_phase7_transition_admission_course_atomic_occ.sql) *(NEW — **UNEXECUTED**)*
   - Explicitly drops the old 15-arg overload so no legacy/unsecured overload remains.
   - Creates the 16-arg `SECURITY INVOKER` function with `SET search_path = ''` and `service_role`-only `EXECUTE` grant.
   - Checks `p_expected_updated_at` (millisecond precision) *after* idempotency hit check and *after* locking `public.admissions FOR UPDATE`.
   - Advances `v_now` monotonically with `GREATEST(clock_timestamp(), COALESCE(v_adm.updated_at + interval '1 millisecond', clock_timestamp()))`.
   - Returns `'updated_at', v_now` in the JSONB result and preserves immutable `old_value.updated_at` in `audit_logs`.
6. [tests/phase7-staff-roles-and-occ.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/phase7-staff-roles-and-occ.test.ts) *(NEW)*
   - 10 tests covering DEF-1 API validation, DEF-3 service-layer OCC + idempotency + overpayment, and PGlite SQL overload-drop + `P0409` conflict verification.

---

## 3. Verification Results

- **`tests/phase7-staff-roles-and-occ.test.ts`:** **10/10 PASS**
  - Missing role → `400` (no default `'trainer'`)
  - Empty/whitespace role → `400`
  - Invalid role → `400`
  - `admin` assigning `super_admin` → `403`
  - Valid explicit role (`accountant`) → `200`, exact role saved
  - Stale `expected_updated_at` with *different* idempotency key → `409 Conflict`, exact message, zero overwrite of course/fee/consultant/audit count
  - Identical retry with *same* completed idempotency key after `updated_at` advanced → returns original saved result, zero duplicate audit
  - Retry after refreshing `expected_updated_at` (Personal → Normal downgrade) → succeeds with `signedBalance: -10000`, `overpaymentAmount: 10000`, `balanceStatus: 'overpayment'`
  - PGlite SQL: confirms `DROP FUNCTION` leaves strictly **1** overload (`pronargs = 16`, `prosecdef = false`)
  - PGlite SQL: stale `p_expected_updated_at` raises `P0409`; identical completed retry still returns saved result
- **Existing Regression Suites:** **29/29 PASS** (`course-upgrade-downgrade-pricing.test.ts` 11/11, `phase3-course-transition-atomic-pglite.test.ts` 3/3, `admission-update-conversion.test.ts` 1/1, `admission-to-student-sync.test.ts` 14/14).
- **`npm run typecheck`:** **PASS** (exit `0`).
- **`npm run build`:** **PASS** (exit `0`, `22/22` static pages).

---

## 4. Remaining Blockers

- **DEF-2 (HIGH — Staging Deployment Infra):** Vercel team `nextgensolutionswork-3370` fair-use limit block prevents updating Preview env vars to `ltxlvevhjnnwfpyoegzr` and deploying Preview.
- **DEF-4 (MEDIUM — Authenticated Browser UAT):** Dedicated staging credentials for all 6 roles (Counsellor, Counsellor Lead, Admin, Super Admin, Accountant, Consultant) are still needed for full Playwright browser UAT.
- **Staging SQL Rollout Gate:** [20261229_phase7_transition_admission_course_atomic_occ.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_phase7_transition_admission_course_atomic_occ.sql) is **unexecuted** and requires explicit approval before applying to staging `ltxlvevhjnnwfpyoegzr`.
- **Important Deploy Ordering Note:** Do **not** deploy the updated `admission-update-service.ts` against a live Supabase database until the 16-arg RPC migration has been applied (PostgREST will reject the extra `p_expected_updated_at` parameter against the old 15-arg function).

---

## 5. Production GO / NO-GO Recommendation

### **NO-GO** for Production

Both **DEF-1** and **DEF-3** are now resolved and validated locally (`39/39` tests, `typecheck` PASS, `build` PASS). Production remains **NO-GO** until:
1. Approved staging execution of `20261229_phase7_transition_admission_course_atomic_occ.sql` on `ltxlvevhjnnwfpyoegzr`.
2. **DEF-2** resolved (Vercel fair-use limit + Preview pointed to `ltxlvevhjnnwfpyoegzr`).
3. **DEF-4** completed (authenticated 6-role browser UAT with screenshots).
4. Separate explicit approval for production migration and deployment.
