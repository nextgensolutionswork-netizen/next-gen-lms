# 05 — Financial Integrity & Reconciliation Audit (Phase 3D, 3E & 6)

**Branch Audited:** `main` (`7a41a2d`)  
**Primary Sources:** `app/api/fees/payments/route.ts`, `app/api/fees/reconcile/route.ts`, `lib/services/fee-workflow-service.ts`, `lib/services/financial-reconciliation-engine.ts`, `lib/services/payment-entry-rules.ts`, `lib/utils/bank-autofill.ts`, `lib/services/payment-email-service.ts`, `lib/utils/payment-categories.ts`

---

## 1. Financial Controls Verified in Code & Automated Tests

- **Authorization & Separation of Duties (`app/api/fees/payments/route.ts:167-192`):**
  - Only `accountant`, `admin`, `super_admin` can `approve`, `reject`, or `void_receipt`.
  - Payment recorder/collector (`recorded_by` / `collected_by`) is strictly blocked from approving or rejecting their own payment entry.
  - Double-approval / approving non-pending payments is blocked via `isPaymentPending(...)` check and optimistic `revision` CAS in `fee_workflow_state`.
- **Idempotency (`idempotencyService.acquireAsync`):**
  - Enforced on `record`, `approve`, and `reject` (when `idempotency_key` is supplied).
- **UTR / Reference Validation (`lib/services/payment-entry-rules.ts:1-9`, `app/api/admissions/route.ts:177`):**
  - `PAYMENT_REFERENCE_REGEX = /^[0-9]{5}$/` enforces **exact 5 numerical digits** for non-Cash modes, preserves leading zeros as string, and rejects alphabets/spaces/special characters.
- **SAP Server Pricing & Validity (`lib/utils/payment-categories.ts:13-75`):**
  - `SAP_ECC`: 3-month unit @ ₹1,000 (`[3, 6, 9, 12]` months).
  - `SAP_S4HANA`: 1-month unit @ ₹1,000 (`[1, 2, 3, 6, 9, 12]` months).
  - `addCalendarMonthsYmd` uses UTC calendar-month arithmetic with month-end clamping; IST dates computed with `timeZone: 'Asia/Kolkata'`.
- **7-Level Reconciliation Engine (`lib/services/financial-reconciliation-engine.ts`):**
  - Read-only reconciliation covering net payable (`proposed_fee - discount`), verified/pending/rejected payment sums, installment totals, receipt integrity, and bank account mapping.
- **Email Delivery Isolation (`app/api/fees/payments/route.ts:278-300`):**
  - `dispatchPaymentConfirmationEmail` is wrapped in `try/catch` after transaction commit so payment approval succeeds even if Resend email delivery fails.

---

## 2. Confirmed Financial & Bank Account Defects / Risks

1. **AUD-FIN-01 (P1 — High): Non-Atomic SAP Allocation Persistence After Payment Approval**
   - **File:** `app/api/fees/payments/route.ts:231-277`
   - **Finding:** When approving a `SERVER_FEE` payment, `paymentTransaction` commits first, and then `sap_server_allocations` is upserted in a separate `try/catch` that only logs `console.warn` on failure. A transient DB error leaves the payment approved in `fee_workflow_state` while the Supabase `sap_server_allocations` table is out of sync.
2. **AUD-FIN-02 (P1 — High): Bank Account Presets Lack Tenant/Institute Filtering on Read & Supabase Persistence**
   - **File:** `app/api/settings/bank-accounts/route.ts:37-40`, `lib/utils/bank-autofill.ts:39-84`
   - **Finding:** `getAuthorizedBankAccounts` filters out obsolete, archived, and pending/rejected accounts and masks `account_number` for non-privileged roles, **but does not filter by `tenant_id` or `institute_id`** on `GET /api/settings/bank-accounts` (tenant check only occurs on `POST /api/fees/payments` `record`). Also `counsellor_lead` is excluded from `GET /api/settings/bank-accounts`.
3. **AUD-FIN-03 (P2 — Medium): `POST /api/payments/create-order` Lacks Handler-Level Auth**
   - **File:** `app/api/payments/create-order/route.ts`
   - **Finding:** Relies solely on `middleware.ts` for authentication; has CSRF & IP rate-limit checks but no `authenticatePaymentRequest` / `authenticateApiRequest` inside the route handler.
4. **AUD-FIN-04 (P2 — Medium): Live Production / Staging Database Reconciliation Blocked**
   - Live production/staging DB financial totals could not be queried directly due to missing `supabase` CLI and `SUPABASE_SERVICE_ROLE_KEY`. Automated Vitest financial suites (`financial-reconciliation.test.ts`: 47 tests, `financial-authoritative-persistence.test.ts`: 35 tests, `financial-transaction-consistency-task-03.test.ts`: 101 tests, `server-and-rejoining-fee-payments.test.ts`: 5 tests) all passed against the in-memory/PGlite store.
