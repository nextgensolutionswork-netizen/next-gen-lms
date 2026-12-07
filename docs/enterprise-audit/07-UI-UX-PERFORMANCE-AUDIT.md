# 07 — UI/UX, Performance & Notification Audit (Phase 6 & Phase 7)

**Branch Audited:** `main` (`7a41a2d`)

---

## 1. Email & Notification Audit (Phase 6 — Static & Mocked Test Verification)

- **Resend Integration (`lib/services/payment-email-service.ts`, `app/api/fees/payments/email/route.ts`):**
  - Automatic confirmation email on `approve` is wrapped in `try/catch` (`app/api/fees/payments/route.ts:278-300`), ensuring payment verification succeeds even when email fails.
  - Retry queue (`processPaymentEmailRetryQueue`, `MAX_EMAIL_ATTEMPTS = 5`, backoff `[1, 5, 15, 60, 180]` min) and manual resend (`POST /api/fees/payments/email`) are implemented and restricted to `['accountant', 'admin', 'super_admin']`.
  - **Vitest Evidence:** `tests/payment-confirmation-email.test.ts` and `tests/server-and-rejoining-fee-payments.test.ts` passed using `[Resend Email Mock]`.
  - **Blocker:** Live Resend sender domain verification (`notifications@lms.next-generpsolutions.com`) and real PDF attachment delivery were **BLOCKED** (no `RESEND_API_KEY` in `.env.local` and production email sending prohibited by safety rules).
  - **Minor Discrepancy:** `resolveStudentInstituteBrand` (`payment-email-service.ts:143`) maps `tecopad` -> `'Tecopad'` (matching `lib/constants/institutes.ts`, whereas prompt specifies `Technopad`).

---

## 2. UI/UX & ESLint Findings (Phase 7)

- **ESLint (`npm run lint`):** **0 errors, 6 warnings**:
  1. `app/(dashboard)/academics/mock-interviews/page.tsx:48,49` — `react-hooks/exhaustive-deps` (`allLessons`, `allLessonProgress` unstable dependencies in `useCallback`).
  2. `app/(dashboard)/academics/mock-interviews/page.tsx:105,122,128` — `react-hooks/set-state-in-effect` (synchronous `setState` inside `useEffect`, causing cascading re-renders).
  3. `components/students/student-mock-interviews-card.tsx:90` — `react-hooks/set-state-in-effect` (`loadData()` called synchronously in `useEffect`).
- **Dead / Uncleaned Files in Repo:**
  - `lib/services/fee-workflow-service.ts.bak`
  - `lib/services/fee-workflow-service.ts.pre-correction.bak`
  - `lib/services/payment-workflow-transaction.ts.bak`
- **Next.js 16 Deprecation Warning:**
  - `next build` emits: `⚠ The "middleware" file convention is deprecated. Please use "proxy" instead.`
- **Browser Desktop/Tablet/Mobile E2E & Console Audit:**
  - **BLOCKED** on live staging/production authenticated pages due to missing staging test credentials / service key in `.env.local` and safety rules prohibiting production mutations.
