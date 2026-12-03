# Enterprise Financial Reconciliation Report

**Audit Date:** 2026-12-04 IST  
**Scope:** Production read-only financial aggregates (`tgohtdzwehhjfahtgovq`), finance services (`fee-workflow-service.ts`, `payment-workflow-transaction.ts`, `financial-reconciliation-engine.ts`, `dashboard-metrics.ts`, `dashboard-aggregation-service.ts`, `invoice-service.ts`), payment gateway routes, and email delivery pipelines.

---

## 1. Live Production Baseline Reconciliation (`tgohtdzwehhjfahtgovq`)

| Entity / Source | Count | Monetary Sum (`INR`) | Reconciliation Status |
| :--- | :---: | :---: | :--- |
| **`public.admissions` (`net_payable`)** | `16` | `₹471,000` | Matches `students` & `student_fee_accounts` |
| **`public.students` (`total_fee` / `paid_amount` / `outstanding_amount`)** | `16` | `₹471,000` / `₹0` / `₹471,000` | Matches `admissions` |
| **`public.student_fee_accounts` (`net_payable` / `collected_amount` / `outstanding_balance`)** | `16` | `₹471,000` / `₹0` / `₹471,000` | Exact parity (`0` verified collections) |
| **`public.payments` (`Pending Approval` / `Pending Verification`)** | `16` | `₹233,000` (Pending) | Excluded from `collected_amount` (`₹0`) cleanly |
| **`fee_workflow_state` (`tenant_id='default'`, `revision=26`)** | `16` payments, `16` studentPayments, `0` receipts | Consistent (`16` pending entries) | Matches normalized `public.payments` count |
| **`public.payments` Institute Assignment (`institute_id`)** | `8` `inst-myerp-hub`, **`8` `NULL`** | Split across NULL/Hub | **Defect (`AUD-012`):** Pending `20261203_sap_transactional_rpcs.sql` backfills these 8 NULL rows safely from `students`/`student_fee_accounts` |
| **`public.receipts`, `installments`, `expenses`, `vendors`** | `0` each | `₹0` | No active settled expenses or receipts yet in production |

---

## 2. Verified Financial & Accounting Defects Found in Codebase

### A. Pending/Rejected Exclusion & Dual-Ledger Synchronization
- **Verified working in current code + pending migration:** Pending (`Pending Approval`, `Pending`, `Pending Verification`) and rejected (`Rejected`, `Voided`) payments are excluded from `verifiedCollections` via canonical `normalizeCanonicalPaymentState()` / `isPaymentApproved()` (`lib/utils/payment-status.ts`, `lib/services/data-store.ts`).
- **Pre-migration risk on production (`commit_fee_workflow`):** Live production still runs pre-cutover `commit_fee_workflow` until `20261203_sap_transactional_rpcs.sql` is applied; `payment-workflow-transaction.ts:134-234` only patches existing snapshot rows for `students`/`payments`/`receipts` (unlike `admsRes` which also appends missing rows), meaning external SQL inserts into `payments` would not auto-appear in `snapshot`.

### B. Course Fee vs `SERVER_FEE` / `REJOINING_FEE` Accounting Bugs (`AUD-023`)
1. **Unbalanced Ledger Entries (`lib/services/fee-workflow-service.ts:1827-1839`):** Verifying `SERVER_FEE` or `REJOINING_FEE` appends a `'Payment Verified'` credit to `studentFinancialLedgers` with no corresponding add-on debit entry, skewing per-student running ledger balances.
2. **`getStudentFinancialSummary()` Includes Add-on Fees (`lib/services/fee-workflow-service.ts:1970-1981`):** Filters `p.verification_status === 'Verified'` without excluding `isNonCourseAddonPayment()` or voided receipts.
3. **`voidReceipt()` Re-computation Bug (`lib/services/fee-workflow-service.ts:2354-2360`):** Sums all verified `studentPayments` for `remainingVerified` without filtering `!isNonCourseAddonPayment(sp)`, allowing `SERVER_FEE` / `REJOINING_FEE` payments to inflate course `paid_amount` whenever a course receipt is voided.
4. **Reconciliation Engine Level 6 Distortion (`lib/services/financial-reconciliation-engine.ts:604-625`):** Compares course-only `totalNetPayable` against `verifiedCollections` that include `SERVER_FEE` and `REJOINING_FEE`.
5. **Refund Processing Bugs (`lib/services/fee-workflow-service.ts:1883-1944`):** `processRefund()` omits a `refund.status === 'Requested'` guard, omits tenant checks, and matches `(fa) => fa.student_id === refund.student_id` (wrong account when a student has multiple enrollments).

### C. Settled Expenses Omitted & Unhydrated Finance Routes (`AUD-022`, `AUD-023`, `AUD-024`)
1. **Expense Status `'Settled'` Ignored:** `lib/services/dashboard-aggregation-service.ts:184-186` and `app/(dashboard)/accounts/reports/page.tsx:138-140` filter `.filter((e) => e.status === 'Paid')`, excluding `'Settled'` expenses settled via `settle_expense_atomic`.
2. **Routes Reading Unhydrated `store.*` in Live Supabase:** `app/api/fees/dues/route.ts:48`, `app/api/fees/upcoming-dues/route.ts:41,52`, `app/api/invoices/[id]/route.ts:24`, `app/api/invoices/[id]/pdf/route.ts:25`, and `app/(dashboard)/accounts/reports/page.tsx` read `store.*` without `paymentTransaction()`. Plus `invoice-service.ts:344` allows substring `student_name` matches.
3. **Client-Side / Non-Persisted Mutations:** `adjustDiscontinuedStudentFee` (`app/(dashboard)/accounts/fees/page.tsx:135`, `finance-service.ts:1567-1676`) mutates local `store.*` / `localStorage` only; `Vendors` & `Expenses` helpers invoke `createAdminClient()` / `getDb()` directly from browser code.
4. **Receipt PDF `tenant_id` Loss:** `app/api/receipts/[id]/pdf/route.ts:53-82` drops `tenant_id` when hydrating fallback DB rows, defaulting to `'default'`.

### D. Payment Gateway & Email Delivery Failures (`AUD-007`, `AUD-014`, `AUD-025`)
1. **Online Payments (`create-order` / `verify` / `webhooks/razorpay`):** No handler auth or student/dues check on `create-order`; `verify` skips `paymentTransaction` and trusts request `amount`; Razorpay webhook bypasses missing signature checks if `RAZORPAY_KEY_ID` is unset and hardcodes fallback secrets.
2. **Portal Offline Payment IDOR (`app/portal/page.tsx:565-570`):** Falls back to `(store.studentFees || [])[0]` if matching student fee is missing.
3. **Production Resend Failure & Stuck Retry Queue:** `payment_email_deliveries` in production shows `attempt_count = 1`, `status = 'retrying'`, `next_retry_at = '2026-11-30'` with error `"You can only send testing emails to your own email address (nextgensolutions.work@gmail.com). To send emails to other recipients, please verify a domain at resend.com/domains..."`; `payment-email-service.ts` also queries `.maybeSingle()` on `student_fee_accounts`, reads non-existent `total_paid`/`balance_due`, and logs `'sent'` on simulated sends (`AUD-025`).
