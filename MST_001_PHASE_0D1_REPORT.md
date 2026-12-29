# MST-001 — Phase 0D-1: Non-Destructive Security Implementation Report

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Severity:** **Critical**  
**MST-001 Status:** **OPEN — Critical**  
**Actions Taken:** Local non-destructive security fixes + isolated PGlite & Vitest verification only. Zero remote DB writes, zero remote migrations, zero snapshot deletions/untracking, zero credential rotations, zero commits, pushes, merges, history rewrites, or deployments.  
**Redaction Guarantee:** Zero JWTs, API keys, passwords, authentic bank account numbers, or UPI IDs appear in this report or in any new migration/test file.

---

## 1. Exact File-by-File Implementation Summary

### Modified in Phase 0D-1
1. **[app/api/settings/bank-accounts/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/settings/bank-accounts/route.ts):**
   - Moved `getAuthenticatedUserFromRequest(req)` **above** any disk hydration or DB access in both `GET` and `POST`.
   - Added `BANK_ACCOUNT_VIEW_ROLES` (`super_admin`, `admin`, `accountant`, `counsellor`, `counsellor_lead`), `BANK_ACCOUNT_ADMIN_ROLES` (`super_admin`, `admin`), and `FULL_ACCOUNT_NUMBER_ROLES` (`super_admin`, `admin`, `accountant`).
   - Added `maskAccountNumber()` returning masked values (`****XXXX`) + `account_number_masked: true` for non-finance/non-admin roles (`counsellor`, `counsellor_lead`).
   - In live Supabase mode: reads/writes `public.bank_account_presets` directly with explicit column projection, institute scoping (`canActorAccessInstitute`), and fail-closed `500` on DB error (never falls back to hardcoded/JSON presets). Disables hardcoded `import_reference_accounts` in live mode (`409`).
   - Preserves isolated non-live/synthetic mode for existing unit tests.
2. **[scripts/provision-staging-auth-users.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/provision-staging-auth-users.mjs)**, **[scripts/seed-staging-database.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/seed-staging-database.mjs)**, **[scripts/verify-step3-synthetic-accounts.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/verify-step3-synthetic-accounts.mjs):**
   - Upgraded from production blocklist-only to explicit **`ALLOWED_STAGING_REFS = new Set(['ltxlvevhjnnwfpyoegzr'])`** allowlist (plus retained production block). Rejects unknown project refs cleanly.
3. **[scripts/ci-secret-and-data-check.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/ci-secret-and-data-check.mjs):**
   - Extended to detect hardcoded `account_number` literals in source/migration files (`BANK_NUMBER_PATTERN`) without expanding `PENDING_MST001_ALLOWLIST`.
   - **New finding caught immediately:** `lib/services/bank-account-service.ts` (`lines 139, 155`) and `lib/services/data-store.ts` (`lines 835, 886, 2186, 2200`) also contain hardcoded `account_number` literals!

### Added in Phase 0D-1
4. **[supabase/proposed/20261229_harden_bank_account_presets_rls.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_harden_bank_account_presets_rls.sql)** *(UNEXECUTED on remote DBs)* — forward-only RLS hardening migration adding `institute_id text`, index, and least-privilege `SELECT` / `INSERT` / `UPDATE` / `DELETE` policies.
5. **[tests/mst001-phase0d1-security.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/mst001-phase0d1-security.test.ts)** — 9 isolated tests covering bank API auth/RBAC/masking, PGlite RLS enforcement, and explicit staging allowlist enforcement.

*(All prior Phase 0/0B/0C edits remain preserved.)*

---

## 2. Git Diff Summary (Cumulative Phase 0 → 0D-1)

