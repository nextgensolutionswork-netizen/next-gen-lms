# PHASE 6 — Final Browser UAT & Release Readiness Report

**Repository:** `next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Rollback Base Commit:** `6edb4a95089f21b9ada4461239f8c72cf7dd55f6`  
**Staging Supabase (isolated, authorized):** `ltxlvevhjnnwfpyoegzr` (`https://ltxlvevhjnnwfpyoegzr.supabase.co`)  
**Protected Production Supabase (NEVER touched):** `tgohtdzwehhjfahtgovq`  
**Date:** 2026-12-29  

> **STOP — No production writes, migrations, commits, pushes, merges, or deployments were performed.**

---

## 1. Browser E2E PASS/FAIL Matrix

| # | Check | Status | Evidence / Blocker |
| --- | --- | --- | --- |
| 1 | Environment protection (staging only, prod untouched) | **PASS** | `.env.local` and `supabase/.temp/project-ref` point exclusively to `ltxlvevhjnnwfpyoegzr`; zero connections to `tgohtdzwehhjfahtgovq`. |
| 2 | Authenticated browser E2E (`All Leads → Edit → Personal Info → Change Normal to Personal → Save → View Admission → Admission List → Enrolled Students → Accounts`) | **NOT TESTED** | No authenticated browser session was executed. `.env.local` contains only `SUPER_ADMIN_PASSWORD`; dedicated staging credentials for Counsellor, Counsellor Lead, Admin, Accountant, and Consultant are not configured. |
| 3 | Browser UI: Sales consultant assignment & cross-institute rejection | **NOT TESTED** (DB/unit **PASS**) | Browser UI session not run (same credential/session blocker). Backend validation and RPC enforcement verified in Phases 3–5 (`course-upgrade-downgrade-pricing.test.ts` 11/11, staging RPC `DO` block rolled back). |
| 4 | Browser UI: Financial confirmation summary, Normal ↔ Personal, overpayment & refresh persistence | **NOT TESTED** (DB/unit **PASS**) | Browser UI session not run. Backend pricing, discount reset, verified payment reconciliation, overpayment (`-7000`), and `audit_logs.old_value` preservation verified in live staging RPC (`TMP-P5-d78402c4`). |
| 5 | Lead `Hybrid` field consistency (`leads.training_preference` vs `admissions.training_mode` vs `admissions.training_category`) | **PASS** | Code audit confirmed `leads.training_preference` stores **training mode** (`Online` / `Offline` / `Classroom` / `Hybrid`), separate from `admissions.training_category` (`Normal Training` / `Personal Training`). `Hybrid` is valid and expected (`lib/services/admission-update-service.ts:922`, `components/admissions/new-admission-modal.tsx:320-322`). |
| 6 | Staff & Roles acceptance criteria (`Add Member` label + explicit role selection + backend rejection) | **FAIL** | Three concrete defects found in `app/(dashboard)/users/page.tsx` and `app/api/users/route.ts` (see Section 7). |
| 7 | Retained staging fixture `TMP-P5-d78402c4` safety review | **PASS** | Inspected read-only in staging. Protected by `trg_protect_delete_student_fee_accounts` (`BEFORE DELETE`). Not bypassed, not deleted; documented as retained staging test data (see Section 8). |
| 8 | Concurrency with *different* idempotency keys & optimistic version check | **FAIL (Gap)** | `transition_admission_course_atomic` serializes concurrent updates via `FOR UPDATE` (prevents torn writes), but **no** `p_expected_updated_at` optimistic concurrency version parameter exists — two requests with different idempotency keys perform **last-write-wins**. |
| 9 | Role-wise browser UAT (Counsellor, Counsellor Lead, Admin, Super Admin, Accountant, Consultant) | **NOT TESTED** | Dedicated staging auth credentials for all 6 roles are not provisioned in the local environment. |

---

## 2. Screenshots and Test Evidence

- **Authenticated Browser Screenshots:** **None captured** (authenticated browser E2E was not executed; marked `NOT TESTED` rather than fabricated).
- **Previously Executed Non-Browser Verification (Phases 3–5, preserved):**
  - `tests/course-upgrade-downgrade-pricing.test.ts`: **11/11 PASS**
  - `tests/phase3-course-transition-atomic-pglite.test.ts`: **3/3 PASS**
  - `tests/admission-update-conversion.test.ts`: **1/1 PASS**
  - `tests/admission-to-student-sync.test.ts`: **14/14 PASS**
  - `tests/students-course-column-fix.test.tsx` + 5 related suites: **78/78 PASS**
  - `npm run typecheck`: **PASS**
  - `npm run build`: **PASS** (22/22 static pages)
  - Live staging PostgreSQL (`ltxlvevhjnnwfpyoegzr`) HTTP RPC verification:
    - `anon` / publishable key blocked (`HTTP 401`)
    - 2× concurrent identical RPC calls both returned `200` with identical JSONB and `audit_logs` count = `1`
    - Different payload with same idempotency key raised `P0409`
    - Rolled-back `DO $$ ... $$` assertion block passed (`leftover_tmp_rows: 0`)
