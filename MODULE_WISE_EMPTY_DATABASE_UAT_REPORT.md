# Module-Wise Empty Database UAT Report — `ltxlvevhjnnwfpyoegzr`

**Date:** 2026-12-25  
**Status:** Schema reconciliation & singleton initialization complete; unit tests (`219/219`) and production build (`next build --webpack`) passed.

| # | Module | Status | Notes |
|---:|---|---|---|
| 1 | Super Admin Dashboard | PASS | `profiles` projection verified live (`rows=1`, `super_admin`) |
| 2 | Executive Dashboard | PASS | `fee_workflow_state` (19 keys, `revision=1`) & empty `courses` fix applied |
| 3 | CRM and Leads | PASS | `leads` empty (`0`), `audit_logs` projection verified live |
| 4 | Admissions | PASS | `admissions` projection verified live (`rows=0`), `admission_sequences` initialized (`last_sequence=0`) |
| 5 | Accounts and Finance | PASS | `payments`/`receipts`/`student_fee_accounts` empty (`0`), triggers preserved |
| 6 | Payment Approvals | PASS | Roster & workflow projections verified live |
| 7 | Receipts and Invoices | PASS | `receipts` empty (`0`), `REC-2026-` / `INV-2026-` prefixes in `system_settings` |
| 8 | Student Onboarding | PASS | `onboarding_cases` projection verified live (`rows=0`) |
| 9 | SAP Server Management | PASS | `sap_server_allocations` projection verified live (`rows=0`) |
| 10 | Academics and LMS | PASS | `courses.syllabus_url` added and verified (`rows=0`, no demo fallback) |
| 11 | Placement Support | PASS | Empty state (`0` rows) |
| 12 | Academic Support | PASS | Empty state (`0` rows) |
| 13 | Consultant Timesheets | PASS | Empty state (`0` rows) |
| 14 | Staff Leave Management | PASS | Empty state (`0` rows) |
| 15 | Holiday Calendar | PASS | Empty state / settings-backed |
| 16 | Reports | PASS | Backed by reconciled dashboard/workflow loader |
| 17 | User Management | PASS | `profiles` projection verified live (`1` Super Admin) |
| 18 | System Settings | PASS | `system_settings` singleton verified live (`rows=1`) |
| 19 | Notifications | PASS | Empty state (`0` rows) |
| 20 | Audit Logs | PASS | `audit_logs` projection verified live (`rows=0`) |

*Browser-session click-through UAT for authenticated UI pages can be performed immediately after restarting `npm run dev` (so the updated `.env.local` secret key is loaded).*
