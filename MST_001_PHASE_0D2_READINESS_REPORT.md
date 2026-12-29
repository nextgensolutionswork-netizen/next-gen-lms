# MST-001 — Phase 0D-2 Readiness & Execution Gate Report

**Repository:** `nextgensolutionswork-netizen/next-gen-lms`  
**Branch:** `bharradwaz-changes`  
**Severity:** **Critical**  
**MST-001 Status:** **OPEN — Awaiting Owner Intervention**  
**Phase 0D-2 Decision:** **`NO-GO`** *(blocked pending owner intervention — see Sections 2 & 10)*  

---

## 1. Final Local Security Verification

| Control | Evidence | Status |
| --- | --- | :---: |
| Explicit `PUBLIC` & `anon` revocation on `get_authorized_bank_account_presets` | [20261229_harden_bank_account_presets_rls.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_harden_bank_account_presets_rls.sql#L231-L232): `REVOKE ALL ... FROM PUBLIC, anon;` + `GRANT EXECUTE ... TO authenticated, service_role;` | **PASS** |
| Fixed `search_path` on `SECURITY DEFINER` function | Lines `170–171`: `SECURITY DEFINER` + `SET search_path = ''` | **PASS** |
| Direct table access blocked (`PUBLIC`, `anon`, `authenticated`) | Line `48`: `REVOKE ALL ON public.bank_account_presets FROM PUBLIC, anon, authenticated;` — verified in PGlite (`permission denied`) | **PASS** |
| Server-side RBAC, institute scoping & masking on `/api/settings/bank-accounts` | [route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/settings/bank-accounts/route.ts) — auth-first, `401`/`403`, masked for `counsellor`/`counsellor_lead`, full for `super_admin`/`admin`/`accountant`, live DB fail-closed (`500`) | **PASS** |
| Payment instruction compatibility & finance fail-closed writes | `bank-account-presets-bug10.test.ts` (`16/16`), `payment-gateway.test.ts` (`12/12`), `course-upgrade-downgrade-pricing.test.ts` (`11/11`) | **PASS** |
| Production storage isolation & staging allowlist | `mst001-containment.test.ts` (`4/4`), `mst001-phase0d1-security.test.ts` (`10/10`) | **PASS** |
| Encrypted backup integrity (AES-256-GCM, outside repo) | Both `.aes256gcm.enc` archives verified by SHA-256 decrypt round-trip | **PASS** |
| Encryption key separation (`backup.key` vs `.enc` archives) | Currently stored in the **same** local scratch folder (`scratch/mst001_backups/`) | **PENDING** |
| Production backup & daily reporting replacement | `/api/database/backup` returns `409` in live mode (Supabase PITR is authoritative); `generate-daily-report.mjs` blocked in production (no scheduled callers) | **PENDING** |
| Full-repository Vitest suite | Targeted suites passed (`80+` tests across Phases 0B–0D-1B); full repo-wide suite not executed | **PENDING** |

---

## 2. Owner Intervention Gate

| # | Required Owner Evidence | Current Status |
| --- | --- | :---: |
| 1 | Production DB access or record-level reconciliation for `tgohtdzwehhjfahtgovq` | **BLOCKED** |
| 2 | Verified preservation of unique historical records from both JSON snapshots | **BLOCKED** *(pending #1)* |
| 3 | Production parity for all 20 bank account presets + 5 legacy literals | **BLOCKED** *(pending #1)* |
| 4 | Status confirmation & rotation/revocation of `neiccpnxftfmmwnvtgdy` privileged credentials | **BLOCKED** |
| 5 | Independent offline encrypted backup recovery (separate machine/vault) | **PENDING** |
| 6 | Move `backup.key` to a separate offline secrets vault from the `.enc` archives | **PENDING** |

*Per gate rules: aggregate counts alone are insufficient, and staging data was NOT substituted for production.*

---

## 3. Production Reconciliation Status

- **Production (`tgohtdzwehhjfahtgovq`):** **BLOCKED** — connected Supabase MCP org (`jwexaeeybzkghbvuvjnt`) only accesses staging `ltxlvevhjnnwfpyoegzr`.
- Owner-executable read-only SQL queries remain ready in [MST_001_PHASE_0C_REPORT.md](file:///e:/my%20erp%20hub/next-gen-lms/MST_001_PHASE_0C_REPORT.md) Section 3.

---

## 4. Credential Containment Status

- **Working tree (`HEAD`):** `0` exposed JWTs/keys (`render.yaml`, `.env.example`, and 3 staging scripts sanitized in Phase 0).
- **Git history:** **`15` commits** still reference `neiccpnxftfmmwnvtgdy` (including historical `service_role` JWT).
- **Project status:** **BLOCKED** — `neiccpnxftfmmwnvtgdy` is not in MCP org `jwexaeeybzkghbvuvjnt`. Rotation/revocation has **not** been executed.

---

## 5. Backup Recovery & Key Custody Status

- Both `.aes256gcm.enc` archives decrypted cleanly in memory with matching SHA-256 checksums (`integrityMatch: true`, `jsonRecoverable: true`).
- **Action required:** Move `backup.key` out of `scratch/mst001_backups/` into the organization's offline secrets vault, separate from the encrypted `.enc` files.

---

## 6. Remaining Sensitive Data Inventory

1. `data/institute_store.json` (`159 KB`) — tracked, allowlisted.
2. `data/institute_store.backup.20261116_bank_presets.json` (`10.5 MB`) — tracked, allowlisted.
3. `lib/services/*.bak` (`3` files) — tracked, allowlisted.
4. `lib/constants/bank-accounts.ts` (`20` hardcoded presets) — tracked.
5. `lib/services/bank-account-service.ts` (`line 48`) — hardcoded literal (CI scanner **exit `1`**).
6. `lib/services/data-store.ts` (`lines 856, 886, 2186, 2200`) — hardcoded literals (CI scanner **exit `1`**).
7. `supabase/migrations/20261116_bank_account_presets.sql` (`lines 51–70`) — applied historical migration.
8. `evidence/` — tracked JSON/SQL/logs/PNGs pending PII review.
9. Git history: `42` commits touching `data/`, `15` commits referencing `neiccpnxftfmmwnvtgdy`, `1` commit touching `.bak` files across `11` named remote branches (`0` tags).

---

## 7. Exact Proposed Phase 0D-2 Removal Plan *(NOT Executed)*

*(Execute ONLY after all Section 2 owner-gate items are verified PASS and explicitly approved:)*
1. **Replace hardcoded bank literals** in `lib/constants/bank-accounts.ts`, `lib/services/bank-account-service.ts` (`L48`), and `lib/services/data-store.ts` (`L856, L886, L2186, L2200`) with synthetic dev/test placeholders — preserving production records exclusively in `public.bank_account_presets`.
2. **Untrack sensitive snapshots & `.bak` files** via `git rm --cached` on both `data/institute_store*.json` files and the 3 `lib/services/*.bak` files.
3. **Clear all 5 entries** in `PENDING_MST001_ALLOWLIST` in `scripts/ci-secret-and-data-check.mjs` so CI passes cleanly with zero exceptions.
4. **Historical migration (`20261116_bank_account_presets.sql`):** Leave migration identity intact for already-deployed DBs; sanitize embedded account numbers strictly via coordinated `git filter-repo` history cleanup (separate approval).
5. **Review `evidence/`:** Remove PII-bearing screenshots/logs/SQL via `git rm --cached` + history cleanup.
6. **Coordinated `git filter-repo` rewrite:** Offline `git clone --mirror` backup first → purge snapshots, `.bak`, and `neiccpnxftfmmwnvtgdy` credentials across all `11` named branches → force-push with explicit owner approval → developers re-clone fresh.

---

## 8. Regression Verification Results

- **`npm run typecheck`:** **PASS** (exit `0`, verified after Phase 0D-1B edits).
- **`npm run lint -- --quiet`:** **PASS** (exit `0`, verified in Phase 0D-1).
- **`npm run build`:** **PASS** (exit `0`, `22/22` static pages, verified in Phase 0).
- **Phase 0D-1B Vitest run:** **57 passed, 0 failed, 0 skipped** (`mst001-phase0d1-security.test.ts` `10/10`, `bank-account-presets-bug10.test.ts` `16/16`, `mst001-containment.test.ts` `4/4`, `database-persistence.test.ts` `15/15`, `payment-gateway.test.ts` `12/12`).
- **`node scripts/ci-secret-and-data-check.mjs`:** **FAIL (exit `1`, intentional)** — surfaces the 2 unresolved legacy bank-literal files (`bank-account-service.ts`, `data-store.ts`).

---

## 9. GO / NO-GO Decision

### Decision: **`NO-GO`**

Sensitive data removal, Git history rewriting, and MST-001 closure **cannot proceed** until the owner completes the blocked production reconciliation (`tgohtdzwehhjfahtgovq`), credential containment (`neiccpnxftfmmwnvtgdy`), and key custody separation (`backup.key`).

---

## 10. Explicit Approval Requirements (Owner Action Checklist)

1. Provide verified record-level reconciliation output from **`tgohtdzwehhjfahtgovq`** (unique IDs, financial totals, bank preset parity).
2. Confirm **`neiccpnxftfmmwnvtgdy`** status and approve/execute coordinated JWT + key rotation (or project pause/deletion).
3. Move `backup.key` into a separate offline secrets vault and confirm independent archive recoverability.
4. Approve applying [20261229_harden_bank_account_presets_rls.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/proposed/20261229_harden_bank_account_presets_rls.sql) to staging `ltxlvevhjnnwfpyoegzr` first (then separately to production).
5. Explicitly approve executing Section 7 (file replacements, `git rm --cached`, clearing CI allowlist, and later `git filter-repo` across the 11 branches).

**MST-001 remains OPEN — Critical.** Stopped at the owner intervention gate. No further repetitive audit phases will be initiated until owner input is provided.
