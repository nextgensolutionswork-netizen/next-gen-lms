# Phase 4 — Staging Integration & Final Report (Course Transition Atomic RPC)

**Branch:** `bharradwaz-changes`  
**Verified Staging Supabase Project:** `ltxlvevhjnnwfpyoegzr` *(ONLY — production `tgohtdzwehhjfahtgovq` was NEVER accessed or modified)*  
**Date:** 2026-12-29  
**Release State:** Staging RPC applied & verified, app wired fail-closed. **NO commit, push, merge, production migration, or production deployment performed.**

---

## 1. Staging Migration Results (`ltxlvevhjnnwfpyoegzr` ONLY)

- **Function applied:** `public.transition_admission_course_atomic(...)` from [20261229_transition_admission_course_atomic.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_transition_admission_course_atomic.sql)
- **Verified metadata:**
  - `is_security_definer`: **`false`** (`SECURITY INVOKER`)
  - `config`: **`["search_path=\"\""]`**
  - **Execute privileges:** **`postgres`, `service_role` ONLY** (`PUBLIC`, `anon`, and `authenticated` revoked)
- **Critical live-staging schema mismatch caught & fixed before test passed:**
  - Live staging `public.student_fee_accounts` columns are: `id, student_id, admission_id, original_fee, discount, net_payable, collected_amount, outstanding_balance, status, created_at, updated_at, tenant_id, institute_id`.
  - It does **NOT** have `course_id`, `discount_reason`, `paid_amount`, or `outstanding_amount`! Removed all non-existent columns from both the RPC and `lib/services/admission-update-service.ts`.
  - Live staging does **NOT** have `public.student_payments` (`PGRST205`); RPC guards via `to_regclass('public.student_payments') IS NOT NULL` and falls back to `public.payments` (zero double counting).
- **Zero conflicting triggers** on `admissions`, `students`, `student_dashboard_profiles`, or `student_fee_accounts` `UPDATE` (only `BEFORE DELETE` protection on `student_fee_accounts`).

---

## 2. Application Integration (Fail-Closed — No Silent Fallback)

Updated [admission-update-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/admission-update-service.ts#L701-L785):
- In live Supabase mode, any course or training-type change invokes `db.rpc('transition_admission_course_atomic', ...)` directly with server-derived `p_actor_id: actor.id` (never from client payload).
- Maps PostgreSQL error codes strictly: `42501` → `403`, `22023` → `400`, `P0002` → `404`, `P0409` → `409`, other → `500`.
- **ZERO silent fallback to sequential updates.** If the RPC fails or is unavailable, an explicit `AdmissionUpdateError` is thrown.

---

## 3. PASS / FAIL Evidence Table

| # | Verification Item | Status | Evidence |
|---|---|---|---|
| 1 | Staging project isolation (`ltxlvevhjnnwfpyoegzr`) | **PASS** | Verified before every SQL operation; `tgohtdzwehhjfahtgovq` never touched. |
| 2 | RPC least-privilege grants & `SECURITY INVOKER` | **PASS** | `prosecdef = false`, `search_path = ""`, execute granted to `postgres` + `service_role` only. |
| 3 | Real staging PostgreSQL authorization (student/accountant blocked) | **PASS** | Both raised `42501` inside rolled-back staging test block. |
| 4 | Real staging Normal (`₹28,000`) → Personal (`₹35,000`) upgrade + old discount reset | **PASS** | `new_standard_fee = 35000`, `new_discount = 0`, `verified_paid_amount = 28000`, `revised_outstanding = 7000`. |
| 5 | Real staging durable idempotent replay + `P0409` conflict | **PASS** | Identical retry returned exact same JSONB with `audit_logs` count = `1`; different payload hash raised `P0409`. |
| 6 | Real staging overpayment downgrade guard & Admin credit | **PASS** | Counsellor blocked (`42501`); `super_admin` returned `signed_balance = -7000`, `overpayment_amount = 7000`, `balance_status = 'overpayment'`. |
| 7 | Zero leftover disposable fixture rows | **PASS** | Test executed inside aborted `DO $$ ... $$` transaction (`ALL_STAGING_RPC_ASSERTIONS_PASSED_AND_ROLLED_BACK`). |
| 8 | PGlite full rollback on downstream write failure | **PASS** | `phase3-course-transition-atomic-pglite.test.ts` (3/3 passed). |
| 9 | Fail-closed RPC wiring (no silent sequential fallback) | **PASS** | Code inspected in `admission-update-service.ts`. |
| 10 | Deployed Vercel Preview browser E2E UAT | **NOT TESTED** | Blocked by Vercel team fair-use limit on `nextgensolutionswork-3370`. |

---

## 4. Outstanding Risks & Rollback

- **Outstanding risk 1:** Deployed Vercel Preview browser E2E UAT is still blocked by the Vercel fair-use limit.
- **Outstanding risk 2:** `student_fee_accounts.original_fee` is updated in place to reflect the active contract; prior contractual fee history is preserved immutably in `audit_logs.old_value`.
- **Staging rollback SQL (if ever needed):**
  ```sql
  DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
    uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric
  );
  ```
- **Code rollback:** Revert `lib/services/admission-update-service.ts` and `components/admissions/new-admission-modal.tsx` (base commit `6edb4a95089f21b9ada4461239f8c72cf7dd55f6`).

---

## 5. Production GO / NO-GO Recommendation

| Environment | Recommendation | Basis |
|---|---|---|
| **Staging (`ltxlvevhjnnwfpyoegzr`)** | **PASS (RPC Live & Verified)** | Atomic RPC installed with least-privilege grants and passed all real-PostgreSQL assertions with zero leftover rows. |
| **Production (`tgohtdzwehhjfahtgovq`)** | **NO-GO (Pending E2E & Approval)** | Requires (1) unblocking Vercel Preview for full browser E2E UAT across Leads → Admissions → Enrolled Students → Accounts, and (2) explicit separate approval to apply the RPC to production and deploy. |
