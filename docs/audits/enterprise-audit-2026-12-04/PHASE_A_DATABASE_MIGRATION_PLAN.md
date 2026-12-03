# Phase A Database Migration Plan & Inventory Classification

**Date:** 2026-12-04  
**Branch:** `fix/enterprise-audit-phase-a`  
**Target Environments:** Isolated PostgreSQL 17.12 (`phase_a_pg17`), PGlite parity suite, Staging Supabase (`mzkrvvnmmjcjygwllabn` — read-only analyzed), Production Supabase (`tgohtdzwehhjfahtgovq` — held pending owner approval)

---

## 1. Authoritative Migration Classification (All 47 Files in `supabase/migrations/`)

All 47 `.sql` files in `supabase/migrations/` were hashed (`SHA-256`) and compared read-only against Production (`tgohtdzwehhjfahtgovq`) and Staging (`mzkrvvnmmjcjygwllabn`) schemas and `supabase_migrations.schema_migrations`:

- **Production DB (`tgohtdzwehhjfahtgovq`) Findings:** `supabase_migrations.schema_migrations` currently contains `0` tracked rows (all prior schema changes up through `20261203162500_revoke_direct_sap_password_select.sql` were applied via SQL editor without populating migration history). Two pending forward migrations exist: `20261203_sap_transactional_rpcs.sql` and `20261204120000_phase_a_security_and_rls_hardening.sql`.
- **Staging DB (`mzkrvvnmmjcjygwllabn`) Drift Findings:** `schema_migrations` tracks 11 entries up through `20261128063337`; staging retains 5 legacy `*_backup_20261118` tables and lacks `20261128150000_*` through `20261204120000_*` columns/policies (`leads.institute_id` exists in staging, while `payments.payment_category`, `sap_server_allocations` columns, and Phase A security triggers/RLS are absent).
- **Schema Notes Observed:** Live production `courses`, `batches`, `batch_students`, `job_openings`, and `vendors` do **not** currently carry `tenant_id` or `institute_id` columns (whereas `admissions`, `students`, `leads`, `student_fee_accounts`, `payments`, `sap_server_allocations`, `sap_server_systems`, `profiles`, `onboarding_cases`, and `placement_enrollments` carry `tenant_id`, and core CRM/Admissions/Students/SAP/Onboarding tables carry `institute_id`).

### Complete Migration Register & SHA-256 Checksums

