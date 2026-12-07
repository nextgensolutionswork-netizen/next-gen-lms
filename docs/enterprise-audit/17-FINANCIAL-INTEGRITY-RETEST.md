# 17 — Financial Integrity Retest Report

**Remediation Branch:** `fix/enterprise-remediation-20261205`

| Area / ID | Retest Method | Result | Evidence |
|---|---|---|---|
| **AUD-FIN-01** (`SERVER_FEE` Atomicity) | Code Inspection + Vitest | **VERIFIED IN MOCK TESTS** | `sap_server_allocations` upsert moved inside `paymentTransaction` in `app/api/fees/payments/route.ts`; failure aborts transaction before `commit_fee_workflow` and invokes `idempotencyService.failAsync`. Live Supabase rollback test **BLOCKED**. |
| **AUD-FIN-02** (Bank Account Isolation) | Vitest (`enterprise-remediation-regression.test.ts`, `bank-account-mapping-p0.test.ts`) | **VERIFIED IN MOCK TESTS** | `GET /api/settings/bank-accounts` enforces `tenantId` & `instituteId`, masks account numbers for `counsellor` and `counsellor_lead`, excludes inactive/pending/archived presets. |
| **AUD-RBAC-01** (`counsellor_lead` Separation of Duties) | Vitest (`enterprise-remediation-regression.test.ts`) | **VERIFIED IN MOCK TESTS** | `counsellor_lead` allowed `/accounts/fees` (`200`) & masked bank presets (`200`), blocked (`403`) on `/accounts/approvals` and cannot approve/reject payments. |
| **7-Level Reconciliation & Dual Ledger** | Vitest (`financial-reconciliation.test.ts`, `financial-authoritative-persistence.test.ts`, `financial-transaction-consistency-task-03.test.ts`) | **VERIFIED IN MOCK TESTS** | Executed in full Vitest suite (mock/PGlite store). Live production/staging DB reconciliation **BLOCKED**. |
