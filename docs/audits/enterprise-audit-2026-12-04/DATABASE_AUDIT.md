# Enterprise Database Audit Report (`tgohtdzwehhjfahtgovq` Production & `mzkrvvnmmjcjygwllabn` Staging)

**Audit Date:** 2026-12-04 IST  
**Inspection Mode:** Strictly read-only catalog/aggregate queries against Supabase PostgreSQL + static inspection of 46 migration files in `supabase/migrations/`. Zero records created, modified, approved, activated, or deleted. Zero PII exported.

---

## 1. Production & Staging Topology

| Environment | Project Ref | Region | Postgres Engine | Tables (`public`) | Views (`public`/`crm_private`) | Pending Migration Status |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| **Production** | `tgohtdzwehhjfahtgovq` | `ap-southeast-2` | PostgreSQL `17.11.0.002` | `45` (plus `storage.*`) | `0` | `supabase_migrations.schema_migrations` exists with **`0` rows** (`list_migrations = []`); `20261203_sap_transactional_rpcs.sql` not yet applied |
| **Remote Staging** | `mzkrvvnmmjcjygwllabn` | `ap-south-1` | PostgreSQL `17.12.0.000` | `50` (incl. 5 `*_backup_20261118` tables) | `0` | Tracked in `schema_migrations` up to `20261128063337` (`20261203*` SAP/payment migrations missing) |
| **Local Validation** | Isolated EDB PG `16.16` & PG `17.12` | `127.0.0.1` | `16.16` & `17.12` | Production parity schema | `0` | Tested preflight, atomic history, multi-connection races, rollback (`lms_staging` / `lms17`) |

---

## 2. Critical Schema & Security Findings (Live Production `tgohtdzwehhjfahtgovq`)

### A. Critical Trigger Privilege Escalation (`crm_private.handle_new_auth_user`)
- Observed live function definition on `tgohtdzwehhjfahtgovq` (`on_auth_user_created` trigger on `auth.users`):
  ```sql
  v_role := COALESCE(NULLIF(NEW.raw_app_meta_data->>'role', ''), NULLIF(NEW.raw_user_meta_data->>'role', ''), 'student');
  v_tenant := COALESCE(NULLIF(NEW.raw_app_meta_data->>'tenant_id', ''), NULLIF(NEW.raw_user_meta_data->>'tenant_id', ''), 'default');
  ```
- **Risk (`AUD-001`):** Any flow allowing user signup (`auth.users` INSERT) lets the client supply `raw_user_meta_data.role = 'super_admin'` and `raw_user_meta_data.tenant_id`, creating an active `super_admin` row in `public.profiles`.

### B. Over-Permissive Production RLS Policies & Direct Grants
1. **`public.lead_followups` (`AUD-003`):** `followups_select` (`SELECT`) and `followups_update` (`UPDATE`) both have `qual = 'true'` / `with_check = 'true'` for `authenticated` (`followups_parent_boundary` only asserts matching `tenant_id` on parent `leads`). Any authenticated user (including `student` or other sales reps) can read and overwrite follow-ups.
2. **`public.system_settings` (`AUD-004`):** `anon` holds `SELECT`, and policy `Public can view settings` uses `roles: ['public'], qual: 'true'`, exposing `authorized_bank_accounts`, `gst_number`, `email`, and `phone` without authentication. `authenticated` also retains `INSERT/UPDATE/DELETE/TRUNCATE` table grants (though RLS limits write policies to `super_admin`).
3. **`public.audit_logs` (`AUD-032`):** Policy `Anyone can insert audit logs` (`roles: ['public']`, `with_check: 'true'`) allows `anon`/`authenticated` to forge non-CRM audit rows (`crm_audit_anon_boundary` only blocks `module = 'CRM'`). `authenticated` has `SELECT/INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER` grants on `audit_logs`, `payments`, and `system_settings`.
4. **`public.placement_eligibility_settings`:** Policy `Staff view placement eligibility settings` has `roles: ['public'], qual: 'true'` (readable by `anon`).
5. **`public.sap_server_systems` (`AUD-026`):** Policy `Staff view SAP systems` allows `auth.uid() IS NOT NULL`, letting authenticated `student` users query internal SAP hostnames/IPs, SIDs, and client/instance numbers.
6. **`public.sap_server_allocations` (Pre-Migration Live State):**
   - Column-level `SELECT` privilege already omits `sap_password` for `authenticated` (`col_privs` verified on production).
   - However, live policy `Staff view SAP allocations` currently omits `support`, `accountant`, and `onboarding_team`, and allows `trainer` to view **all** allocations across their institute rather than only batch-assigned students (`20261203_sap_transactional_rpcs.sql` fixes this once approved/applied).
7. **Broken `auth.jwt() ->> 'role'` RLS Checks (`AUD-011`):**
   - `placement_enrollments`, `placement_eligibility_settings`, `placement_enrollment_status_histories`, and `storage.objects` (`Authorized Academics/Receipts/Resumes Read Policy`, `Staff Receipt Upload Policy`, `Owner Restricted Update/Delete`) inspect `auth.jwt() ->> 'role'` instead of `crm_private.get_current_user_role()`. In standard Supabase Auth tokens, top-level JWT `role` is `'authenticated'`, breaking direct PostgREST staff policies and/or rejecting `get_current_user_role` calls from browser clients.
