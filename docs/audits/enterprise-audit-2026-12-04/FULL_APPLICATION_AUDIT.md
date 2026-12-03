# Next-Gen LMS / ERP / CRM — Complete Enterprise Application Audit

**Audit Timestamp:** 2026-12-04 03:55 IST  
**Repository Commit Baseline:** `cb510af` (`main` & live Vercel deployment `dpl_7Wi91kuJCorJtAyjEgkv49qs9JYx`) + 18 local pre-cutover files backed up cleanly at `backup/sap-transactional-20261204` (`6cf06b7`)  
**Scope:** End-to-end read-only architecture, security, RBAC, database, finance reconciliation, SAP transactional workflow, UI/UX, performance, integration, and test audit across all 20 phases. Zero code mutations or production data changes performed during this audit.

---

## 1. Executive Summary & Production Readiness Verdict

**Overall Verdict: CONDITIONAL / HOLD FOR FULL GENERAL AVAILABILITY (Targeted SAP Cutover Ready Only After Closing Immediate P0 Auth/Storage Blockers)**

While the **SAP Transactional RPC workflow & Finance CAS snapshot protections** (`20261203_sap_transactional_rpcs.sql` + `production-cutover.ps1`) have been thoroughly hardened and proven on both PostgreSQL `16.16` and `17.12` (zero deadlocks, atomic history/rollback, strict fixed pricing, preserved 32 pending allocations & 16 pending payments), auditing the **entire enterprise application** uncovered severe cross-module gaps that must be prioritized transparently:

- **35 Consolidated Audit Findings** (tracked in [AUDIT_FINDINGS.csv](./AUDIT_FINDINGS.csv)):
  - **13 Critical** (`AUD-001` – `AUD-012`, plus `AUD-025` live Resend production delivery failure)
  - **19 High** (`AUD-013` – `AUD-024`, `AUD-026` – `AUD-031`, `AUD-033` Personal Training gap)
  - **2 Medium & 1 Low** (`AUD-032`, `AUD-034`, `AUD-035`)
- **Most Urgent Security & Production Blockers:**
  1. `crm_private.handle_new_auth_user()` in live production trusts `raw_user_meta_data.role` during `auth.users` INSERT (`AUD-001`).
  2. `middleware.ts:221` matches `/api/storage/signed*`, exposing `/api/storage/signed-url` without authentication, paired with hardcoded `STORAGE_SIGNING_SECRET` fallback (`AUD-002`).
  3. Production RLS allows `SELECT`/`UPDATE` with `qual='true'` on `public.lead_followups` (`AUD-003`) and exposes `public.system_settings` (incl. `authorized_bank_accounts`, GSTIN) to `anon` (`AUD-004`).
  4. `GET /api/students` & `/api/students/[id]` expose full tenant payment/fee/receipt `snapshot` data to `trainer`, `support`, and `placement_coordinator` (`AUD-005`), and `app/portal/page.tsx:570` contains an offline payment `[0]` cross-student IDOR fallback (`AUD-008`).
  5. `/api/attendance/sync-meeting`, `/api/conference/create-meeting`, `/api/payments/create-order`, `/api/bulk-import/preview`, and `/api/academics/courses` (`GET`) lack handler-level auth/RBAC (`AUD-006`, `AUD-007`, `AUD-021`).
  6. Multi-institute isolation (`inst-myerp-hub` vs `inst-nextgen` vs `inst-tecopad`) is enforced only in SAP, not in CRM, Admissions, Finance, Students, Onboarding, Placement, Dashboard, or Users (`AUD-009`).
  7. Resend production payment confirmation emails are rejected (`error_message` on `payment_email_deliveries`: unverified Resend sender domain sandbox restriction, stuck since `2026-11-30`) (`AUD-025`).

---

## 2. Phase 1 — Complete Application Architecture Inventory

- **UI Pages:** `40` `page.tsx` files + `2` `layout.tsx` files (`login`, `dashboard`, `portal`, `onboarding`, `admissions`, `crm/{leads,followups}`, `students`, `students/[id]`, `accounts/{fees,approvals,payments,dues,installments,receipts,receipts/[id],invoices/[id],statements/[id],expenses,vendors,reports}`, `academics/{courses,batches,schedule,attendance,assignments,assessments,sap-servers}`, `certificates`, `certificate/verify/[id]`, `placement`, `placement/enrollments`, `support`, `users`, `settings`, `settings/audit`, `audit`, `audit-logs`, `todos`).
- **API Routes:** `70` Next.js App Router `route.ts` endpoints (documented completely in [API_AUDIT_MATRIX.csv](./API_AUDIT_MATRIX.csv)).
- **Roles (`10` canonical):** `super_admin`, `admin`, `counsellor_lead`, `counsellor`, `accountant`, `trainer`, `support`, `onboarding_team`, `placement_coordinator`, `student` (documented across UI/Middleware/API/DB in [RBAC_PERMISSION_MATRIX.csv](./RBAC_PERMISSION_MATRIX.csv)).
- **Database Objects (`tgohtdzwehhjfahtgovq`):** `45` `public` tables, `0` views, `17` `public`/`crm_private` functions, `8` storage buckets (`screenshots` & `avatars` public; `resumes`, `receipts`, `payment-proofs`, `student-photos`, `assignments`, `doubt-attachments` private), `46` SQL files in `supabase/migrations/`.
- **Orphan / Duplicate / Diagnostic Code:** `app/todos/page.tsx` (`ARCHIVED_DIAGNOSTIC_STUB` probing missing `todos` table), duplicate audit pages (`/audit`, `/settings/audit`), redirecting stub (`/accounts/installments`), duplicate API re-exports (`/api/audit`, `/api/onboarding`, `/api/onboarding/[id]`, `/api/fees/invoices/[id]/pdf`, `/api/fees/receipts/[id]/pdf`), and legacy `lib/services/auth-service.ts` + `utils/supabase/server.ts`.
- **Git vs GitHub vs Vercel Parity:** `main` (`cb510af`) === `origin/main` === active Vercel production deployment (`dpl_7Wi91kuJCorJtAyjEgkv49qs9JYx` on `next-gen-lms`). Local uncommitted SAP cutover work (18 files) is backed up on `backup/sap-transactional-20261204` (`6cf06b7`), not yet pushed or deployed.

