# 30 — Final Defect Register

**Branch:** `fix/enterprise-remediation-20261205` (`6893614`)  
*No issue is marked `CLOSED — VERIFIED` until live staging/production verification is completed.*

| Issue ID | Severity | Root Cause | Implementation | Mock Verification | Live Verification | Remaining Blockers | Final Closure Status |
|---|---|---|---|---|---|---|---|
| **AUD-SEC-01** | P0 | `middleware.ts` `/api/storage/signed*` exemption + unauth `signed-url` | Fixed | **PASSED** (`storage-security-verification.test.ts`) | **BLOCKED** | Staging deploy & storage logs | **VERIFIED IN MOCK TESTS** |
| **AUD-ENV-01** | P0 | `.env.preview` pointed to prod `tgohtdzwehhjfahtgovq` | Fixed + `env-guard.ts` | **PASSED** (`env-isolation-guard.test.ts`) | **BLOCKED** | Vercel Dashboard env check | **VERIFIED IN MOCK TESTS** |
| **AUD-ENV-03** | P1 | `main` missing `e793c74` (15 commits) | Merged into remediation branch | **PASSED** (`182/182` files) | **BLOCKED** | PR approval to merge to `main` | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-02** | P1 | Missing security headers in `next.config.mjs` | Fixed | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Production deploy | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-03** | P1 | Middleware dot-path bypass | Fixed | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-04** | P1 | Routes lacking handler-level auth | Integrated via `e793c74` | **PASSED** (Vitest + static scan) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-SEC-05** | P1 | Process-local login rate limiting | Fixed (`checkDistributedRateLimit`) | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Apply `20261205_auth_rate_limits.sql` | **VERIFIED IN MOCK TESTS** |
| **AUD-RBAC-01** | P1 | `counsellor_lead` omitted from operational `/accounts/*` & bank presets | Fixed | **PASSED** (`enterprise-remediation-regression.test.ts`, `task-04`) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-FIN-01** | P1 | Non-atomic `SERVER_FEE` SAP upsert | Fixed via PG trigger `20261205_atomic_server_fee_sap_commit.sql` | **PASSED** (`atomic-server-fee-sap-postgres.test.ts` PGlite) | **BLOCKED** | Apply migration & live staging test | **VERIFIED IN MOCK TESTS** |
| **AUD-FIN-02** | P1 | Bank account tenant/institute isolation | Verified + `counsellor_lead` masked read | **PASSED** (`bank-details-record-payment.test.ts`) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-DB-03** | P1 | Local-only Institute Master persistence | Fixed (`institutes` table + service) | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Apply `20261205_institutes_master.sql` | **VERIFIED IN MOCK TESTS** |
| **AUD-DB-04** | P1 | `reset-password` in-memory lookup | Integrated via `e793c74` (`profiles` query) | **PASSED** | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-FUNC-01** | P1 | `mock-interviews` in-memory student lookup | Fixed (`resolveAuthoritativeStudentId`) | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-FUNC-02** | P1 | `placement/enrollments` in-memory student lookup | Fixed (`resolveAuthoritativeStudentId`) | **PASSED** (`enterprise-remediation-regression.test.ts`) | **BLOCKED** | Staging E2E | **VERIFIED IN MOCK TESTS** |
| **AUD-REQ-01** | P1 | Personal Training module absent on `main` | Integrated via `e793c74` | **PASSED** (`stage-b6-personal-training.test.ts`) | **BLOCKED** | Staging E2E; `consultant` role gap noted | **VERIFIED IN MOCK TESTS** |
| **AUD-UI-01** | P3 | 8 ESLint React hook warnings | Fixed (`0` warnings) | **PASSED** (`npm run lint`) | **N/A** | — | **VERIFIED IN MOCK TESTS** |
| **AUD-RBAC-02, MOD-01, DB-01, DB-02, DB-05** | P2 | Deferred P2 items + unapplied `sap_password` ACL | Documented | Partial | **BLOCKED** | P2 backlog / live DB access | **OPEN / BLOCKED** |
