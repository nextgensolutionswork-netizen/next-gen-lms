# 46 — Staging Security Remediation Report

**Date:** 2026-12-05  
**Target:** Staging (`mzkrvvnmmjcjygwllabn` — `next-gen-lms-staging`) ONLY  
**Production (`tgohtdzwehhjfahtgovq`):** Untouched

---

## 1. Seven `ERROR`-Level RLS Findings Resolved

All 7 `rls_disabled_in_public` errors reported by `supabase_mcp:get_advisors` on `mzkrvvnmmjcjygwllabn` were remediated without blanket `USING (true)` policies and without deleting any backup tables:

| Table | Before | Remediation Applied | After (`rowsecurity`) |
| :--- | :--- | :--- | :---: |
| `public.idempotency_keys` | `rowsecurity = false` | Enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT ALL` to `service_role, postgres` only | `true` |
| `public.onboarding_cases` | `rowsecurity = false` | Enabled RLS; `REVOKE ALL` from `PUBLIC, anon`; least-privilege tenant + institute + role policies for staff (`SELECT/INSERT/UPDATE`) and student-own `SELECT` | `true` |
| `public.doubt_messages_backup_20261118` | `rowsecurity = false` | Preserved table; enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role, postgres` only | `true` |
| `public.job_applications_backup_20261118` | `rowsecurity = false` | Preserved table; enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role, postgres` only | `true` |
| `public.job_openings_backup_20261118` | `rowsecurity = false` | Preserved table; enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role, postgres` only | `true` |
| `public.notifications_backup_20261118` | `rowsecurity = false` | Preserved table; enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role, postgres` only | `true` |
| `public.student_doubts_backup_20261118` | `rowsecurity = false` | Preserved table; enabled RLS; `REVOKE ALL` from `PUBLIC, anon, authenticated`; `service_role, postgres` only | `true` |

### Post-Remediation Advisor Verification
- `pg_tables WHERE schemaname = 'public' AND rowsecurity = false`: **0 rows**.
- `supabase_mcp:get_advisors (type: security)` on `mzkrvvnmmjcjygwllabn`: **0 `ERROR`-level findings**.
- Remaining `WARN`-level findings (6, reported separately):
  - `function_search_path_mutable` (3): `public.delete_disposable_todo`, `public.sync_notification_links`, `public.sync_doubt_assigned_fields`
  - `authenticated_security_definer_function_executable` (2): `public.get_current_user_role()`, `public.get_current_user_tenant_id()`
  - `auth_leaked_password_protection` (1): Disabled in Staging Auth settings.
- Remaining `INFO`-level findings: 12 `rls_enabled_no_policy` (all server-only or revoked tables: `admission_sequences`, `auth_rate_limits`, `bank_account_presets`, `crm_team_members`, `crm_teams`, `idempotency_keys`, `student_unique_sequences`, and the 5 `*_backup_20261118` tables).

---

## 2. Private `student-photos` Storage Bucket (Approval 3)

- Created `storage.buckets` entry `id = 'student-photos'` on `mzkrvvnmmjcjygwllabn`:
  - `public = false` (no anonymous access)
  - `file_size_limit = 5242880` (5 MB)
  - `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp']`
- Added `storage.objects` policies `Authorized Student Photos Read` and `Authorized Student Photos Upload` (`TO authenticated`), restricting access to authorized staff roles or the owning student (`owner = auth.uid()` or `name LIKE auth.uid() || '/%'`).
