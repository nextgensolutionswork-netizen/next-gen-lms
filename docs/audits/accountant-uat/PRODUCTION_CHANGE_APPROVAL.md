# Production Change Approval Checklist

**Date:** 2026-12-19 (IST)  
**Current Release Decision:** **NO-GO** (pending review & isolated staging verification)

---

## Changes Ready for Code Review (`main`, Uncommitted)

1. [app/api/fees/receipts/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/fees/receipts/route.ts) — Direct tenant/role-scoped Supabase query for `/accounts/receipts` (DEF-ACC-002).
2. [app/(dashboard)/accounts/reports/page.tsx](file:///e:/my%20erp%20hub/next-gen-lms/app/(dashboard)/accounts/reports/page.tsx) — Authoritative API hydration for FY collections/expenses + hydration fix (DEF-ACC-003, DEF-ACC-008).
3. [app/api/dashboard/accountant/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/dashboard/accountant/route.ts) — Fixed non-existent `student_fees` query → `student_fee_accounts.outstanding_balance` (DEF-ACC-004).
4. [components/layout/dashboard-shell.tsx](file:///e:/my%20erp%20hub/next-gen-lms/components/layout/dashboard-shell.tsx) — Deferred `localStorage` sidebar collapse read to `useEffect` (DEF-ACC-008).
5. [app/(dashboard)/accounts/fees/page.tsx](file:///e:/my%20erp%20hub/next-gen-lms/app/(dashboard)/accounts/fees/page.tsx) — Deterministic initial `[]` state for `feeAccounts` (DEF-ACC-008).
6. [components/layout/sidebar.tsx](file:///e:/my%20erp%20hub/next-gen-lms/components/layout/sidebar.tsx) — Hid unauthorized `Admissions` accordion for Accountant; added direct **Enrolled Students** link.
7. `app/icon.png` — Copied from existing approved `public/branding/nextgen-logo.png` (DEF-ACC-009).

---

## Prepared Artifacts Requiring Separate Explicit Approval (NOT Applied)

1. **RLS Hardening Migration:** [supabase/migrations/20261219120000_harden_financial_rls_and_audit_logs.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/migrations/20261219120000_harden_financial_rls_and_audit_logs.sql)
   - Rollback SQL included inside file.
2. **Dry-Run Financial Reconciliation SQL:** [docs/audits/accountant-uat/dry_run_reconcile_9_admissions.sql](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/dry_run_reconcile_9_admissions.sql)
   - Wrapped in `BEGIN; ... ROLLBACK;`.
   - **Pre-requisite:** Accounts team must confirm each of the 9 receipt amounts against bank statements before uncommenting and executing.

---

## Approval Gates Required Before Production GO
- [ ] Accounts team sign-off on all 9 admissions in [FINANCIAL_RECONCILIATION_REPORT.md](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/FINANCIAL_RECONCILIATION_REPORT.md).
- [ ] Resolve `100`-row cap on `/api/fees/approvals` when consumed by `/accounts/reports`.
- [ ] Visual check of Accountant sidebar & `/dashboard` KPIs signed in as `Padmaja / Accountant`.
- [ ] Isolated staging DB write-UAT (approve/reject/concurrency/RLS `DELETE`) once Docker/staging DB is available.
- [ ] Explicit approval to apply migration `20261219120000_harden_financial_rls_and_audit_logs.sql`.
