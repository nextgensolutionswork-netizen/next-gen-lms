# 49 — Production Migration Baseline & Reconciliation Plan (READ-ONLY — NOT EXECUTED)

**Date:** 2026-12-05  
**Target:** Production (`tgohtdzwehhjfahtgovq` — `next-gen lms`)  
**Status:** **PLAN ONLY — DO NOT EXECUTE WITHOUT EXPLICIT PRODUCTION APPROVAL**

---

## 1. Current Production State (`tgohtdzwehhjfahtgovq`)

- `supabase_migrations.schema_migrations`: **`[]` (empty)** — all prior schema changes were applied out-of-band.
- Live `public` tables: **53 tables**, all with `rowsecurity = true`.
- Live `public` + `crm_private` functions: **20 functions**, all `SECURITY DEFINER` functions have safe `search_path`.
- Live triggers: **17 triggers** across `admissions`, `job_openings`, `leads`, `notifications`, `profiles`, `student_doubts`.
- **Do NOT run `supabase db reset` or blindly execute `supabase db push` against Production.**

---

## 2. Per-Migration Production Classification

Based on live `information_schema.columns`, `pg_tables`, `pg_proc`, `pg_policies`, and `information_schema.triggers` inspection on `tgohtdzwehhjfahtgovq`:

| Migration File / Group | Production Status | Evidence & Notes |
| :--- | :--- | :--- |
| `000_full_schema_rls_and_seed.sql` .. `20261128_add_institute_columns.sql` | **Fully / Partially Applied (Out-of-Band)** | All 53 core tables, `onboarding_audit_logs`, `lead_followups.tenant_id`, `leads.canonical_phone`, `admissions.counsellor_name`, `crm_private` helpers, `student_unique_sequences`, and `sap_server_allocations` entitlement columns exist on Prod. |
| `20261128150000_repair_crm_profiles_and_onboarding_trigger.sql` | **Partially Applied / Requires Manual Review** | `crm_private.handle_new_auth_user` exists on Prod; `crm_teams`/`crm_team_members` are absent on Prod (present only in Staging). |
| `20261130_fix_courses_permissions_and_rls.sql` | **Fully Applied** | Prod `courses` has exact 5 policies (`Counsellors view courses`, `Public view published courses`, `Students view enrolled courses`, `Super Admins and Admins manage courses`, `Trainers view assigned courses`). |
| `20261130190000_payment_confirmation_email_queue_and_logs.sql` | **Fully Applied** | `payment_email_deliveries` (21 cols) and `payment_email_logs` (15 cols) exist on Prod with RLS enabled. |
| `20261201_propagate_institute_ids_and_backfill_from_leads.sql` | **Fully Applied** | `student_fee_accounts.institute_id` and `payments.institute_id` exist on Prod. |
| `20261203114100_add_payment_category_columns.sql` | **Fully Applied** | `payments.payment_category`, `fee_category` and `receipts.payment_category`, `fee_category` exist on Prod. |
| `20261203125800_add_server_fee_details_columns.sql` | **Fully Applied** | `server_type`, `server_validity_months`, `server_start_date`, `server_expiry_date`, `sap_allocation_id` exist on Prod `payments` and `receipts`. |
| `20261203134700_sap_entitlements_and_renewals.sql` | **Fully Applied** | All 9 entitlement columns exist on Prod `sap_server_allocations`. |
| `20261203135100_backfill_admissions_counsellor_name.sql` | **Requires Manual Review** | Data-only backfill; safe idempotent `UPDATE` where `counsellor_name IS NULL`. |
| `20261203144500_harden_sap_entitlements_and_rls.sql` | **Fully Applied** | `provisioning_status`, `sap_provisioned_at`, `provisioning_reference` and `profiles.allowed_institutes` / `institute_id` / `tenant_wide_access` exist on Prod. |
| `20261203162500_revoke_direct_sap_password_select.sql` | **Requires Manual Review** | Column-level `GRANT SELECT (...)` should be verified against `information_schema.column_privileges` on Prod. |
| `20261203_sap_transactional_rpcs.sql` | **Not Applied** | `public.sap_payment_consumptions`, `confirm_sap_provisioning_tx`, `renew_sap_allocation_tx`, `reset_sap_password_tx`, and `protect_consumed_sap_payment` do **not** exist on Prod. |
| `20261204_module_mock_interviews.sql` | **Fully Applied** | `public.module_mock_interviews` (16 cols) exists on Prod with RLS enabled. |
| `20261204120000_phase_a_security_and_rls_hardening.sql` | **Partially Applied / Requires Manual Review** | `protect_profile_authority` exists on Prod; policy diffs on `audit_logs` / `sap_server_systems` must be reviewed before replay. |
| `20261204150000_phase_b_atomic_admissions.sql` | **Partially Applied / Conflicting** | `student_unique_sequences`, `allocate_student_unique_id`, `enforce_admission_discount_policy`, `enforce_addon_fee_no_discount_policy` exist on Prod, **but** `commit_fee_workflow` in this file references `sap_payment_consumptions` (which is NOT on Prod!). |
| `20261204152000_phase_b_placement_persistence_and_rls.sql` | **Requires Manual Review** | Placement tables exist on Prod; verify `institute_id` / RLS policy parity. |
| `20261204154000_phase_b_quizzes_and_certificates.sql` | **Requires Manual Review** | `quizzes`, `quiz_questions`, `quiz_attempts`, `certificates` exist on Prod with RLS; verify tenant policies. |
| `20261204160000_phase_b_personal_training_lms.sql` | **Not Applied** | `personal_training_plans`, `personal_training_topics`, `personal_training_daily_updates` do **not** exist on Prod. |
| `20261204162000_phase_b_db_performance_and_orphans.sql` | **Not Applied** | Note: must use the Staging-verified `::text` cast fix for `student_lms_access` orphan cleanup. |
| `20261205_atomic_server_fee_sap_commit.sql` | **Not Applied** | `sync_sap_allocations_on_workflow_commit` does **not** exist on Prod. |
| `20261205_auth_rate_limits.sql` | **Not Applied** | `public.auth_rate_limits` does **not** exist on Prod. |
| `20261205_institutes_master.sql` | **Not Applied** | `public.institutes` does **not** exist on Prod. |

---

## 3. Safe Production Baseline Strategy (For Future Approved Window)

1. **Take a full Production pg_dump / Supabase PITR snapshot** immediately prior to any change.
2. **Baseline `supabase_migrations.schema_migrations`** using `supabase migration repair --status applied <version>` ONLY for migrations verified 100% applied in §2 — never replay `000`–`20261203144500` DDL against live Production data.
3. **Apply unapplied migrations in exact dependency order** (`20261203_sap_transactional_rpcs.sql` -> `20261204150000`..`20261204162000` -> `20261205_*`) in a maintenance window, verifying `20261203_sap_transactional_rpcs.sql` preflight checks pass on Production (`0` missing `system_id`/`client_number`, `0` duplicate SAP usernames, `0` dangling payment refs — already verified clean in read-only check!).
4. **Deploy `fix/enterprise-remediation-20261205`** ONLY after Production migrations complete and post-migration smoke checks pass.
