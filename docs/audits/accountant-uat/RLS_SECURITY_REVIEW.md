# RLS Security Review — DEF-ACC-005

**Date:** 2026-12-19 (IST)  
**Target Migration (Prepared Only, NOT Applied to Production):**  
[20261219120000_harden_financial_rls_and_audit_logs.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/migrations/20261219120000_harden_financial_rls_and_audit_logs.sql)

---

## 1. Current Live RLS Audit (`pg_policies`, Read-Only)

All 13 core tables have `rowsecurity = true`, and `workflow_tenant_boundary` on `payments`, `receipts`, and `student_fee_accounts` is properly **`RESTRICTIVE`**.

### Confirmed Gaps
| Table | Existing Policy | Command | Roles | Risk |
|---|---|---|---|---|
| `payments` | `Accounts manage payments` | `ALL` (**includes `DELETE`**) | `{public}` (role check: `super_admin`, `admin`, `accountant`) | Allows `accountant`/`admin` to bypass API financial retention rules via direct Supabase `DELETE`. |
| `receipts` | `Accounts manage receipts` | `ALL` (**includes `DELETE`/`UPDATE`**) | `{public}` | Issued receipts could be deleted/altered via direct Supabase request. |
| `student_fee_accounts` | `Accounts manage fee accounts` | `ALL` (**includes `DELETE`**) | `{public}` | Allows direct `DELETE` bypassing API safeguards. |
| `audit_logs` | `Anyone can insert audit logs` | `INSERT` | `{public}` (`qual: null`) | Allows unauthenticated/public forged audit log insertions via direct PostgREST. |

---

## 2. Prepared Remediation Migration

The prepared migration replaces `FOR ALL` with explicit operation-specific policies:
- **`payments`**: `SELECT`, `INSERT`, `UPDATE` only — **no `DELETE` policy** (retention enforced).
- **`receipts`**: `SELECT`, `INSERT` only — **no `UPDATE` or `DELETE` policy** (immutable receipts).
- **`student_fee_accounts`**: `SELECT`, `INSERT`, `UPDATE` only — **no `DELETE` policy**.
- **`audit_logs`**: Drops `"Anyone can insert audit logs"` (`{public}`); creates `"Authenticated insert audit logs"` (`TO authenticated WITH CHECK (auth.uid() IS NOT NULL)`).

*Existing `RESTRICTIVE` `workflow_tenant_boundary` policies are preserved untouched.*

---

## 3. Rollback Procedure
Commented rollback SQL is included directly at the bottom of the migration file to restore the original policies if ever needed.

---

## 4. Verification Status
- **Static & Unit Check:** `tests/rls-policies.test.ts` (**22/22 PASS**) and `tests/super-admin-only-deletion.test.ts` (**18/18 PASS**).
- **Live Isolated Postgres Role Matrix Test:** **BLOCKED** (Docker Desktop daemon not running / no isolated staging DB).
