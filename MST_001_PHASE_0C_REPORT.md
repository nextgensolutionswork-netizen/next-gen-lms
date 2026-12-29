# MST-001 — Phase 0C Report: Production Reconciliation, Credential Containment & Bank Data Remediation

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Severity:** **Critical**  
**MST-001 Status:** **OPEN — Critical**  
**Actions Taken:** Strictly read-only audit + isolated regression test (`bank-account-presets-bug10.test.ts` `16/16`). Zero DB writes, zero credential rotations, zero deletions/untracking, zero commits, pushes, merges, history rewrites, or deployments.  
**Redaction Guarantee:** Zero passwords, JWTs, API keys, bank account numbers, or UPI IDs appear in this report.

---

## 1. Production Access Status

- **Connected Supabase MCP Org:** `jwexaeeybzkghbvuvjnt` (`"one app"`)
- **Accessible Projects:** **Only `ltxlvevhjnnwfpyoegzr`** (staging, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres `17.12`).
- **Production (`tgohtdzwehhjfahtgovq`):** **BLOCKED** — not in connected MCP org.
- **Exposed Credential Project (`neiccpnxftfmmwnvtgdy`):** **BLOCKED** — not in connected MCP org.
- Staging data was **not** substituted for production data.

---

## 2. Record-Level Reconciliation Status

| Source | `profiles`/`users` | `admissions` | `students` | `leads` | `courses` | `feeAccounts` | `payments` | `receipts` | `expenses` | `auditLogs` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `data/institute_store.backup.20261116_bank_presets.json` (`2026-10-31`) | 19 | 1,026 | 550 | 75 | 4 | 1,000 | 1,049 | 564 | 3 | 1,154 |
| `data/institute_store.json` (`2026-12-26`) | 11 | 6 | 6 | 4 | 14 | 1 | 1 | 0 | 0 | 9 |
| **Production (`tgohtdzwehhjfahtgovq`)** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** |

*Discrepancy classification (Identical / Newer in production / Newer in snapshot / Missing from production / Missing from snapshot / Conflicting / Archived / Manual review) is **PENDING** owner-supplied production output below.*

---

## 3. Owner-Executable Read-Only Reconciliation Procedure

Run in the **Supabase SQL Editor** for **`tgohtdzwehhjfahtgovq`** (100% read-only `SELECT`s; never prints PII):

```sql
-- 1. Table row counts & timestamp ranges
SELECT 'profiles' AS tbl, count(*), min(created_at), max(updated_at) FROM public.profiles
UNION ALL SELECT 'admissions', count(*), min(created_at), max(updated_at) FROM public.admissions
UNION ALL SELECT 'students', count(*), min(created_at), max(updated_at) FROM public.students
UNION ALL SELECT 'leads', count(*), min(created_at), max(updated_at) FROM public.leads
UNION ALL SELECT 'courses', count(*), min(created_at), max(updated_at) FROM public.courses
UNION ALL SELECT 'batches', count(*), min(created_at), max(updated_at) FROM public.batches
UNION ALL SELECT 'student_fee_accounts', count(*), min(created_at), max(updated_at) FROM public.student_fee_accounts
UNION ALL SELECT 'payments', count(*), min(created_at), max(updated_at) FROM public.payments
UNION ALL SELECT 'receipts', count(*), min(created_at), max(created_at) FROM public.receipts
UNION ALL SELECT 'expenses', count(*), min(created_at), max(updated_at) FROM public.expenses
UNION ALL SELECT 'audit_logs', count(*), min(created_at), max(created_at) FROM public.audit_logs
UNION ALL SELECT 'bank_account_presets', count(*), min(created_at), max(updated_at) FROM public.bank_account_presets;

-- 2. Financial totals (anonymized aggregates)
SELECT
  COALESCE(sum(net_payable), 0) AS total_net_payable,
  COALESCE(sum(collected_amount), 0) AS total_collected,
  COALESCE(sum(outstanding_balance), 0) AS total_outstanding
FROM public.student_fee_accounts;

SELECT status, verification_status, count(*), COALESCE(sum(amount), 0) AS sum_amount
FROM public.payments
GROUP BY 1, 2
ORDER BY 1, 2;

-- 3. Referential integrity checks
SELECT count(*) AS orphan_students_no_admission
FROM public.students s
LEFT JOIN public.admissions a ON a.id = s.admission_id
WHERE s.admission_id IS NOT NULL AND a.id IS NULL;

SELECT count(*) AS orphan_fee_accounts_no_admission
FROM public.student_fee_accounts f
LEFT JOIN public.admissions a ON a.id = f.admission_id
WHERE f.admission_id IS NOT NULL AND a.id IS NULL;

-- 4. Bank account presets check (no account numbers printed)
SELECT id, bank_name, is_primary, is_active, is_verified, is_archived, verification_status, updated_at
FROM public.bank_account_presets
ORDER BY id;
```

