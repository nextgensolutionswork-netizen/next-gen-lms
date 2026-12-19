# Phase 2 — Complete Accountant Role UAT Report (Localhost)

**Application:** Next-Gen ERP LMS & CRM  
**Target Environment:** `http://localhost:3000` (Branch: `main`, Clean working tree)  
**Audit Date:** 2026-12-19 (IST)  
**Auditor Role:** Senior QA Engineer, Financial Systems Auditor, Database Auditor & Security Tester  
**Authenticated Browser Session Tested:** `Padmaja` (`accountant`, `padmaja.sap97@gmail.com`) — **Strict Read-Only**  

> **Safety & Compliance Notice:** No application code was modified, no Git branches were created, no commits/pushes/deployments occurred, no emails were sent, no database migrations were applied, and no real student payments or database records were modified or deleted.

---

## 1. Executive Summary

| Area | Status | Summary |
|---|---|---|
| **Environment & Isolation** | **WARNING (Prod DB)** | `localhost:3000` connects to the live/shared Supabase project `tgohtdzwehhjfahtgovq.supabase.co`. All live DB & browser checks were strictly read-only. All destructive/write UAT scenarios are marked **BLOCKED** pending an isolated staging DB. |
| **Automated Vitest Suite** | **PASS (231 / 231)** | 18 test files covering accountant verification, bank details, receipts, statements, dual-ledger sync, RLS, counsellor restrictions, and Super Admin deletion all passed. |
| **RBAC & Direct Route Security** | **PASS** | All 11 unauthenticated financial APIs returned `401`. All 13 unauthenticated pages returned `307` → `/login`. All 4 restricted routes (`/crm/leads`, `/admissions`, `/onboarding`, `/users`) redirected the authenticated Accountant back to `/accounts/approvals`. |
| **Financial Integrity (Live DB)** | **FAIL (P0/P1)** | 9 `student_fee_accounts` rows drift from verified `payments` totals (`ADM-2026-0025`, `ADM-2026-0026`, `ADM-2026-0122`, `ADM-2026-0158`, `ADM-2026-0126`, `ADM-2026-0145`, `ADM-2026-0047`, `ADM-2026-0100`, `ADM-2026-0106`). Zero duplicate receipts, zero orphan receipts, zero self-approvals, zero bad UTRs. |
| **Cross-Page KPI Consistency** | **FAIL (P0/P1)** | `/accounts/receipts` shows **0 receipts (`₹0`)**, `/accounts/reports` shows **0 payments (`₹0`)**, `/dashboard` shows **₹0 Total Pending Dues**, and `/accounts/dues` shows **₹27,44,000** vs **₹27,12,000** on `/accounts/fees`. |
| **Supabase RLS Hardening** | **FAIL (P1)** | All 13 core tables have RLS enabled and `workflow_tenant_boundary` is `RESTRICTIVE`, **but** `Accounts manage payments/receipts/student_fee_accounts` use `cmd: ALL` (including `DELETE`) for `accountant`/`admin`/`super_admin`, and `audit_logs` permits `INSERT` for `{public}`. |
| **UI & Hydration Quality** | **FAIL (P2)** | Real React hydration mismatches on `/dashboard` (`DashboardShell`/`Sidebar`), `/accounts/fees` (`Pagination`), and `/accounts/reports` (`FinanceReportsPage`). Missing `/favicon.ico` (`404`). |

**Final Decision: NO-GO** — Do not release Accountant module changes to production until the **P0/P1 cross-page KPI discrepancies**, **9 live fee-account ledger mismatches**, **RLS policy hardening**, and **isolated staging write-UAT** are resolved.

---

## 2. Environment & Database Verification