- **Pre-existing local E2E scripts found in `tests/e2e/`:** None target the Normal ↔ Personal course transition flow (`01-auth-roles-e2e.mjs`, `02-modules-and-forms-e2e.mjs`, `03-business-workflow-e2e.mjs`, `04-multi-tier-concurrency.mjs`, `05-responsive-ui-e2e.mjs`, etc.).

---

## 3. All Remaining Defects and Severity

| ID | Severity | Area | Finding | Required Action |
| --- | --- | --- | --- | --- |
| **DEF-1** | **HIGH** | Staff & Roles UI/API | Header button reads `Add Staff Member` instead of `Add Member`; modal submit reads `Create User Account`; `role` state defaults to `'trainer'` (`useState<UserRole>('trainer')`) with no empty placeholder; `POST /api/users` silently defaults missing `role` to `'trainer'`. | Update UI button text, clear default `role` to `''` with required placeholder option, and reject missing/invalid `role` with `400` in `app/api/users/route.ts`. |
| **DEF-2** | **HIGH** | Deployment / Staging Infra | Vercel team `nextgensolutionswork-3370` is blocked by fair-use limit (`"Your Team exceeded our fair use limits and has been blocked."`, `invocationId: 34b4c467-39f8-4aa7-9d5e-6867063b00c3`). Preview still points to `mzkrvvnmmjcjygwllabn.supabase.co`. | Resolve Vercel team fair-use block, reconfigure Preview env to `ltxlvevhjnnwfpyoegzr`, and run deployed staging UAT. |
| **DEF-3** | **MEDIUM** | Concurrency (Different Keys) | `transition_admission_course_atomic` and `admission-update-service.ts` lack an optimistic concurrency parameter (`p_expected_updated_at`). Concurrent requests using *different* idempotency keys serialize via `FOR UPDATE` (safe against torn writes) but allow **last-write-wins**. | Add optional `p_expected_updated_at timestamptz` to the RPC and API payload, returning `409 Conflict` on mismatch. |
| **DEF-4** | **MEDIUM** | Browser UAT Coverage | Authenticated multi-role Playwright E2E for the course transition flow was not executed due to missing staging role credentials. | Provision disposable staging test users for all 6 roles and execute full Playwright UAT with screenshots. |
| **DEF-5** | **LOW** | Timer Schema Drift | `public.consultant_timesheet_timers` lacks `paused_at`, `is_paused`, `accumulated_paused_seconds` (`42703`) on both staging and production. | Keep the 5 timer `.select('*')` queries untouched until an approved schema alignment migration is scheduled. |
| **DEF-6** | **LOW** | Staging Hygiene | Disposable fixture `TMP-P5-d78402c4` remains in staging due to `trg_protect_delete_student_fee_accounts`. | Leave as documented retained test data (never bypass financial delete protection trigger). |

---

## 4. Cross-Table Synchronization Verification

Verified read-only on live staging (`ltxlvevhjnnwfpyoegzr`) from Phase 5 fixture `TMP-P5-d78402c4`:
- `admissions`: `admission_number = TMP-P5-d78402c4`, `status = Confirmed`, `training_category = Normal Training`, `training_mode = Hybrid`, `net_payable = 28000.00`
- `students`: `student_status = Active`, `fee_status = Paid`
- `student_fee_accounts`: `outstanding_balance = 0`
- `student_dashboard_profiles`, `leads`, `audit_logs`, `idempotency_keys`: synchronized inside the single `transition_admission_course_atomic` transaction during Phase 5.
- **Lead `Hybrid` Field Audit (Task 5):**
  - `leads.training_preference` maps to `admissions.training_mode` (`Online` / `Offline` / `Classroom` / `Hybrid`).
  - `admissions.training_category` is stored separately (`Normal Training` / `Personal Training`).
  - Therefore `Hybrid` on the linked Lead is **not** a bug or overwrite of course type.

---

## 5. Consultant Assignment Verification

- **Backend / RPC (`PASS` in Phases 3–5):**
  - Validates consultant exists, `is_active = true`, same `tenant_id`, and authorized `institute_id`.
  - Updates consultant linkage inside the same atomic transaction (`student_dashboard_profiles` upsert + `students`/`admissions`).
- **Browser UI (`NOT TESTED`):** Pending authenticated Sales browser session (see DEF-4).

---

