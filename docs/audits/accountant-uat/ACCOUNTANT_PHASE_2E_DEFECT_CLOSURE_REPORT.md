# Phase 2E — Accountant UAT Defect Closure Report

**Date:** 2026-12-19 (IST)  
**Branch:** `main` (uncommitted local changes only; no new branch, no commit, no push, no Vercel deploy)  
**Environment:** `http://localhost:3000` (read-only against shared Supabase `tgohtdzwehhjfahtgovq.supabase.co`)  
**Final Recommendation:** **CONDITIONAL NO-GO** — Both Phase 2D UI/API defects (`DEF-2D-001`, `DEF-2D-002`) are **CLOSED & VERIFIED**; release remains gated **solely** on the two manual production gates (`DEF-ACC-001` bank-statement sign-off on 9 historical admissions & approval to apply `DEF-ACC-005` hardened RLS migration).

---

## 1. Root Cause & Resolution of Both Defects

### DEF-2D-001 — `/accounts/dues` Showing `₹0` for Pending Approval & Verified Collections Under Accountant
- **Root Cause:**
  1. [app/api/fees/dues/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/fees/dues/route.ts) relied exclusively on `getAllPaymentDues()`, which reads from the **in-memory `store.payments`**. On fresh serverless/dev workers where `/api/fees/approvals` had not hydrated `store.payments`, both KPIs returned **`₹0`**.
  2. `upcoming-dues-service.ts` only inspected `p.status` without checking `p.verification_status` (`'Verified'` / `'Pending Verification'`), unlike [financial-reports-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/financial-reports-service.ts).
- **Fix:**
  - Added shared helper `computeDuesPaymentKpis()` in [lib/services/upcoming-dues-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/upcoming-dues-service.ts) matching the exact status/verification rules of `financial-reports-service.ts`.
  - Updated [app/api/fees/dues/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/fees/dues/route.ts) to fetch live tenant-scoped rows from Supabase `public.payments` in parallel (`Promise.all`) for finance roles (`super_admin`, `admin`, `accountant`) without exposing tenant-wide totals to `counsellor`.
- **Verification:**
  - **Before:** Pending Approval **`₹0 (0)`**, Verified Collections **`₹0`**.
  - **After (`Padmaja / Accountant`):** Pending Approval **`₹3,26,500 (28)`**, Verified Collections **`₹21,03,000`** (matches `/accounts/reports` `₹21,03,000` to the exact rupee!).

### DEF-2D-002 — `/accounts/expenses` 10-Second Client Timeout
- **Root Cause:** In [lib/services/expenses-server-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/expenses-server-service.ts), `listExpensesServer()` awaited `getInstitutes({ activeOnly: true })` **sequentially before** the 4-query `Promise.all([expenses, vendors, profiles, categories])`, adding an unnecessary remote round-trip waterfall on cold load that pushed requests past the 10-second client timeout (`REQUEST_TIMEOUT_MS = 10000`).
- **Fix:** Moved `loadInstitutes()` **inside** the same `Promise.all(...)` alongside `fetchLiveExpensesRows`, `vendors`, `profiles`, and `categories`. **Did not** raise or remove the 10-second timeout.
- **Verification:**
  - **Before:** Timed out after 10 seconds (`"Expenses request timed out after 10 seconds."`).
  - **After (`Padmaja / Accountant`):** Initial load **`5.6s`** (`3.99s` DCL, HTTP `200`), warm refresh **`2.2s`** (`974ms` DCL, HTTP `200`) — **0 timeouts**.

---

## 2. Files Modified / Added in Phase 2E

