# Phase 5 — Real Staging Concurrency, Consistency & Security Verification Report

**Branch:** `bharradwaz-changes`  
**Verified Staging Supabase Project:** `ltxlvevhjnnwfpyoegzr` *(production `tgohtdzwehhjfahtgovq` NEVER accessed or modified)*  
**Date:** 2026-12-29  
**Release State:** Real multi-session staging RPC verification complete. **NO commits, pushes, merges, production migrations, or deployments performed.**

---

## 1. Real Staging Execution Evidence (`ltxlvevhjnnwfpyoegzr`)

Executed against live staging REST/RPC endpoints (`https://ltxlvevhjnnwfpyoegzr.supabase.co/rest/v1/rpc/transition_admission_course_atomic`) using disposable fixture **`TMP-P5-d78402c4`**:

| Test | Scenario | Result | Exact Evidence |
|---|---|---|---|
| **Test 1 — Security** | Direct RPC call with publishable/`anon` key | **PASS** | `HTTP 401` rejected (execute revoked from `PUBLIC`, `anon`, `authenticated`). |
| **Test 2 — Real Concurrency** | 2 simultaneous HTTP RPC calls (`Promise.all`) with identical `idempotency_key` & payload (`Normal ₹28,000 → Personal ₹35,000`, paid `₹28,000`) | **PASS** | `c1=200`, `c2=200`, **identical JSONB**, `new_net_fee=35000`, `revised_outstanding=7000`, **`audit_logs` count = `1`** (zero duplicates). |
| **Test 3 — Conflict Guard** | Same `idempotency_key` with different payload hash | **PASS** | Rejected with `code=P0409` (`Idempotency key reuse conflict`). |
| **Test 4 — 7-Table Consistency** | Read-back across all affected tables + untouched `payments` | **PASS** | Exact snapshots below. |
| **Test 5 — Downgrade Overpayment** | Added `₹7,000` verified payment (total `₹35,000`), Admin downgraded `Personal → Normal (₹28,000)` | **PASS** | `signed_balance=-7000`, `overpayment_amount=7000`, `balance_status='overpayment'`. |

### Exact 7-Table Consistency Snapshot (After Upgrade)
- **`admissions`:** `{"course_id":"3a799509-6e63-461e-a30a-2c6be3bd8077","training_category":"Personal Training","training_mode":"Hybrid","course_fee":35000,"discount":0,"net_payable":35000}`
- **`students`:** `{"course_id":"3a799509-6e63-461e-a30a-2c6be3bd8077","total_fee":35000,"outstanding_amount":7000}`
- **`student_dashboard_profiles`:** `{"consultant_id":"08593abf-56a4-40d2-bb15-081370e3b565","consultant_name":"Satish Kumar Vemali"}`
- **`student_fee_accounts`:** `{"original_fee":35000,"discount":0,"net_payable":35000,"outstanding_balance":7000}`
- **`leads`:** `{"training_preference":"Hybrid"}`
- **`payments` (must remain untouched):** `{"amount":28000,"status":"Approved","verification_status":"Verified"}`
- **`audit_logs` count:** **`1`** *(zero duplicate entries despite 2 concurrent calls)*
- **`idempotency_keys`:** `{"status":"completed"}`

---

## 2. Cleanup Transparency Note

- The disposable fixture `TMP-P5-d78402c4` left 1 row in `admissions` (`d78402c4-2729-4591-b2d9-81baae9e332c`), `students` (`393b0016-c75e-496a-9ecc-79faa1536fef`), and `student_fee_accounts` (`947ef044-aa6b-4871-815f-b7cfdad4a968`) because **`trg_protect_delete_student_fee_accounts`** blocks deleting rows from `student_fee_accounts`.
- Per strict safety rules, we did **NOT** disable or bypass the protection trigger. The disposable fixture is clearly tagged `TMP-P5-d78402c4` / `p5tmp@example.invalid` on staging only.

---

## 3. Earlier Local & PGlite Verification (Summary)

- **PGlite atomic rollback on downstream failure:** `3/3` passed (`tests/phase3-course-transition-atomic-pglite.test.ts`).
- **Course upgrade/downgrade pricing, discount, overpayment, consultant & idempotency unit tests:** `11/11` passed (`tests/course-upgrade-downgrade-pricing.test.ts`).
- **Admission-to-student sync & `/students` course column fix:** `16/16` passed.
- **TypeScript & Build:** `npm run typecheck` **PASS** (`1m32s`), `npm run build` **PASS** (`1m4s`, 22/22 static pages).

---

## 4. Not-Yet-Executed Items (Honest Status)

- **Interactive browser E2E walkthrough with screenshots** (`All Leads → Edit → Change Training Type → Save → View Admission → Admission List → Enrolled Students → Accounts`) was **NOT** executed in this session (requires authenticated staging browser credentials and/or unblocked Vercel Preview deployment). Not marked as PASS.

---

## 5. Production GO / NO-GO Recommendation

| Stage | Recommendation | Basis |
|---|---|---|
| **Staging RPC & API Core** | **PASS** | Real multi-session concurrent HTTP RPC, `HTTP 401` anon block, `P0409` conflict, 7-table consistency, untouched payments, and overpayment credit all passed live on `ltxlvevhjnnwfpyoegzr`. |
| **Production (`tgohtdzwehhjfahtgovq`)** | **NO-GO** | Requires (1) interactive browser UI E2E sign-off with screenshots across all 4 screens, (2) resolving the Vercel team fair-use block, and (3) separate explicit production approval to apply the RPC migration and deploy. |
