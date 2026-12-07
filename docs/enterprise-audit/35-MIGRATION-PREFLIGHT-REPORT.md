# 35 — Staging Migration Preflight Report

**Date:** 2026-12-05  
**Target Environment:** Staging ONLY (`mzkrvvnmmjcjygwllabn` — `next-gen-lms-staging`)  
**Production (`tgohtdzwehhjfahtgovq`):** **BLOCKED — DO NOT APPLY MIGRATIONS WITHOUT SEPARATE PRODUCTION APPROVAL**  
**Status:** **PENDING USER APPROVAL TO EXECUTE ON STAGING**

---

## 1. Pending Migrations Inventory (21 Files)

Staging (`mzkrvvnmmjcjygwllabn`) is currently at `20261128063337` (`20261128_add_institute_columns`). The following 21 migrations in `E:\my erp hub\next-gen-lms-remediation\supabase\migrations\` have not yet been applied to Staging:

| Order | Migration File | Key Objects / Purpose | Transaction |
| :---: | :--- | :--- | :--- |
| 1 | `20261128150000_repair_crm_profiles_and_onboarding_trigger.sql` | `crm_private.handle_new_auth_user` repair | `BEGIN..COMMIT` |
| 2 | `20261130_fix_courses_permissions_and_rls.sql` | `public.courses` RLS policies | `BEGIN..COMMIT` |
| 3 | `20261130190000_payment_confirmation_email_queue_and_logs.sql` | `payment_email_deliveries`, `payment_email_logs` + RLS | `BEGIN..COMMIT` |
| 4 | `20261201_propagate_institute_ids_and_backfill_from_leads.sql` | `institute_id` backfill on `student_fee_accounts`, `payments` | Auto |
| 5 | `20261203114100_add_payment_category_columns.sql` | `payment_category`, `fee_category` on `payments`, `receipts` | Auto |
| 6 | `20261203125800_add_server_fee_details_columns.sql` | `server_type`, `server_validity_months`, `server_start_date`, `server_expiry_date` | Auto |
| 7 | `20261203134700_sap_entitlements_and_renewals.sql` | `sap_server_allocations` entitlement columns | Auto |
| 8 | `20261203135100_backfill_admissions_counsellor_name.sql` | Backfills `admissions.counsellor_name` (requires column check; see §2.2) | Auto |
| 9 | `20261203144500_harden_sap_entitlements_and_rls.sql` | `sap_server_allocations`, `sap_server_systems`, `profiles` RLS | Auto |
| 10 | `20261203162500_revoke_direct_sap_password_select.sql` | Revoke direct `sap_password` select | Auto |
| 11 | `20261203_sap_transactional_rpcs.sql` | `sap_payment_consumptions`, transactional SAP RPCs, preflight checks | Auto |
| 12 | `20261204_module_mock_interviews.sql` | `public.module_mock_interviews` + RLS + indexes | Auto |
| 13 | `20261204120000_phase_a_security_and_rls_hardening.sql` | `crm_private` helpers, `protect_authority`, RLS hardening | `BEGIN..COMMIT` |
| 14 | `20261204150000_phase_b_atomic_admissions.sql` | `student_unique_sequences`, `allocate_student_unique_id`, `commit_fee_workflow` | `BEGIN..COMMIT` |
| 15 | `20261204152000_phase_b_placement_persistence_and_rls.sql` | Placement RLS hardening | `BEGIN..COMMIT` |
| 16 | `20261204154000_phase_b_quizzes_and_certificates.sql` | Quizzes & certificates RLS | `BEGIN..COMMIT` |
| 17 | `20261204160000_phase_b_personal_training_lms.sql` | `personal_training_*` tables + RLS | `BEGIN..COMMIT` |
| 18 | `20261204162000_phase_b_db_performance_and_orphans.sql` | Helper optimization & indexes | `BEGIN..COMMIT` |
| 19 | `20261205_atomic_server_fee_sap_commit.sql` | `sync_sap_allocations_on_workflow_commit` trigger on `fee_workflow_state` | Auto |
| 20 | `20261205_auth_rate_limits.sql` | `public.auth_rate_limits` + RLS | Auto |
| 21 | `20261205_institutes_master.sql` | `public.institutes` + RLS | Auto |

---

## 2. Critical Preflight Findings & Hazards

### 2.1 Lexicographical Ordering Dependency (`20261203_sap_transactional_rpcs.sql`)
- `20261203_sap_transactional_rpcs.sql` queries `sap_server_allocations.enrollment_id`, `complimentary_consumed`, `server_type`, `applied_payment_ids`, and `payments.sap_allocation_id` / `payment_category` / `server_type`.
- Those columns are created by `20261203114100`, `20261203125800`, and `20261203134700`.
- Therefore, **`20261203_sap_transactional_rpcs.sql` MUST execute AFTER `20261203162500`**, NOT before `20261203114100`. Standard ASCII sort (`_` > `1`) places it correctly at position 11, and our execution script will enforce this explicit order.

### 2.2 Staging Missing-Column Parity Gaps Before `20261203135100` / `20261204150000`
- Staging is missing `admissions.counsellor_name`, `admissions.alternate_phone`, `admissions.photo_url`, `admissions.training_category`, `students.alternate_phone`, `students.photo_url`, `leads.canonical_phone`, `onboarding_cases` extended columns, and `system_settings.authorized_bank_accounts` (which were applied out-of-band on Production).
- Some of these are added by `20261204150000_phase_b_atomic_admissions.sql`; others (`admissions.counsellor_name` if not in `20261123183500` on Staging) may need an idempotent `ADD COLUMN IF NOT EXISTS` parity check before `20261203135100`.

### 2.3 Staging RLS Remediation (`rls_disabled_in_public`)
- Staging currently has 7 `ERROR`-level advisor findings:
  - `public.idempotency_keys` (`rowsecurity = false`)
  - `public.onboarding_cases` (`rowsecurity = false`)
  - 5 `*_backup_20261118` tables (`rowsecurity = false`)
- None of the 21 pending migrations enable RLS on `idempotency_keys` or `onboarding_cases`.
- **Plan:** As part of Staging remediation (post-migration parity step), enable RLS on `idempotency_keys` and `onboarding_cases` (matching Production) and enable RLS (or archive/drop) on the 5 `*_backup_20261118` tables, plus create the missing `student-photos` private bucket on Staging.

### 2.4 Production Runtime Error Root Cause Confirmed
- `get_runtime_errors` on Vercel Production showed `relation "public.sap_payment_consumptions" does not exist` (`42P01`).
- Confirmed via `execute_sql`: `public.sap_payment_consumptions` is defined in `20261203_sap_transactional_rpcs.sql` and has **not** been applied to Production yet. Production migrations remain **blocked** until Staging certification passes and explicit Production migration approval is granted.

---

## 3. Preflight & Post-Migration Verification Plan

1. **Pre-Migration Checks on Staging (`mzkrvvnmmjcjygwllabn`):**
   - Snapshot current table counts, `schema_migrations` rows, and existing `sap_server_allocations` row (`a1000000-...`, `system_id = e1000000-...`, `client_number = 800`, `sap_user_id = CONS_FICO_01`).
2. **Execution:**
   - Apply migrations 1–21 in exact dependency order via `supabase_mcp:apply_migration` (or transaction-wrapped `execute_sql` + `schema_migrations` registration where appropriate), halting immediately on any error.
3. **Post-Migration Checks on Staging:**
   - Verify `sap_payment_consumptions`, `auth_rate_limits`, `institutes`, `module_mock_interviews`, `payment_email_deliveries`, `payment_email_logs`, `student_unique_sequences`, `personal_training_*` all exist with `rowsecurity = true`.
   - Re-run `supabase_mcp:get_advisors (security)` and confirm **0 `ERROR`-level findings**.
   - Test `commit_fee_workflow`, `sync_sap_allocations_on_workflow_commit`, and `confirm_sap_provisioning_tx` atomicity & rollback on hosted Staging PostgreSQL.
4. **Rollback Plan:**
   - Because Staging is non-production and holds only 3 seed leads / 2 seed admissions / 1 SAP allocation, each migration is additive (`IF NOT EXISTS` / `CREATE OR REPLACE`). Any failed migration aborts its transaction cleanly without partial state.

---

## 4. Approval Request

**Action Requested:** Explicit approval to execute the 21 pending migrations + Staging RLS parity fixes on **Staging (`mzkrvvnmmjcjygwllabn`) ONLY**. Production (`tgohtdzwehhjfahtgovq`) will **not** be touched.
