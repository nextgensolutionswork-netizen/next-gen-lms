# 38 — Live Financial Reconciliation Report

**Date:** 2026-12-05  
**Scope:** Read-only live financial audit on Production (`tgohtdzwehhjfahtgovq`) and baseline Staging (`mzkrvvnmmjcjygwllabn`) prior to Staging E2E testing.

---

## 1. Production (`tgohtdzwehhjfahtgovq`) — Read-Only Reconciliation

| Metric / Ledger | Count | Amount (INR) | Reconciliation Status |
| :--- | :---: | :---: | :--- |
| `leads` | 129 | — | Verified |
| `admissions` (`SUM(net_payable)`) | 29 | ₹8,55,000 | Matches `students.total_fee` |
| `students` (`SUM(total_fee)`) | 29 | ₹8,55,000 | ₹0 discrepancy vs `admissions` |
| `students` (`SUM(paid_amount)`) | 29 | ₹30,000 | Matches `payments (Approved)` & `receipts` |
| `students` (`SUM(outstanding_amount)`) | 29 | ₹8,25,000 | Exact `855,000 - 30,000 = 825,000` |
| `payments` (`status = 'Approved'`) | 2 | ₹30,000 | Matches `students.paid_amount` & `receipts` |
| `payments` (`status = 'Pending Approval'`) | 27 | ₹3,36,000 | Excluded from `paid_amount` as expected |
| `receipts` (`SUM(amount)`) | 2 | ₹30,000 | Exact ₹0 discrepancy vs `Approved` payments |
| `installments` | 0 | ₹0 | Verified |
| `expenses` | 0 | ₹0 | Verified |
| `sap_server_allocations` | 32 | — | 0 invalid/dangling payment refs; 0 missing `system_id`/`client_number`; 0 duplicate SAP usernames; 0 non-complimentary allocations missing payment links |

### Production Per-Student Integrity Check
- `WHERE s.paid_amount <> verified_payments_sum OR s.paid_amount <> receipts_sum OR (s.total_fee - s.paid_amount) <> s.outstanding_amount`:
  - Two records (`ADM-2026-0053`, `ADM-2026-0054`) appeared only because the initial query filtered `status = 'Verified'` instead of `'Approved'`. With `status = 'Approved'` (2 payments totaling ₹30,000 matching the 2 receipts totaling ₹30,000), **Production financial ledger discrepancy is ₹0**.

---

## 2. Staging (`mzkrvvnmmjcjygwllabn`) — Pre-Migration Baseline

| Metric / Ledger | Count | Amount (INR) | Notes |
| :--- | :---: | :---: | :--- |
| `admissions` (`SUM(net_payable)`) | 2 | ₹80,000 | Matches `students.total_fee` |
| `students` (`SUM(total_fee)`) | 3 | ₹80,000 | 2 fee-bearing + 1 ₹0 seed student |
| `students` (`SUM(paid_amount)`) | 3 | ₹60,000 | Matches `receipts` (`₹60,000`) |
| `students` (`SUM(outstanding_amount)`) | 3 | ₹20,000 | Exact `80,000 - 60,000 = 20,000` |
| `payments` (`status = 'Pending Approval'`) | 2 | ₹60,000 | **Historical seed drift:** `paid_amount` and `receipts` are ₹60,000 while seed `payments.status` is `'Pending Approval'` |
| `sap_server_allocations` | 1 | — | `CONS_FICO_01`, `system_id = e1000000-...`, `client_number = 800`, `Active` |

*Staging will be re-reconciled after Staging migrations and QA E2E financial workflow tests.*
