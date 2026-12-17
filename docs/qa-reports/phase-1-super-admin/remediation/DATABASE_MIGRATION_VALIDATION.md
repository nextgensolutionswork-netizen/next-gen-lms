# DATABASE MIGRATION VALIDATION REPORT (PHASE 1)

**Date:** 2026-12-17  
**Validation Engine:** `@electric-sql/pglite` (PostgreSQL WASM)  
**Target Production DB:** `tgohtdzwehhjfahtgovq` (Read-Only; NOT modified)  

---

## 1. Prepared Additive Migrations
1. **`supabase/migrations/20261217100000_phase1_security_remediation.sql`**
   - Revokes `PUBLIC`, `anon`, `authenticated` `EXECUTE` privileges on `public.query_fee_approval_payments(text, text[], jsonb)` and grants `EXECUTE` to `service_role`.
   - Updates `public.placement_enrollments` policy `"Placement staff manage all enrollments"` to check `crm_private.get_current_user_role()` instead of `auth.jwt() ->> 'role'`.
2. **`supabase/migrations/20261217100100_remediate_missing_admission_institutes.sql`**
   - Backfills `institute_id` and `institute_name` on `public.admissions` ONLY where `lead_id` links to a lead with non-null `institute_name` (4 of 5 rows: `ADM-2026-0031`, `0033`, `0034`, `0035`).
   - Leaves `ADM-2026-0189` (`lead_id IS NULL`) untouched for manual operations review.

---

## 2. PGlite Execution Results
- `node tests/phase1-security-migration.cjs`: **PASS**
  - Confirmed `anon` and `authenticated` cannot execute `query_fee_approval_payments`; `service_role` can execute.
  - Confirmed `placement_enrollments` RLS allows `super_admin` (`1` row) and blocks `counsellor` (`0` rows).
  - Confirmed linked admission backfilled to `'MyERP Hub'` and unlinked admission remained `NULL`.
- `node tests/payment-workflow-database.cjs`: **PASS**
  - Confirmed fee approval workflow, stale-write conflict (`40001`), rollback, LMS gate, tenant RLS, profile authority, and private proof policies.