```text
 .env.example                                |   4 +-
 .github/workflows/ci-cd.yml                 |   6 +-
 .github/workflows/ci.yml                    |  15 +++
 .gitignore                                  |   6 +-
 .vercelignore                               |   5 +-
 app/api/database/backup/route.ts            |  33 ++++-
 app/api/settings/bank-accounts/route.ts     | 182 ++++++++++++++++++++++++++--
 lib/services/data-store.ts                  |   8 +-
 lib/services/persistent-storage-adapter.ts  |  37 +++++-
 render.yaml                                 |   6 +-
 scripts/generate-daily-report.mjs           |   8 ++
 scripts/provision-staging-auth-users.mjs    |  23 +++-
 scripts/seed-staging-database.mjs           |  18 ++-
 scripts/verify-step3-synthetic-accounts.mjs |  20 ++-
 14 files changed, 335 insertions(+), 36 deletions(-)
```

---

## 3. Bank Account API Security Changes

- **Unauthenticated `GET`/`POST`:** Returns **`401`** before any disk hydration or database query.
- **`student` / unauthorized roles `GET`:** Returns **`403`**.
- **`counsellor` / `counsellor_lead` `GET`:** Returns **`200`** with `account_number` masked (`****XXXX`, `account_number_masked: true`) and institute-scoped.
- **`accountant` `GET`:** Returns **`200`** with full numbers for authorized payment collection within own institute.
- **`admin` / `super_admin` `POST`:** Writes directly to `public.bank_account_presets` in live mode and returns `200` only after DB write succeeds (`409` for legacy hardcoded bulk import). Non-admins receive **`403`**.

---

## 4. Proposed Database Migration

- File: [20261229_harden_bank_account_presets_rls.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_harden_bank_account_presets_rls.sql) (**NOT executed on staging or production**).
- Verified locally in **isolated PGlite** with strictly synthetic fixtures.
- Includes explicit rollback comment (`DROP POLICY ...`).

---

## 5. RLS Authorization Matrix (`public.bank_account_presets`)

| Role | `SELECT` | `INSERT` | `UPDATE` | `DELETE` |
| --- | :---: | :---: | :---: | :---: |
| `student` | Denied (`0` rows) | Denied | Denied | Denied |
| `trainer` / `support` / others | Denied | Denied | Denied | Denied |
| `counsellor` / `counsellor_lead` | Verified, active, non-archived rows in **own institute** | Denied | Denied | Denied |
| `accountant` | Verified, active, non-archived rows in **own institute** | Denied | Denied | Denied |
| `admin` | All rows in **own institute** (incl. pending) | **Own institute** | **Own institute** | Denied |
| `super_admin` | All institutes | All | All | Allowed |

---

## 6. Bank Account Preservation & Reconciliation Requirements

- Original 20 entries remain **preserved** in `lib/constants/bank-accounts.ts` and `supabase/migrations/20261116_bank_account_presets.sql` until production DB parity is confirmed via owner-run SQL (see `MST_001_PHASE_0C_REPORT.md` Section 3).
- Newly detected hardcoded `account_number` literals in:
  - `lib/services/bank-account-service.ts` (`lines 139, 155`)
  - `lib/services/data-store.ts` (`lines 835, 886, 2186, 2200`)
- Must be replaced with synthetic placeholders **only after** verifying production `public.bank_account_presets` parity.

---

## 7. Backup & Reporting Implementation Status

- **`/api/database/backup`:** Auth-first; returns `409` in live mode (no UI/cron callers; only `scripts/audit-smoke-check.mjs:13`). Authoritative production backup remains **Supabase PITR/automated backups**.
- **`scripts/generate-daily-report.mjs`:** Production safety block active; no scheduled callers found. Ready to be migrated to read-only Supabase aggregates if automated daily reporting is enabled.

---

## 8. Financial Persistence Verification

- `lib/supabase/sync-service.ts`: Blocks `syncLocalToPostgres()` in production; disk calls occur only when `!isLiveSupabaseEnabled()`.
- `lib/services/admission-update-service.ts`: Fail-closed atomic PostgreSQL RPC (`transition_admission_course_atomic`); no silent sequential or disk fallback.
- `app/api/settings/bank-accounts/route.ts`: Live mode now fails closed (`500`) on DB error instead of returning stale in-memory data.