| Migration File | SHA-256 | Classification |
|---|---|---|
| `000_full_schema_rls_and_seed.sql` | `13E3C5C24CAA409CD0C82B8D68EB10B6D79CAF20FD82402FF4403DF71B79CE99` | Historical Baseline / Schema-Applied in Prod |
| `001_initial_schema.sql` | `7676BE41EA1F43D7DA5D738A43EEB0D200731B86B7747FF7474D61A408DCE69F` | Superseded Incremental / Schema-Applied |
| `002_rls_policies.sql` | `6DE007E818AB6D335EEBE1BC25EA4C43405014BF1D6D990D84574EE3C071BDB1` | Superseded Policy / Schema-Applied (Hardened in `20261204120000`) |
| `003_seed_data.sql` | `2277D3C8CE949DB75CB4F7EFC0AB140C7D07E788BD36494776173B1A6D57A8BF` | Historical Seed / Do Not Replay on Prod |
| `004_sap_lab_servers.sql` | `17AF732C74E1E1F75FFBD3A8F1D1548D1756429D8CB5E803F6080803B814E772` | Applied in Prod Schema (Hardened in `20261203144500` & `20261204120000`) |
| `005_student_doubts.sql` | `53C3078A4420DA9ABDFF6425DF16425D64FB8E7268704D3F25DC4D53EE9C5C41` | Applied in Prod Schema |
| `006_all_role_accounts.sql` | `44184BAEAAC9AC401A9F328912D4D3D17998B81A3210EE477E22FB059BB39B09` | Historical Role Accounts Seed / Reconcile History Only |
| `006_onboarding_team_and_cases.sql` | `CA6AA746430B6CC6F9743131B8A55C6888C8B6AA7947CEBDAEE71E952EF90CAC` | Applied in Prod Schema |
| `007_gst_and_compliance.sql` | `FEC5D76B27D0D6184869C0E46584B3D306AA731E2A040248E6955E6384BA76CE` | Applied in Prod Schema |
| `20261012094737_payment_approval_workflow.sql` | `20B446509A8DB3694D90C3E8026881DAD0F32DA9478E63DCB9965F499D2AE7D6` | Applied in Prod Schema (Missing Staging/Prod History Row) |
| `20261022_fix_profile_rls_recursion.sql` | `8933D2D737746B439517FB3AC30F888A00C283F3454C6C58EA782B4008B050B0` | Applied in Prod Schema |
| `20261102_crm_lead_enhancements.sql` | `7990952C7D35CD5467FCA18E9D47F35385C36F4ECD2574E8A9E44E3FC3BB88A1` | Applied in Prod Schema |
| `20261103_student_enrollment_enhancements.sql` | `298233FA09D0C09A44C3319D68002217C60037C2865EEAF12CEBCF0800889E7D` | Applied in Prod Schema |
| `20261116_bank_account_presets.sql` | `02B363177B494B82D60780C19BA2348FF276C2BD09AB0D1285B8C3D0FB2A3C95` | Applied in Prod Schema |
| `20261116_placement_enrollments.sql` | `449D8A7736D6F930EEA5597F5A9BC0B10FEB406FC2656D75CC09368FAF6CBB62` | Applied in Prod Schema |
| `20261118_add_job_openings_description.sql` | `B9D6E1CB732F27DFF8A0D065FC1FA8FA722F3E6BF99E38B995D3A74404EB9617` | Applied in Prod Schema |
| `20261118_atomic_admission_sequence_and_workflow.sql` | `0EE5650AE5604EF3D5C05F12FDA09A2FCDC04A09EEA8E7CC66C80B79DF730FE7` | Applied in Prod Schema |
| `20261118_fix_doubts_and_notifications_schema.sql` | `A2F560486149799F118286D767C4DC5C34E2E8B7BE08B4073DDAB7B284BEF713` | Applied in Prod Schema |
| `20261118_update_placement_enrollments_constraints.sql` | `99518066A48F8A5C743D9B8C736BE8E5BDD82D4CDD5F2A62F383FB48C854154E` | Applied in Prod Schema |
| `20261123122939_created_by_lead_isolation.sql` | `85062A204508EE12CCCB772EF1CCA4BA93A7053D6C035DAF0C894119E00DDBAA` | Applied in Prod Schema (Staging/Prod Parity Check) |
| `20261123183500_telecrm_duplicate_prevention_and_admissions_counsellor.sql` | `536625868098B1B31931B01DBAB4CA98B5810A273FCBDEAF23D643FD52144DCB` | Applied in Prod Schema |
| `20261123200000_reconcile_authoritative_training_courses.sql` | `8E1391816773CE69FF4B9175BD978A92FCC224C5A912A02027F2C33E9BDD25E2` | Applied in Prod Schema |
| `20261124005440_fix_crm_role_helper_search_path.sql` | `56982C330F4C4BB0BDDB8E5E17C59EFFD0A63821BEA92B36F9DB089A97EE4860` | Applied in Prod Schema |
| `20261124_crm_leads_created_by.sql` | `98FC0C8CA6470019E984E3E8C4BED2BB869A90EA77C07B00E4591F243F73267A` | Applied in Prod Schema |
| `20261125_atomic_normalized_financial_persistence.sql` | `1EE3AF074D337AA0F361ED5CB49410B9DD1614EB06870025CD1E1D848D6DDCEF` | Applied in Prod Schema |
| `20261125_idempotency_keys.sql` | `15190259E0FFF34917A205DB1C23DB063C71E9CB37595A8673B2FDF0EC0D2F7B` | Applied in Prod Schema |
| `20261126150000_reconcile_historical_lead_creators.sql` | `C1310E4CED11FFEE72474C246C9EDF4A1C1BA3A1124E5F5C8AA488B5E37A2EF0` | Historical Data Reconciliation |
| `20261126160000_proposal_structured_lead_conversion_lifecycle.sql` | `3919D18B3B988B6DCE180946D870E90FAC26996081E84459F9FFB5D5F86BA896` | **Unapplied Proposal-Only (Do Not Apply Automatically)** |
| `20261127113458_restore_admin_login_profiles.sql` | `1682C094BA2CD2EC3C93DD51FBE3A54C3A937B2FEE75BC7B3D4A28D0555D3AC3` | Applied in Prod Schema |
| `20261127115040_initialize_fresh_business_schema.sql` | `181390A51C6D79A8FFA522CC289481D39CC9D2D57BBE5499D029BFD88A82986B` | Applied in Prod Schema |
| `20261127115432_isolate_rls_lookup_helpers.sql` | `31BBCECBD02FBF892DAD0576B27BCA45CD2851EF3CF33F52B320106652A4C931` | Applied in Prod Schema |
| `20261127140000_storage_security_hardening.sql` | `2CE1E4F899D6D00FBE9D31F8B6051CD7FEFB563B2468F47FD65B51ADF853C92B` | Applied in Prod Schema (Superseded/Hardened by `20261204120000`) |
| `20261127_fix_commit_fee_workflow_receipt_issued_by.sql` | `2D62F2D3ADB69BCBA963C9DCE79F4F9E9D0B5ACEE0ABE33078DFC18D4A3B0B36` | Applied in Prod Schema |
| `20261128082133_restore_missing_login_profiles_again.sql` | `2D5A8AE5A34FEAE463F5C18559F06E94441C665165218E71893373D6FEFB8A74` | Applied in Prod Schema |
| `20261128150000_repair_crm_profiles_and_onboarding_trigger.sql` | `3422DE8A0BA58B9B17AE04DAA515B20CE6303E8F99DE7E04E0EF44D0CD829AE1` | Applied in Prod (Pending Staging Catch-up) |
| `20261128_add_institute_columns.sql` | `16DE5211C8AED8D69B4338F3107F4E9192FAC483218193EA056182E4F2DBF9D9` | Applied in Prod (Pending Staging Catch-up) |
| `20261130190000_payment_confirmation_email_queue_and_logs.sql` | `83C6CB17E02DAA1DB4662527F14A7E75841E9C306F4F6806C00571C363F371A9` | Applied in Prod (Pending Staging Catch-up) |
| `20261130_fix_courses_permissions_and_rls.sql` | `B43268AB4D3DC380B4336A0C7C369681E128BE289CFFC7F60DEFAC2681B27CA9` | Applied in Prod (Pending Staging Catch-up) |
| `20261201_propagate_institute_ids_and_backfill_from_leads.sql` | `E33C8CCA1B97C868152F9C6D9906B24D313D02273EECA9FF7E113803AC0E5AFE` | Applied in Prod (Pending Staging Catch-up) |
| `20261203114100_add_payment_category_columns.sql` | `204D29A5A531A2C997926FBCB68596ECB6C18C63DEA47318C10CC97A9A79C44E` | Applied in Prod (Pending Staging Catch-up) |
| `20261203125800_add_server_fee_details_columns.sql` | `D43FEF867545BF88AA3BD0E6DE27AB9E1D6E13B6633AE227AF10B84689F1EDDF` | Applied in Prod (Pending Staging Catch-up) |
| `20261203134700_sap_entitlements_and_renewals.sql` | `C089FBFA8AB9E62A0BFEF67CD944476F79579077AD33D6B149F1976B052B0D70` | Applied in Prod (Pending Staging Catch-up) |
| `20261203135100_backfill_admissions_counsellor_name.sql` | `3B8277C79C0DB9D82610C8EFF8A1C4684016DAC9B053E413C00C7AF2E091FC4F` | Applied in Prod (Pending Staging Catch-up) |
| `20261203144500_harden_sap_entitlements_and_rls.sql` | `C672C8E1F670D399D1DFFF268E0E30755509D27BB987F3592CC9B328F34F5C27` | Applied in Prod (Pending Staging Catch-up) |
| `20261203162500_revoke_direct_sap_password_select.sql` | `93E080E988E6CAA14B6ED7884075D73E164EC2A4005B2060D2451BC189F14216` | Applied in Prod (Pending Staging Catch-up) |
| `20261203_sap_transactional_rpcs.sql` | `D14202F4814576E5E23311AF55F36D0957B25A204F21D2181487E0C7BF52B886` | **Pending Approved Production & Staging Cutover (Unmodified)** |
| `20261204120000_phase_a_security_and_rls_hardening.sql` | `AFBC5B0EB88AA9B68B61254B88F4A1E90F7BD575978E3B6ADD859C2B28941621` | **New Phase A Forward-Only Hardening Migration (Pending Cutover)** |