## 6. Financial Integrity Verification

- **Verified payments (`PASS`):** Strict recognition excludes `reversed`, `refunded`, `rejected`, `cancelled`, `failed`, and `pending` entries. Staging uses `public.payments` (`public.student_payments` does not exist on staging).
- **Overpayment handling (`PASS`):** Personal → Normal downgrade verified with `signed_balance = -7000`, `overpayment_amount = 7000`, `balance_status = 'overpayment'`; no automatic refund issued.
- **Historical records (`PASS`):** `payments`, receipts, and issued invoices are never overwritten or deleted by the RPC.
- **Original contractual fee recoverability (`PASS`):** Previous fee values are preserved in immutable `audit_logs.old_value`.
- **Browser Financial UI (`NOT TESTED`):** Confirmation summary and refresh persistence pending authenticated browser session.

---

## 7. Staff & Roles Validation (Task 6 — **FAIL**)

Inspected directly in source code:

| Requirement | Actual Implementation | Status |
| --- | --- | --- |
| Button label must be **Add Member** | Header button in `app/(dashboard)/users/page.tsx:569` reads **`Add Staff Member`**. Modal submit button (`line 1139`) reads **`Create User Account`**. | **FAIL** |
| User Role must require explicit selection (no automatic default) | `app/(dashboard)/users/page.tsx:71` initializes `const [role, setRole] = React.useState<UserRole>('trainer');`. The `<select>` (`lines 1186-1202`) has no empty placeholder option and no `required` attribute. | **FAIL** |
| Frontend & backend must reject submissions without a valid authorized role | `app/api/users/route.ts:62` sets `const effectiveRole = (role as UserRole) || 'trainer';` (and repeats `role || 'trainer'` at lines `147` and `201`), silently assigning `'trainer'` instead of returning HTTP `400`. | **FAIL** |

---

## 8. Retained Staging Fixture Status (`TMP-P5-d78402c4`)

- **Current Staging State (`ltxlvevhjnnwfpyoegzr`):** Present with `admission_number = TMP-P5-d78402c4`, `status = Confirmed`, `training_category = Normal Training`, `training_mode = Hybrid`, `net_payable = 28000.00`, `student_status = Active`, `fee_status = Paid`, `outstanding_balance = 0`.
- **Cleanup Constraint:** `trg_protect_delete_student_fee_accounts` (`BEFORE DELETE`) intentionally blocks deleting rows from `student_fee_accounts`.
- **Action Taken:** Trigger was **not** bypassed or modified. Fixture is formally documented as **retained staging test data**.

---

## 9. Rollback Readiness

- **Code Rollback Base Commit:** `6edb4a95089f21b9ada4461239f8c72cf7dd55f6` (on branch `bharradwaz-changes`).
- **Staging Database RPC Rollback:**
  ```sql
  DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
    uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, text, text, numeric
  );
  ```
- **Data Recovery Note:** Reverting code or dropping the RPC does not automatically revert already-committed rows. Any compensating adjustment for live records must be performed via an audited, approved finance/admin reconciliation — never by deleting payment or fee-account rows.

---

## 10. Final Production GO / NO-GO Recommendation

### Recommendation: **NO-GO** for Production

**Reasons (release blockers):**
1. **DEF-1 (HIGH):** Staff & Roles acceptance criteria failed (`Add Staff Member` label, default `'trainer'` selection, and silent `'trainer'` fallback in `POST /api/users`).
2. **DEF-2 (HIGH):** Vercel Preview staging deployment is blocked by team fair-use limits (`mzkrvvnmmjcjygwllabn.supabase.co` still configured on Preview).
3. **DEF-4 (MEDIUM):** Authenticated multi-role Playwright browser E2E for the Normal ↔ Personal workflow is **NOT TESTED** due to missing staging test-account credentials.
4. **DEF-3 (MEDIUM):** Optimistic concurrency (`p_expected_updated_at`) is not yet implemented for conflicting simultaneous requests carrying *different* idempotency keys.
5. **Approval Gate:** No production migration (`20261229_transition_admission_course_atomic.sql`), commit, push, merge, or production deployment has been approved.

**Minimum Path to Production Readiness:**
1. Fix **DEF-1** (`Add Member` label + explicit role selection + HTTP `400` validation in `POST /api/users`).
2. Add optional `p_expected_updated_at` check (**DEF-3**) to prevent silent last-write-wins across different idempotency keys.
3. Unblock Vercel team fair-use limit, point Preview to `ltxlvevhjnnwfpyoegzr`, and deploy staging Preview (**DEF-2**).
4. Execute authenticated 6-role Playwright browser UAT with screenshots against staging (**DEF-4**).
5. Obtain separate explicit approval before applying any migration or deploying to production.
