# Production Containment & Release Hold Plan (Phase A)

**Date:** 2026-12-04  
**Scope:** Production Supabase (`tgohtdzwehhjfahtgovq`), Vercel production deployment (`nextgen-lms`), and Pending SAP Transactional Cutover  
**Status:** **HOLD ACTIVE — PRODUCTION CUTOVER AND GENERAL AVAILABILITY REMAIN PAUSED UNTIL SIGN-OFF**

---

## 1. Current Production Release Hold Status

- **Code Branch:** Phase A fixes are staged exclusively on `fix/enterprise-audit-phase-a` (baseline preserved on `backup/enterprise-audit-phase-a-baseline-20261204` at commit `95f9f608f7108d768b6ce15320a3035c6d97448e`; `main` remains untouched at `cb510af20a2ccf5843961c5ec46450019e51fe53`).
- **Production Database (`tgohtdzwehhjfahtgovq`):** Zero writes performed during audit or Phase A implementation. Preserved baseline:
  - 9 active `profiles` (1 `super_admin`, 1 `admin`, 5 `counsellor`/`counsellor_lead`, 1 `onboarding_team`, 1 `accountant`) — zero role escalations, zero metadata mismatches (`app_meta_role: null` on all 9; `institute_id: 'inst-myerp-hub'` on all 8 non-`super_admin` staff).
  - 32 pending complimentary SAP allocations (`16` ECC + `16` S/4HANA; zero consumed).
  - 16 pending payments (`8` tagged `inst-myerp-hub`, `8` with `institute_id = NULL` pending `20261203_sap_transactional_rpcs.sql` backfill).
  - `supabase_migrations.schema_migrations`: `0` recorded rows in live production.
- **Pending Production Migrations:**
  1. `supabase/migrations/20261203_sap_transactional_rpcs.sql` (SHA-256 `D14202F4814576E5E23311AF55F36D0957B25A204F21D2181487E0C7BF52B886`) — untouched and validated.
  2. `supabase/migrations/20261204120000_phase_a_security_and_rls_hardening.sql` (SHA-256 `AFBC5B0EB88AA9B68B61254B88F4A1E90F7BD575978E3B6ADD859C2B28941621`) — ready for atomic cutover after staging & owner approval.

---

## 2. Immediate Containment Actions on Live Supabase (`tgohtdzwehhjfahtgovq`) Until Code + SQL Deploy

Even before merging `fix/enterprise-audit-phase-a` or running `20261204120000_phase_a_security_and_rls_hardening.sql`, operations teams **must** maintain or verify the following Supabase Dashboard controls:

1. **Disable Public Self-Signup (`AUD-001` containment):**
   - In Supabase Dashboard → Authentication → Sign In / Providers → **Disable "Allow new users to sign up"** until `crm_private.handle_new_auth_user()` is updated in production by `20261204120000_phase_a_security_and_rls_hardening.sql`.
   - Ensure all new staff accounts are created strictly via `/api/users` (`service_role` admin invite) setting trusted `raw_app_meta_data` and `profiles`.
2. **Enable Leaked Password Protection (`AUD-032` containment):**
   - In Supabase Dashboard → Authentication → Attack Protection → Enable **HaveIBeenPwned (HIBP) leaked password check** (`auth_leaked_password_protection`).
3. **Restrict Live Environment Secrets Before Next Deploy (`AUD-002`, `AUD-014`):**
   - Confirm Vercel production environment variables explicitly configure strong non-default values for:
     - `AUTH_COOKIE_SECRET` (>= 32 bytes random)
     - `STORAGE_SIGNING_SECRET` (>= 32 bytes random) — required unconditionally after Phase A (`AUD-002` fail-closed fix)
     - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
     - `GOOGLE_MEET_WEBHOOK_TOKEN`, `ZOOM_WEBHOOK_SECRET_TOKEN`, `TELECRM_WEBHOOK_SECRET`
   - Do **not** deploy Phase A code without `STORAGE_SIGNING_SECRET` set in Vercel, or signed storage URLs will fail closed with `503`/`500`.
4. **Resend Domain & Email Queue Hold (`AUD-025` External Release Blocker):**
   - Verify the production sender domain (`next-generpsolutions.com` or designated domain) inside Resend Dashboard (DKIM + SPF DNS records) and set `RESEND_FROM_EMAIL` in Vercel Production before lifting the customer-facing email confirmation release hold.
   - Note: Live production `payment_email_deliveries` currently has a stalled row (`status='retrying'`) due to Resend sandbox restriction (`only send testing emails to your own email address`). After Phase A deploys, simulated/unconfigured production sends no longer log falsely as `status='sent'`.
5. **Active Session & Role Revocation Hygiene (`AUD-013`, `AUD-015`):**
   - When deactivating or demoting any user manually outside `/api/users`, invoke Supabase Auth Admin `signOut(userId, 'global')` alongside updating `public.profiles.is_active = false`.

---

## 3. Cutover Readiness Preconditions (Must All Pass Before Lifting Hold)

| Prerequisite | Status | Notes |
|---|---|---|
| Phase A code fixes on `fix/enterprise-audit-phase-a` | Complete | Verified via TS, ESLint, Next build, Vitest, PGlite, PG17 |
| SAP migration (`20261203_sap_transactional_rpcs.sql`) byte-for-byte integrity | Verified | SHA-256 `D14202F4814576E5E23311AF55F36D0957B25A204F21D2181487E0C7BF52B886` |
| Phase A DB migration (`20261204120000_phase_a_security_and_rls_hardening.sql`) verified on PostgreSQL 17.12 & PGlite | Complete | Pending remote staging sync & approved production cutover window |
| `STORAGE_SIGNING_SECRET` & Webhook secrets set in Vercel | Owner Action | Required before Vercel deployment |
| Supabase Public Signup disabled + HIBP enabled | Owner Action | Required in Supabase Auth Dashboard |
| Resend Domain Verification & `RESEND_FROM_EMAIL` | External Blocker | Required before production email confirmations go live |
| Production pg_dump backup & maintenance window | Held | No prod changes permitted during Phase A |
