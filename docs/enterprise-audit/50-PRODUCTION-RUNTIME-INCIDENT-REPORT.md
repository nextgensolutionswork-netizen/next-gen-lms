# 50 — Production Runtime Incident Assessment (`42P01: sap_payment_consumptions`)

**Date:** 2026-12-05  
**Production URL:** `https://next-gen-lms-omega.vercel.app`  
**Current Production Deployment:** `dpl_3DkpQH6HvbzsfQ276AGn8aqUcFYn` (`fix/enterprise-audit-phase-b`, commit `e793c744`)  
**Previous Rollback Candidate:** `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS` (`main`, commit `7a41a2d`)  
**Status:** **ASSESSMENT ONLY — NO PRODUCTION ROLLBACK OR HOTFIX EXECUTED**

---

## 1. Incident Summary

- **Error Code:** PostgreSQL `42P01` (`undefined_table`)
- **Message:** `relation "public.sap_payment_consumptions" does not exist`
- **Affected Route:** `/api/admissions`
- **Observed Frequency (Vercel `get_runtime_errors`):** 20 occurrences recorded on prior deployments (`dpl_7Wi91kuJCorJtAyjEgkv49qs9JYx`, `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS`).
- **Affected Workflows:** Admission creation/confirmation and fee workflow commits where `commit_fee_workflow` (or SAP entitlement reconciliation) queries `public.sap_payment_consumptions`.

---

## 2. Root Cause Analysis

1. `20261204150000_phase_b_atomic_admissions.sql` (`commit_fee_workflow`) and `20261203_sap_transactional_rpcs.sql` reference `public.sap_payment_consumptions`.
2. Production (`tgohtdzwehhjfahtgovq`) currently does **not** have `public.sap_payment_consumptions` created (`20261203_sap_transactional_rpcs.sql` was never applied to Production).
3. Deploying application code / RPCs that reference `public.sap_payment_consumptions` before applying `20261203_sap_transactional_rpcs.sql` causes `42P01` runtime failures on `/api/admissions`.

---

## 3. Business Impact

- Admission submission / confirmation requests that invoke the `commit_fee_workflow` path referencing `sap_payment_consumptions` fail with HTTP 500 / PostgreSQL `42P01`.
- Financial data integrity is preserved (failed transactions roll back cleanly), but new admissions/SAP-linked fee workflows on that path are blocked until database schema and deployed code are aligned.

---

## 4. Compatibility, Hotfix & Rollback Options

### Option A — Apply `20261203_sap_transactional_rpcs.sql` + Pending Phase B/3 Migrations (Recommended for Release)
- **Compatibility:** Staging (`mzkrvvnmmjcjygwllabn`) proved `20261203_sap_transactional_rpcs.sql` + `20261204150000` + `20261205_atomic_server_fee_sap_commit` execute cleanly and pass all 5 hosted PostgreSQL atomicity tests.
- **Preflight on Production:** Already verified read-only on `tgohtdzwehhjfahtgovq` (`0` missing `system_id`/`client_number`, `0` duplicate SAP usernames, `0` invalid payment refs in `applied_payment_ids`).

### Option B — Rollback to `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS` (`main`, `7a41a2d`)
- **Risk:** `get_runtime_errors` recorded `42P01` on `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS` as well, because `tgohtdzwehhjfahtgovq` already has partial Phase B objects (`commit_fee_workflow` / `student_unique_sequences`) while lacking `sap_payment_consumptions`. Therefore, rolling back the Vercel deployment alone will **not** resolve a database-level `42P01` if `public.commit_fee_workflow` on Production already references `sap_payment_consumptions`!

### Option C — Minimal Schema Hotfix (If Immediate Unblock Required Before Full Release)
- Apply `20261203_sap_transactional_rpcs.sql` (which creates `public.sap_payment_consumptions` and the transactional SAP RPCs) ONLY after explicit Production approval and backup.

---

## 5. Risk of Leaving Current Deployment Unchanged
- Any `/api/admissions` or fee workflow invocation hitting the `sap_payment_consumptions` reference will continue to fail with `42P01` until `20261203_sap_transactional_rpcs.sql` is applied to Production.
