# PRODUCTION DEPLOYMENT PLAN (PHASE 1 REMEDIATION)

**Target:** Vercel (`next-gen-lms-omega.vercel.app`) + Supabase (`tgohtdzwehhjfahtgovq`)  
**Status:** **PENDING USER APPROVAL** (No production changes executed)

---

## Deployment Sequence
1. **Manual Data Review (`DEF-SA-010`):**
   - Confirm the correct institute for `ADM-2026-0189` (`id: ca9763c0-8e91-46fe-8097-388cb2f13d2d`, `lead_id IS NULL`).
2. **Apply Database Migrations (in order):**
   - `supabase/migrations/20261217100000_phase1_security_remediation.sql`
     - Revokes `PUBLIC`, `anon`, `authenticated` `EXECUTE` on `public.query_fee_approval_payments`.
     - Updates `placement_enrollments` RLS policy to `crm_private.get_current_user_role()`.
   - `supabase/migrations/20261217100100_remediate_missing_admission_institutes.sql`
     - Backfills `institute_id` / `institute_name` for the 4 lead-linked admissions (`ADM-2026-0031`, `0033`, `0034`, `0035`).
3. **Supabase Auth Configuration (`DEF-SA-014`):**
   - In Supabase Dashboard → Authentication → Providers / Password Security, enable **Leaked Password Protection** (HaveIBeenPwned check; requires Supabase Pro plan or higher).
4. **Deploy Application Code:**
   - Review `git diff`, commit on `main` (with user approval), and deploy to Vercel.
5. **Post-Deployment Smoke Verification:**
   - Verify `/api/placement/jobs`, `/api/placement/enrollments`, `/api/auth/logout`, `/dashboard`, and `/rest/v1/rpc/query_fee_approval_payments` (must return `401`/`403` for `anon`).
