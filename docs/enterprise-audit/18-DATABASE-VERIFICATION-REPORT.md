# 18 — Database Verification & Migration Review Report

**Remediation Branch:** `fix/enterprise-remediation-20261205`

---

## 1. New Migrations Prepared (Unapplied — Pending Separate Approval)

1. `supabase/migrations/20261205_auth_rate_limits.sql`
   - Creates `public.auth_rate_limits (rate_key, window_start, attempt_count, updated_at)`.
   - Enables RLS and revokes all privileges from `PUBLIC, anon, authenticated`; grants `ALL` only to `service_role, postgres`.
2. `supabase/migrations/20261205_institutes_master.sql`
   - Creates `public.institutes` preserving existing IDs (`inst-myerp-hub`, `inst-nextgen`, `inst-tecopad`), unique `(tenant_id, lower(name))`, RLS enabled (`authenticated` SELECT, `super_admin`/`admin` manage).
3. Migrations integrated from `e793c74` (review before applying to production):
   - Includes `20261204_personal_training_module.sql` (if present in `e793c74`), `20261203162500_revoke_direct_sap_password_select.sql`, `20261203_sap_transactional_rpcs.sql`.

---

## 2. Live Verification Blockers (Step 9)

- **Connected MCP Servers:** Only `gemini-api_gemini-api-docs` is configured; no GitHub, Supabase, or Vercel MCP servers are available.
- **Installed CLIs:** `gh`, `vercel`, and `supabase` are not installed locally.
- **Live DB / Advisor Status:** **BLOCKED** for both `tgohtdzwehhjfahtgovq` (Production) and `mzkrvvnmmjcjygwllabn` (Staging).
- **Official CLI Installation & Auth Procedures (for operator execution):**
  - **Supabase CLI:** `npm install -g supabase` (or Scoop `scoop install supabase`), then `supabase login` and `supabase link --project-ref mzkrvvnmmjcjygwllabn` (staging).
  - **Vercel CLI:** `npm install -g vercel`, then `vercel login` and `vercel env ls` / `vercel logs`.
  - **GitHub CLI:** `winget install GitHub.cli`, then `gh auth login`.
