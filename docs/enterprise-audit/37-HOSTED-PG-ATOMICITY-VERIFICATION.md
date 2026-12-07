# 37 — Hosted PostgreSQL Financial Atomicity Verification

**Date:** 2026-12-05  
**Target:** Hosted Staging PostgreSQL (`mzkrvvnmmjcjygwllabn`, PostgreSQL 17.12)

---

## 1. Executed Test Cases (`hosted_pg_atomicity_test.sql`)

| Test Case | Mechanism Tested | Observed Result |
| :--- | :--- | :--- |
| **1. Controlled Rollback** | `commit_fee_workflow('default', ...)` followed by `RAISE EXCEPTION 'CONTROLLED_ROLLBACK_TRIGGER'` | **PASS:** 0 partial rows in `fee_workflow_state`, `payments`, or `sap_server_allocations` |
| **2. Atomic `SERVER_FEE` Commit + Trigger Sync** | `commit_fee_workflow` with `studentPayments`, `receipts`, `sapAllocations`, `auditLogs` | **PASS:** All 5 tables (`fee_workflow_state`, `payments`, `receipts`, `sap_server_allocations`, `audit_logs`) persisted in 1 ACID transaction via `trg_sync_sap_allocations_on_workflow_commit` |
| **3. Stale-Revision Protection** | Re-invoking `commit_fee_workflow` with stale revision | **PASS:** Rejected cleanly by optimistic concurrency check |
| **4. RBAC + Cross-Institute + Payment Consumption + Duplicate Prevention** | `renew_sap_allocation_tx` tested with `accountant` (denied), cross-institute `admin` (denied `42501`), `super_admin` (consumes payment into `sap_payment_consumptions`), and duplicate retry | **PASS:** `accountant` and cross-institute `admin` rejected; `sap_payment_consumptions` recorded once; duplicate consumption rejected |
| **5. Consumed Payment Delete Protection** | `DELETE FROM public.payments` on consumed payment | **PASS:** Blocked (`23503`) by `crm_private.protect_consumed_sap_payment()` trigger |

- **Exit Code:** `0` (`ALL_5_HOSTED_PG_ATOMICITY_TESTS_PASSED`); synthetic QA rows rolled back cleanly (`leftover_qa_rows = 0`).
