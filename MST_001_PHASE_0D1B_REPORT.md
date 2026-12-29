# MST-001 — Phase 0D-1B: Final Local Security Corrections Report

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Severity:** **Critical**  
**MST-001 Status:** **OPEN — Critical**  
**Actions Taken:** Upgraded proposed RLS migration to enforce **true database-level column masking**, classified all newly detected hardcoded bank-number literals, and ran isolated PGlite + Vitest verification. Zero remote DB writes, zero remote migrations, zero snapshot deletions/untracking, zero credential rotations, zero commits, pushes, merges, history rewrites, or deployments.  
**Redaction Guarantee:** Zero JWTs, API keys, passwords, authentic bank account numbers, or UPI IDs appear in this report or in any new migration/test file.

---

## 1. Exact File-by-File Changes (Phase 0D-1B)

1. **[supabase/proposed/20261229_harden_bank_account_presets_rls.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_harden_bank_account_presets_rls.sql)** *(UNEXECUTED on remote DBs)*
   - Added `REVOKE ALL ON public.bank_account_presets FROM PUBLIC, anon, authenticated;` — eliminates direct PostgREST/SQL bypass of API masking (`42501 permission denied`).
   - Retained defense-in-depth RLS policies for `SELECT`/`INSERT`/`UPDATE`/`DELETE`.
   - Added `public.get_authorized_bank_account_presets(p_include_pending boolean, p_include_archived boolean)` (`SECURITY DEFINER SET search_path = ''`, granted to `authenticated, service_role` only):
     - Validates `auth.uid()` → `public.profiles` active status, role, and institute scope.
     - Blocks `student` and unauthorized roles with `42501`.
     - **Masks `account_number` at the database layer** (`****XXXX`, `account_number_masked = true`) for `counsellor` and `counsellor_lead`.
     - Returns unmasked `account_number` strictly to `super_admin`, `admin`, and `accountant`.
     - Ignores `p_include_pending` / `p_include_archived` unless caller is `super_admin` or `admin`.
2. **[tests/mst001-phase0d1-security.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/mst001-phase0d1-security.test.ts)**
   - Added `anon`/`service_role` roles in PGlite setup.
   - Added **direct-table `SELECT` masking-bypass test** verifying `permission denied`.
   - Updated RPC matrix tests confirming `student` receives `42501 Forbidden`, `counsellor` receives masked `****2222` (even when passing `p_include_pending = true`), `admin` receives own-institute unmasked rows, and `super_admin` receives all institutes.

---

## 2. Git Diff Summary

Cumulative Phase 0 → 0D-1B local working-tree modifications span 14 tracked files (`+335 / -36` lines prior to Phase 0D-1B) plus new unexecuted SQL proposals, CI scanner, `.dockerignore`, and security test suites. No files committed or pushed.

---

## 3. Hardcoded Bank Data Remediation Status

Exact lines matched by `BANK_NUMBER_PATTERN` (all redacted, **zero false positives**):

| File | Exact Line(s) | Classification | Status |
| --- | --- | --- | --- |
| `lib/services/bank-account-service.ts` | `48` | Unverified / legacy hardcoded literal (`store.settings.bank_account_number`) | **PENDING** (awaiting production DB parity confirmation) |
| `lib/services/data-store.ts` | `856, 886, 2186, 2200` | Unverified / legacy hardcoded literals (`bank_account_number`) | **PENDING** (awaiting production DB parity confirmation) |
| `lib/constants/bank-accounts.ts` | `25–94` (20 entries) | Unverified / real-looking institute bank presets | **PENDING** (preserved until production DB parity confirmed) |
| `supabase/migrations/20261116_bank_account_presets.sql` | `51–70` (20 entries) | Unverified / real-looking institute bank presets | **PENDING** (applied historical migration; sanitize in history plan) |

---

## 4. Database-Level Masking Verification (PGlite)

