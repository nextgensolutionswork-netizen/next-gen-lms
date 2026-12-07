# 01 — Environment and Repository Verification (Phase 0)

**Audit Date:** 2026-12-05  
**Auditor:** Automated Enterprise Audit (Read-Only / Non-Destructive Staging Verification)  
**Target Application:** https://next-gen-lms-omega.vercel.app

---

## 1. Repository, Branch, Commit & Worktree State

| Item | Observed Value |
|---|---|
| **Working Directory** | `e:\my erp hub\next gen lms` |
| **Current Branch** | `main` |
| **Current HEAD SHA** | `7a41a2d75b1acccc37f4230bb717f4070f56d188` (`mock interview changes`) |
| **Remote (`origin`)** | `https://github.com/nextgensolutionswork-netizen/next-gen-lms.git` |
| **Local vs `origin/main`** | `0` ahead, `0` behind (in sync with `origin/main`) |
| **Active Worktrees** | 1. `E:/my erp hub/next gen lms` -> `7a41a2d [main]`<br>2. `E:/my erp hub/next-gen-lms-qa` -> `e793c74 [feat/qa-testing-agent]`<br>3. `E:/my erp hub/next-gen-lms-recovery` -> `e793c74 [recovery/qa-phase-b]` |
| **Uncommitted Changes** | On `main`: Working tree clean. Prior WIP on `fix/enterprise-audit-phase-b` (16 modified files + 1 untracked `tests/admission-month-first-payment.test.ts`) was safely stashed via `git stash push -u`. |

---

## 2. Production-Target Commit & Branch Reconciliation

- **Previously identified production-target commit:** `e793c744080e90d13bb239169ce1298b4c3992c9` (`Complete Phase B enterprise audit fixes and final stabilization`).
- **Is `e793c74` merged into `main`?** **NO** (`git merge-base --is-ancestor e793c74 main` returned `False`).
- **Remote branches containing `e793c74`:** `origin/fix/enterprise-audit-phase-b` (also local `feat/qa-testing-agent` and `recovery/qa-phase-b`).
- **Divergence (`main` vs `e793c74`):**
  - `main` has **2 commits** not in `e793c74` (`7a41a2d mock interview changes`, `3c4b829 Added student mock interviews tracking functionality.`).
  - `e793c74` has **15 commits** not in `main` (**223 files changed, 24,333 insertions, 4,939 deletions**).
- **Impact:** Any audit or deployment from `main` is running **without** the Phase A & Phase B enterprise audit security/financial/RBAC fixes from `e793c74` (and `fix/enterprise-audit-phase-b` is itself 3 commits ahead of `origin/fix/enterprise-audit-phase-b` with a merge from `main`).

---

## 3. Repository & Project Naming Discrepancy (`lms` vs `next-gen-lms`)

| Source | Identifier / Name |
|---|---|
| **GitHub Remote (`origin`)** | `nextgensolutionswork-netizen/next-gen-lms` |
| **`package.json` (`name`)** | `next-gen-lms` |
| **`.vercel/repo.json`** | `name: "next-gen-lms"`, `id: "prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn"`, `orgId: "team_qzWSkA7CUQ6yZ3U7JRiRWk9P"` |
| **Vercel Production Domain** | `https://next-gen-lms-omega.vercel.app` (referenced in `docs/audits/production-students-401-investigation.md` as Vercel project `next-gen-lms-omega`) |
| **`supabase/config.toml`** | `project_id = "next_gen_lms"` |
| **`supabase/.temp/linked-project.json`** | `ref: "tgohtdzwehhjfahtgovq"`, `name: "next-gen lms"` |
| **Local Workspace Folder** | `e:\my erp hub\next gen lms` |

**Finding:** No active remote or config points to a bare `lms` repo; all current GitHub/Vercel/Supabase configs use `next-gen-lms` / `next_gen_lms` / `next-gen lms`, while the Vercel production deployment uses the `-omega` suffix (`next-gen-lms-omega.vercel.app`).

---

## 4. Live Production Deployment Verification

