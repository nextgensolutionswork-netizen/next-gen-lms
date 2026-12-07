# 34 — Production vs. Staging Schema & Security Comparison

**Date:** 2026-12-05  
**Production Project:** `tgohtdzwehhjfahtgovq` (`next-gen lms`, PG `17.11.0.002`)  
**Staging Project:** `mzkrvvnmmjcjygwllabn` (`next-gen-lms-staging`, PG `17.12.0.000`)

---

## 1. Executive Summary

Live `execute_sql` and `get_advisors` inspection reveals **significant schema, RLS, storage bucket, and role drift** between Production and Staging:

1. **Production has 53 `public` tables, all with `rowsecurity = true`**, but `supabase_migrations.schema_migrations` is empty (`[]`), indicating out-of-band DDL execution.
2. **Staging is behind `20261128_add_institute_columns`**, missing 4 tables present in Production (`module_mock_interviews`, `payment_email_deliveries`, `payment_email_logs`, `student_unique_sequences`) and 135 column definitions present in Production.
3. **Neither Production nor Staging** has the Phase A/B/SAP transactional migrations (`20261203_sap_transactional_rpcs.sql`, `20261204*`, `20261205*`) applied yet — explaining why Production logged `relation "public.sap_payment_consumptions" does not exist` (`42P01`) under deployment `e793c744`.
4. **Staging has 7 `ERROR`-level security advisor findings** (`rls_disabled_in_public` on `idempotency_keys`, `onboarding_cases`, and 5 `*_backup_20261118` tables).

---

## 2. Table & Column Drift (`information_schema.columns`)

### 2.1 Columns/Tables in Production but Missing in Staging (135 columns)
- **Missing Tables (4):**
  - `public.module_mock_interviews` (16 columns)
  - `public.payment_email_deliveries` (21 columns)
  - `public.payment_email_logs` (15 columns)
  - `public.student_unique_sequences` (4 columns)
- **Missing Columns on Existing Tables:**
  - `admissions`: `alternate_phone`, `counsellor_name`, `photo_url`, `training_category`
  - `courses`: `syllabus_url`
  - `lead_followups`: `tenant_id`
  - `leads`: `canonical_phone`, `country_code`, `external_lead_id`, `idempotency_key`, `whatsapp_country_code`, `whatsapp_number`
  - `onboarding_audit_logs`: `action`, `actor_id`, `actor_name`, `actor_role`, `case_id`, `created_at`, `details`, `id`
  - `onboarding_cases`: `academic_handover_confirmed`, `assigned_at`, `assigned_staff_id`, `assigned_staff_name`, `batch_id`, `batch_name`, `blocked_reason`, `completed_at`, `completed_by`, `due_date`, `lms_account_activated_at`, `lms_account_created`, `notes`, `orientation_date`, `orientation_mode`, `portal_access_confirmed`, `trainer_id`, `trainer_name`
  - `payments`: `fee_category`, `institute_id`, `institute_name`, `payment_category`, `sap_allocation_id`, `server_expiry_date`, `server_start_date`, `server_type`, `server_validity_months`
  - `profiles`: `allowed_institutes`, `institute_id`, `tenant_wide_access`
  - `receipts`: `fee_category`, `payment_category`, `sap_allocation_id`, `server_expiry_date`, `server_start_date`, `server_type`, `server_validity_months`
  - `sap_server_allocations`: `activated_at`, `applied_payment_ids`, `complimentary_consumed`, `enrollment_id`, `entitlement_amount`, `entitlement_key`, `entitlement_months`, `institute_id`, `institute_name`, `is_complimentary`, `provisioning_reference`, `provisioning_status`, `sap_provisioned_at`, `server_type`, `tenant_id`
  - `student_fee_accounts`: `institute_id`, `institute_name`
  - `students`: `alternate_phone`, `photo_url`
  - `system_settings`: `authorized_bank_accounts`

### 2.2 Columns/Tables in Staging but Not in Production (60 columns)
- `bank_account_presets.tenant_id`
- `crm_team_members.created_at`, `crm_teams.created_at`, `crm_teams.updated_at`
- 5 legacy backup tables (`doubt_messages_backup_20261118`, `job_applications_backup_20261118`, `job_openings_backup_20261118`, `notifications_backup_20261118`, `student_doubts_backup_20261118`)

