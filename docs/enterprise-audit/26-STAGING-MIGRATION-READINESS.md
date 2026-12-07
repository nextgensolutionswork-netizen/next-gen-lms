# 26 — Staging Migration Readiness & Live Blockers (Tasks 5 & 6)

**Target Staging Project:** `mzkrvvnmmjcjygwllabn`  
**Target Production Project (DO NOT APPLY):** `tgohtdzwehhjfahtgovq`

---

## 1. CLI & MCP Access Status (Task 5)

- **Connected MCP Servers:** Only `gemini-api_gemini-api-docs` is connected; no Supabase, Vercel, or GitHub management MCP servers are available.
- **Local CLI Check (`Get-Command git, node, npm, npx, gh, vercel, supabase`):** `git`, `node`, `npm`, `npx` present; `gh`, `vercel`, and `supabase` are **not installed**.
- **Required Operator Authentication Commands (for live Task 7 & Task 8 execution):**
  1. `npx supabase login` (or `SUPABASE_ACCESS_TOKEN` env var) + `npx supabase link --project-ref mzkrvvnmmjcjygwllabn`
  2. `npx vercel login` + `npx vercel link`
  3. `winget install GitHub.cli` + `gh auth login`

---

## 2. Pending Migrations Inventory (`20261204*` & `20261205*`)

| Migration | Source | Purpose | RLS / Grants |
|---|---|---|---|
| `20261204120000_phase_a_security_and_rls_hardening.sql` | `e793c74` | Phase A RLS & security hardening | Reviewed |
| `20261204150000_phase_b_atomic_admissions.sql` | `e793c74` | Atomic `commit_fee_workflow` + complimentary SAP entitlements | `service_role` execute |
| `20261204152000_phase_b_placement_persistence_and_rls.sql` | `e793c74` | Placement tables persistence & RLS | RLS enabled |
| `20261204154000_phase_b_quizzes_and_certificates.sql` | `e793c74` | Quizzes & certificates persistence & RLS | RLS enabled |
| `20261204160000_phase_b_personal_training_lms.sql` | `e793c74` | Personal Training LMS tables & RLS | RLS enabled |
| `20261204162000_phase_b_db_performance_and_orphans.sql` | `e793c74` | Covering indexes & orphan cleanup | Reviewed |
| `20261205_auth_rate_limits.sql` | Remediation | `public.auth_rate_limits` for distributed login throttling | RLS enabled; `REVOKE ALL` from `PUBLIC, anon, authenticated` |
| `20261205_institutes_master.sql` | Remediation | `public.institutes` preserving `inst-myerp-hub`, `inst-nextgen`, `inst-tecopad` | RLS enabled; `authenticated` SELECT, admin manage |
| `20261205_atomic_server_fee_sap_commit.sql` | Remediation | `trg_sync_sap_allocations_on_workflow_commit` atomic PG trigger | `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `REVOKE ALL` from `PUBLIC, anon, authenticated` |

---

## 3. Staging Isolation & Rollback Readiness

- `.env.preview` targets `https://mzkrvvnmmjcjygwllabn.supabase.co` (Staging).
- `lib/supabase/env-guard.ts` fails closed if staging/preview/server-Vitest attempts to connect to `tgohtdzwehhjfahtgovq`.
- All 3 new `20261205_*.sql` migrations are additive/idempotent (`CREATE TABLE IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `ON CONFLICT DO NOTHING`) and reversible via `DROP TRIGGER` / `DROP FUNCTION` / `DROP TABLE` without altering historical financial data.
