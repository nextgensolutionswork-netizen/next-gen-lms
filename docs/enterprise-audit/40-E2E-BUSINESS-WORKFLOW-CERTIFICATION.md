# 40 — End-to-End Business Workflow Certification (Staging)

**Date:** 2026-12-05  
**Target:** Staging (`mzkrvvnmmjcjygwllabn`)  
**Script:** `scratch/e2e_lifecycle_staging.mjs`

---

## 1. Executed End-to-End Lifecycle (`passed: true`)

| Stage | Verification | Result |
| :--- | :--- | :---: |
| 1. Authenticated Sessions | Live `POST /api/auth/login` sessions for `counsellor`, `accountant`, `student` | **Pass** |
| 2. Unauthenticated Signed-URL Guard | `POST /api/storage/signed-url` without session | **Pass (`401`)** |
| 3. Private `student-photos` Bucket | Synthetic PNG upload (`200`), anonymous public fetch rejected (`400`), short-lived signed URL download (`200`) | **Pass** |
| 4. Lead & Follow-up | Created synthetic lead + follow-up in `leads` / `lead_followups` | **Pass** |
| 5. Discount Policy Enforcement | Attempted admission with `discount > course_fee` | **Pass (`400`, trigger blocked)** |
| 6. Admission, Payment & Receipt | Confirmed admission (`₹40,000 - ₹5,000 = ₹35,000`), student ledger (`paid: ₹20,000, out: ₹15,000`), `Approved` payment (`₹20,000`), and `receipts` (`₹20,000`) | **Pass (₹0 discrepancy)** |
| 7. Onboarding -> Personal Training -> Mock Interview -> Placement | Created `onboarding_cases` (`completed`), `personal_training_plans` (`Active`), `module_mock_interviews` (`Cleared`, score `88`), `placement_enrollments` (`Approved`) | **Pass** |