Share **only the aggregate JSON/table output** (zero PII, zero account numbers) to complete record-level reconciliation.

---

## 4. Bank Account Dependency Inventory (20 Hardcoded Entries)

- **Source file with hardcoded real-looking entries:**
  - [lib/constants/bank-accounts.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/constants/bank-accounts.ts) — `REFERENCE_20_BANK_ACCOUNTS` (`lines 25–94`, 20 entries: HDFC, Canara, Kotak Mahindra, Axis Bank + UPI IDs).
  - **[supabase/migrations/20261116_bank_account_presets.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/migrations/20261116_bank_account_presets.sql) (`lines 51–70`)** — **NEW FINDING**: the tracked migration SQL also embeds all 20 account numbers and UPI IDs!
- **Active code consumers:**
  - [app/api/settings/bank-accounts/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/settings/bank-accounts/route.ts) — calls `store.hydrateFromDisk()` **before** `getAuthenticatedUserFromRequest(req)` on lines `12` & `57`; reads/writes in-memory `store` instead of `public.bank_account_presets`.
  - [lib/services/bank-account-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/bank-account-service.ts) (`lines 4, 123, 377`)
  - [lib/services/data-store.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/data-store.ts) (`lines 66–69, 819, 890`)
  - [lib/utils/bank-autofill.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/utils/bank-autofill.ts) (`lines 5–19, 45`)
  - [app/(dashboard)/settings/page.tsx](file:///e:/my%20erp%20hub/next-gen-lms/app/(dashboard)/settings/page.tsx) (`lines 218, 242, 265, 288, 311`) — calls `/api/settings/bank-accounts`.
  - [tests/bank-account-presets-bug10.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/bank-account-presets-bug10.test.ts) (`16/16` tests pass).
- **Existing DB table:** `public.bank_account_presets` **already exists** (created by `20261116_bank_account_presets.sql`).
  - **RLS gap found:** `SELECT` policy allows **any `authenticated` role** (including students) to read verified active presets. Should be restricted to authorized staff roles (`super_admin`, `admin`, `accountant`, `counsellor`, `counsellor_lead`) with masked account numbers for non-finance views.

---

## 5. Proposed Bank Account Migration Plan (Review Only — NOT Executed)

1. Verify all 20 records are present and accurate in production `public.bank_account_presets` (Step 4 of owner SQL above).
2. Add a proposed migration (unexecuted) tightening `bank_account_presets` RLS `SELECT` policy to authorized staff roles and adding optional `institute_id` column scoping.
3. Update `app/api/settings/bank-accounts/route.ts`:
   - Move `getAuthenticatedUserFromRequest(req)` **above** any store read; remove `store.hydrateFromDisk()` in live mode.
   - Read/write `public.bank_account_presets` directly when `isLiveSupabaseEnabled()` is true.
   - Mask account numbers (`****1234`) for non-admin/non-accountant responses where full numbers are not needed.
4. Replace real account numbers/UPI IDs in `lib/constants/bank-accounts.ts` with synthetic test-only placeholders once production DB completeness is confirmed.
5. Sanitize `supabase/migrations/20261116_bank_account_presets.sql` during coordinated Git history cleanup (do **not** alter already-applied migration history retroactively without approval).

---

## 6. Credential Containment & Rotation Plan (`neiccpnxftfmmwnvtgdy`)

- **15 commits in Git history reference `neiccpnxftfmmwnvtgdy`:**
  `cc453bc`, `9f5ab15`, `0c4e458`, `833d826`, `5294e2c`, `649aabd`, `6d603cf`, `8c84f36`, `5b6744c`, `be75de9`, `bec19cc`, `bb552ab`, `0db22ee`, `27e534e`, `01cecac`.
- **Exposed privileged credentials (already scrubbed from HEAD in Phase 0, still in Git history):**
  - `service_role` JWT (CRITICAL — bypasses RLS)
  - `anon` JWT & `sb_publishable_` key (public-scoped, rotate together with JWT secret)
- **Dependent app:** Render staging `nextgen-lms-staging.onrender.com` (`render.yaml`).
- **Rotation steps (awaiting approval — NOT executed):**
  1. Owner of Supabase org hosting `neiccpnxftfmmwnvtgdy` confirms active vs deprecated.
  2. If active: rotate JWT secret (invalidating both old `service_role` and `anon` JWTs) + rotate publishable key during a brief maintenance window.
  3. Update Render dashboard env vars (`sync: false` already set in `render.yaml`) and local `.env.local` if applicable.
  4. Verify old JWTs return HTTP `401`.
  5. Note: active user sessions on `neiccpnxftfmmwnvtgdy` will be signed out on JWT secret rotation (staging-only impact).

---

## 7. Backup & Reporting Replacement Plan

- **`/api/database/backup`:** Currently returns HTTP `409` in live mode (only caller found: `scripts/audit-smoke-check.mjs:13`). Replace with documented Supabase automated/PITR backups + optional `super_admin` read-only streamed export from Supabase to private Storage.
- **`scripts/generate-daily-report.mjs`:** No automated callers found. Replace snapshot read with read-only Supabase aggregate queries before enabling any scheduled run.
- **Staging scripts allowlist:** Upgrade `provision-staging-auth-users.mjs`, `seed-staging-database.mjs`, and `verify-step3-synthetic-accounts.mjs` from `tgohtdzwehhjfahtgovq` blocklist to an explicit `ALLOWED_STAGING_REFS` allowlist.
- **Backup key custody:** Move `backup.key` out of `scratch/mst001_backups/` into the organization's offline password/secrets vault separate from the `.enc` archives.

---

## 8. Financial Persistence Verification

- `lib/supabase/sync-service.ts`: `syncLocalToPostgres()` throws in production; disk calls occur only when `!isLiveSupabaseEnabled()`.
- `lib/services/finance-service.ts:1675`: `store.persistSync()` resides in legacy local write-off helper; live financial routes must fail closed on Supabase RPC errors.
- `lib/services/admission-update-service.ts`: Phase 4–7 fail-closed atomic RPC (`transition_admission_course_atomic`) never falls back to sequential/disk writes.

---

## 9. Sensitive Data Removal Inventory

| Item | Count / Size | Classification |
| --- | --- | --- |
| `data/institute_store.backup.20261116_bank_presets.json` | `10.5 MB` | **Preserve securely (encrypted offline)** → Untrack & remove from Git history after production reconciliation |
| `data/institute_store.json` | `159 KB` | **Preserve securely (encrypted offline)** → Untrack & remove from Git history after production reconciliation |
| `lib/constants/bank-accounts.ts` | `20` entries | **Replace** with synthetic placeholders after confirming `public.bank_account_presets` completeness |
| `supabase/migrations/20261116_bank_account_presets.sql` | `20` entries | **Sanitize** in history cleanup plan (after approval) |
| `render.yaml`, `scripts/provision-staging-auth-users.mjs`, `scripts/seed-staging-database.mjs`, `scripts/verify-step3-synthetic-accounts.mjs`, `.env.example` | `5` files | **Sanitized in HEAD**; remove from Git history (`15` commits) after credential rotation |
| `lib/services/*.bak` | `3` files (`1` commit) | **Untrack & remove from Git history** after approval |
| `evidence/` | JSON/SQL/logs/PNGs | **Review for PII**, then untrack or move sanitized docs |
| Git tags | `0` tags (`git tag -l` empty) | None |
| Remote branches | `11` named branches (`origin/HEAD` + 11 = 12 `git branch -r` lines) | Include all `11` branches in coordinated `git filter-repo` plan |

---

## 10. CI Allowlist Removal Plan

All 5 temporary entries in `scripts/ci-secret-and-data-check.mjs` (`PENDING_MST001_ALLOWLIST`) can be cleared immediately after:
- **2 `data/institute_store*.json` files:** Owner-run reconciliation confirms zero unique missing records (or approved non-destructive import) + `git rm --cached`.
- **3 `lib/services/*.bak` files:** Owner approves `git rm --cached`.

---

## 11. Regression Test Results

| Check | Status | Count / Result |
| --- | :---: | --- |
| `tests/bank-account-presets-bug10.test.ts` *(Phase 0C)* | **PASS** | `16/16` passed |
| `tests/mst001-containment.test.ts` *(Phase 0B)* | **PASS** | `4/4` passed |
| `tests/database-persistence.test.ts` *(Phase 0B)* | **PASS** | `15/15` passed |
| `tests/phase7-staff-roles-and-occ.test.ts` *(Phase 0B)* | **PASS** | `10/10` passed |
| `tests/course-upgrade-downgrade-pricing.test.ts` *(Phase 0B)* | **PASS** | `11/11` passed |
| `tests/phase3-course-transition-atomic-pglite.test.ts` *(Phase 0B)* | **PASS** | `3/3` passed |
| `tests/payment-gateway.test.ts` *(Phase 0B)* | **PASS** | `12/12` passed |
| `node scripts/ci-secret-and-data-check.mjs` *(Phase 0B)* | **PASS** | `970` files scanned; `0` new secrets/snapshots |
| `npm run lint -- --quiet` *(Phase 0B)* | **PASS** | Exit `0` |
| `npm run typecheck` *(Phase 0)* | **PASS** | Exit `0` |
| `npm run build` *(Phase 0)* | **PASS** | Exit `0` (`22/22` static pages) |
| Production reconciliation (`tgohtdzwehhjfahtgovq`) | **BLOCKED** | No read access in MCP org `jwexaeeybzkghbvuvjnt` |

**Note:** These are **targeted** regression suites (`71/71` combined across Phase 0B–0C runs), **not** a full-repository Vitest run.

---

## 12. Remaining Blockers

1. Owner-run production reconciliation SQL on **`tgohtdzwehhjfahtgovq`** (Section 3).
2. Status confirmation & rotation decision for **`neiccpnxftfmmwnvtgdy`** (Section 6).
3. Approval to move `app/api/settings/bank-accounts/route.ts` auth above `hydrateFromDisk()`, tighten `bank_account_presets` RLS, and replace hardcoded bank presets in `lib/constants/bank-accounts.ts`.
4. Approval to remove the 5 allowlisted legacy files (`git rm --cached`) and schedule coordinated `git filter-repo` history rewrite across the 11 branches.

---

## 13. Exact Phase 0D Approval Requirements

To begin **Phase 0D** (non-destructive local hardening + reconciliation):
1. Provide the **anonymized output** of Section 3's read-only SQL from `tgohtdzwehhjfahtgovq`.
2. Confirm whether `neiccpnxftfmmwnvtgdy` is **active** (schedule rotation) or **deprecated** (pause/delete).
3. Approve local code hardening for `app/api/settings/bank-accounts/route.ts` (auth-first + DB-backed) and explicit staging allowlist in the 3 staging scripts.
4. Separately approve any future `git rm --cached`, credential rotation, or `git filter-repo` execution.

**MST-001 remains OPEN — Critical.** Stopped at the approval boundary.
