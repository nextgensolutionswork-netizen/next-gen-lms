# MST-001 — Phase 0B Containment Verification & Blocker Resolution Report

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**MST-001 Status:** **OPEN — Critical**  
**Actions Taken:** Strictly read-only verification and testing. Zero DB writes, zero snapshot deletions/untracking, zero credential rotations, zero commits, pushes, merges, history rewrites, or deployments.

---

## 1. Independent Verification of Phase 0 Changes

- **All 13 modified + 3 added Phase 0 files verified intact** on `bharradwaz-changes`.
- **Sensitive JSON snapshots remain tracked & untouched:** `git ls-files data/` confirms `data/institute_store.json`, `data/institute_store.backup.20261116_bank_presets.json`, and `data/backups/.gitkeep` remain tracked; `git status --short data/ lib/services/*.bak` is clean.
- **Encrypted offline backup integrity re-verified:**
  - Archive directory: `C:\Users\THINKPAD T490\.gemini\antigravity\brain\3a109ae6-5ca8-4aa7-b692-bd7672aa9141\scratch\mst001_backups\`
  - **`insideGitRepo = false`**, **`keyExistsOutsideRepo = true`** (`backup.key`, mode `0600`).
  - `data/institute_store.json`: `encExists = true`, `shaMatchesCurrentFile = true` (`595c5c640b791c89c3bdb78922668305374d9cc9ff8842f4c027179d8684f0fe`).
  - `data/institute_store.backup.20261116_bank_presets.json`: `encExists = true`, `shaMatchesCurrentFile = true` (`9172c09601440ad6e56a9f225592345c98c5ca7a8d7afb8a67498e87c2b2243e`).
  - **Key custody note:** Copy `backup.key` and both `.enc` files into your approved offline secrets vault / cold storage (do **not** store the key alongside the encrypted archives long-term).

---

## 2. Remaining Functionality & Security Gaps

| Area | Finding | Impact / Risk |
| --- | --- | --- |
| **`/api/database/backup` returning HTTP `409` in live mode** | Only referenced by `scripts/audit-smoke-check.mjs:13` (no frontend button/cron found in `app/`, `components/`, `.github/`, or `vercel.json`). | Smoke-check script should expect `401` (unauth) or `409` (live JSON backup disabled). Long-term replacement: rely on Supabase PITR/automated backups + an authenticated read-only Postgres export endpoint writing to private Storage. |
| **`scripts/generate-daily-report.mjs`** | No automated callers found in `.github/` or `vercel.json`; blocked from reading local `data/institute_store.json` in production. | Replace snapshot read with read-only Supabase aggregate queries when/if scheduled reporting is re-enabled. |
| **`lib/supabase/sync-service.ts`** | `syncLocalToPostgres()` throws in production (`isProductionEnvironment()`). `persistentStorage.saveState` / `loadState` execute **only** when `!isLiveSupabaseEnabled()`. | **Acceptable** for Phase 0; `loadState()` additionally blocks production/live hydration. |
| **`lib/services/finance-service.ts`** | Line `1675` calls `store.persistSync()` inside `writeOffDiscontinuedStudentFee` (legacy in-memory helper). | Ensure any live write-off / adjustment API route persists exclusively via Supabase RPC/transaction and fails closed on DB error. |
| **Staging provisioning scripts** | Currently use a production blocklist (`includes('tgohtdzwehhjfahtgovq')`). | Upgrade to an **explicit staging project allowlist** (`ALLOWED_STAGING_REFS`) so an accidental third project ref is also blocked. |
| **`lib/constants/bank-accounts.ts` (NEW FINDING — HIGH)** | Contains **20 hardcoded bank account entries** (personal/business account-holder names, HDFC Bank account numbers, and UPI IDs). *(Values intentionally redacted.)* | Migrate authoritative bank account presets into Supabase (`bank_account_presets` / `system_settings`) and remove hardcoded account numbers/UPI IDs from source code. |

---

## 3. Proposed Corrective Changes (Not Yet Applied)

1. **Staging script allowlist hardening:** Replace blocklist-only check in `provision-staging-auth-users.mjs`, `seed-staging-database.mjs`, and `verify-step3-synthetic-accounts.mjs` with an explicit allowlist check against approved staging refs.
2. **Smoke check update:** Update `scripts/audit-smoke-check.mjs` expectations for `/api/database/backup`.
3. **Bank account presets remediation:** Verify all 20 preset bank accounts exist in Supabase `bank_account_presets` / `system_settings`, then replace hardcoded numbers/UPI IDs in `lib/constants/bank-accounts.ts` with synthetic placeholders (for local dev/tests only).
4. **Supabase-backed backup replacement:** Document Supabase automated/PITR backups as the authoritative production backup mechanism; optionally add a `super_admin` read-only export streaming paginated CSV/JSON directly from Supabase without touching local disk.
5. **CI `npm audit` enforcement:** Remove `|| true` in `.github/workflows/ci-cd.yml` once high/critical dependency alerts are triaged.

---

## 4. Production Access Requirements

Connected Supabase MCP organization (`list_organizations`):
- **Org ID:** `jwexaeeybzkghbvuvjnt` (`name: "one app"`)
- **Accessible projects:** **Only `ltxlvevhjnnwfpyoegzr`** (`one application`, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres `17.12`).

To unblock **production reconciliation (`tgohtdzwehhjfahtgovq`)** and **exposed credential investigation (`neiccpnxftfmmwnvtgdy`)**, the repository owner must either:
1. Grant read-only access (e.g., connect the Supabase org owning `tgohtdzwehhjfahtgovq` and `neiccpnxftfmmwnvtgdy` to MCP), **OR**
2. Run a read-only SQL export against `tgohtdzwehhjfahtgovq` (table counts, hashed IDs, `min/max updated_at`, payment/receipt/fee-account sums) and provide the anonymized JSON output for comparison against the two encrypted offline snapshots.

---

## 5. Reconciliation Status

- **Production Supabase (`tgohtdzwehhjfahtgovq`):** **BLOCKED** (not accessible in connected MCP org `jwexaeeybzkghbvuvjnt`).
- **Staging data was NOT substituted for production data.**
- **Historical snapshots preserved offline (encrypted):**
  - `data/institute_store.backup.20261116_bank_presets.json` (`2026-10-31`): `1,026` admissions, `550` students, `1,000` fee accounts, `1,049` payments, `564` receipts, `1,154` audit logs.
  - `data/institute_store.json` (`2026-12-26`): `6` admissions, `6` students, `1` fee account, `1` payment, `9` audit logs.

---

## 6. Credential Investigation Status

- **Exposed ref:** `neiccpnxftfmmwnvtgdy` (Render staging `nextgen-lms-staging.onrender.com`).
- **Historical Git commits referencing `neiccpnxftfmmwnvtgdy`:** **`15` commits** across repository history.
- **Historical Git commits touching `*.bak` files:** **`1` commit**.
- **Active/deprecated status:** **BLOCKED** (not accessible in connected MCP org `jwexaeeybzkghbvuvjnt`).
- **Working-tree status:** Hardcoded JWTs/keys already removed in Phase 0 (`ci-secret-and-data-check.mjs` reports `0` exposed credentials outside allowlist).
- **Coordinated rotation plan:** Confirm owner org → rotate JWT secret (`anon` + `service_role`) + publishable keys (or pause/delete project if deprecated) → update Render dashboard env vars → verify old JWTs return `401`. *(No rotation executed.)*

---

## 7. Full Regression Test Results

| Check | Result | Counts / Details |
| --- | :---: | --- |
| `node scripts/ci-secret-and-data-check.mjs` | **PASS** | `970` tracked files scanned; `0` new secrets/snapshots; `5` legacy allowlisted |
| `tests/mst001-containment.test.ts` | **PASS** | `4/4` passed |
| `tests/database-persistence.test.ts` | **PASS** | `15/15` passed |
| `tests/phase7-staff-roles-and-occ.test.ts` | **PASS** | `10/10` passed |
| `tests/course-upgrade-downgrade-pricing.test.ts` | **PASS** | `11/11` passed |
| `tests/phase3-course-transition-atomic-pglite.test.ts` | **PASS** | `3/3` passed |
| `tests/payment-gateway.test.ts` | **PASS** | `12/12` passed |
| `npm run lint -- --quiet` | **PASS** | Exit `0` (zero errors) |
| `npm run typecheck` *(Phase 0 verified, no source changes since)* | **PASS** | Exit `0` |
| `npm run build` *(Phase 0 verified, no source changes since)* | **PASS** | Exit `0` (`22/22` static pages) |
| `tests/fee-workflow-db-authority.test.ts` | **SKIPPED** | File path did not match an existing test file |
| Production reconciliation test | **BLOCKED** | No read-only access to `tgohtdzwehhjfahtgovq` |

**Totals for executed Vitest run:** **55 passed, 0 failed, 0 skipped.**

---

## 8. Temporary CI Allowlist Removal Plan

| Allowlisted File | Exact Condition to Remove from `PENDING_MST001_ALLOWLIST` |
| --- | --- |
| `data/institute_store.json` | Complete read-only reconciliation vs `tgohtdzwehhjfahtgovq` + verify zero unique missing business records + owner approval to `git rm --cached`. |
| `data/institute_store.backup.20261116_bank_presets.json` | Same reconciliation confirming all 1,026 admissions / 1,049 payments / 564 receipts are accounted for in production (or approved non-destructive import plan) + owner approval to `git rm --cached`. |
| `lib/services/fee-workflow-service.ts.bak` | Owner approval to remove stale `.bak` file (verified superseded by `.ts`; no runtime imports). |
| `lib/services/fee-workflow-service.ts.pre-correction.bak` | Same as above. |
| `lib/services/payment-workflow-transaction.ts.bak` | Same as above. |

---

## 9. Remaining Blockers

1. **Production DB read access (`tgohtdzwehhjfahtgovq`)** — required for record-level reconciliation.
2. **Exposed credential project status (`neiccpnxftfmmwnvtgdy`)** — confirm active vs deprecated and execute coordinated rotation.
3. **Hardcoded bank account presets in `lib/constants/bank-accounts.ts`** — newly flagged; confirm DB migration before scrubbing from source.
4. **Git history rewrite** — 42 commits touch `data/`, 15 commits reference `neiccpnxftfmmwnvtgdy`, 1 commit touches `.bak` files across 11 named branches (`origin/HEAD` + 11 = 12 `git branch -r` lines).

---

## 10. Exact Next-Phase Approval Requirements

Before proceeding to **Phase 1 (Snapshot Removal, Credential Rotation & History Cleanup)**:
1. Provide read-only reconciliation access or anonymized export for **`tgohtdzwehhjfahtgovq`**.
2. Confirm status of **`neiccpnxftfmmwnvtgdy`** and approve coordinated rotation (or deletion).
3. Approve Phase 0C local code hardening (staging script **allowlist**, `bank-accounts.ts` DB migration/scrub, `audit-smoke-check.mjs` update).
4. After reconciliation passes, approve `git rm --cached` on the 5 allowlisted files, clearing `PENDING_MST001_ALLOWLIST`, and scheduling coordinated `git filter-repo` cleanup.

**MST-001 remains OPEN — Critical.** Stopped per instructions.
