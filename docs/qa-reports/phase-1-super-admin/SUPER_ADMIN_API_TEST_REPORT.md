# SUPER ADMIN API TEST REPORT (PHASE 1)

**Date:** 2026-12-17  
**Base URL:** `http://localhost:3000` (Local Next.js dev server connected to Production Supabase `tgohtdzwehhjfahtgovq`)  
**Scope:** 13 Unauthenticated API Checks, 45 Authenticated Super Admin Read-Only APIs, 4 Security Probes  

---

## 1. Summary
- **Unauthenticated API Protection:** **13 / 13 PASS** (100% returned HTTP `401`).
- **Authenticated Super Admin Read APIs:** **41 / 45** returned HTTP `200` (JSON valid, 0 secret leaks); **2** returned HTTP `500` (`/api/placement/jobs`, `/api/placement/enrollments`); **1** returned HTTP `403` (`/api/crm/history`); **1** returned HTTP `405` (`/api/fees/hard-balance` GET not allowed — POST-only endpoint).
- **Security Probes:** **2 / 4 PASS**, **2 / 4 FAIL** (`/api/audit-logs?search=...` returned 500 with raw Cloudflare HTML; `DELETE /api/admin/delete` without body returned 500 instead of 400/405).

---

## 2. Failing / Anomalous Endpoints

| Endpoint | Method | Status | Response / Finding | Severity |
| :--- | :---: | :---: | :--- | :---: |
| `/api/placement/jobs` | GET | **500** | `Failed to retrieve job openings: permission denied for function get_current_user_role` | **High** |
| `/api/placement/enrollments` | GET | **500** | `Failed to retrieve authoritative placement enrollments: permission denied for function get_current_user_role` | **High** |
| `/api/crm/history` | GET | **403** | `{"success":false,"error":"CRM lookup unavailable."}` for Super Admin | **Medium** |
| `/api/audit-logs?search='; DROP TABLE profiles;--` | GET | **500** | Leaks raw Cloudflare WAF HTML in JSON `error` field | **Medium** |
| `/api/admin/delete` | DELETE | **500** | Unhandled error when body is omitted; should return `400` or `405` | **Low** |
| `/api/fees/hard-balance` | GET | **405** | Expected if POST-only; verify client usage | **Info** |

---

## 3. Authenticated Read-Only API Results (45 Endpoints)

| Endpoint | Status | Latency (ms) | JSON Valid | Size (bytes) | Secret Leak |
| :--- | :---: | ---: | :---: | ---: | :---: |
| `/api/auth/session` | 200 | 5,469 | Yes | 371 | No |
| `/api/dashboard/metrics` | 200 | 8,658 | Yes | 29,521 | No |
| `/api/dashboard/enhancements` | 200 | 15,471 | Yes | 44,470 | No |
| `/api/dashboard/accountant` | 200 | 10,797 | Yes | 3,314 | No |
| `/api/dashboard/consultant` | 200 | 3,118 | Yes | 1,562 | No |
| `/api/dashboard/onboarding` | 200 | 4,870 | Yes | 4,169 | No |
| `/api/crm/leads` | 200 | 5,689 | Yes | 36,890 | No |
| `/api/crm/summary` | 200 | 5,783 | Yes | 9,789 | No |
| `/api/crm/history` | **403** | 3,005 | Yes | 51 | No |
| `/api/admissions` | 200 | 5,101 | Yes | 23,639 | No |
| `/api/fees/approvals` | 200 | 5,566 | Yes | 30,557 | No |
| `/api/fees/dues` | 200 | 2,238 | Yes | 5,466 | No |
| `/api/fees/hard-balance` | 405 | 1,990 | No | 0 | No |
| `/api/fees/upcoming-dues` | 200 | 3,192 | Yes | 2,570 | No |
| `/api/fees/payments` | 200 | 5,377 | Yes | 25,382 | No |
| `/api/fees/receipts` | 200 | 4,698 | Yes | 166,081 | No |
| `/api/fees/reconcile` | 200 | 5,742 | Yes | 52,410 | No |
| `/api/expenses` | 200 | 3,886 | Yes | 3,627 | No |
| `/api/vendors` | 200 | 4,528 | Yes | 39 | No |
| `/api/students` | 200 | 3,687 | Yes | 26,667 | No |
| `/api/consultants` | 200 | 3,095 | Yes | 3,651 | No |
| `/api/counsellors` | 200 | 3,561 | Yes | 1,249 | No |
| `/api/staff` | 200 | 3,563 | Yes | 8,237 | No |
| `/api/academics/courses` | 200 | 2,751 | Yes | 2,696 | No |
| `/api/academics/modules` | 200 | 2,875 | Yes | 3,567 | No |
| `/api/academics/mock-interviews` | 200 | 4,860 | Yes | 9,200 | No |
| `/api/academics/mock-interview-slots` | 200 | 6,098 | Yes | 3,605 | No |
| `/api/academics/sap-systems` | 200 | 4,671 | Yes | 6,122 | No |
| `/api/academics/sap-allocations` | 200 | 3,595 | Yes | 383,447 | No |
| `/api/academics/external-sap-servers` | 200 | 7,139 | Yes | 29 | No |
| `/api/onboarding` | 200 | 9,553 | Yes | 434,093 | No |
| `/api/onboarding/cases` | 200 | 8,553 | Yes | 434,093 | No |
| `/api/onboarding/analytics` | 200 | 6,436 | Yes | 2,493 | No |
| `/api/placement/jobs` | **500** | 2,764 | Yes | 113 | No |
| `/api/placement/applications` | 200 | 3,505 | Yes | 390 | No |
| `/api/placement/enrollments` | **500** | 2,470 | Yes | 136 | No |
| `/api/ticketing` | 200 | 428 | Yes | 19,223 | No |
| `/api/users` | 200 | 5,008 | Yes | 12,307 | No |
| `/api/settings` | 200 | 2,583 | Yes | 10,083 | No |
| `/api/settings/institutes` | 200 | 2,699 | Yes | 645 | No |
| `/api/settings/bank-accounts` | 200 | 2,969 | Yes | 8,844 | No |
| `/api/audit` | 200 | 3,431 | Yes | 20,204 | No |
| `/api/audit-logs` | 200 | 6,284 | Yes | 20,204 | No |
| `/api/database/health` | 200 | 11,168 | Yes | 270 | No |
| `/api/workflow/notifications` | 200 | 123 | Yes | 82 | No |