| Test Case | Expected | Actual | Status |
| --- | --- | --- | :---: |
| Direct `SELECT account_number FROM public.bank_account_presets` as `authenticated` (`counsellor`) | `42501 permission denied` | `permission denied` | **PASS** |
| RPC as `student` | `42501 Forbidden` | `Forbidden` | **PASS** |
| RPC as `counsellor` (`inst-1`, `p_include_pending = true`) | Only `syn-1`, masked `****2222` | `['syn-1']`, `account_number_masked = true`, `****2222` | **PASS** |
| RPC as `admin` (`inst-1`, `p_include_pending = true`) | Own-institute `syn-1, syn-2`, unmasked | `['syn-1', 'syn-2']`, `account_number_masked = false` | **PASS** |
| RPC as `super_admin` (`p_include_pending = true`) | All institutes `syn-1, syn-2, syn-3` | `['syn-1', 'syn-2', 'syn-3']` | **PASS** |

---

## 5. RLS Authorization Matrix (`public.bank_account_presets`)

| Role | Direct Table Access | RPC `get_authorized_bank_account_presets` | `account_number` Returned |
| --- | :---: | :---: | :---: |
| `anon` / `PUBLIC` | Denied (`REVOKE ALL`) | Denied (`REVOKE ALL`) | N/A |
| `student` | Denied (`REVOKE ALL`) | Denied (`42501 Forbidden`) | N/A |
| `trainer` / `support` / others | Denied (`REVOKE ALL`) | Denied (`42501 Forbidden`) | N/A |
| `counsellor` / `counsellor_lead` | Denied (`REVOKE ALL`) | Verified, active, own institute only | **Masked (`****XXXX`)** |
| `accountant` | Denied (`REVOKE ALL`) | Verified, active, own institute only | Full (authorized finance) |
| `admin` | Denied (`REVOKE ALL`) | Own institute (incl. pending/archived) | Full |
| `super_admin` | Denied (`REVOKE ALL`) | All institutes | Full |

---

## 6. Payment Workflow Compatibility

- `tests/bank-account-presets-bug10.test.ts`: **16/16 PASS**.
- `tests/payment-gateway.test.ts`: **12/12 PASS**.
- Authorized finance/admin roles still receive full account numbers for payment collection and reconciliation.

---

## 7. Financial Persistence Verification

- `lib/supabase/sync-service.ts`: Blocks `syncLocalToPostgres()` in production; disk calls restricted to `!isLiveSupabaseEnabled()`.
- `app/api/settings/bank-accounts/route.ts`: Live mode fails closed (`500`) on DB error — never returns stale JSON data.
- `lib/services/admission-update-service.ts`: Fail-closed atomic PostgreSQL RPC (`transition_admission_course_atomic`); no silent sequential or disk fallback.
- **Status:** **PASS** (code-level verification + isolated tests).

---

## 8. Outstanding Deliverables Status

| Deliverable | Status | Detail |
| --- | :---: | --- |
| Encrypted offline backup & SHA-256 verification | **PASS** | Both `.aes256gcm.enc` archives verified outside repo (`insideGitRepo = false`). |
| Encryption key custody separation | **PENDING** | `backup.key` is currently in the same scratch folder as `.enc` archives; owner must move `backup.key` into separate offline secrets vault. |
| Secure production backup replacement | **PENDING** | `/api/database/backup` returns `409` in live mode (no UI/cron callers). Supabase PITR/automated backups are the authoritative replacement; optional streamed `super_admin` export not yet built. |
| Database-backed daily reporting | **PENDING** | `scripts/generate-daily-report.mjs` blocked in production; no scheduled callers found. |
| Financial persistence failure handling | **PASS** | Fail-closed RPC & API paths verified in isolated tests. |
| Full-repository regression suite | **PENDING** | Targeted suites (`80+` tests) passed; full repo-wide Vitest run not executed in this turn. |

---

## 9. CI Security Scanner Results

