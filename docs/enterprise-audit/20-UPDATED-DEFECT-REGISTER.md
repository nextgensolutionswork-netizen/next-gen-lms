# 20 — Updated Defect Register

**Remediation Branch:** `fix/enterprise-remediation-20261205` (worktree `E:/my erp hub/next-gen-lms-remediation`)  
*Per governance rules, no issue is marked `CLOSED — VERIFIED` until live staging/production verification is completed.*

| ID | Original Severity | Summary | Status |
|---|---|---|---|
| **AUD-SEC-01** | P0 — Critical | Unauthenticated signed-URL minting (`/api/storage/signed-url` + `middleware.ts`) | **VERIFIED IN MOCK TESTS** (live storage log audit **BLOCKED**) |
| **AUD-ENV-01** | P0 — Critical | `.env.preview` targeting production Supabase + `env-guard.ts` isolation | **VERIFIED IN MOCK TESTS** (Vercel Dashboard env check **BLOCKED**) |
| **AUD-ENV-03** | P1 — High | `main` missing `e793c74` (15 commits / 223 files) | **VERIFIED IN MOCK TESTS** (merged into `fix/enterprise-remediation-20261205`; `main` untouched pending approval) |
| **AUD-SEC-02** | P1 — High | Missing security headers in `next.config.mjs` | **VERIFIED IN MOCK TESTS** (live prod headers unchanged until deployed) |
| **AUD-SEC-03** | P1 — High | Middleware dot-path bypass | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-04** | P1 — High | API routes lacking handler-level auth/RBAC | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-05** | P1 — High | Distributed login rate limiting (`checkDistributedRateLimit` + IP/account keys) | **VERIFIED IN MOCK TESTS** (`20261205_auth_rate_limits.sql` unapplied) |
| **AUD-RBAC-01** | P1 — High | `counsellor_lead` operational `/accounts/*` & masked bank presets | **VERIFIED IN MOCK TESTS** |
| **AUD-FIN-01** | P1 — High | Atomic `SERVER_FEE` SAP upsert inside `paymentTransaction` | **VERIFIED IN MOCK TESTS** (live DB concurrency **BLOCKED**) |
| **AUD-FIN-02** | P1 — High | Bank account tenant/institute filtering | **VERIFIED IN MOCK TESTS** |
| **AUD-DB-03** | P1 — High | Institute Master Supabase persistence (`institutes` table + service) | **VERIFIED IN MOCK TESTS** (`20261205_institutes_master.sql` unapplied) |
| **AUD-DB-04** | P1 — High | Reset password authoritative `profiles` lookup | **VERIFIED IN MOCK TESTS** |
| **AUD-FUNC-01** | P1 — High | Mock interviews authoritative `students` lookup | **VERIFIED IN MOCK TESTS** |
| **AUD-FUNC-02** | P1 — High | Placement enrollments authoritative `students` lookup | **VERIFIED IN MOCK TESTS** |
| **AUD-REQ-01** | P1 — High | Personal Training module integrated from `e793c74` (`consultant` role gap documented) | **VERIFIED IN MOCK TESTS** |
| **AUD-RBAC-02** | P2 — Medium | `onboarding_team` in `/api/dashboard/metrics` | **OPEN** (deferred P2) |
| **AUD-MOD-01** | P2 — Medium | Missing `.eq('tenant_id', ...)` on dashboard `courses`/`batches`/`job_openings` | **OPEN** (deferred P2) |
| **AUD-SEC-06** | P2 — Medium | `payment-session.ts` proxy origin check (`validateCsrfOrigin`) | **VERIFIED IN MOCK TESTS** (via `e793c74`) |
| **AUD-DB-01** | P2 — Medium | `student_unique_sequences` migration on `main` | **OPEN** (check `e793c74` / live DB) |
| **AUD-DB-02** | P2 — Medium | `20261203162500_revoke_direct_sap_password_select.sql` unapplied | **BLOCKED** (requires approved DB migration) |
| **AUD-DB-05** | P2 — Medium | PostgREST `.or(...)` interpolation in `students/[id]` | **OPEN** (deferred P2) |
| **AUD-ENV-02** | P2 — Medium | `.env.example` production URL/key placeholders | **VERIFIED IN MOCK TESTS** |
| **AUD-BUILD-01** | P2 — Medium | Clean typecheck & build in isolated worktree | **VERIFIED IN MOCK TESTS** |
| **AUD-UI-01** | P3 — Low | 6 ESLint hook warnings + 3 `.bak` files | **OPEN** (deferred P3) |
