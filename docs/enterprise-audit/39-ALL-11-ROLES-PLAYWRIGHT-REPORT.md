# 39 — All 11 Roles Authenticated Playwright Report

**Date:** 2026-12-05  
**Target:** Staging Next.js Server (`http://localhost:3100` -> `mzkrvvnmmjcjygwllabn`)  
**Browser:** Headless Chrome (`Playwright 1.64.1`)

---

## 1. 11-Role Authenticated Matrix

| # | Role | Staging QA Email | Login | Landing Route | Authorized Routes | Restricted Routes Denied | Logout |
| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :---: |
| 1 | `super_admin` | `qa.super_admin@staging.next-gen.local` | Pass | `/dashboard` | Pass (7/7) | N/A | Pass |
| 2 | `admin` | `qa.admin@staging.next-gen.local` | Pass | `/dashboard` | Pass (5/5) | Note: `admin` has `audit:read` on `/audit-logs` | Pass |
| 3 | `counsellor_lead` | `qa.counsellor_lead@staging.next-gen.local` | Pass | `/crm/leads` | Pass (3/3) | Pass (`/settings`, `/audit-logs` redirected; `POST /api/fees/payments` -> `403`) | Pass |
| 4 | `counsellor` | `qa.counsellor@staging.next-gen.local` | Pass | `/crm/leads` | Pass (3/3) | Pass (`/accounts/expenses`, `/settings`, `/audit-logs`) | Pass |
| 5 | `accountant` | `qa.accountant@staging.next-gen.local` | Pass | `/accounts/fees` | Pass (4/4) | Pass (`/crm/leads`, `/settings`, `/audit-logs`; `GET /api/admissions` -> `403`) | Pass |
| 6 | `onboarding_team` | `qa.onboarding_team@staging.next-gen.local` | Pass | `/onboarding` | Pass (1/1) | Pass (`403` on payment approval) | Pass |
| 7 | `support` | `qa.support@staging.next-gen.local` | Pass | `/support` | Pass (1/1) | Pass (`403` on payment approval) | Pass |
| 8 | `trainer` | `qa.trainer@staging.next-gen.local` | Pass | `/academics/courses` | Pass (3/3) | Pass (`403` on payment approval) | Pass |
| 9 | `consultant` | `qa.consultant@staging.next-gen.local` | Pass | `/academics/mock-interviews` | Pass (2/2) | Pass (`403` on payment approval) | Pass |
| 10 | `placement_coordinator` | `qa.placement_coordinator@staging.next-gen.local` | Pass | `/placement` | Pass (2/2) | Pass (`403` on payment approval) | Pass |
| 11 | `student` | `qa.student@staging.next-gen.local` | Pass | `/portal` | Pass (1/1) | Pass (`/crm/leads`, `/accounts/fees`, `/settings`, `/audit-logs` -> `/portal`; `GET /api/admissions` -> `403`; `POST /api/storage/signed-url` -> `403`) | Pass |