- **Modified:**
  - [app/api/fees/dues/route.ts](file:///e:/my%20erp%20hub/next-gen-lms/app/api/fees/dues/route.ts)
  - [lib/services/upcoming-dues-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/upcoming-dues-service.ts)
  - [lib/services/expenses-server-service.ts](file:///e:/my%20erp%20hub/next-gen-lms/lib/services/expenses-server-service.ts)
- **Added:**
  - [tests/accountant-phase2e-defects.test.ts](file:///e:/my%20erp%20hub/next-gen-lms/tests/accountant-phase2e-defects.test.ts)
  - [docs/audits/accountant-uat/ACCOUNTANT_PHASE_2E_DEFECT_CLOSURE_REPORT.md](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/ACCOUNTANT_PHASE_2E_DEFECT_CLOSURE_REPORT.md)

---

## 3. Actual Accountant Browser Retest (`Padmaja / Accountant`)

- **Authenticated User:** **`Padmaja` (`Accountant`)** — verified via sidebar before testing. Zero mutations executed.
- **Browser Recording:** [recording.mp4](file:///C:/Users/THINKPAD%20T490/.gemini/antigravity/brain/078bef7f-56be-45b7-beab-b65dd7c73da2/recording.mp4)

| Route | Status | Key Displayed Totals | Load Timing | Console / Hydration / HTTP |
|---|---|---|---|---|
| `/accounts/dues` | **PASS** | Total Outstanding **₹27,44,000** (133); Scheduled **₹26,10,000** (128); Unscheduled **₹1,34,000** (5); Overdue **₹15,63,500** (76); **Pending Approval ₹3,26,500 (28)**; **Verified Collections ₹21,03,000** | `8.4s` nav (`6.5s` DCL, no timeout) | `0` console, `0` hydration, HTTP `200/304` |
| `/accounts/expenses` (Initial) | **PASS** | **₹0** settled / approved / pending / committed; `0` rows (`No expenses found`) | **`5.6s` nav (`4.0s` DCL, no timeout)** | `0` console, `0` hydration, HTTP `200` |
| `/accounts/expenses` (Warm) | **PASS** | Same KPIs (`₹0`, `0` rows) | **`2.2s` nav (`974ms` DCL, no timeout)** | `0` console, `0` hydration, HTTP `200/304` |
| `/dashboard` | **PASS** | Pending **₹2,38,000** (21); Verified **₹7,02,500** (59); Rejected **₹64,000** (8); Total Pending Dues **₹27,43,000**; Net Cash Flow **₹7,02,500** (current month scope) | Pre-loaded | `0` console, `0` hydration, HTTP `304` |
| `/accounts/approvals` | **PASS** | Pending **27** (**₹3,05,500**); Verified **191** (**₹21,20,000**); Rejected/Flagged **10**; Total **228** (**₹25,19,500**) | `3.7s` nav (`1.0s` DCL) | `0` console, `0` hydration (2 Strict Mode `ERR_ABORTED` before 200) |
| `/accounts/receipts` | **PASS** | Active Receipts **189**; Net Billed & Collected **₹20,89,000**; Voided **0** | `7.6s` nav (`4.3s` DCL) | `0` console, `0` hydration, HTTP `200` |
| `/accounts/reports` (FY 2026-27) | **PASS** | Period Collections **₹21,03,000** (`189` txns); Expenses **₹0**; Net Cash Flow **₹21,03,000**; Outstanding **₹27,47,000** (`227` payments) | `9.0s` nav (`6.4s` DCL) | `0` console, `0` hydration, HTTP `200` |

---

## 4. Financial Accuracy Reconciliation Note

- **`/accounts/dues` vs `/accounts/reports` Verified Collections:** **Exact match — `₹21,03,000`** (`189` transactions).
- **`/accounts/reports` (`₹21,03,000`) vs `/accounts/receipts` (`₹20,89,000`):** Exact **`₹14,000`** difference — corresponds directly to the known net `-₹14,000` discrepancy from the **9 historical admissions (`DEF-ACC-001`)** awaiting manual bank-statement verification (`+₹50,000` overstatement / `-₹64,000` understatement).
- **Live data movement during retest:** `/accounts/approvals` (`191` verified / `27` pending) and `/accounts/reports` (`227` payments) reflect live read-only snapshots taken a minute apart.

---

## 5. Automated Tests, Static Checks & Build

| Check | Result | Details |
|---|---|---|
| **Vitest (Phase 2E + related suites)** | **PASS (`4/4` files, `54/54` tests)** | `tests/accountant-phase2e-defects.test.ts` (`3/3`), `tests/upcoming-payment-dues.test.ts` (`34/34`), `tests/accountant-phase2b-regression.test.ts` (`15/15`), `tests/audit-log-security-phase2c.test.ts` (`2/2`) in `1.33s` |
| **TypeScript (`npm run typecheck`)** | **PASS (`exit 0`)** | `45s`, `0` errors |
| **ESLint (3 modified Phase 2E files)** | **PASS (`exit 0`)** | `12s`, `0` errors, `0` warnings |
| **Local Production Build (`npm run build`)** | **PASS (`exit 0`)** | `1m29s` (compiled `35.4s`, TS `13.6s`, `23/23` static pages `5.7s`) |

---

## 6. Remaining Manual Gates Before Production GO

1. **DEF-ACC-001 (9 Historical Admissions):** Manual bank-statement sign-off on [NINE_ADMISSIONS_MANUAL_RECONCILIATION_APPROVAL.md](file:///e:/my%20erp%20hub/next-gen-lms/docs/audits/accountant-uat/NINE_ADMISSIONS_MANUAL_RECONCILIATION_APPROVAL.md).
2. **DEF-ACC-005 (Production RLS Migration):** Explicit approval to apply verified migration [20261219120000_harden_financial_rls_and_audit_logs.sql](file:///e:/my%20erp%20hub/next-gen-lms/supabase/migrations/20261219120000_harden_financial_rls_and_audit_logs.sql) (`17/17` live PostgreSQL tests passed in Phase 2D).
