# Nine Admissions — Manual Financial Reconciliation Approval Sheet

**Date:** 2026-12-19 (IST)  
**Status:** **PENDING BANK-STATEMENT VERIFICATION & EXPLICIT APPROVAL**  
**Dry-Run SQL:** [dry_run_reconcile_9_admissions.sql](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/dry_run_reconcile_9_admissions.sql) (`BEGIN; ... ROLLBACK;`)  

> **Audit Principle:** Agreement between `receipts.amount`, `student_fee_accounts.collected_amount`, and `students.paid_amount` does **NOT** by itself prove which amount actually cleared in the bank, because all three were updated by the same historical manual-amount override workflow on `2026-12-06`/`2026-12-07`. Each row below requires independent **bank statement confirmation** before any SQL update is approved or executed.

---

| # | Admission # | Student | Payment ID | Original `payments.amount` | Receipt / FA / Student Amount | Delta (`Receipt - Payment`) | Verified Date & Mode | UTR (Last 5) | Bank Proof Checked? | Approved Correction |
|---|---|---|---|---:|---:|---:|---|---|---|---|
| 1 | **ADM-2026-0158** | Vedhasri | `a50f3aa6-7457-9496-dd9d-8e9efb74d6d9` | `₹1,000` | `₹31,000` (`REC-2026-000098`) | **`+₹30,000`** | `2026-12-07` · UPI | `48576` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 2 | **ADM-2026-0026** | Bhargavi | `ca31ab63-a111-a575-ca3c-4f15835b07bb` | `₹32,000` | `₹2,000` (`REC-2026-000020`) | **`-₹30,000`** | `2026-12-06` · UPI | `79211` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 3 | **ADM-2026-0025** | Arepalli prashanth | `ccbbb599-49a0-2130-8a9d-bc3ddeb64229` | `₹25,000` | `₹1,000` (`REC-2026-000021`) | **`-₹24,000`** | `2026-12-06` · UPI | `66608` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 4 | **ADM-2026-0122** | Yaseen Sharief | `e149e460-3cb3-13eb-b96c-afd0729536bd` | `₹25,000` | `₹15,000` (`REC-2026-000071`) | **`-₹10,000`** | `2026-12-07` · UPI | `11736` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 5 | **ADM-2026-0126** | Sandeep Kumar | `1ae91e82-e596-3a40-cd32-86d47d04f877` | `₹2,500` | `₹12,500` (`REC-2026-000111`) | **`+₹10,000`** | `2026-12-07` · Bank Transfer | `92323` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 6 | **ADM-2026-0145** | Terala sushanth | `f3aef3b5-8037-6b95-ddbd-9cf9944822f0` | `₹10,000` | `₹15,000` (`REC-2026-000052`) | **`+₹5,000`** | `2026-12-07` · UPI | — | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 7 | **ADM-2026-0047** | Palela balaji | `9970efc4-ec9e-5c86-69e2-645772b4a5af` | `₹10,000` | `₹13,000` (`REC-2026-000031`) | **`+₹3,000`** | `2026-12-07` · UPI | `43432` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 8 | **ADM-2026-0106** | Punma Keerthana | `eb670da8-57da-8296-bd33-64f26b06d3a7` | `₹22,000` | `₹23,000` (`REC-2026-000084`) | **`+₹1,000`** | `2026-12-07` · UPI | `40682` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |
| 9 | **ADM-2026-0100** | Praveen Kumar Yadav | `656849df-6c4f-6eec-6557-8783261a9582` | `₹1,000` | `₹2,000` (`REC-2026-000069`) | **`+₹1,000`** | `2026-12-07` · UPI | `15167` | `[ ] Pending` | `[ ] Align Payment / [ ] Reverse Receipt` |

## Financial Impact Summary
- **Gross Overstatement (`FA > Pay`):** `+₹50,000` (6 admissions)
- **Gross Understatement (`FA < Pay`):** `-₹64,000` (3 admissions)
- **Total Absolute Discrepancy:** `₹1,14,000`
- **Net Difference (`FA - Pay`):** `-₹14,000`

## Sign-Off
- **Prepared By:** Automated Read-Only Audit (2026-12-19)
- **Accounts Reviewer:** `________________________` · Date: `____-__-__`
- **Super Admin Approval:** `________________________` · Date: `____-__-__`
