# 22 — Deployment and Rollback Plan

**Current Production Recommendation:** **NO-GO (HOLD DEPLOYMENT)**  
**Remediation Branch:** `fix/enterprise-remediation-20261205`  
**Backup Branch:** `backup/pre-remediation-main-20261205` (`7a41a2d`)

---

## 1. Pre-Deployment Gates (Must All Pass Before Approval)

1. Verify Vercel Preview environment variables point to Staging (`mzkrvvnmmjcjygwllabn`), never Production (`tgohtdzwehhjfahtgovq`).
2. Install & authenticate `supabase`, `vercel`, and `gh` CLIs (or connect MCPs) and run read-only live schema/RLS/advisor checks on both `mzkrvvnmmjcjygwllabn` and `tgohtdzwehhjfahtgovq`.
3. Apply and verify pending SQL migrations on **Staging** first:
   - `supabase/migrations/20261205_auth_rate_limits.sql`
   - `supabase/migrations/20261205_institutes_master.sql`
   - `supabase/migrations/20261203162500_revoke_direct_sap_password_select.sql`
   - `supabase/migrations/20261203_sap_transactional_rpcs.sql`
4. Run authenticated Playwright E2E suite against Staging for all 11 roles and reconcile live Staging DB financial totals.
5. Resolve any remaining Vitest failures, pass `npm run typecheck`, `npm run lint`, and `npm run build` cleanly.

---

## 2. Controlled Rollout Sequence (Only After Separate Approval)

1. Create a Supabase database backup / point-in-time recovery checkpoint on `tgohtdzwehhjfahtgovq`.
2. Apply approved SQL migrations to Production in maintenance window and verify via `supabase db diff` / read-only SQL checks.
3. Open PR from `fix/enterprise-remediation-20261205` -> `main`, review diff, and merge.
4. Monitor Vercel deployment build logs and runtime logs for 30 minutes post-deploy; verify security headers on `https://next-gen-lms-omega.vercel.app/login` and 401 on `/api/storage/signed-url`.

---

## 3. Rollback Procedure

- **Application Rollback (Instant):** In Vercel Dashboard (`prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn`), promote the previous known-good production deployment, or revert `main` to `backup/pre-remediation-main-20261205` (`7a41a2d`).
- **Database Rollback:** New tables (`public.auth_rate_limits`, `public.institutes`) are strictly additive and non-destructive; existing tables and historical financial records are untouched. If needed, restore from pre-deployment PITR snapshot.
