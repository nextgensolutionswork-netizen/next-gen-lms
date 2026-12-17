# SUPER ADMIN DATABASE VALIDATION REPORT (PHASE 1)

**Date:** 2026-12-17  
**Environment:** Production Supabase PostgreSQL (`tgohtdzwehhjfahtgovq` — `next-gen lms`, Postgres 17.11)  
**Mode:** Read-Only Validation + Isolated PGlite Execution (`tests/payment-workflow-database.cjs`)  
**Role:** Super Admin (`dilip.palukuri@gmail.com`)

---

## 1. Executive Summary
- **Database Connectivity:** Healthy (`ACTIVE_HEALTHY`, `/api/database/health` HTTP 200).
- **Referential Integrity:** 0 orphan students, 0 orphan fee accounts, 0 orphan payments, 0 verified payments missing receipts.
- **Financial Balance Integrity:** `balance_mismatch_count = 0` across all 154 `student_fee_accounts` (`net_payable - collected_amount = outstanding_balance` exact: `₹46,09,000 - ₹20,62,000 = ₹25,47,000`).
- **PGlite Migration & RLS Suite:** `node tests/payment-workflow-database.cjs` **PASSED** (`migration, stale-write conflict, rollback, LMS gate, tenant RLS, profile authority, and private proof policies`).
- **Critical/High Findings:**
  1. **DEF-SA-001 (Critical/High):** `permission denied for function get_current_user_role` causes HTTP 500 on `/api/placement/jobs` and `/api/placement/enrollments`.
  2. **DEF-SA-009 (High Security):** `public.query_fee_approval_payments(p_tenant text, p_allowed_counsellor_ids text[], p_filters jsonb)` is `SECURITY DEFINER` and executable by `anon` and `authenticated` roles via `/rest/v1/rpc/query_fee_approval_payments`.
  3. **DEF-SA-010 (Medium Data Quality):** 5 rows in `public.admissions` have `institute_name IS NULL`, and 1 row in `public.student_fee_accounts` has `original_fee - discount <> net_payable` (₹5,000 variance, likely an explicit additional charge or legacy adjustment).
  4. **Performance Advisors:** 85 unindexed foreign keys and 62 RLS policies with `auth_rls_initplan` re-evaluation.

---

## 2. Table Record Counts & Distribution (Live Production Snapshot)
| Table | Row Count | Notes |
| :--- | ---: | :--- |
| `public.leads` | 154 | 100% `tenant_id = 'default'` |
| `public.admissions` | 154 | MyERP Hub: 146, NextGen: 2, Tecopad: 1, `<NULL>`: 5 |
| `public.students` | 154 | All 154 currently `status = 'Active'` |
| `public.student_fee_accounts` | 154 | Exact 1:1 with `admissions` and `students` |
| `public.payments` | 216 | Verified: 186 (₹20,76,000), Pending: 22 (₹2,44,500), Rejected: 8 (₹74,000) |
| `public.receipts` | 186 | Exact 1:1 with Verified payments (0 missing) |
| `public.onboarding_cases` | 154 | Exact 1:1 with `admissions` |
| `public.sap_server_allocations` | 308 | 2 entitlements per admission (ECC + S/4HANA) |
| `public.student_doubts` | 10 | Ticketing/Doubts |
| `public.module_mock_interviews` | 7 | Academic mock interview records |
| `public.profiles` | 28 | 1 super_admin, 1 admin, 1 accountant, 7 consultant, 7 counsellor, 1 onboarding_team, 9 student, 1 support (inactive) |
| `public.audit_logs` | 1,213 | Immutable audit trail |

---

## 3. Financial Reconciliation
| Metric | Database Value (INR) | Notes |
| :--- | ---: | :--- |
| Sum `original_fee` | ₹50,19,000 | 154 accounts |
| Sum `discount` | ₹4,15,000 | 154 accounts |
| Sum `net_payable` | ₹46,09,000 | 1 account has `original_fee - discount <> net_payable` (+₹5,000) |
| Sum `collected_amount` | ₹20,62,000 | Course fee collections credited to fee accounts |
| Sum `outstanding_balance` | ₹25,47,000 | Matches Dashboard `TOTAL OUTSTANDING FEE` (₹25,47,000) |
| `balance_mismatch_count` | 0 | `net_payable - collected_amount = outstanding_balance` for all 154 rows |

---

## 4. Referential Integrity Checks
- `admissions_without_student`: **0**
- `fee_accounts_without_admission`: **0**
- `payments_without_fee_account`: **0**
- `verified_payments_without_receipt`: **0**

---

## 5. Supabase Security & Performance Advisor Summary
- **Security Lints:**
  - `anon_security_definer_function_executable` (WARN): `public.query_fee_approval_payments` executable by `anon`.
  - `authenticated_security_definer_function_executable` (WARN): `public.query_fee_approval_payments` executable by `authenticated`.
  - `auth_leaked_password_protection` (WARN): Disabled in Supabase Auth.
  - `rls_enabled_no_policy` (INFO): 4 internal/sequence tables (`admission_sequences`, `fee_workflow_state`, `sap_payment_consumptions`, `student_unique_sequences`) have RLS enabled with no policies (service-role only).
- **Performance Lints:**
  - `unindexed_foreign_keys` (INFO): 85 foreign keys without covering indexes.
  - `auth_rls_initplan` (WARN): 62 RLS policies calling `auth.<fn>()` or `current_setting()` per row instead of `(select auth.<fn>())`.