### 2.3 Tables Missing in BOTH Environments (Pending Phase B / Phase 3 Migrations)
- `public.sap_payment_consumptions` (`20261203_sap_transactional_rpcs.sql`)
- `public.personal_training_plans`, `public.personal_training_topics`, `public.personal_training_daily_updates` (`20261204160000_phase_b_personal_training_lms.sql`)
- `public.auth_rate_limits` (`20261205_auth_rate_limits.sql`)
- `public.institutes` (`20261205_institutes_master.sql`)

---

## 3. Functions (`pg_proc`) & Triggers Comparison

- **Production (`public` + `crm_private`):** 20 functions, including `allocate_student_unique_id`, `enforce_addon_fee_no_discount_policy`, `enforce_admission_discount_policy`, `protect_authority`, `protect_lead_creator`, `protect_profile_authority`, `sync_job_openings_compat_columns`, `sync_lead_canonical_phone`. All 9 `SECURITY DEFINER` functions in `public`/`crm_private` have safe `search_path` (`""` or `"public, pg_temp"`).
- **Staging (`public` + `crm_private`):** Only 8 functions (`allocate_admission_number`, `commit_fee_workflow`, `delete_disposable_todo`, `get_current_user_role`, `get_current_user_tenant_id`, `settle_expense_atomic`, `sync_doubt_assigned_fields`, `sync_notification_links`). Three functions (`delete_disposable_todo`, `sync_doubt_assigned_fields`, `sync_notification_links`) have `proconfig = null` (mutable `search_path`).
- **Triggers:** Production has 17 triggers across `admissions`, `job_openings`, `leads`, `notifications`, `profiles`, `student_doubts`. Staging has only 4 (`notifications`, `student_doubts`).

---

## 4. Security & Performance Advisors (`get_advisors`)

| Category | Production (`tgohtdzwehhjfahtgovq`) | Staging (`mzkrvvnmmjcjygwllabn`) |
| :--- | :--- | :--- |
| Security `ERROR` | **0** | **7** (`rls_disabled_in_public` on `idempotency_keys`, `onboarding_cases`, 5 `*_backup_20261118` tables) |
| Security `WARN` | **1** (`auth_leaked_password_protection` disabled) | **6** (`auth_leaked_password_protection`, 3 `function_search_path_mutable`, 2 `authenticated_security_definer_function_executable`) |
| Security `INFO` | **3** (`rls_enabled_no_policy` on `admission_sequences`, `fee_workflow_state`, `student_unique_sequences`; verified 0 grants to `anon`/`authenticated`/`PUBLIC`) | **4** (`rls_enabled_no_policy`) |
| Performance `WARN` | 50 `auth_rls_initplan` | 34 `auth_rls_initplan`, 5 `no_primary_key` (backup tables) |
| Performance `INFO` | 71 `unindexed_foreign_keys` | 51 `unindexed_foreign_keys`, 68 `unused_index` |

---

## 5. Storage Buckets & Profile Roles

- **Storage Buckets:**
  - Production (8): `avatars` (public), `screenshots` (public), `assignments`, `doubt-attachments`, `payment-proofs`, `receipts`, `resumes`, `student-photos` (all private).
  - Staging (8): `avatars` (public), `assignments`, `documents`, `doubt-attachments`, `payment-proofs`, `receipts`, `resumes`, `screenshots` (all private). **Missing:** `student-photos`.
- **Live Profile Roles:**
  - Production (11 users): `accountant(1)`, `admin(1)`, `consultant(1)`, `counsellor(5)`, `onboarding_team(1)`, `super_admin(1)`, `support(1)`.
  - Staging (10 users): `accountant(1)`, `admin(1)`, `counsellor(1)`, `placement_coordinator(1)`, `student(2)`, `super_admin(1)`, `support(1)`, `trainer(2)`. **Missing for 11-role QA:** `counsellor_lead`, `onboarding_team`, `consultant`.