---

## 2. New Forward-Only Phase A Migration Details (`20261204120000_phase_a_security_and_rls_hardening.sql`)

Executed inside a single `BEGIN ... COMMIT;` transaction without modifying `20261203_sap_transactional_rpcs.sql`:

1. **Active-Status Security Helpers (`AUD-013`, `AUD-031`):**
   - Updates `crm_private.get_current_user_role()`, `crm_private.get_current_user_tenant_id()`, `public.get_current_user_role()`, and `public.get_current_user_tenant_id()` with `SET search_path = ''` and `AND p.is_active IS TRUE`.
   - Adds `crm_private.has_institute_access(target_institute_id text)`.
   - Locks `public.generate_next_student_unique_id()` `search_path = ''`.
2. **Signup & Profile Escalation Defense (`AUD-001`, `AUD-001b`):**
   - Rewrites `crm_private.handle_new_auth_user()` to ignore ALL authorization/scope fields from `NEW.raw_user_meta_data` (`role`, `tenant_id`, `institute_id`, `allowed_institutes`, `tenant_wide_access`, `is_active`) and trust only validated `NEW.raw_app_meta_data`, defaulting public signups to `'student'`.
   - Rewrites `crm_private.protect_authority()` and `public.protect_profile_authority()` (using schema-resilient `to_jsonb(OLD/NEW)`) to block `authenticated` and `anon` from modifying `role`, `tenant_id`, `is_active`, `institute_id`, `allowed_institutes`, `tenant_wide_access`, `assigned_course_ids`, `can_assign_admissions`, `can_act_as_counsellor`, `admissions_assignment`, or `department`.
