# 48 — Staging Financial Baseline Reconciliation Report

**Date:** 2026-12-05  
**Target:** Staging (`mzkrvvnmmjcjygwllabn`)

---

## 1. Pre-Migration Staging Baseline Investigated (Task 7)

| Entity | Count | Amount (INR) | Records |
| :--- | :---: | :---: | :--- |
| `admissions` | 2 | ₹80,000 | `ADM-2026-001` (₹40,000), `ADM-2026-002` (₹40,000) |
| `students` (`total_fee`) | 3 | ₹80,000 | `STU-2026-001` (₹40,000), `STU-2026-002` (₹40,000), +1 ₹0 test student |
| `students` (`paid_amount`) | 3 | ₹60,000 | `STU-2026-001` (₹20,000), `STU-2026-002` (₹40,000) |
| `students` (`outstanding_amount`) | 3 | ₹20,000 | `STU-2026-001` (₹20,000), `STU-2026-002` (₹0) |
| `receipts` | 2 | ₹60,000 | `REC-2026-0001` (₹20,000), `REC-2026-0002` (₹40,000) |
| `payments` | 2 | ₹60,000 | `61000000-...-0001` (`Pending Approval`, ₹20,000), `61000000-...-0002` (`Pending Approval`, ₹40,000) |

---

## 2. Exact Root Cause of Paid/Receipt vs. Pending-Payment Drift

Inspected `supabase/migrations/003_seed_data.sql` (lines 140–166) and live `payments`/`receipts` rows on `mzkrvvnmmjcjygwllabn`:
1. `003_seed_data.sql` explicitly seeded `students.paid_amount` (₹20,000 and ₹40,000), `student_fee_accounts.collected_amount` (₹20,000 and ₹40,000), and two `receipts` (`REC-2026-0001` ₹20,000, `REC-2026-0002` ₹40,000).
2. However, the `INSERT INTO payments (...)` statement in `003_seed_data.sql` (lines 154–159) **omitted the `status` column**.
3. As a result, PostgreSQL populated `payments.status` using the column default (`'Pending Approval'`), leaving both seed payments in `'Pending Approval'` even though their corresponding `receipts`, `student_fee_accounts`, and `students.paid_amount` were seeded as paid.
4. Per safety rules, these historical seed records were **not** modified. All new QA transactions on Staging are required to maintain ₹0 unexplained discrepancy.
