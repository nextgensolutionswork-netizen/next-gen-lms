# Financial Reconciliation Report — DEF-ACC-001 & Institute Naming (DEF-ACC-007)

**Date:** 2026-12-19 (IST)  
**Mode:** Strictly Read-Only against `tgohtdzwehhjfahtgovq.supabase.co`  
**Zero production records modified.**

---

## 1. Exact Root Cause of All 9 Discrepancies

**Every single one of the 9 mismatched admissions (`9/9`) shares the exact same root cause:**
- **`SUM(receipts.amount) === student_fee_accounts.collected_amount === students.paid_amount`** (100% match across all 9!).
- On `2026-12-06` and `2026-12-07`, the Accountant verified each payment using the **manual verification amount override** (`manualVerification.amount`).
- The verification commit updated **`receipts.amount`**, **`student_fee_accounts.collected_amount`**, and **`students.paid_amount`** to the Accountant-verified amount, **but did NOT update `payments.amount`**, leaving the original Sales-entered amount in `payments.amount`.

---

## 2. Student-Wise Reconciliation Matrix

| Admission | Student | FA Net | FA Collected (`=== SUM(receipts)`) | `payments.amount` Sum | Diff (`FA - Pay`) | Discrepant Receipt / Payment | Verification Date | Proposed Action (After Bank Statement Sign-off) |
|---|---|---:|---:|---:|---:|---|---|---|
| **ADM-2026-0158** | Vedhasri | `₹32,000` | `₹32,000` | `₹2,000` | **`+₹30,000`** | `REC-2026-000098` (`₹31,000`) vs `PAY a50f3aa6-...` (`₹1,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹31,000` if bank received `₹31,000` |
| **ADM-2026-0026** | Bhargavi | `₹32,000` | `₹2,000` | `₹32,000` | **`-₹30,000`** | `REC-2026-000020` (`₹2,000`) vs `PAY ca31ab63-...` (`₹32,000`) | `2026-12-06` | Verify bank credit; align `payments.amount` to `₹2,000` if bank received `₹2,000` |
| **ADM-2026-0025** | Arepalli prashanth | `₹25,000` | `₹1,000` | `₹25,000` | **`-₹24,000`** | `REC-2026-000021` (`₹1,000`) vs `PAY ccbbb599-...` (`₹25,000`) | `2026-12-06` | Verify bank credit; align `payments.amount` to `₹1,000` if bank received `₹1,000` |
| **ADM-2026-0122** | Yaseen Sharief | `₹25,000` | `₹25,000` | `₹35,000` | **`-₹10,000`** | `REC-2026-000071` (`₹15,000`) vs `PAY e149e460-...` (`₹25,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹15,000` if bank received `₹15,000` |
| **ADM-2026-0126** | Sandeep Kumar | `₹25,000` | `₹25,000` | `₹15,000` | **`+₹10,000`** | `REC-2026-000111` (`₹12,500`) vs `PAY 1ae91e82-...` (`₹2,500`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹12,500` if bank received `₹12,500` |
| **ADM-2026-0145** | Terala sushanth | `₹25,000` | `₹15,000` | `₹10,000` | **`+₹5,000`** | `REC-2026-000052` (`₹15,000`) vs `PAY f3aef3b5-...` (`₹10,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹15,000` if bank received `₹15,000` |
| **ADM-2026-0047** | Palela balaji | `₹30,000` | `₹13,000` | `₹10,000` | **`+₹3,000`** | `REC-2026-000031` (`₹13,000`) vs `PAY 9970efc4-...` (`₹10,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹13,000` if bank received `₹13,000` |
| **ADM-2026-0106** | Punma Keerthana | `₹23,000` | `₹23,000` | `₹22,000` | **`+₹1,000`** | `REC-2026-000084` (`₹23,000`) vs `PAY eb670da8-...` (`₹22,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹23,000` if bank received `₹23,000` |
| **ADM-2026-0100** | Praveen Kumar Yadav | `₹32,000` | `₹32,000` | `₹31,000` | **`+₹1,000`** | `REC-2026-000069` (`₹2,000`) vs `PAY 656849df-...` (`₹1,000`) | `2026-12-07` | Verify bank credit; align `payments.amount` to `₹2,000` if bank received `₹2,000` |

- **Total ledger overstatement vs `payments.amount`:** `+₹50,000` (5 rows: `30k + 10k + 5k + 3k + 1k + 1k` = wait: `30,000 + 10,000 + 5,000 + 3,000 + 1,000 + 1,000 = ₹50,000` across 6 rows)
- **Total ledger understatement vs `payments.amount`:** `-₹64,000` (`-30,000 - 24,000 - 10,000 = -₹64,000` across 3 rows)
- **Absolute discrepancy:** `₹1,14,000`
- **Net discrepancy (`FA - Pay`):** `-₹14,000` (`Pay - FA = +₹14,000`)

**Dry-Run Script:** [dry_run_reconcile_9_admissions.sql](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/dry_run_reconcile_9_admissions.sql) (wrapped in `BEGIN; ... ROLLBACK;`).

---

## 3. Institute Naming Alias Mapping (DEF-ACC-007)

| Observed `students.institute_name` | Student Count | Approved Canonical Name | Proposed Action |
|---|---:|---|---|
| `MyERP Hub` | 154 | `MyERP Hub` | Retain |
| `NextGen` | 2 | `Next-Gen ERP Solutions` | Map after approval |
| `Tecopad` | 1 | `Tecopad` | Retain |
| `Techno Pad` | 1 | `Tecopad` | Map after approval |
| `Unassigned` | 4 | *(Leave Unassigned)* | Do NOT auto-assign; requires manual business review |