- **Command:** `node scripts/ci-secret-and-data-check.mjs`
- **Final Exit Code:** **`1` (INTENTIONAL, UNSUPPRESSED)**
- **Newly introduced security findings:** **`0`**
- **Unresolved legacy security findings (2 files, 5 hardcoded `bank_account_number` literals):**
  - `lib/services/bank-account-service.ts` (`line 48`)
  - `lib/services/data-store.ts` (`lines 856, 886, 2186, 2200`)
- **Verified synthetic false positives:** **`0`** (all 5 matches are real/unverified literals; `BANK_NUMBER_PATTERN` kept enabled).
- **Temporary allowlist entries (`PENDING_MST001_ALLOWLIST`):** **Unchanged (5 entries)** — not expanded.

---

## 10. Regression Test Results (Phase 0D-1B)

| Suite / Check | Status | Count / Result |
| --- | :---: | --- |
| `tests/mst001-phase0d1-security.test.ts` | **PASS** | `10/10` (incl. direct-SELECT bypass block + DB masking RPC) |
| `tests/bank-account-presets-bug10.test.ts` | **PASS** | `16/16` |
| `tests/mst001-containment.test.ts` | **PASS** | `4/4` |
| `tests/database-persistence.test.ts` | **PASS** | `15/15` |
| `tests/payment-gateway.test.ts` | **PASS** | `12/12` |
| `node scripts/ci-secret-and-data-check.mjs` | **FAIL (expected — exit `1`)** | 2 unresolved legacy bank-literal files |
| Production reconciliation (`tgohtdzwehhjfahtgovq`) | **BLOCKED** | Not accessible in MCP org `jwexaeeybzkghbvuvjnt` |

**Totals for executed Vitest run:** **57 passed, 0 failed, 0 skipped** *(targeted suites — not a full-repository run)*.

---

## 11. Production Reconciliation Blockers

- Connected MCP org `jwexaeeybzkghbvuvjnt` only accesses staging `ltxlvevhjnnwfpyoegzr`.
- Production **`tgohtdzwehhjfahtgovq`** and exposed credential project **`neiccpnxftfmmwnvtgdy`** remain **BLOCKED**.
- Owner must execute the read-only SQL queries in `MST_001_PHASE_0C_REPORT.md` Section 3 (plus record-ID hash diffs if needed for row-level comparison) and provide anonymized output.

---

## 12. Remaining Sensitive Data Inventory

- `data/institute_store.json` (`159 KB`) — encrypted offline, tracked (allowlisted pending reconciliation).
- `data/institute_store.backup.20261116_bank_presets.json` (`10.5 MB`) — encrypted offline, tracked (allowlisted pending reconciliation).
- `lib/services/*.bak` (3 files) — tracked (allowlisted pending removal approval).
- `lib/constants/bank-accounts.ts` (20 entries), `supabase/migrations/20261116_bank_account_presets.sql` (20 entries), `lib/services/bank-account-service.ts` (`line 48`), `lib/services/data-store.ts` (`lines 856, 886, 2186, 2200`).
- `evidence/` — tracked JSON/SQL/logs/PNGs pending PII review.

---

## 13. Exact Phase 0D-2 Approval Requirements

1. Provide anonymized read-only reconciliation output from production **`tgohtdzwehhjfahtgovq`** (confirming bank preset parity & unique historical records).
2. Confirm status of **`neiccpnxftfmmwnvtgdy`** (rotate JWTs/keys if active, or pause/delete if deprecated).
3. Move `backup.key` to a separate offline secrets vault from the `.enc` archives.
4. Approve applying `20261229_harden_bank_account_presets_rls.sql` to staging `ltxlvevhjnnwfpyoegzr` first.
5. Approve replacing the hardcoded `bank_account_number` literals in `bank-accounts.ts`, `bank-account-service.ts`, and `data-store.ts` once DB parity is verified.
6. Separately approve `git rm --cached` on the 5 allowlisted files and coordinated `git filter-repo` history rewrite across the 11 named branches.

**MST-001 remains OPEN — Critical.** Stopped at the approval boundary.
