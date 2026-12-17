# SECURITY RETEST REPORT (PHASE 1 REMEDIATION)

**Date:** 2026-12-17  
**Environment:** Local Production Build (`next start`) + PGlite PostgreSQL + Read-Only Production Supabase  

| Control / Defect | Test Method | Result | Notes |
| :--- | :--- | :---: | :--- |
| **DEF-SA-002** (`POST /api/auth/logout`) | Vitest + Playwright `next start` | **PASS** | Clears `next_gen_auth_user`, `next_gen_auth_user_sig`, and all `sb-*` cookies; `/dashboard` redirects to `/login?redirectTo=%2Fdashboard`. |
| **DEF-SA-003** (`query_fee_approval_payments` RPC) | PGlite Migration Test (`tests/phase1-security-migration.cjs`) | **PASS (Local)** | `anon=false`, `authenticated=false`, `service_role=true`. Pending production deployment. |
| **DEF-SA-001** (Placement RLS & Authenticated Client) | Playwright `next start` + PGlite | **PASS (Local)** | APIs pass authenticated server client; `placement_enrollments` RLS migration verified in PGlite (`super_admin=1`, `counsellor=0`). Pending prod deploy. |
| **DEF-SA-006** (`/api/crm/history` auth & validation) | Vitest + Playwright `next start` | **PASS** | Missing `leadId` returns `400` instead of `403`; `authorizedLead` still enforces tenant/counsellor scope. |
| **DEF-SA-007** (`/api/audit-logs` upstream HTML leak) | Playwright `next start` | **PASS** | Probe returns `200` (or `400` sanitized JSON when upstream WAF HTML occurs); zero HTML leakage. |
| **DEF-SA-011** (`/portal` non-student redirect) | Vitest (`proxy.ts`) + Playwright `next start` | **PASS** | Super Admin navigating to `/portal` is redirected (`307`) to `/dashboard`. |
| **DEF-SA-013** (`DELETE /api/admin/delete` empty body) | Vitest + Playwright `next start` | **PASS** | Unauth returns `401`; empty/invalid JSON body returns `400`. |
| **DEF-SA-014** (Leaked Password Protection) | Config Review | **PENDING EXTERNAL** | Requires enabling HaveIBeenPwned protection in Supabase Auth dashboard (Pro plan / Auth settings). |
