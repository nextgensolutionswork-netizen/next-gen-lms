# 25 — Financial Atomicity Report (Task 3)

**Worktree:** `E:\my erp hub\next-gen-lms-remediation` (`fix/enterprise-remediation-20261205`)

---

## 1. Architectural Audit of `SERVER_FEE` + SAP Allocation Atomicity

- **Previous Gap:** Even after moving `adminDb.from('sap_server_allocations').upsert(...)` inside the JS `paymentTransaction` callback, execution still performed two separate PostgreSQL network requests (`sap_server_allocations.upsert` followed by `rpc('commit_fee_workflow')`), meaning a `409 Conflict` or constraint failure in `commit_fee_workflow` could leave `sap_server_allocations` committed while `payments`/`receipts` rolled back.
- **Genuine PostgreSQL ACID Fix Implemented:**
  1. Added `'sapAllocations'` to `workflowKeys` in `lib/services/payment-workflow-state.ts` so `workflowSnapshot(tenant)` includes tenant-scoped `sapAllocations` in `p_snapshot` passed to `commit_fee_workflow`.
  2. Removed the separate `adminDb.from('sap_server_allocations').upsert(...)` HTTP call from `app/api/fees/payments/route.ts`.
  3. Created `supabase/migrations/20261205_atomic_server_fee_sap_commit.sql` adding `AFTER INSERT OR UPDATE ON public.fee_workflow_state` trigger `trg_sync_sap_allocations_on_workflow_commit` (`sync_sap_allocations_on_workflow_commit()`), which upserts `NEW.snapshot->'sapAllocations'` into `public.sap_server_allocations` inside the **same PostgreSQL ACID transaction** as `commit_fee_workflow`.

---

## 2. PGlite PostgreSQL Verification Evidence

- **Test:** `tests/atomic-server-fee-sap-postgres.test.ts` (`task-678` — **PASSED** in `@electric-sql/pglite`).
- **Verified Behaviors:**
  - Inserting/updating `fee_workflow_state` atomically commits `sap_server_allocations` in the same PostgreSQL transaction.
  - Triggering a unique-index conflict (`ux_sap_alloc_active_user`) on `sap_server_allocations` inside the trigger **rolls back the entire `fee_workflow_state` update** (`revision` remains `1`).
- **Live Supabase Execution:** **BLOCKED** pending staging migration approval (`20261205_atomic_server_fee_sap_commit.sql` unapplied).