Probed `https://next-gen-lms-omega.vercel.app` via `curl.exe -sI`:
- `GET /` -> `HTTP/1.1 307 Temporary Redirect` -> `Location: /login`, `Server: Vercel`, `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `GET /login` -> `HTTP/1.1 200 OK`, `X-Nextjs-Prerender: 1`, `Access-Control-Allow-Origin: *` (security header finding logged in Phase 5).
- `GET /api/database/health` -> `HTTP/1.1 401 Unauthorized` (protected by route-level `authenticateApiRequest`).
- **Blocker:** `vercel` CLI and `gh` CLI are not installed locally (`vercel : NOT FOUND`, `gh : NOT FOUND`), so exact deployed commit SHA and Vercel build logs on `prj_1rGAxyBqKGLcoILmfL2f4w2qLHyn` cannot be queried directly from CLI and are marked **BLOCKED** pending Vercel Dashboard / CLI access.

---

## 5. Supabase & Environment Variable Configuration (Secrets Redacted)

| File / Target | `NEXT_PUBLIC_SUPABASE_URL` | Key Observations |
|---|---|---|
| **`.env.local`** | `https://mzkrvvnmmjcjygwllabn.supabase.co` (**Staging**) | `NEXT_PUBLIC_APP_URL="http://localhost:3000"`, `AUTH_COOKIE_SECRET` (len 64), `PROD_SUPABASE_HOST_BLOCKLIST` set, `VERCEL_OIDC_TOKEN` set. `SUPABASE_SERVICE_ROLE_KEY` and `RESEND_API_KEY` are **not** present in `.env.local`. |
| **`.env.preview`** | `https://tgohtdzwehhjfahtgovq.supabase.co` (**PRODUCTION!**) | **CRITICAL CONFIG DEFECT (AUD-ENV-01):** Preview/staging `.env.preview` points to the **production** Supabase project (`tgohtdzwehhjfahtgovq`) while also defining `PROD_SUPABASE_HOST_BLOCKLIST` and `NEXT_PUBLIC_APP_ENV`. |
| **`.env.example`** | `https://tgohtdzwehhjfahtgovq.supabase.co` (**PRODUCTION!**) | **POTENTIAL RISK (AUD-ENV-02):** `.env.example` commits the production Supabase URL and publishable key (`sb_publishable_...`) instead of placeholders. |
| **`supabase/.temp/linked-project.json`** | `tgohtdzwehhjfahtgovq` (**PRODUCTION!**) | Local Supabase CLI temp state is linked to production (`aws-0-ap-southeast-2.pooler.supabase.com`). |
| **`lib/supabase/client.ts`** | Cross-env guardrail | Guardrail checks for stale staging project ref `neiccpnxftfmmwnvtgdy` instead of current staging `mzkrvvnmmjcjygwllabn`. |

**CLI Blocker:** `supabase` CLI is not installed (`supabase : NOT FOUND`) and `SUPABASE_SERVICE_ROLE_KEY` is not in `.env.local`, so live read-only schema/advisor queries against `tgohtdzwehhjfahtgovq` and `mzkrvvnmmjcjygwllabn` are **BLOCKED** unless executed via Supabase MCP/Dashboard or with `supabase` CLI + token.

---

## 6. Automated Testing Framework Inventory

- **Unit / Integration:** `vitest` (`v2.1.9`) configured in `vitest.config.ts` (`environment: 'node'`, `setupFiles: ['./tests/setup-storage.ts', './tests/setupAuth.ts']`), with `@electric-sql/pglite` (`0.6.0`) for in-memory Postgres RPC/SQL testing. Over 100 `.test.ts` / `.test.tsx` files in `tests/`.
- **E2E / Browser:** `playwright` (`^1.64.1`) with `.mjs` scripts in `tests/` (`01-auth-roles-e2e.mjs` through `05-responsive-ui-e2e.mjs`, `login-security-e2e.mjs`, etc.).
- **Static Checks:** `npm run typecheck` (`tsc --noEmit --incremental false`), `npm run lint` (`eslint .`), `npm run build` (`next build --webpack`).