3. **CRM Followups RLS (`AUD-003`):**
   - Drops permissive `followups_select` and `followups_update` (`qual='true'` / `with_check='true'`).
   - Enforces `EXISTS` parent boundary against `public.leads` checking `crm_private.can_access(l.tenant_id, l.created_by)` AND `crm_private.has_institute_access(l.institute_id)`, plus `counsellor_id = auth.uid() OR crm_private.can_manage(tenant_id)` for updates/inserts.
4. **System Settings & Anon Leaks (`AUD-004`):**
   - Drops `"Public can view settings"`, revokes all privileges from `anon`/`public`, restricts `SELECT` to active authenticated staff roles.
5. **Audit Logs, SAP Systems, Placement & Storage (`AUD-026`, `AUD-032`):**
   - Restricts `audit_logs` & `onboarding_audit_logs` INSERT to active authenticated roles (`user_id = auth.uid()`), removing `anon` INSERT.
   - Restricts `sap_server_systems` `SELECT` to SAP staff (`super_admin`, `admin`, `trainer`, `support`, `onboarding_team`, `accountant`) scoped by `tenant_id` & institute (`0` rows visible to `student`).
   - Replaces broken `(auth.jwt()->>'role')` placement policies and `storage.objects` student-photo policies with `crm_private.get_current_user_role()` & folder/owner checks; marks `receipts`, `resumes`, `payment-proofs`, `student-photos`, `assignments`, and `doubt-attachments` buckets `public = false`.
   - Revokes `TRUNCATE, TRIGGER` across `public` tables and revokes `DELETE` on immutable financial/audit/SAP/profile tables from `anon, authenticated`.

---

## 3. Verification & Cutover Execution Order

- **Verified Offline Parity (Completed):**
  - `scratch/pg17-phase-a-security-gate.mjs --verify` passed all assertions on **PostgreSQL 17.12**.
  - `tests/phase-a-db-security.test.ts` passed 4/4 on **PGlite**.
  - `tests/sap-postgres-integration.test.ts` passed 6/6 on **PGlite** with `20261203_sap_transactional_rpcs.sql` unmodified.
- **Pending Approved Remote Staging & Production Execution Order:**
  1. Take full PostgreSQL 17 `pg_dump --format=custom` backup of `tgohtdzwehhjfahtgovq` and verify clean restore into disposable staging/scratch database.
  2. Reconcile Staging (`mzkrvvnmmjcjygwllabn`) catch-up migrations (`20261128150000` through `20261203162500`, archiving/dropping legacy `*_backup_20261118` tables only after backup).
  3. Apply `20261203_sap_transactional_rpcs.sql` with `ON_ERROR_STOP=1` + atomic `supabase_migrations.schema_migrations` registration (via approved `scripts/production-cutover.ps1`).
  4. Apply `20261204120000_phase_a_security_and_rls_hardening.sql` with `ON_ERROR_STOP=1` + atomic `supabase_migrations.schema_migrations` registration (`version = '20261204120000'`).
  5. Deploy verified `fix/enterprise-audit-phase-a` application build once merged and Vercel env vars (`STORAGE_SIGNING_SECRET`, webhook secrets, verified Resend domain) are active.
