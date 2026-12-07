# 14 — Branch Reconciliation Report (`main` vs `e793c74` / `fix/enterprise-audit-phase-b`)

**Date:** 2026-12-05  
**Remediation Branch:** `fix/enterprise-remediation-20261205` (isolated worktree `E:/my erp hub/next-gen-lms-remediation`)  
**Backup Branch:** `backup/pre-remediation-main-20261205` (`7a41a2d`)

---

## 1. Branch Comparison Summary

- **`main` (`7a41a2d`) unique commits (2):**
  - `3c4b829` — Added student mock interviews tracking functionality.
  - `7a41a2d` — mock interview changes.
- **`e793c74` unique commits (15, 223 files changed, +24,333 / -4,939):**
  - `8464f79` — Phase A enterprise audit remediation and hardening.
  - `b2bd3bf` — Atomic admissions and complimentary SAP persistence (`AUD-010`).
  - `914f884` — Non-course add-on isolation, settled expense reporting, server APIs (`AUD-023`, `AUD-024`).
  - `3ef2c46` — Placement DB grants, persistence, and API workflows (`AUD-011`).
  - `c6aea61` — Bulk import persistence, intl phones, Student 360 PATCH (`AUD-029`).
  - `e8dc807` — Quiz & certificate persistence, RLS, student profile fallbacks (`AUD-030`).
  - `db52838` — 1-on-1 Personal Training LMS module (`AUD-033`).
  - `b95bcb3` — Stage B7 findings (`AUD-017/018/028/030/031/032/034/035`).
  - `f08cac0`, `eebb9db`, `d5b74ce`, `2c8c243`, `872401d`, `e793c74` — `validateCsrfOrigin` in `payment-session.ts`, Web Crypto certificates, `tsc`/`eslint` stabilization.
- **`fix/enterprise-audit-phase-b` (`1720083`):** Merged `main` into `e793c74` (plus stashed WIP).

---

## 2. Merge & Conflict Resolution into `fix/enterprise-remediation-20261205`

Merged `e793c74` onto `f798b19` (`main` + P0 fixes) in commit `b58b6b9`. Only 4 files had conflicts, each resolved individually:

| File | Resolution |
|---|---|
| `.env.example` | Kept placeholder values (`https://your-project-ref.supabase.co`) without production credentials. |
| `app/api/storage/signed-url/route.ts` | Kept `f798b19` hardened implementation (`authenticateApiRequest`, path normalization, 900s max TTL, bucket/role/tenant/student ownership checks). |
| `components/layout/sidebar.tsx` | Preserved **both** `Module Mock Interviews` (`/academics/mock-interviews` from `main`) and `1-on-1 Personal Training` (`/academics/personal-training` from `e793c74`). |
| `lib/services/data-store.ts` | Preserved **both** `moduleMockInterviews` (`main`) and `personalTrainingPlans` / `personalTrainingTopics` / `personalTrainingDailyUpdates` (`e793c74`) snapshot hydration. |

---

## 3. Audit Findings Already Resolved by `e793c74` Integration

- **`AUD-REQ-01` (Personal Training module):** `app/(dashboard)/academics/personal-training/page.tsx` and `app/api/personal-training/route.ts` are now present on the remediation branch via `db52838`.
- **`AUD-SEC-06` (`payment-session.ts` proxy origin):** `2c8c243` updated `lib/auth/payment-session.ts` to use `validateCsrfOrigin(request)`.
- **Missing API routes (`expenses`, `fees/discontinue`, `placement/profiles`, `placement/settings`, `quizzes`, `certificates`, `vendors/[id]`):** Now present via `e793c74`.
