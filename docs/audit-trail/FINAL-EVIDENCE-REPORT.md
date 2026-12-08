# P0 — System Security & Audit Trail Database Reconciliation — Final Evidence Report

**Date:** 2026-12-08  
**Branch:** `release/payment-workflow-20261208`  
**Production Supabase Project:** `tgohtdzwehhjfahtgovq` (`ap-southeast-2`, PostgreSQL 17.11)  
**Production App:** `https://next-gen-lms-omega.vercel.app`

---

## 1. Root Cause Analysis

### Observed Production Mismatch
- **Production UI** displayed only **2 demo records**:
  - `PAYMENT_RECORDED — Suresh Kumar — pay-02` (`id: 'aud-01'`)
  - `EXPENSE_APPROVED — Rajesh Sharma — exp-01` (`id: 'aud-02'`)
- **Production PostgreSQL (`public.audit_logs`)** actually contains **705** live records (`2026-11-28T09:42:00.341Z` to `2026-12-08T10:35:45.460761Z`).

### Exact Source Files & Functions
1. **`lib/services/data-store.ts` (lines 3255–3280):** `store.auditLogs` is pre-seeded in memory with the 2 hardcoded demo records (`aud-01` Suresh Kumar `pay-02` and `aud-02` Rajesh Sharma `exp-01`).
2. **`app/api/audit-logs/route.ts` (`GET`, lines 33–60 before fix) + `lib/supabase/db.ts` (`getDb()`, lines 659–708):**
   - `GET /api/audit-logs` called `store.hydrateFromDisk()`, then invoked `getDb()` **without** `{ bypassRls: true }` or a user context.
   - `getDb()` without `bypassRls: true` returns an RLS-constrained client (`anon` / `RlsQueryBuilder`) rather than `createAdminClient()` (`service_role`).
   - On production `public.audit_logs`, RLS is enabled with `Super Admin can view audit logs` (`crm_private.get_current_user_role() = 'super_admin'`). When `getDb()` returned an error or `0` rows, `if (!error && data && data.length > 0)` evaluated to `false`, silently leaving `store.auditLogs` untouched and returning the 2 hardcoded demo records.
3. **`app/(dashboard)/audit-logs/page.tsx` (line 48 before fix):**
   - Initialized React state with `useState<AuditLog[]>(store.auditLogs || [])`, immediately rendering the 2 demo records and hiding fetch failures without an error banner or Retry action.
4. **Schema / Payload Mismatch:**
   - `public.audit_logs` columns are `(id, user_id, user_email, module, action, record_id, payload, ip_address, created_at)`.
   - `user_name`, `user_role`, `tenant_id`, `institute_id`, `old_value`, and `new_value` live inside `payload` (or snapshot payloads in `Payment Approvals`), whereas the old API passed raw rows directly to the UI where those properties were `undefined`.

---

## 2. Read-Only Production Database Audit (`tgohtdzwehhjfahtgovq`)

- **Total rows in `public.audit_logs`:** `705`
- **Timestamp range:** `2026-11-28 09:42:00.341+00` to `2026-12-08 10:35:45.460761+00`
- **Data integrity checks:**
  - `missing_user_id`: `0`
  - `missing_action`: `0`
  - `missing_module`: `0`
  - `duplicate_ids`: `0`
- **Module breakdown:**
  - `Payment Approvals`: `343`
  - `CRM`: `189`
  - `ADMISSIONS`: `130`
  - `USERS`: `13`
  - `Finance`: `11`
  - `ACADEMICS`: `9`
  - `FINANCE`: `6`
  - `Students`: `2`
  - `PLACEMENT`: `1`
  - `Settings`: `1`
- **Top actions:** `LEAD_CREATED` (`136`), `PAYMENT_SUBMITTED` (`133`), `ADMISSION_CONFIRMED` (`130`), `PAYMENT_APPROVED` (`122`), `PAYMENT_UPDATED` (`85`), `LEAD_DETAILS_UPDATED` (`45`), `PAYMENT_DUE_DATE_UPDATED` (`11`), `USER_UPDATED` (`9`), `COURSE_UPDATED` (`6`), `DUPLICATE_LEAD_DETECTED` (`6`), `VENDOR_DELETED` (`4`), `PAYMENT_REJECTED` (`3`), etc.
- **Specialized audit/log tables:**
  - `batch_transfer_audits`: `0` rows
  - `onboarding_audit_logs`: `0` rows
  - `payment_email_logs`: `121` rows
  - `payment_workflow_events`: not yet present on production (pending migration `20261208_payment_rejection_resubmission.sql`)

---

## 3. Remediations Implemented

1. **No Production Demo Fallback ([app/api/audit-logs/route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/audit-logs/route.ts), [lib/services/audit-query-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/audit-query-service.ts), [lib/services/audit-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/audit-service.ts)):**
   - Removed silent fallback to `store.auditLogs` in production/live Supabase mode.
   - Authoritative queries run via `createAdminClient()` **after** `authenticateApiRequest` verifies `super_admin` or `admin` with `audit:read`.
   - Database/credential failures return explicit HTTP `500` errors; UI displays an error alert with a **Retry** button and never shows demo records.
2. **Server-Side Pagination, Search, Sorting & Facets ([lib/services/audit-query-service.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/audit-query-service.ts), [app/(dashboard)/audit-logs/page.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/app/(dashboard)/audit-logs/page.tsx)):**
   - Server-side `count: 'exact'` and `.range()` pagination supporting `25`, `50`, `100` rows per page (default `25`).
   - Supports keyword search (`q`), `module`, `action`, `role`, `user`, `institute_id`, `record_id`, `Asia/Kolkata` date ranges (`start_date`, `end_date`), and `sort` (`newest` default / `oldest`).
3. **Normalization, Masking & Before/After Field Diff ([lib/services/audit-normalizer.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/lib/services/audit-normalizer.ts)):**
   - `normalizeAuditLogRow` extracts `user_name`, `user_role`, `institute_id`, `old_value`, `new_value`, and snapshot payloads.
   - `maskSensitiveAuditData` redacts tokens/passwords/secrets (`[REDACTED]`) and masks bank account numbers and phone numbers (`•••• •••• 3210`).
   - `computeAuditFieldDiffs` powers the field-wise Before/After comparison table in the inspection modal, alongside a collapsible masked raw JSON viewer and unified Record Timeline (`include_unified=true`).
4. **Secure Export & Append-Only Immutability ([app/api/audit-logs/export/route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/audit-logs/export/route.ts), [supabase/migrations/20261208_audit_trail_reconciliation_indexes.sql](file:///e:/my%20erp%20hub/next%20gen%20lms/supabase/migrations/20261208_audit_trail_reconciliation_indexes.sql)):**
   - `GET /api/audit-logs/export` exports all matching rows (`mode=filtered` or `mode=all`, up to 50,000 rows in 1,000-row batches) with IST timestamps, sensitive masking, OWASP CSV formula injection protection (`escapeCsvCell`), and `AUDIT_TRAIL_EXPORTED` logging.
   - `PUT`, `PATCH`, `DELETE` on `/api/audit-logs` return `405 Method Not Allowed`.
   - `academic_mentor_consultant` and all non-admin roles are strictly blocked (`403 Forbidden`).
   - Additive migration adds `trg_prevent_audit_logs_mutation`, `REVOKE UPDATE, DELETE ON public.audit_logs FROM anon, authenticated`, and 5 performance indexes (`created_at DESC`, `(module, action, created_at DESC)`, `record_id`, `(user_id, created_at DESC)`, `GIN (payload)`).
