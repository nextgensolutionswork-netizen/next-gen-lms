# Local Database Reset & Migration Audit Report

**Project:** Next-Gen LMS & CRM  
**Branch:** `bharradwaz-changes`  
**Date:** 2026-12-24  
**Target:** Local Docker Supabase only (`--linked` NOT used; production `tgohtdzwehhjfahtgovq` untouched)

## 1. Root Causes Diagnosed

| # | Migration | Exact Error | Status |
|---|---|---|---|
| 1 | `000_full_schema_rls_and_seed.sql` | `function uuid_generate_v4() does not exist (42883)` — `uuid-ossp` lives in `extensions` schema on Postgres 17 | **FIXED** (`SET LOCAL search_path TO public, extensions;`) |
| 2 | `002_rls_policies.sql` | `column "tenant_id" does not exist (42703)` in `get_current_user_tenant_id()` + duplicate policy collisions with `000_` | **FIXED** (`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';` + `DROP POLICY IF EXISTS` guards) |
| 3 | `006_all_role_accounts.sql` | `no unique or exclusion constraint matching ON CONFLICT (email) (42P10)` on `auth.users` | **FIXED** (`ON CONFLICT (id) DO UPDATE SET`) |
| 4 | **5 Duplicate Version Prefix Groups (16 files)** | `duplicate key value violates unique constraint "schema_migrations_pkey" (23505)` | **AWAITING APPROVAL** (renaming changes `schema_migrations.version` relative to deployed DBs) |

## 2. Duplicate Migration Version Prefixes Found

| Duplicate Prefix | Files Sharing Prefix |
|---|---|
| `006` | `006_all_role_accounts.sql`, `006_onboarding_team_and_cases.sql` |
| `20261116` | `20261116_bank_account_presets.sql`, `20261116_placement_enrollments.sql` |
| `20261118` | `20261118_add_job_openings_description.sql`, `20261118_atomic_admission_sequence_and_workflow.sql`, `20261118_fix_doubts_and_notifications_schema.sql`, `20261118_update_placement_enrollments_constraints.sql` |
| `20261125` | `20261125_atomic_normalized_financial_persistence.sql`, `20261125_idempotency_keys.sql` |
| `20261207` | `20261207_commit_fee_payment_delta.sql`, `20261207_enterprise_performance_indexes.sql`, `20261207_expenses_enterprise_remediation.sql`, `20261207_fast_notifications_rpc.sql`, `20261207_fee_approvals_server_filter_rpc.sql`, `20261207_mock_interview_slots.sql` |

## 3. Files Modified
1. `supabase/migrations/000_full_schema_rls_and_seed.sql` — Added `SET LOCAL search_path TO public, extensions;`
2. `supabase/migrations/002_rls_policies.sql` — Added `ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';` and `DROP POLICY IF EXISTS` guards before each `CREATE POLICY`
3. `supabase/migrations/006_all_role_accounts.sql` — Changed `ON CONFLICT (email)` → `ON CONFLICT (id)` (9 statements)

## 4. Verification Status
- Local Docker Postgres 17 cleanly executed **`000_`, `001_`, `002_`, `003_`, `004_`, `005_`, and `006_all_role_accounts.sql`** before stopping on duplicate version prefix `006` in `006_onboarding_team_and_cases.sql`.
- **Full `npx supabase db reset --local` Status:** **NO-GO / BLOCKED** until you approve renaming the 5 duplicate migration version prefix groups to unique timestamps (e.g., `006001_`, `006002_`, `20261116000001_`, etc.).

## 5. Production Compatibility Risk
- Renaming historical migration files does **not** alter existing tables or data on production, **but** any future `supabase db push --linked` against production would need `supabase migration repair` if the remote `schema_migrations` table recorded the old prefix versions.