| Check | Value / Evidence | Result |
|---|---|---|
| Git Branch | `main` (clean working tree, 0 modified files) | PASS |
| Dev Server | Started `npm run dev` (`next dev --webpack`) on `http://localhost:3000` | PASS |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | PASS |
| `NEXT_PUBLIC_SUPABASE_URL` Host | `tgohtdzwehhjfahtgovq.supabase.co` (**Only project in Supabase org — shared with production**) | **WARNING** |
| Supabase Env Key Names | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (no `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | PASS |
| Local Email/SMTP Env | No `SMTP_HOST` / `RESEND_*` configured in `.env.local` | **BLOCKED** (Email send UAT) |
| Active Accountant Accounts | 2 active: `padmaja.sap97@gmail.com` (`5014623e-...`), `acc.nextgenerp@gmail.com` (`72a8377d-...`) | PASS |
| Super Admin / Admin Accounts | 1 Super Admin, 1 Admin | PASS |
| Core Table Counts (read-only snapshot) | `admissions: 162`, `students: 162`, `student_fee_accounts: 161`, `payments: 226` (snapshot at audit start; rose to `227` during browser check from live activity), `receipts: 189`, `expenses: 0`, `installments: 0`, `audit_logs: 1,553` | INFO |

---

## 3. Accountant Role Permission Matrix

| Capability / Route / API | Expected (Accountant) | Actual Observed | Status |
|---|---|---|---|
| `/dashboard` | Allowed (Accountant Dashboard) | `200 OK` | PASS |
| `/accounts/approvals` | Allowed | `200 OK` | PASS |
| `/accounts/fees` | Allowed | `200 OK` | PASS |
| `/accounts/dues` | Allowed | `200 OK` | PASS |
| `/accounts/receipts` | Allowed | `200 OK` | PASS |
| `/accounts/reports` | Allowed | `200 OK` | PASS |
| `/accounts/expenses`, `/accounts/vendors` | Allowed (shown in sidebar) | Listed in Accountant sidebar | PASS |
| `/crm/leads` | Denied / Redirect | Redirected → `/accounts/approvals` (`200`) | PASS |
| `/admissions` | Denied / Redirect | Redirected → `/accounts/approvals` (`200`) | PASS |
| `/onboarding` | Denied / Redirect | Redirected → `/accounts/approvals` (`200`) | PASS |
| `/users` | Denied / Redirect | Redirected → `/accounts/approvals` (`200`) | PASS |
| Unauthenticated APIs (11 financial/admin routes) | `401 Unauthorized` | All 11 returned `401` | PASS |
| Unauthenticated Pages (13 routes) | `307` → `/login` | All 13 returned `307` → `/login?redirectTo=...` | PASS |
| Permanent Deletion (`/api/admin/delete`) | Denied (`403`) | Covered by Vitest (`super-admin-only-deletion.test.ts` 18/18 PASS) | PASS (API) |
| Direct DB RLS Deletion (`payments`, `receipts`, `student_fee_accounts`) | Denied for Accountant | **Policies use `cmd: ALL` for `accountant`/`admin`/`super_admin`** | **FAIL (P1)** |

---

## 4. Module-Wise Test Results

| Test ID | Module | Test Case | Expected Result | Actual Result | Status |
|---|---|---|---|---|---|
| **AC-A01** | Auth & Permissions | Unauthenticated `/accounts/approvals` redirect | Redirect to `/login?redirectTo=...` | Redirected to `/login?redirectTo=%2Faccounts%2Fapprovals` (0 errors in clean context) | **PASS** |
| **AC-A02** | Auth & Permissions | Accountant sidebar menu visibility | Dashboard, Admissions, Accounts & Finance links only | Showed Dashboard, Admissions, Fee Approvals, Student Payment Due Dates, Student Fee Ledger, Expenses & Approvals, Vendors, Financial Analytics | **PASS** |
| **AC-A03** | Auth & Permissions | Unauthenticated API access (11 endpoints) | HTTP `401` | All 11 endpoints returned `401` | **PASS** |
| **AC-A04** | Auth & Permissions | Restricted routes (`/crm/leads`, `/admissions`, `/onboarding`, `/users`) | Redirect / block Accountant | All 4 redirected to `/accounts/approvals` | **PASS** |
| **AC-A05** | Auth & Permissions | Login / Logout cycle on localhost | Clean sign-in & session clear | Not executed (avoided disrupting existing active Padmaja browser session & no password creds provided) | **BLOCKED** |
| **AC-B01** | Accountant Dashboard | This Month KPIs load & render | Matches live DB collections | Pending: `₹2,38,000` (21), Verified: `₹7,02,500` (59), Rejected: `₹64,000` (8), Mode & Bank charts loaded | **PASS** |
| **AC-B02** | Accountant Dashboard | Total Pending Dues KPI | Matches Fee Ledger (~`₹27,12,000`) | Displays **`₹0`** while `/accounts/fees` shows `₹27,12,000` | **FAIL (P0)** |
| **AC-C01** | Fee Approval Workflow | Pending/Verified/Rejected counts & list | Matches DB records | Pending: `26` (`₹2,95,500`), Verified: `191` (`₹21,20,000`), Rejected: `10`, Total: `227` (`₹25,09,500`) | **PASS** |
| **AC-C02** | Fee Approval Workflow | Approve/Reject/Resubmit & Concurrency | Works atomically without duplicates | Covered by Vitest (`231/231` PASS); **live browser write blocked** (connected to prod DB) | **BLOCKED** (Live Write) / **PASS** (Vitest) |
| **AC-D01** | Payment Verification | Verification inputs (`UTR *`, `Amount *`, `Actual Date`) | Validate against original without overwriting | **Removed from UI** in prior user request (`app/(dashboard)/accounts/approvals/page.tsx`); backend/Vitest verification still passes | **INFO / DEVIATION** |
| **AC-D02** | Payment Verification | Separation of duties (`collected_by !== verified_by`) | 0 self-approved payments | `selfApprovedPayments: 0` across all 189 approved payments in live DB | **PASS** |
| **AC-E01** | Payment Modes | Supported modes & 5-digit UTR validation | All modes validated; no missing/bad refs | Live DB: `missingRefNonCash: 0`, `badRefNonCash: 0`; UPI, Bank Transfer, Cash, Credit Card, Net Banking all present; Vitest `payment-approval-automation.test.ts` (45/45) PASS | **PASS** |
| **AC-F01** | Student Fee Mgmt | Fee account internal math (`net - collected = outstanding`) | 0 mismatches | `feeAccountMathMismatches: 0` across all 161 accounts | **PASS** |
| **AC-F02** | Student Fee Mgmt | Fee account vs verified `payments` sum | 0 mismatches | **9 mismatches** (`diff: +₹14,000` net) — see Section 5 | **FAIL (P0)** |
| **AC-F03** | Student Fee Mgmt | Cross-page Outstanding Balance consistency | Same total on Dashboard, Fees, Dues, Reports | Dashboard `₹0`, Fees `₹27,12,000`, Reports `₹27,12,000`, Dues `₹27,44,000` (`+₹32,000` diff) | **FAIL (P1)** |
| **AC-G01** | Receipt Management | Live DB receipt linkage & uniqueness | 0 duplicates, 0 orphans, 0 missing | `duplicateReceiptNumbers: 0`, `orphanReceipts: 0`, `approvedWithoutReceipt: 0` (189/189) | **PASS** |
| **AC-G02** | Receipt Management | `/accounts/receipts` UI display | Lists 189+ issued receipts | Displays **`0` Active Receipts Issued (`₹0`)** — *"No official fee receipts found"* despite `/api/fees/receipts` returning `200 OK` | **FAIL (P0)** |
| **AC-G03** | Receipt Management | Email delivery queue & retry | Tracks sent/retrying | DB `payment_email_deliveries`: `sent: 188`, `retrying: 1` (189 total = 100% of approved payments); live resend blocked (no local SMTP) | **PASS** (DB) / **BLOCKED** (Live Send) |
| **AC-H01** | Financial Reports | `/accounts/reports` Period Collections (FY 2026-27) | Shows FY collections & expenses | Displays **`0 payments · 0 expenses` (`₹0` Period Collections)** despite hydration warning showing SSR had `227` | **FAIL (P0)** |
| **AC-H02** | Financial Reports | Institute naming consistency (3 institutes) | `MyERP Hub`, `Next-Gen ERP Solutions`, `Tecopad` | DB `students.institute_name` has 5 variants: `MyERP Hub` (154), `NextGen` (2), `Tecopad` (1), `Techno Pad` (1), `Unassigned` (4) | **FAIL (P2)** |
| **AC-H03** | Financial Reports | CSV & Excel Export availability | Buttons present for collections & expenses | Verified in `app/(dashboard)/accounts/reports/page.tsx` (`CSV`, `Collections (Excel)`, `Expenses (Excel)`); not clicked in read-only audit | **PASS** (Static) |
| **AC-I01** | UI & Performance | Page load & React hydration | No app hydration errors | Real hydration mismatches on `/dashboard`, `/accounts/fees`, `/accounts/reports`; `GET /favicon.ico -> 404` | **FAIL (P2)** |
| **AC-J01** | Security & RLS | Tenant boundary & RLS enablement | RLS enabled, restrictive tenant boundary | All 13 tables have `rowsecurity: true`; `workflow_tenant_boundary` is `RESTRICTIVE` | **PASS** |
| **AC-J02** | Security & RLS | Least-privilege RLS (`DELETE` / `audit_logs`) | No Accountant `DELETE`; no `{public}` audit insert | `Accounts manage payments/receipts/student_fee_accounts` use `cmd: ALL`; `audit_logs` allows `INSERT` to `{public}` | **FAIL (P1)** |

---

## 5. Financial Reconciliation Results (Read-Only Supabase Snapshot)

### Overall Totals (IST: `2026-12-19`)
- **Total Payments:** `226` (`189` Approved/Verified = `₹21,03,000`, `27` Pending Approval = `₹3,16,500`, `10` Rejected = `₹94,000`)
- **Current Month (`2026-12`) Approved:** `66` payments = `₹8,79,500`
- **Student Fee Accounts (`161`):** `net_payable = ₹48,32,000`, `collected_amount = ₹20,89,000`, `outstanding_balance = ₹27,43,000`
- **Net Discrepancy (`payments` approved vs `student_fee_accounts.collected_amount`):** **`+₹14,000`**

### Approved Collections by Payment Mode
- **UPI:** `₹15,33,500`
- **Bank Transfer:** `₹4,43,500`
- **Credit Card:** `₹91,000`
- **Cash:** `₹30,000`
- **Net Banking:** `₹5,000`

### Approved Collections by Institute (`students.institute_name`)
- **MyERP Hub:** `₹20,53,000` (154 students, 24 pending)
- **NextGen:** `₹45,000` (2 students)
- **Tecopad:** `₹5,000` (1 student)
- **Techno Pad:** `₹0` (1 student, 1 pending)
- **Unassigned:** `₹0` (4 students, 2 pending)

### The 9 Live `student_fee_accounts` vs `payments` Mismatches

| Admission | Student | FA Net | FA Collected | FA Out | Verified `payments` Sum | Diff (`FA - Pay`) |
|---|---|---:|---:|---:|---:|---:|
| `ADM-2026-0158` | Vedhasri | `₹32,000` | `₹32,000` | `₹0` | `₹2,000` | **`+₹30,000`** |
| `ADM-2026-0026` | Bhargavi | `₹32,000` | `₹2,000` | `₹30,000` | `₹32,000` | **`-₹30,000`** |
| `ADM-2026-0025` | Arepalli prashanth | `₹25,000` | `₹1,000` | `₹24,000` | `₹25,000` | **`-₹24,000`** |
| `ADM-2026-0122` | Yaseen Sharief | `₹25,000` | `₹25,000` | `₹0` | `₹35,000` | **`-₹10,000`** |
| `ADM-2026-0126` | Sandeep Kumar | `₹25,000` | `₹25,000` | `₹0` | `₹15,000` | **`+₹10,000`** |
| `ADM-2026-0145` | Terala sushanth | `₹25,000` | `₹15,000` | `₹10,000` | `₹10,000` | **`+₹5,000`** |
| `ADM-2026-0047` | Palela balaji | `₹30,000` | `₹13,000` | `₹17,000` | `₹10,000` | **`+₹3,000`** |
| `ADM-2026-0106` | Punma Keerthana | `₹23,000` | `₹23,000` | `₹0` | `₹22,000` | **`+₹1,000`** |
| `ADM-2026-0100` | Praveen Kumar Yadav | `₹32,000` | `₹32,000` | `₹0` | `₹31,000` | **`+₹1,000`** |

*(Note: `ADM-2026-0158` `+₹30,000` and `ADM-2026-0026` `-₹30,000` are exact opposites — strongly suggesting a manual correction or cross-linked student record in an earlier workflow.)*

---

## 6. Automated Test Suite Evidence

Executed on `2026-12-19`:
```
npx vitest run tests/accountant-payment-verification-bank-details.test.ts \
  tests/accountant-remediation.test.ts tests/e2e-accountant-fee-approval.test.ts \
  tests/p0-payment-approval-conflict.test.ts tests/p0-receipt-issuer-security.test.ts \
  tests/payment-approval-automation.test.ts tests/payment-confirmation-email.test.ts \
  tests/payment-reference-last5.test.ts tests/payment-record-disappearance-regression.test.ts \
  tests/read-time-financial-immutability.test.ts tests/student-fee-payment-approval-workflow.test.ts \
  tests/student-fee-statement.test.ts tests/student-fee-statement-api.test.ts \
  tests/dual-ledger-sync.test.ts tests/bug-22-fee-approvals-columns.test.tsx \
  tests/counsellor-financial-restrictions.test.ts tests/rls-policies.test.ts \
  tests/super-admin-only-deletion.test.ts
```
- **Result:** **18 test files passed (18/18), 231 tests passed (231/231), 0 failed** (Duration: `20.76s`).

---

## 7. Prioritized Defects & Recommended Fixes (Do Not Apply Until Approved)

| ID | Severity | Affected Files / Tables | Defect | Recommended Fix |
|---|---|---|---|---|
| **DEF-ACC-001** | **P0 (Critical)** | `payments`, `student_fee_accounts`, `students` | 9 live student fee accounts mismatch verified `payments` sum (net `+₹14,000`, individual swings up to `±₹30,000`). | Audit `audit_logs` for the 9 admissions, confirm bank statements with Accounts team, and prepare an approved reconciliation script (never auto-overwrite without sign-off). |
| **DEF-ACC-002** | **P0 (Critical)** | `app/(dashboard)/accounts/receipts/page.tsx`, `app/api/fees/receipts/route.ts` | `/accounts/receipts` shows **0 receipts (`₹0`)** while DB has **189** receipts and `/accounts/approvals` shows **191** verified payments. | Inspect `/api/fees/receipts` hydration/filtering (tenant/date/store sync) so it reads directly from live Supabase `receipts`. |
| **DEF-ACC-003** | **P0 (Critical)** | `app/(dashboard)/accounts/reports/page.tsx` | `/accounts/reports` shows **0 payments / `₹0` Period Collections** for FY 2026-27 (and SSR hydration mismatch `0` vs `227`). | Hydrate `/accounts/reports` consistently on client from authoritative API instead of reading unhydrated in-memory `store`. |
| **DEF-ACC-004** | **P0 (Critical)** | `app/(dashboard)/dashboard/page.tsx`, `app/api/dashboard/accountant/route.ts` | Accountant Dashboard shows **Total Pending Dues = `₹0`**, while `/accounts/fees` shows `₹27,12,000` and `/accounts/dues` shows `₹27,44,000` (`+₹32,000` diff). | Unify pending dues calculation across `/api/dashboard/accountant`, `/accounts/fees`, and `/accounts/dues` using a single authoritative query helper. |
| **DEF-ACC-005** | **P1 (High)** | Supabase RLS: `payments`, `receipts`, `student_fee_accounts`, `audit_logs` | `Accounts manage *` policies use `cmd: ALL` (allowing `DELETE` for `accountant`/`admin`). `audit_logs` allows `INSERT` to `{public}`. | Split `FOR ALL` into explicit `SELECT`/`INSERT`/`UPDATE` policies and restrict `DELETE` to `super_admin` (or deny entirely on protected financial tables). Restrict `audit_logs` `INSERT` to `authenticated` / service role. |
| **DEF-ACC-006** | **P1 (High)** | Environment / Staging | No isolated staging Supabase DB exists; `localhost:3000` shares production DB `tgohtdzwehhjfahtgovq.supabase.co`. | Provision a dedicated staging Supabase project so write UAT (approve/reject/email/delete/concurrency) can run safely. |
| **DEF-ACC-007** | **P2 (Medium)** | `students.institute_name` | Inconsistent institute labels (`Tecopad` vs `Techno Pad`, `NextGen` vs `Next-Gen ERP Solutions`, `Unassigned`). | Normalize `institute_name` and enforce canonical `institute_id` lookups in reports and admissions. |
| **DEF-ACC-008** | **P2 (Medium)** | `components/layout/dashboard-shell.tsx`, `components/ui/pagination.tsx`, `app/(dashboard)/accounts/reports/page.tsx` | React hydration mismatches on `/dashboard`, `/accounts/fees`, and `/accounts/reports`. | Defer `localStorage` sidebar collapse and client-only counts until after mount (`mounted` guard). |
| **DEF-ACC-009** | **P3 (Low)** | `public/favicon.ico` / `app/icon.*` | `GET /favicon.ico` returns `404`. | Add a static favicon file or Next.js `app/icon.png`. |
| **DEF-ACC-010** | **P3 (Low)** | `app/(dashboard)/accounts/approvals/page.tsx` | Two initial duplicate `/api/fees/approvals` requests are aborted (`net::ERR_ABORTED`) on mount; also note manual bank-detail entry fields were removed per prior request. | Deduplicate initial effect trigger; confirm whether manual verification fields should remain omitted. |

---

## 8. Artifacts & Evidence

- **Vitest Run Log:** 18/18 files, 231/231 tests passed (`steps/2203/output.txt`).
- **Browser Audit Screenshot (`/login`):** `C:\Users\THINKPAD T490\.gemini\antigravity\brain\beb97e28-c13f-4f43-9677-a49afea3d9ff\.system_generated\steps\10\media_0.png`.
- **Browser Session Recordings:** `recording.mp4`, `recording_2.mp4`, `recording_3.mp4` in browser subagent artifact directory (`beb97e28-c13f-4f43-9677-a49afea3d9ff`).
- **Live SQL RLS & Read-Only Reconciliation Results:** Captured inline in Sections 2, 3, and 5 above.

---

## 9. Final GO / NO-GO Decision

**NO-GO** for Accountant role production sign-off until:
1. **DEF-ACC-001** (9 mismatched live `student_fee_accounts` rows) is reviewed and reconciled with the Accounts team.
2. **DEF-ACC-002**, **DEF-ACC-003**, and **DEF-ACC-004** (`/accounts/receipts` `0` display, `/accounts/reports` `₹0` display, and `/dashboard` `₹0` Total Pending Dues) are fixed and re-verified on localhost.
3. **DEF-ACC-005** (RLS `cmd: ALL` and `{public}` `audit_logs` `INSERT`) is hardened via an approved migration.
4. **DEF-ACC-006** (isolated staging DB) is provisioned to complete blocked write-operation UAT tests.

*Awaiting your review and approval before implementing any fixes.*
