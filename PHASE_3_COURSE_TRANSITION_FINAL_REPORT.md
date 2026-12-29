# Phase 3 — Normal ↔ Personal Training Course Transition Final Hardening Report

**Branch:** `bharradwaz-changes`  
**Date:** 2026-12-29  
**Release State:** Local hardening & PGlite PostgreSQL RPC verification complete — **NO migrations executed, NO production DB writes, NO commits, pushes, merges, or deployments performed.**

---

## 1. Root Cause & Schema Compatibility Report (Phase A)

- **Multi-table write atomicity gap:** The current live Supabase path in `lib/services/admission-update-service.ts` executes sequential PostgREST HTTP updates across `admissions`, `students`, `student_dashboard_profiles`, `student_fee_accounts`, and `leads`. Although Phase 2 added best-effort compensating rollback on failure, a process crash or network drop mid-flight can still leave partial updates.
- **Authoritative data sources confirmed:**
  - **Course price:** `public.courses.price` (resolved server-side; Sales callers cannot override `course_fee`).
  - **Applicable discount:** No `course_offer_discounts` column currently exists on `public.courses`; on course/training change, default discount resets to `0` (never blindly carrying over the previous course's discount).
  - **Verified payments:** `public.student_payments` (falling back to `public.payments` **only** when `student_payments` has 0 rows — **zero double counting**). Strictly excludes `rejected`, `reversed`, `refunded`, `cancelled`, `failed`, `pending`, and `pending verification`.
  - **Idempotency:** Existing `public.idempotency_keys` table (`PRIMARY KEY (tenant_id, actor_id, key)`).
- **Existing RPC reuse check:** `public.approve_payment_atomic` handles payment approval only; no existing RPC covers multi-table course transitions.

---

## 2. Minimal Unexecuted SQL Migration Proposal (Phases B & C)

**File:** [20261229_transition_admission_course_atomic.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_transition_admission_course_atomic.sql) *(located in `supabase/proposed/`, NOT in `supabase/migrations/`, **NOT executed**)*

- **Function:** `public.transition_admission_course_atomic(...)`
- **Zero new tables** created.
- **Consistent lock order:** `idempotency_keys` → `admissions` (`FOR UPDATE`) → `students` (`FOR UPDATE`) → `student_fee_accounts` (`FOR UPDATE`).
- **Single PostgreSQL transaction:** Updates `admissions`, `students`, `student_dashboard_profiles`, `student_fee_accounts`, `leads`, appends immutable `audit_logs`, and marks `idempotency_keys` completed inside the same transaction.
- **Transactional idempotency:** Commit result and idempotency completion **cannot diverge**. Identical retry returns stored JSONB result; same key + different payload hash raises `P0409`.
- **Stale in-progress key recovery:** Because the `processing` row and `completed` update live inside one transaction, a crash/rollback leaves **zero** orphaned `processing` rows for RPC-backed calls!

---

## 3. Security & RLS Review

- **Least-privilege execution:** Uses **`SECURITY INVOKER`** (avoids `SECURITY DEFINER` RLS bypass) + `SET search_path = ''` + `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`.
- **Zero caller trust:** Actor role, active status, tenant, and institute permissions are loaded authoritatively from `public.profiles`. Client-supplied tenant, `course_fee`, paid amount, or approval flags are ignored.
- **Consultant isolation:** Mandatory for `Personal Training`; verifies `is_active = true`, matching `tenant_id`, and institute eligibility (`allowed_institutes` / `tenant_wide_access`).
- **Overpayment guard:** Downgrades where `new_net < verified_paid` raise `42501` unless actor is `admin` or `super_admin`. Never auto-issues refunds.

---

## 4. Atomicity & Idempotency Test Evidence (Real PostgreSQL via PGlite)

**Test file:** [phase3-course-transition-atomic-pglite.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/phase3-course-transition-atomic-pglite.test.ts)  
**Result:** **`3/3` PASSED (`2.616s`)** executing the **exact** proposed SQL file on PGlite PostgreSQL:

1. **Normal → Personal upgrade + idempotency + no double counting:**
   - Verified `24,999` (`student_payments` Verified/Approved) + `5,000` (`Reversed`, excluded) + `1,000` (legacy `payments`, NOT double-counted) → `verified_paid_amount = 24,999`, `new_net_fee = 34,999`, `revised_outstanding = 10,000`, `balance_status = 'due'`.
   - Identical retry returned the exact stored result; `audit_logs` count remained `1`.
   - Same key with different payload hash raised `Idempotency key reuse conflict` (`P0409`).
2. **Full rollback on downstream failure:**
   - Trigger injected an exception on `student_fee_accounts` `UPDATE`.
   - Verified **zero partial writes**: `admissions` stayed `Normal Training`, `students.course_id` stayed `crsNormal`, `audit_logs` count = `0`, `idempotency_keys` count = `0`.
3. **Cross-institute consultant & overpayment guards:**
   - Blocked cross-institute consultant (`not authorized for institute`).
   - Blocked Sales downgrade causing overpayment (`Overpayment credit`).
   - Allowed Admin downgrade: `signed_balance = -10,000`, `overpayment_amount = 10,000`, `balance_status = 'overpayment'`, `revised_outstanding = 0`.

*(Also passed earlier in Phase 2: `course-upgrade-downgrade-pricing.test.ts` **11/11**, `admission-to-student-sync.test.ts` **14/14**, `students-course-column-fix.test.tsx` **2/2**, `admission-update-conversion.test.ts` **1/1**.)*

---

## 5. Financial History Preservation Evidence

- `payments`, `student_payments`, `receipts`, and issued invoices are **never updated or deleted**.
- Every transition appends an immutable `audit_logs` row containing the full `old_value` (`course_id`, `training_category`, `course_fee`, `discount`, `net_payable`, `consultant_id`, `consultant_name`) and `new_value`.
- **Design recommendation on `student_fee_accounts.original_fee`:** Updating `original_fee` keeps the active fee account aligned with the current course contract while `audit_logs.old_value` preserves prior contractual history. If legal/accounting policy requires immutable fee-version rows on `student_fee_accounts`, a future approved migration should add a version/adjustment ledger table rather than mutating existing rows.

---

## 6. Local E2E vs Deployed Staging Status (Honest Separation)

- **Tested locally:** Unit tests (**28/28**), real PostgreSQL PGlite RPC atomicity/idempotency tests (**3/3**), `npm run typecheck`, `npm run build`.
- **NOT yet executed:** Live browser Playwright E2E against a deployed Vercel Preview URL (blocked by Vercel team fair-use limit on `nextgensolutionswork-3370`). **Local PGlite tests are NOT described as deployed Vercel Preview UAT.**

---

## 7. Deployed Staging Verification Checklist (Once Vercel Block Is Cleared)

1. Apply `supabase/proposed/20261229_transition_admission_course_atomic.sql` to **staging only** (`ltxlvevhjnnwfpyoegzr`) after explicit approval.
2. Execute browser E2E: `All Leads → Edit → Change Normal to Personal → Confirm → View Admission → Admission List → Enrolled Students → Accounts`.
3. Verify Sales discount limit enforcement, forged `course_fee` rejection, consultant institute isolation, Personal → Normal overpayment display, and historical receipt immutability.
4. Confirm zero `42703` or `42501` errors in Supabase/Vercel logs.

---

## 8. Code Rollback & Data Recovery Procedure

- **RPC rollback:**
  ```sql
  DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
    uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric
  );
  ```
- **Code rollback:** Revert `lib/services/admission-update-service.ts` and `components/admissions/new-admission-modal.tsx` (base commit `6edb4a95089f21b9ada4461239f8c72cf7dd55f6`).
- **Compensating data recovery:** If a pre-RPC partial write ever occurred, restore `admissions`, `students`, `student_dashboard_profiles`, and `student_fee_accounts` from `audit_logs.old_value` where `action = 'ADMISSION_UPDATED_OR_CONVERTED'` inside a manual reviewed transaction. Never modify `payments`, `student_payments`, or `receipts`.

---

## 9. GO / NO-GO Decision

| Stage | Decision | Basis |
|---|---|---|
| **Local / Code Review** | **GO** | Proposed RPC verified on real PostgreSQL (PGlite 3/3), unit/regression tests 28/28, `typecheck` & `build` green. |
| **Staging Deployment** | **GO (pending Vercel unblock & explicit RPC approval)** | Ready to apply proposed RPC to staging only and run deployed browser E2E. |
| **Production (`tgohtdzwehhjfahtgovq`)** | **NO-GO** | Requires (1) explicit approval & execution of the atomic RPC on staging first, (2) deployed staging browser E2E sign-off, and (3) separate production release approval. |