---

## 9. CI Security Enforcement Status

- **`PENDING_MST001_ALLOWLIST` was NOT expanded** (still strictly 5 legacy entries).
- Running `node scripts/ci-secret-and-data-check.mjs` now intentionally **FAILS** on the 2 newly discovered legacy bank-number files:
  - `lib/services/bank-account-service.ts`
  - `lib/services/data-store.ts`
- Zero exposed JWTs, `sb_secret_`, `rzp_live_`, private keys, or new `data/*.json` / `.bak` files detected across all tracked files.

---

## 10. Regression Test Results

| Check | Status | Count / Detail |
| --- | :---: | --- |
| `tests/mst001-phase0d1-security.test.ts` | **PASS** | `9/9` (bank API auth/RBAC/masking, PGlite RLS matrix, staging allowlist) |
| `tests/bank-account-presets-bug10.test.ts` | **PASS** | `16/16` |
| `tests/mst001-containment.test.ts` | **PASS** | `4/4` |
| `tests/database-persistence.test.ts` | **PASS** | `15/15` |
| `tests/phase7-staff-roles-and-occ.test.ts` | **PASS** | `10/10` |
| `tests/course-upgrade-downgrade-pricing.test.ts` | **PASS** | `11/11` |
| `tests/phase3-course-transition-atomic-pglite.test.ts` | **PASS** | `3/3` |
| `tests/payment-gateway.test.ts` | **PASS** | `12/12` |
| `npm run lint -- --quiet` | **PASS** | Exit `0` (zero errors) |
| `npm run typecheck` | **PASS** | Exit `0` (zero errors) |
| `node scripts/ci-secret-and-data-check.mjs` | **FAIL (expected — unmasked legacy bank literals)** | Caught 2 additional legacy files (`bank-account-service.ts`, `data-store.ts`) |
| Production reconciliation (`tgohtdzwehhjfahtgovq`) | **BLOCKED** | No access in MCP org `jwexaeeybzkghbvuvjnt` |

**Executed Vitest total:** **80 passed, 0 failed, 0 skipped** across 8 suites *(targeted security/finance/persistence suites — not a full-repository run)*.

---

## 11. Remaining Production Access Blockers

- Connected Supabase MCP org (`jwexaeeybzkghbvuvjnt`) still only sees staging `ltxlvevhjnnwfpyoegzr`.
- Production reconciliation (`tgohtdzwehhjfahtgovq`) and exposed-credential project status (`neiccpnxftfmmwnvtgdy`) remain **BLOCKED** pending owner access or anonymized SQL export.

---

## 12. Rollback Procedure

- Uncommitted local changes on `bharradwaz-changes` can be reverted per file via `git checkout -- <file>` (never restore hardcoded credentials or re-enable production disk hydration).
- Proposed RLS migration (`20261229_harden_bank_account_presets_rls.sql`) has **not** been applied to any remote database.

---

## 13. Exact Phase 0D-2 Approval Requirements

1. Provide anonymized read-only reconciliation output from production **`tgohtdzwehhjfahtgovq`**.
2. Confirm status of **`neiccpnxftfmmwnvtgdy`** (rotate JWTs/keys if active, or pause/delete if deprecated).
3. Approve replacing hardcoded `account_number` literals in `lib/constants/bank-accounts.ts`, `lib/services/bank-account-service.ts`, and `lib/services/data-store.ts` with synthetic test placeholders (after verifying DB parity).
4. Approve applying `20261229_harden_bank_account_presets_rls.sql` to staging `ltxlvevhjnnwfpyoegzr` first (then separately to production).
5. Separately approve any future `git rm --cached`, credential rotation, or `git filter-repo` history cleanup.

**MST-001 remains OPEN — Critical.** Stopped at the approval boundary.
