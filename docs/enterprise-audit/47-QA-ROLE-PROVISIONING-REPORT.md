# 47 — Staging QA Role Provisioning Report

**Date:** 2026-12-05  
**Target:** Staging (`mzkrvvnmmjcjygwllabn`) ONLY  
**Production (`tgohtdzwehhjfahtgovq`):** Untouched

---

## 1. Role Constraint & Codebase Verification

- Verified `public.profiles_role_check` on `mzkrvvnmmjcjygwllabn` permits all 11 roles:
  `super_admin`, `admin`, `accountant`, `counsellor`, `counsellor_lead`, `trainer`, `placement_coordinator`, `support`, `onboarding_team`, `consultant`, `student`.
- Verified `lib/admission-access.ts` explicitly references `counsellor_lead`, `onboarding_team`, and `consultant`.

---

## 2. Provisioned Staging QA Accounts (Approval 4)

All 3 missing QA accounts were created via Supabase Auth Admin API on `mzkrvvnmmjcjygwllabn` with `email_confirm = true` (no real email invitations sent), assigned `tenant_id = 'default'`, `institute_id = 'inst-myerp-hub'`, `is_active = true`, and verified via password-grant login (`/auth/v1/token?grant_type=password`). Credentials are stored strictly outside the repository in the conversation scratch directory and are never included in reports or Git.

| Role | Staging Email | Auth User ID | Profile Active | Login Verified |
| :--- | :--- | :--- | :---: | :---: |
| `counsellor_lead` | `qa.counsellor_lead@staging.next-gen.local` | `3282ce7c-6bd9-4d8d-9378-5b262d02c56b` | `true` | Yes |
| `onboarding_team` | `qa.onboarding_team@staging.next-gen.local` | `ff4b8837-80d0-480d-a1ce-592a949fde04` | `true` | Yes |
| `consultant` | `qa.consultant@staging.next-gen.local` | `8a8d268f-f09c-43a2-9eb8-64511b534b5f` | `true` | Yes |

---

## 3. Complete 11-Role Staging Inventory

Verified via `SELECT role, COUNT(*) FROM public.profiles WHERE is_active = true GROUP BY role`:
- `accountant` (1), `admin` (1), `consultant` (1), `counsellor` (1), `counsellor_lead` (1), `onboarding_team` (1), `placement_coordinator` (1), `student` (2), `super_admin` (1), `support` (1), `trainer` (2).
- **Total active roles on Staging:** **11 / 11**.
