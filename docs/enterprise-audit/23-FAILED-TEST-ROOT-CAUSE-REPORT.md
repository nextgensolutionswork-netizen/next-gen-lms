# 23 — Failed Test Root Cause Report (Task 2)

**Worktree:** `E:\my erp hub\next-gen-lms-remediation` (`fix/enterprise-remediation-20261205`)  
**Previous Run (`task-443`):** 181 files (166 passed, 15 failed), 2,486 tests (2,431 passed, 55 failed)

---

## 1. Root Cause Classification of All 15 Failed Files

| # | Test File | Failed Count | Root Cause Category | Exact Root Cause & Resolution |
|---|---|---:|---|---|
| 1 | `tests/fee-approval-desk-data-mapping.test.ts` | 6 | **Incorrect Fixture (Tenant Mismatch)** | `seedFadBaseline()` used `TENANT = 'tenant-fad-qa'` for student/fee while `store.settings.authorized_bank_accounts` remained `tenant_id: 'default'`, triggering `e793c74`'s cross-tenant bank guard. Seeded tenant-scoped bank accounts in `seedFadBaseline()`. |
| 2 | `tests/financial-authoritative-persistence.test.ts` | 2 (`FAP-005`, etc.) | **Incorrect Fixture (Tenant Mismatch)** | Used `TENANT = 'tenant-fap-qa'` without tenant-scoped bank accounts in `store.settings.authorized_bank_accounts`. Seeded `tenant_id: TENANT` bank accounts in `beforeEach`. |
| 3 | `tests/financial-transaction-consistency-task-03.test.ts` | 11 (`FIN-024..100`, incl. `FIN-055`, `FIN-026`) | **Incorrect Fixture (Tenant Mismatch & Legacy Entry)** | Used `TENANT = 'tenant-qa-fin-03'` without tenant-scoped bank accounts (`10` tests); `FIN-026` expected `recordPayment` to accept `'bank-does-not-exist'` before `reconcileLevel3`, whereas `e793c74` rejects invalid banks upfront. Seeded tenant banks & updated `FIN-026` to verify upfront rejection + legacy `L3-INVALID-BANK-PROFILE-ID`. |
| 4 | `tests/payment-record-disappearance-regression.test.ts` | 4 | **Incorrect Fixture (Tenant Mismatch)** | Used `TENANT = 'tenant-prdr-qa'` without tenant-scoped bank accounts. Seeded `tenant_id: TENANT` bank accounts in `seedQaContext()`. |
| 5 | `tests/counsellor-payment-workflow.test.ts` | 7 | **Incorrect Fixture (Missing Business Field)** | `beforeEach` called `createFeeProposal` with `discount_amount: 10000` without `discount_reason`, rejected by `e793c74`'s mandatory discount reason rule. Added `discount_reason: 'Merit scholarship'`. |
| 6 | `tests/fee-approval-workflow.test.ts` | 12 | **Incorrect Fixture (Missing Business Field / >20% Cap)** | Multiple `createFeeProposal` calls omitted `discount_reason`, and line 204 used `3000/10000` (`30%` > `20%` manual cap). Added `discount_reason` and adjusted line 204 to `2000/10000` (`20%`). |
| 7 | `tests/bank-details-record-payment.test.ts` | 5 | **Incorrect Fixture (Institute Counsellor)** | `created2` (`institute_id: 'inst-nextgen'`) omitted `counsellor_id`, causing `createAdmissionWorkflow` to pick `myErpCounsellor` (`inst-myerp-hub`) or `admin-wide` (`role: 'admin'`). Added `nextGenCounsellor` (`inst-nextgen`). |
| 8 | `tests/backend-synchronization-task-02-hardening.test.ts` | 1 (`HARDEN-PERF-02`) | **Resource Contention** | Timed `206ms > 100ms` during concurrent `tsc` CPU load; passed `31/31` (`844ms` total) when run without contention. |
| 9 | `tests/pending-payments-reconciliation.test.ts` | 1 | **Resource Contention / Timeout** | Timed out under concurrent `tsc` load; passed `11/11` in `task-543`. |
| 10 | `tests/server-and-rejoining-fee-payments.test.ts` | 1 | **Resource Contention / Timeout** | Timed out at 15s under concurrent `tsc` load; passed `5/5` in `task-543`. |
| 11 | `tests/stage-b2-financial-integrity.test.ts` | 1 | **Resource Contention / Timeout** | Timed out under concurrent `tsc` load; passed `3/3` in `task-543`. |
| 12 | `tests/stage-b6-personal-training.test.ts` | 1 | **Resource Contention / Timeout** | Timed out at 30s under concurrent `tsc` load; passed `2/2` in `task-543`. |
| 13 | `tests/stage-b7-rbac-crm-db-cleanup.test.ts` | 1 | **Branch Reconciliation Regression** | `.env.example` conflict resolution had dropped `SUPABASE_SERVICE_ROLE_KEY=` placeholders; restored from `e793c74` (`task-538` passed `4/4`). |
| 14 | `tests/supabase-key-resolution.test.ts` | 1 | **Test Isolation (Browser Env)** | `env-guard.ts` threw on `VITEST` even when `typeof window !== 'undefined'`; scoped `VITEST` prod-URL block to server (`typeof window === 'undefined'`) (`task-538` passed `6/6`). |
| 15 | `tests/task-04-role-auth-and-security.test.ts` | 1 | **Branch Reconciliation Regression** | `counsellor_lead` on `/accounts/approvals` returned `403` instead of expected `307` redirect; aligned redirect (`task-538` passed `20/20`). |

**Security & Validation Integrity Preserved:** Zero tenant checks, bank account validations, discount caps, or RBAC assertions were weakened.
