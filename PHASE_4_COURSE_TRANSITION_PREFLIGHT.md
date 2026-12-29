# Phase 4 — Atomic Course-Transition RPC Preflight & Approval Gate

**Branch:** `bharradwaz-changes`  
**Target Staging Supabase Project:** `ltxlvevhjnnwfpyoegzr` *(isolated; NOT production `tgohtdzwehhjfahtgovq`)*  
**Proposed Migration (UNEXECUTED):** [20261229_transition_admission_course_atomic.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_transition_admission_course_atomic.sql)  
**Date:** 2026-12-29  
**Action Taken:** **STOPPED AT TASK 6 — Awaiting explicit approval before applying ANY migration to staging.**

---

## 1. Line-by-Line Review & Critical Live-Staging Schema Findings

Read-only `limit=0` metadata probes against **`ltxlvevhjnnwfpyoegzr.supabase.co`** (zero rows read or written) caught **2 fatal mismatches** and **2 authorization/determinism gaps** — all 4 are now patched in the proposed SQL (and the `student_fee_accounts.course_id` bug is also patched in `lib/services/admission-update-service.ts`):

| # | Finding | Impact If Unpatched | Fix Applied |
|---|---|---|---|
| 1 | `public.student_fee_accounts.course_id` **does NOT exist** on staging (`42703`) | Every live course transition would fail in both the RPC and app service | Removed `course_id` from `UPDATE public.student_fee_accounts` in both proposed SQL and `admission-update-service.ts`. |
| 2 | `public.student_payments` **does NOT exist** on staging (`PGRST205`) | Proposed RPC would crash with `42P01` on every call | Guarded with `to_regclass('public.student_payments') IS NOT NULL` using dynamic `EXECUTE`, falling back cleanly to `public.payments` (zero double counting). |
| 3 | Missing `counsellor` ownership check inside RPC (`service_role` bypasses RLS) | A `counsellor` bypassing the API layer could transition another counsellor's admission in the same institute | Added explicit `IF v_actor.role = 'counsellor' AND v_adm.counsellor_id IS DISTINCT FROM v_actor.id THEN RAISE ... ERRCODE = '42501'`. |
| 4 | Non-deterministic `student_fee_accounts` lock selection | If >1 fee account existed for an admission, `SELECT ... INTO v_fa` had no `ORDER BY` | Added `ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 1 FOR UPDATE`. |

### Live Staging Column Compatibility Matrix (`ltxlvevhjnnwfpyoegzr`)
- `profiles`: **OK**
- `admissions`: **OK**
- `students`: **OK**
- `student_dashboard_profiles`: **OK**
- `student_fee_accounts` *(without `course_id`)*: **OK**
- `leads`: **OK**
- `courses`: **OK**
- `student_payments`: **NOT PRESENT (`PGRST205`)** — guarded safely in RPC
- `payments`: **OK**
- `idempotency_keys`: **OK**
- `audit_logs`: **OK**

---

## 2. `SECURITY INVOKER` + `service_role` Authorization Audit

- Because `service_role` bypasses Postgres RLS, the RPC enforces **independent authorization inside the function body**:
  1. Loads actor directly from `public.profiles WHERE id = p_actor_id`.
  2. Rejects unknown/inactive actors (`42501`).
  3. Restricts roles to `('super_admin', 'admin', 'counsellor_lead', 'counsellor')` (`42501`).
  4. Enforces `tenant_id` match (except `super_admin`).
  5. Enforces `institute_id` / `allowed_institutes` / `tenant_wide_access` match (except `super_admin`).
  6. Enforces `v_adm.counsellor_id = v_actor.id` for `counsellor` role.
  7. Enforces `consultant` active/same-tenant/institute eligibility.
  8. Enforces `admin`/`super_admin` for overpayments and Sales discount overrides exceeding `p_sales_max_discount_percent`.
- **Grants:** `REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;`
- **`SET search_path = ''`** prevents search-path hijacking.

---

## 3. Contractual Fee Preservation & Application RPC Wiring Status

- **Original contractual fee preservation:** `audit_logs.old_value` captures `{ course_id, training_category, course_fee, discount, net_payable, consultant_id, consultant_name }` inside the **same transaction** before any update. Historical `payments` and `receipts` are never modified.
- **Application RPC invocation status (Honest):** `lib/services/admission-update-service.ts` does **NOT** currently invoke `transition_admission_course_atomic` yet because the migration has not been approved/executed on staging. Once you approve and apply the migration to staging, we will wire `db.rpc('transition_admission_course_atomic', ...)` to **fail closed** (NO silent fallback to sequential writes).

---

## 4. Exact Staging Migration, Verification & Rollback SQL (Do Not Run Until Approved)

### Apply (Staging `ltxlvevhjnnwfpyoegzr` ONLY)
Execute contents of:
`supabase/proposed/20261229_transition_admission_course_atomic.sql`

### Post-Apply Read-Only Verification SQL
```sql
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       p.prosecdef AS is_security_definer,
       p.proconfig AS config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'transition_admission_course_atomic';

SELECT grantee, privilege_type
FROM information_schema.routine_privileges
WHERE routine_schema = 'public'
  AND routine_name = 'transition_admission_course_atomic';
```
Expected: `is_security_definer = false`, `config = {search_path=""}`, only `service_role` has `EXECUTE` (not `anon`/`authenticated`/`PUBLIC`).

### Rollback SQL
```sql
DROP FUNCTION IF EXISTS public.transition_admission_course_atomic(
  uuid, uuid, uuid, text, text, text, numeric, text, uuid, text, date, text, uuid, text, numeric
);
```

---

## 5. Approval Required to Proceed (Tasks 7–13)

Please explicitly confirm if you approve:
1. Applying `supabase/proposed/20261229_transition_admission_course_atomic.sql` to **staging project `ltxlvevhjnnwfpyoegzr` ONLY** (never production `tgohtdzwehhjfahtgovq`).
2. Wiring `lib/services/admission-update-service.ts` to call `db.rpc('transition_admission_course_atomic', ...)` directly with **no silent sequential fallback**.
3. Running real concurrent staging DB tests and local-app-against-staging Playwright E2E tests on disposable fixture records (clearly distinguished from deployed Vercel Preview UAT).
