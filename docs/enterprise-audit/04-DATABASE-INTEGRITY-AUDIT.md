# 04 — Supabase Database Integrity Audit (Phase 4)

**Branch Audited:** `main` (`7a41a2d`)  
**Scope:** Static audit of all 46 SQL migrations in `supabase/migrations/` and database access code in `lib/supabase/`.  
**Live DB Query Status:** **BLOCKED** — `supabase` CLI is not installed locally and `SUPABASE_SERVICE_ROLE_KEY` is not configured in `.env.local`. Live read-only queries and Supabase Advisor reruns against `tgohtdzwehhjfahtgovq` (Production) and `mzkrvvnmmjcjygwllabn` (Staging) require Supabase Dashboard / MCP or CLI credentials.

---

## 1. Investigation of Tables Without RLS Policies

Prompted tables:
1. **`public.admission_sequences`** (`supabase/migrations/20261118_atomic_admission_sequence_and_workflow.sql:14-26`)
   - `ALTER TABLE public.admission_sequences ENABLE ROW LEVEL SECURITY;`
   - `REVOKE ALL ON TABLE public.admission_sequences FROM PUBLIC, anon, authenticated;`
   - `GRANT ALL ON TABLE public.admission_sequences TO service_role, postgres;`
   - **Verdict:** **Intentionally restricted to backend access.** RLS is enabled with zero policies and all `PUBLIC`/`anon`/`authenticated` grants revoked; only `service_role` and `SECURITY DEFINER` RPCs can access it. Supabase Security Advisor flags "RLS enabled, no policy" as an informational lint, not an exposure.

2. **`public.fee_workflow_state`** (`supabase/migrations/20261012094737_payment_approval_workflow.sql:22-31`)
   - `ALTER TABLE public.fee_workflow_state ENABLE ROW LEVEL SECURITY;`
   - `REVOKE ALL ON public.fee_workflow_state FROM PUBLIC, anon, authenticated;`
   - `GRANT SELECT, INSERT, UPDATE ON public.fee_workflow_state TO service_role;`
   - **Verdict:** **Intentionally restricted to backend access.** Used as the optimistic-locking (`revision`) authoritative state store for `commit_fee_workflow`.

3. **`public.student_unique_sequences`**
   - **Finding (AUD-DB-01):** `student_unique_sequences` does **not** exist in any migration file under `supabase/migrations/` on `main` (`7a41a2d`). It is either created in an unmerged branch (`e793c74` / `fix/enterprise-audit-phase-b`) or applied out-of-band in Supabase without a corresponding migration on `main`.

---

## 2. `SECURITY DEFINER` Functions & Column-Level ACL Audit

| Object / Migration | Findings |
|---|---|
| `crm_private.confirm_sap_provisioning_tx` & `crm_private.renew_sap_allocation_tx` (`20261203_sap_transactional_rpcs.sql`) | Uses `SECURITY DEFINER`, `SET search_path = public, crm_private`, `FOR UPDATE` row locks, and writes to `audit_logs`. **Note:** Header comment states *"Prepared for separate approval (NOT executed automatically)."* — confirm whether applied in prod/staging. |
| `public.sap_server_allocations` column ACL (`20261203162500_revoke_direct_sap_password_select.sql`) | Revokes `ALL` from `PUBLIC, anon, authenticated` and grants column-level `SELECT` excluding `sap_password`. **Note (AUD-DB-02):** Marked *"Unapplied until approved"* — until applied, `authenticated` users with RLS SELECT can read `sap_password` directly via PostgREST! |
| `public.courses` (`20261130_fix_courses_permissions_and_rls.sql`) | `ENABLE ROW LEVEL SECURITY`; `anon` restricted to `SELECT` on `status = 'Published'`. |
| `public.module_mock_interviews` (`20261204_module_mock_interviews.sql`) | `ENABLE ROW LEVEL SECURITY`; `crm_private.get_current_user_role()` used for staff/student policies; `UNIQUE (student_id, module_id, attempt_number)`; `score` check `0..100`. |

---

## 3. Additional Database & Persistence Findings

- **AUD-DB-03 (High):** `lib/services/institute-service.ts` (`createInstituteBrand`, `updateInstituteBrand`) only mutates in-memory `store.institutes` and local disk (`store.persist()`), with **no Supabase table persistence** — changes are lost across serverless cold starts.
- **AUD-DB-04 (High):** `app/api/users/reset-password/route.ts:36` looks up `targetUser` only in `store.users` rather than querying `public.profiles` when `isLiveSupabaseEnabled()` is true, causing 404s for live users not in memory.
- **AUD-DB-05 (Medium):** `app/api/students/[id]/route.ts:87` interpolates `targetId` directly into `.or(\`student_code.ilike.${targetId},...\`)` (PostgREST filter syntax injection risk if `targetId` contains `,` or `()`).
- **Leaked Password Protection:** Cannot be verified from local files; requires Supabase Auth settings inspection (**BLOCKED**).