8. **`storage.objects` (`student-photos`):** Any authenticated user can `SELECT` or `INSERT` any object in `student-photos` (`qual: "bucket_id = 'student-photos'::text"`). `payment-proofs` is properly blocked (`payment_proofs_server_only`). `screenshots` (`public: true`) and `avatars` (`public: true`) are public buckets.

---

## 3. Production Data Integrity & Drift Findings (`tgohtdzwehhjfahtgovq`)

| Domain / Metric | Observed Value | Status / Finding |
| :--- | :---: | :--- |
| **`profiles`** | `9` active (`1` super_admin, `1` admin, `1` accountant, `5` counsellor, `1` onboarding_team; `0` inactive) | `0` non-super_admin missing institute scope |
| **`leads`** | `124` rows (all `inst-myerp-hub`), `0` duplicate `canonical_phone`, `0` missing scope | Clean |
| **`admissions` / `students` / `onboarding_cases` / `student_fee_accounts`** | `16` / `16` / `16` / `16` (`0` orphans across relations; all `inst-myerp-hub`) | Clean; all sums match (`₹471,000`) |
| **`public.payments`** | `16` rows (`Pending Approval` / `Pending Verification`, sum `₹233,000`, all `payment_category = NULL`, `server_type = NULL`) | **Defect (`AUD-012`):** `8` rows have `institute_id = NULL` (`8` have `inst-myerp-hub`) |
| **`sap_server_allocations`** | `32` rows (`16` ECC complimentary pending + `16` S/4HANA complimentary pending, `0` null institute/enrollment) | Clean baseline preserved |
| **`fee_workflow_state`** | `1` row (`tenant_id = 'default'`, `revision = 26`, `snapshot` size `59,796` bytes) | Contains 16 `payments`, 16 `studentPayments`, 16 `students`, 16 `admissions`, 16 `feeAccounts`, 16 `studentFees`, 16 `onboardingCases`, 0 `receipts` |
| **`student_lms_access`** | `19` rows | **Defect (`AUD-031`):** All `19` rows fail foreign match against `profiles.id` (`orphan_lms_access_no_profile = 19`) and `students.user_id` (`lms_access_not_linked_to_student = 19`) |
| **`idempotency_keys`** | `23` rows | **Defect (`AUD-031`):** `2` `admission_create` rows stuck in `status = 'processing'`; `2` `payment_approve` marked `completed` despite `0` receipts (`receipts: 0`, all payments pending) |
| **`payment_email_deliveries` / `payment_email_logs`** | `1` / `1` | **Defect (`AUD-025`):** Delivery stuck in `status = 'retrying'` (`next_retry_at: 2026-11-30`) with Resend unverified domain error |
| **`generate_next_student_unique_id()`** | `search_path = 'public'` | **Lint (`AUD-031`):** Only function lacking `SET search_path = ''` |

---

## 4. Schema Drift (`Staging` vs `Production` vs `Repo Migrations`)

1. **Staging Lag (`mzkrvvnmmjcjygwllabn` vs `tgohtdzwehhjfahtgovq`):**
   - Staging lacks all `20261203*` columns (`payments` has 23 vs 32 columns; `sap_server_allocations` has 20 vs 34 columns; `profiles` lacks `institute_id`, `allowed_institutes`, `tenant_wide_access`; `onboarding_cases` lacks `institute_id`).
   - Staging retains 5 leftover backup tables (`*_backup_20261118`) and older `delete_disposable_todo` function absent from production.
2. **Untracked Production History:** `tgohtdzwehhjfahtgovq` has `0` entries in `supabase_migrations.schema_migrations` (`list_migrations = []`).

---

## 5. Supabase Advisors Summary (`tgohtdzwehhjfahtgovq`)

- **Security Advisor:**
  - `WARN`: `auth_leaked_password_protection` (Leaked password protection / HIBP check disabled).
  - `INFO`: `rls_enabled_no_policy` on `public.admission_sequences` and `public.fee_workflow_state` (intentional service-role-only boundary; verify explicitly documented).
- **Performance Advisor:**
  - **`69` `INFO` findings:** `unindexed_foreign_keys` across `admissions`, `assignments`, `assignment_submissions`, `attendance_records`, `audit_logs`, `batches`, `batch_students`, `batch_transfer_audits`, `certificates`, `class_sessions`, `course_modules`, `courses`, `crm_teams`, `crm_team_members`, `doubt_messages`, `expenses`, `installments`, `job_applications`, `job_openings`, `lead_followups`, `leads`, `lesson_progress`, `lessons`, `onboarding_audit_logs`, `onboarding_cases`, `payment_email_logs`, `payments`, `placement_*`, `quiz_*`, `receipts`, `sap_server_allocations`, `student_doubts`, `students`.
  - **`49` `WARN` findings:** `auth_rls_initplan` (policies calling `auth.uid()` / `auth.jwt()` per-row without `(select auth.uid())` scalar subselect wrapper).
