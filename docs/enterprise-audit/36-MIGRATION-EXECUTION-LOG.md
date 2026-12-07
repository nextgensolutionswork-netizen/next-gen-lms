# 36 — Staging Migration Execution Log

**Date:** 2026-12-05  
**Target:** Staging (`mzkrvvnmmjcjygwllabn` — `next-gen-lms-staging`) ONLY  
**Production (`tgohtdzwehhjfahtgovq`):** Untouched  
**Pre-Migration Backup:** `scratch/staging_pre_migration_backup.json` (52 tables backed up & verified)

---

## 1. Execution Summary

- All 21 pending migrations (`20261128150000` through `20261205_institutes_master.sql`) plus prerequisite parity migrations (`20261123183500`, `20261127115432_prepare_crm_private_schema`, `crm_private.can_manage`/`can_access`, and missing columns on `lead_followups`, `leads`, `courses`, `system_settings`, `audit_logs`, `sap_server_systems`, `placement_eligibility_settings`, `placement_enrollment_status_histories`) were executed on `mzkrvvnmmjcjygwllabn`.
- **Preflight Fixes Applied During Staging Execution:**
  1. Removed 1 unreferenced duplicate `S4H` seed row (`d1000000-0000-4000-a000-000000000001`, `alloc_cnt = 0`) before `20261203144500_harden_sap_entitlements_and_rls.sql`.
  2. Updated `20261204162000_phase_b_db_performance_and_orphans.sql` to cast `p.id::text = a.user_id::text` and `s.id::text = a.student_id::text` to support `text` `user_id` columns on `student_lms_access`.
  3. Replaced initial `auth_rate_limits` table with exact `20261205_auth_rate_limits.sql` schema (`rate_key`, `window_start`, `attempt_count`, `updated_at`).
- **Post-Migration Verification:**
  - Verified all 10 key tables exist (`auth_rate_limits`, `institutes`, `module_mock_interviews`, `payment_email_deliveries`, `payment_email_logs`, `personal_training_daily_updates`, `personal_training_plans`, `personal_training_topics`, `sap_payment_consumptions`, `student_unique_sequences`).
  - Verified all 6 key RPCs/triggers exist (`allocate_student_unique_id`, `commit_fee_workflow`, `confirm_sap_provisioning_tx`, `renew_sap_allocation_tx`, `reset_sap_password_tx`, `sync_sap_allocations_on_workflow_commit`).
