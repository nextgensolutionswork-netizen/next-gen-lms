# Database Schema Gap Analysis — `ltxlvevhjnnwfpyoegzr`

**Date:** 2026-12-25  
**Target Hosted Project:** `ltxlvevhjnnwfpyoegzr` (`one application`, `ap-south-1`, PostgreSQL `17.12`)  
**Protected Production Project:** `tgohtdzwehhjfahtgovq` (**never accessed or modified**)  
**Status:** **RESOLVED** — all 34 missing columns applied and verified live via `@supabase/supabase-js`.

---

## 1. Schema Reconciliation Applied

Migration file: [20261225150000_reconcile_hosted_schema_gaps.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/migrations/20261225150000_reconcile_hosted_schema_gaps.sql)

| Table | Columns Added | Count | Live Verification |
|---|---|---:|---|
| `public.profiles` | `allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[]`, `tenant_wide_access boolean NOT NULL DEFAULT false` | 2 | **OK (`rows=1`)** |
| `public.students` | `student_unique_id text UNIQUE`, `alternate_phone text`, `photo_url text` | 3 | **OK (`rows=0`)** |
| `public.admissions` | `lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL`, `student_unique_id text`, `alternate_phone text`, `photo_url text`, `our_bank_name text`, `our_bank_account_name text`, `our_bank_account_id text`, `our_upi_details text` | 8 | **OK (`rows=0`)** |
| `public.courses` | `syllabus_url text` | 1 | **OK (`rows=0`)** |
| `public.onboarding_cases` | `lms_id text`, `training_type text`, `admission_date date`, `counsellor_id uuid`, `counsellor_name text`, `consultant_id uuid`, `consultant_name text`, `sap_package text`, `completion_percentage integer NOT NULL DEFAULT 0` | 9 | **OK (`rows=0`)** |
| `public.sap_server_allocations` | `tenant_id text NOT NULL DEFAULT 'default'`, `institute_id text`, `institute_name text`, `provisioning_status text NOT NULL DEFAULT 'pending'` (+ CHECK), `sap_provisioned_at timestamptz`, `provisioning_reference text` | 6 | **OK (`rows=0`)** |
| `public.audit_logs` | `user_name text`, `user_role text`, `old_value jsonb`, `new_value jsonb`, `details text` | 5 | **OK (`rows=0`)** |

## 2. Security Integrity Verified
- `public_rls_policies`: **206** (unchanged before and after)
- `public_triggers`: **19** (unchanged before and after)
- `tenant_wide_access` defaults to **`false`** — no ordinary staff granted tenant-wide access.
- PostgREST schema cache reloaded (`NOTIFY pgrst, 'reload schema'`).
