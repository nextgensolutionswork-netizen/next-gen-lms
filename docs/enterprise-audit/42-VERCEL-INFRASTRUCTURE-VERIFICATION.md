# 42 — Vercel Infrastructure & Deployment Verification

**Date:** 2026-12-05  
**Vercel Project:** `next-gen-lms` (`prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn`)  
**Team:** `team_qzWSkA7CUQ6yZ3U7JRiRWk9P`  
**Primary Domain:** `next-gen-lms-omega.vercel.app`

---

## 1. Live Deployment State (`list_deployments` & `get_deployment`)

| Role | Deployment ID | Target | Branch (`githubCommitRef`) | Commit SHA | State | Rollback Candidate |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **Current Production** | `dpl_3DkpQH6HvbzsfQ276AGn8aqUcFYn` | `production` | `fix/enterprise-audit-phase-b` | `e793c744080e90d13bb239169ce1298b4c3992c9` | `READY` | `true` |
| **Latest Preview** | `dpl_GkAZAEZySbQWKbQHwEVPkCAURQdR` | `null` (preview) | `fix/enterprise-audit-phase-b` | `e793c744080e90d13bb239169ce1298b4c3992c9` | `READY` | `false` |
| **Previous Production (`main`)** | `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS` | `production` | `main` | `7a41a2dc...` | `READY` | `true` |

- **Finding:** Production (`next-gen-lms-omega.vercel.app`) is currently serving `fix/enterprise-audit-phase-b` (`e793c744`, redeploy), **not** `main` (`7a41a2d`) and **not** the remediation branch `fix/enterprise-remediation-20261205` (`6893614`).
- **Protection:** `ssoProtection.enabled = true` (`deploymentType: all_except_custom_domains`). Preview URLs require Vercel SSO authentication; `next-gen-lms-omega.vercel.app` is publicly reachable.

---

## 2. Environment Variable Target Audit (`filter_project_envs`)

*(All secret/encrypted values redacted; verified by target & key presence only.)*

| Key | Type | Targets | Assessment |
| :--- | :--- | :--- | :--- |
| `AUTH_COOKIE_SECRET` | `sensitive` | `production, preview` | Present in both |
| `NEXT_PUBLIC_APP_ENV` | `encrypted` | `preview` | Present on `preview` |
| `NEXT_PUBLIC_APP_URL` | `encrypted` | `production` | Missing on `preview` (falls back to `VERCEL_URL` if configured) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `encrypted` | `preview`, `production` (separate) | Isolated per target |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `encrypted` | `preview`, `production` (separate) | Isolated per target |
| `NEXT_PUBLIC_SUPABASE_URL` | `encrypted` | `preview`, `production` (separate) | Separate encrypted entries for `preview` and `production` |
| `PROD_SUPABASE_HOST_BLOCKLIST` | `encrypted` | `preview` | Present on `preview` (fail-closed guard) |
| `RESEND_API_KEY` | `sensitive` | `production` ONLY | **Isolated:** Not present on `preview` (prevents staging from sending real emails) |
| `RESEND_FROM_EMAIL` | `sensitive` | `production` ONLY | **Isolated:** Not present on `preview` |
| `SUPABASE_SERVICE_ROLE_KEY` | `sensitive` | `production` ONLY | **Gap for Staging:** Missing on `preview`! Server-side admin/service-role routes on Preview deployments will fail unless a Staging `SUPABASE_SERVICE_ROLE_KEY` is configured for `preview`. |

---

## 3. Production Runtime Errors (`get_runtime_errors`)

Four runtime error groups were recorded on earlier Production deployments (`dpl_7Wi91kuJCorJtAyjEgkv49qs9JYx`, `dpl_AGDq79nbUVt69UWy4wmta3vUMjCS`):
1. **`42P01`: `relation "public.sap_payment_consumptions" does not exist`** (20 occurrences on `/api/admissions`) — caused by deploying Phase B application code before applying `20261203_sap_transactional_rpcs.sql`.
2. **`23514`: `admissions_training_mode_check` constraint violation** (1 occurrence on `/api/admissions`) — historical constraint check mismatch.
3. **`[AuthApiError]: Invalid API key` (401)** (1 occurrence on `/api/auth/login`) — historical key mismatch.
4. **`/api/realtime/stream` 300s function timeout** (1 occurrence) — long-lived SSE stream hitting Vercel serverless max duration.