---

## 3. Module-by-Module Audit Results (Phases 2 – 18)

### Phase 2 & 3: Authentication, Sessions & Complete RBAC
- Signed HMAC cookies (`AUTH_COOKIE_NAME` is `httpOnly: false`, `AUTH_SIG_COOKIE_NAME` is `httpOnly: true`) paired with live Supabase SSR cookies (`middleware.ts`).
- **Confirmed Gaps:** Middleware falls back to trusting stale 7-day cookie `role`/`is_active` if `supabase.auth.getUser()` throws or errors (`AUD-013`); `AuthProvider` defaults React state to `'super_admin'` / `'Rajesh Sharma (Director)'` (`AUD-034`); `/api/auth/login` and `/api/users/reset-password` lack rate limiting (`lib/security/rate-limiter.ts` uses non-distributed in-memory IP maps trusting `x-forwarded-for`); `/api/auth/logout` supports `GET`; `validateCsrfOrigin` accepts requests missing both `Origin` and `Referer`.
- **RBAC Drift:** `counsellor_lead` is exposed in Sidebar Accounts menu yet blocked by `middleware.ts:336` and omitted from `rbac.ts:9` and 14 finance APIs (`AUD-017`). `trainer` is read-only in `rbac.ts` yet Courses/Batches/Student 360 UIs expose mutation actions (`AUD-018`). `accountant` sees Admissions in Sidebar (`middleware`/`API` return 403). `onboarding_team` is blocked on UI pages yet granted API access and hits a fail-open `scope.onboardingStudentIds.size === 0` bypass in `canAccessStudent()` (`AUD-016`).

### Phase 4: CRM
- Lead CRUD, team visibility (`crm_teams`/`crm_team_members`), duplicate `canonical_phone` checks, and conversion history work via `/api/crm/*` for core CRM staff.
- **Confirmed Gaps:** Production `lead_followups` RLS has `qual='true'` (`AUD-003`). `webhooks/telecrm` queries unhydrated `store.courses`/`store.users` on live deployments and accepts shared secrets in `?secret=` URL query strings (`AUD-028`). Lead institute edits sync only in local `store`, `demo_date` is dropped on stage PATCH, Leads Convert modal stays locked (`isConverting=true`) on validation error, and `crm/followups` uses UTC dates & naive timestamps shifting `Asia/Kolkata` follow-ups by 5h30m (`AUD-028`).

### Phase 5 & 9: Admissions, Student Management & Onboarding
- `public.allocate_admission_number` uses advisory transaction locking cleanly when invoked. Live production has 16 synced `admissions` -> `students` -> `student_fee_accounts` -> `onboarding_cases` (`0` orphans across those 4 tables).
- **Confirmed Gaps:** `createAdmissionWorkflow` runs non-transactional sequential inserts with `createClient()`, swallows errors in `catch`, omits complimentary SAP entitlements from `commit_fee_workflow` (`AUD-010`), and rejects international numbers via hardcoded `'IN'` phone check (`AUD-029`). `/api/admissions/[id]` fails UUID casts on admission numbers (`22P02`) and uses `.or()` string interpolation (`AUD-020`). Student 360 profile saves and Bulk Import students/attendance never persist to Supabase (`AUD-029`). Onboarding hardcodes `ONB-2026`, `localhost:3000` email links, unpaginated `auth.admin.listUsers()`, and uses `usr-admin` loading fallback.

### Phase 6 & 12: Finance, Executive Dashboard & Email
- Detailed in [FINANCIAL_RECONCILIATION.md](./FINANCIAL_RECONCILIATION.md): Live production shows `₹471,000` net course fees, `₹0` verified collections, `16` pending payments (`₹233,000`), `revision = 26`. Critical/High findings cover Razorpay order/verify/webhook (`AUD-007`, `AUD-014`), unhydrated invoice/dues routes (`AUD-022`), add-on contamination on `voidReceipt`/reconciliation & missing `'Settled'` expenses (`AUD-023`), client-only discontinued adjustments (`AUD-024`), dashboard expense leaks to sales + missing SAP hydration (`AUD-027`), and broken Resend domain/retry queue (`AUD-025`).

