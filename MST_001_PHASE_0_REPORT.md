# MST-001 — Phase 0 Containment & Remediation Report

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Severity:** **Critical**  
**MST-001 Status:** **OPEN** *(must remain OPEN until all acceptance criteria are independently verified)*  
**Git / Deploy Actions:** None — zero commits, pushes, merges, history rewrites, force-pushes, credential rotations, or deployments executed.  
**Data Deletion / DB Writes:** None — both `data/institute_store*.json` files remain untouched in the working tree; zero INSERT/UPDATE/DELETE/DDL executed on staging or production.

---

## 1. Exact File-by-File Changes

### Modified (13 files — `146 insertions, 28 deletions`)
1. **[lib/services/persistent-storage-adapter.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/persistent-storage-adapter.ts):** Added `isProductionOrLiveDb()` guard. Blocks disk hydration and the `process.cwd()/data/institute_store.json` cold-start fallback whenever running in production, Vercel, or live Supabase mode (unless `LMS_TEST_STORAGE_DIR` is explicitly set for isolated synthetic tests).
2. **[lib/services/data-store.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/data-store.ts):** Skips `this.hydrateFromDisk()` in constructor when `isProductionEnv() || isLiveDbEnabled()`.
3. **[app/api/database/backup/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/database/backup/route.ts):** Moved `authenticateApiRequest({ allowedRoles: ['super_admin'] })` **above** any store/disk access in both `GET` and `POST`. Returns HTTP `409` in live Supabase mode instead of exporting/writing local disk snapshots.
4. **[scripts/generate-daily-report.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/generate-daily-report.mjs):** Added fail-closed safety block refusing to read local `data/institute_store.json` in production or when targeting `tgohtdzwehhjfahtgovq`.
5. **[render.yaml](file:///e:/my%20erp%20hub/next-gen-lms/render.yaml):** Replaced hardcoded `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` values with `sync: false` (dashboard-managed).
6. **[scripts/provision-staging-auth-users.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/provision-staging-auth-users.mjs):** Removed hardcoded URL and `service_role`/`anon` JWTs; reads `STAGING_SUPABASE_*` / `SUPABASE_*` env vars, fails closed if missing, and blocks `tgohtdzwehhjfahtgovq`.
7. **[scripts/seed-staging-database.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/seed-staging-database.mjs):** Same env-var migration + production-ref blocklist guard.
8. **[scripts/verify-step3-synthetic-accounts.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/verify-step3-synthetic-accounts.mjs):** Same env-var migration + production-ref blocklist guard.
9. **[.env.example](file:///e:/my%20erp%20hub/next-gen-lms/.env.example):** Replaced production Supabase URL and 46-char `sb_publishable_` key with placeholders (`https://your-project-ref.supabase.co`, `sb_publishable_your_key_here`).
10. **[.gitignore](file:///e:/my%20erp%20hub/next-gen-lms/.gitignore):** Added `data/*.json`, `data/institute_store*.json`, `*.bak`, `evidence/`.
11. **[.vercelignore](file:///e:/my%20erp%20hub/next-gen-lms/.vercelignore):** Excluded `data/`, `*.bak`, `evidence/`, `.env*`.
12. **[.github/workflows/ci.yml](file:///e:/my%20erp%20hub/next-gen-lms/.github/workflows/ci.yml):** Added `secret-hygiene` job executing `node scripts/ci-secret-and-data-check.mjs`.
13. **[.github/workflows/ci-cd.yml](file:///e:/my%20erp%20hub/next-gen-lms/.github/workflows/ci-cd.yml):** Added `node scripts/ci-secret-and-data-check.mjs` step to `security-audit`.

### Added (3 new files)
14. **[.dockerignore](file:///e:/my%20erp%20hub/next-gen-lms/.dockerignore):** Excludes `.git`, `.env*`, `node_modules`, `.next*`, `data/`, `evidence/`, `browser_evidence/`, `docs/audits/`, `staging-runtime/`, `scratch/`, `coverage/`, `*.bak`, `*.log`, `*.vsix`.
15. **[scripts/ci-secret-and-data-check.mjs](file:///e:/my%20erp%20hub/next-gen-lms/scripts/ci-secret-and-data-check.mjs):** Scans all tracked files for hardcoded JWTs, `sb_secret_`, `rzp_live_`, Postgres URIs with passwords, AWS keys, private key blocks, forbidden `.bak` files, and tracked `data/*.json` (with explicit 5-file Phase 0 containment allowlist to be cleared after Phase 1 removal).
16. **[tests/mst001-containment.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/mst001-containment.test.ts):** 4 security regression tests covering production disk-hydration block, unauthorized `/api/database/backup` `401`, and staging script production-blocklist enforcement.

*(Note: `lib/supabase/sync-service.ts` was inspected and required no modification for Phase 0 containment because its health check already branches cleanly on `isLiveSupabaseEnabled()`.)*

---

## 2. Git Diff Summary

```text
 .env.example                                |  4 ++--
 .github/workflows/ci-cd.yml                 |  6 +++--
 .github/workflows/ci.yml                    | 15 ++++++++++++
 .gitignore                                  |  6 ++++-
 .vercelignore                               |  5 +++-
 app/api/database/backup/route.ts            | 33 ++++++++++++++++++++-----
 lib/services/data-store.ts                  |  8 +++++--
 lib/services/persistent-storage-adapter.ts  | 37 ++++++++++++++++++++++++++---
 render.yaml                                 |  6 ++---
 scripts/generate-daily-report.mjs           |  8 +++++++
 scripts/provision-staging-auth-users.mjs    | 18 +++++++++++---
 scripts/seed-staging-database.mjs           | 13 ++++++++--
 scripts/verify-step3-synthetic-accounts.mjs | 15 +++++++++---
 13 files changed, 146 insertions(+), 28 deletions(-)
```

**Remote branch count discrepancy resolved:** `git branch -r` outputs **12 lines**: `1` symbolic ref (`origin/HEAD -> origin/main`) + **11 actual branch refs**.

---

## 3. Encrypted Backup Verification Report

Stored **outside** the Git repository at:  
`C:\Users\THINKPAD T490\.gemini\antigravity\brain\3a109ae6-5ca8-4aa7-b692-bd7672aa9141\scratch\mst001_backups\`  
*(Random 256-bit key stored separately in `backup.key` with mode `0600`; never printed or committed.)*

| Source File | Encrypted Archive | Plain Bytes | Encrypted Bytes | SHA-256 (Plain == Decrypted) | Integrity | JSON Recoverable |
| --- | --- | ---: | ---: | --- | :---: | :---: |
| `data/institute_store.json` | `institute_store.json.aes256gcm.enc` | `159,595` | `159,623` | `595c5c640b791c89c3bdb78922668305374d9cc9ff8842f4c027179d8684f0fe` | **PASS** | **PASS** (52 keys) |
| `data/institute_store.backup.20261116_bank_presets.json` | `institute_store.backup.20261116_bank_presets.json.aes256gcm.enc` | `10,556,464` | `10,556,492` | `9172c09601440ad6e56a9f225592345c98c5ca7a8d7afb8a67498e87c2b2243e` | **PASS** | **PASS** (50 keys) |

---

## 4. Production Reconciliation Report

**Status: BLOCKED (No production read credentials available in connected MCP org)**

`supabase_mcp` `list_projects` returned only **1 project** in the connected organization (`jwexaeeybzkghbvuvjnt`):
- **`ltxlvevhjnnwfpyoegzr`** (`one application`, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres `17.12`).

Neither **`tgohtdzwehhjfahtgovq`** (production) nor **`neiccpnxftfmmwnvtgdy`** (Render staging) is accessible through the connected MCP session. Per strict instructions, **no counts were guessed or fabricated**.

| Source | `profiles`/`users` | `admissions` | `students` | `leads` | `courses` | `feeAccounts` | `payments` | `receipts` | `expenses` | `auditLogs` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `data/institute_store.backup.20261116_bank_presets.json` (`2026-10-31`) | 19 | 1,026 | 550 | 75 | 4 | 1,000 | 1,049 | 564 | 3 | 1,154 |
| `data/institute_store.json` (`2026-12-26`) | 11 | 6 | 6 | 4 | 14 | 1 | 1 | 0 | 0 | 9 |
| Staging Supabase (`ltxlvevhjnnwfpyoegzr`) | 6 | 2 | 2 | 5 | 11 | 2 | 3 | 1 | 0 | 36 |
| **Production Supabase (`tgohtdzwehhjfahtgovq`)** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** | **BLOCKED** |

---

## 5. Missing-Record and Financial Discrepancy Report

- **Cannot be finalized** until read-only access (or a sanitized ID/amount/timestamp export) is provided for production Supabase `tgohtdzwehhjfahtgovq`.
- **Key historical volumes preserved offline (encrypted):** `1,026` admissions, `550` students, `1,000` fee accounts, `1,049` payments, `564` receipts, `1,154` audit logs in the 2026-10-31 snapshot.
- **No snapshots were deleted, untrack-removed, or imported.**

---

## 6. Credential Exposure & Dependency Report

- **Exposed project ref:** **`neiccpnxftfmmwnvtgdy`** (labeled `nextgen-lms-staging.onrender.com` in `render.yaml`).
  - **Active/deprecated status:** **Unverified via MCP** (project is not in the connected MCP organization `jwexaeeybzkghbvuvjnt`).
  - **Working-tree remediation:** Hardcoded `service_role`, `anon`, and `sb_publishable_` keys removed from `render.yaml`, `scripts/provision-staging-auth-users.mjs`, `scripts/seed-staging-database.mjs`, `scripts/verify-step3-synthetic-accounts.mjs`, and `.env.example`.
  - **History exposure:** Still present in Git history across branches until rotation + `git filter-repo` cleanup.
- **Coordinated Rotation Plan (awaiting approval — NOT executed):**
  1. Owner of Supabase org hosting `neiccpnxftfmmwnvtgdy` confirms whether project is active or can be paused/deleted.
  2. If active: rotate JWT secret (`anon` + `service_role`) and publishable keys in Supabase dashboard.
  3. Update Render (`nextgen-lms-staging.onrender.com`) dashboard env vars simultaneously.
  4. Verify old JWTs return HTTP `401`.
  5. Confirm `.env.example`'s former `tgohtdzwehhjfahtgovq` publishable key scope (rotate publishable key on `tgohtdzwehhjfahtgovq` if policy requires after scrubbing from history).

---

## 7. Regression & Security Verification Results

| Check | Result |
| --- | --- |
| `node scripts/ci-secret-and-data-check.mjs` | **PASS** (`970` tracked files scanned; `0` new secrets/snapshots; `5` legacy files in temporary Phase 0 allowlist) |
| `tests/mst001-containment.test.ts` | **PASS (4/4)** — production disk hydration blocked, unauthorized `/api/database/backup` returns `401`, staging scripts fail closed on `tgohtdzwehhjfahtgovq` |
| `tests/database-persistence.test.ts` | **PASS (15/15)** — isolated synthetic storage preserved |
| `npm run typecheck` | **PASS** (exit `0`, zero errors) |
| `npm run build` | **PASS** (exit `0`, `22/22` static pages generated) |

---

## 8. Remaining Risks & Blockers

1. **Production reconciliation blocked:** Requires a read-only Supabase connection/export for `tgohtdzwehhjfahtgovq`.
2. **Legacy snapshots still tracked in Git:** `data/institute_store.json`, `data/institute_store.backup.20261116_bank_presets.json`, and 3 `*.bak` files remain tracked (allowlisted temporarily) until reconciliation completes.
3. **Credential rotation pending:** Old `neiccpnxftfmmwnvtgdy` `service_role` JWTs remain in Git history and must be rotated/revoked.
4. **Git history rewrite pending:** 42 commits touch `data/` across 11 named branches (`origin/HEAD` + 11 = 12 `git branch -r` lines).

---

## 9. Safe Rollback Plan

- Local code edits are uncommitted on `bharradwaz-changes` and can be reverted cleanly per file via `git checkout -- <file>` (never restore hardcoded credentials or re-enable production disk hydration).
- Encrypted backups remain safely outside the repository for emergency recovery.

---

## 10. Proposed Next-Phase Approval Request

To advance **MST-001** beyond Phase 0 Containment (while keeping it **OPEN** until fully verified):
1. Provide **read-only access or an anonymized export** (table counts, ID hashes, timestamps, financial totals) from production `tgohtdzwehhjfahtgovq` to complete reconciliation.
2. Confirm whether **`neiccpnxftfmmwnvtgdy`** is active (rotate JWTs/keys) or deprecated (pause/delete project).
3. After reconciliation passes, approve **Phase 1**: `git rm --cached` on `data/institute_store*.json` + 3 `*.bak` files, clear `PENDING_MST001_ALLOWLIST` in `scripts/ci-secret-and-data-check.mjs`, review `evidence/` for PII, and coordinate **`git filter-repo`** history cleanup across all 11 branches.