### Phase 7: SAP Servers
- Fixed package pricing (`Complimentary ECC: 3m`, `Complimentary S/4HANA: 1m`, `Paid ECC: ₹1,000/3m`, `Paid S/4HANA: ₹1,000/1m`), atomic locking order, audit rollback, credential protection, and `trg_protect_consumed_sap_payment` in [20261203_sap_transactional_rpcs.sql](file:///e:/my%20erp%20hub/next%20gen%20lms/supabase/migrations/20261203_sap_transactional_rpcs.sql) passed all PGlite, PG 16.16, and PG 17.12 staging checks.
- **Remaining Risks Pre-Cutover:** Until approved cutover executes, live production lacks `20261203_sap_transactional_rpcs.sql` (`AUD-012`), `GET /api/academics/sap-allocations` queries all tenants before JS filtering (`AUD-026`), complimentary entitlements from admission creation don't sync via `commit_fee_workflow` (`AUD-010`), non-UUID `sap-sys-*`/`alloc-*` IDs conflict with UUID PK migrations, `sap_server_systems` RLS allows `student` read (`AUD-026`), and legacy `sap-lab-service.ts` browser mutations hit revoked table ACLs.

### Phase 8 & 10: Academics, Personal Training & Placement
- **Personal Training Audit (`AUD-033`):** Beyond `training_category = 'Personal Training'` fee classification, **5 of 7 requirements are Missing** (`topic-wise learning progress`, `topic-wise mock interviews`, `interview readiness`, `inactive student identification`, `student & consultant daily updates`) and **2 are Partially Implemented** (`mentor assignment` — batch trainer/support ticket mentor only; `full mock interviews` — single Placement aggregate status/score only).
- **Academics & Certificates:** `assignments`, `assessments`, `schedule`, `attendance`, `quizzes/submit`, and `certificates` depend heavily on unhydrated `store.*` and lack DB persistence (`AUD-030`). `assignments` and `assessments` UI fall back to `store.students[0]`. Missing quiz averages default to `85.0` on certificates.
- **Placement (`AUD-011`):** `/placement/enrollments` crashes on Supabase (`permission denied for function get_current_user_role`); 6+ service operations omit Supabase writes; `placement_*` routes lack `tenant_id` scoping; `override` hardcodes UUID `6666...`.

### Phase 11: Student Portal
- Cross-student offline payment IDOR fallback `(store.studentFees || [])[0]` (`app/portal/page.tsx:570`, `AUD-008`), heavy reliance on unhydrated client `store`, hardcoded mock strings (`Avg Score: 95/100`, IP `103.24.120.45`, `Sunita Reddy`, `Ananya Deshmukh`), `test_signature` Razorpay script-failure fallback (`AUD-030`), and `student-placement-hub.tsx` bypassing fetched API state.

### Phase 13, 14, 15, 16, 17, 18 Summary
- **Isolation (`AUD-009`, `AUD-015`):** Detailed in Phase 13 findings (`MyERP Hub` vs `NextGen` vs `Tecopad` un-scoped outside SAP; `/api/users` cross-tenant CRUD).
- **Database Integrity (`DATABASE_AUDIT.md`):** Production `8` payments `NULL` `institute_id`, `19` orphaned `student_lms_access` rows, `2` stuck `admission_create` idempotency keys, `69` unindexed FKs, `49` `auth_rls_initplan` lints, HIBP leaked password protection disabled, staging schema lag.
- **UI/UX (`TEST_EXECUTION_REPORT.md`):** `0` horizontal overflows across `136` checks (`1920×1080`, `1366×768`, `768×1024`, `390×844`), but caught `/placement/enrollments` & `/support` React runtime crashes, `/api/academics/courses` `500`, `/login` missing `favicon.ico` `404` + stale `9`-role text, and `Rajesh Sharma` chrome leak during expired sessions (`AUD-034`).
- **Performance (`AUD-031`):** Global `transactionQueue` mutex blocks concurrent reads behind writes and reads/rewrites full `fee_workflow_state` JSONB (`59.8 KB` at 16 students) + 5 unpaginated table scans per call.
- **Integrations:** `38` env vars used across codebase vs `16` lines in `.env.example`; Google Meet fail-open webhook + `classSessions[0]` fallback + key-only Calendar create call; synthetic Zoom/Meet link simulation on failure; `npm audit` `0` prod vulns / `7` dev vulns (`AUD-032`).

---

## 4. Production Readiness & Remediation Roadmap

See [REMEDIATION_PLAN.md](./REMEDIATION_PLAN.md) for full sequencing (`Phase A P0 Blockers -> Phase B High -> Phase C Reliability/Perf -> Phase D Personal Training & Cleanup`), and [TEST_EXECUTION_REPORT.md](./TEST_EXECUTION_REPORT.md) for all executed Vitest (`166 files / 2,414 tests`), Playwright (`136` checks), PG `16.16`, and PG `17.12` cutover evidence.
