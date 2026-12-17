# SUPER ADMIN REGRESSION REPORT (PHASE 1)

**Date:** 2026-12-17  
**Branch:** `main`  
**Node / npm:** `v24.19.0` / `11.17.0`  

---

## 1. Automated Command Execution Summary

| Check | Command | Exit Code | Result | Duration |
| :--- | :--- | :---: | :--- | ---: |
| TypeScript Check | `npm run typecheck` (`tsc --noEmit --incremental false`) | 0 | **PASS** (0 errors) | 1m 04s |
| ESLint Check | `npm run lint` (`eslint .`) | 0 | **PASS with Warnings** (0 errors, 36 warnings) | 2m 40s |
| Vitest Suite | `npm run test` (`vitest run`) | 0 | **PASS** (201 test files, 2,591 tests passed) | 2m 18s |
| PostgreSQL / PGlite DB Suite | `node tests/payment-workflow-database.cjs` | 0 | **PASS** (migration, stale-write conflict, rollback, LMS gate, tenant RLS, profile authority, private proof policies) | < 5s |
| Production Build | `npm run build` | — | **NOT RUN** (skipped to avoid corrupting `.next` while `next dev` server was serving `localhost:3000`) | — |

---

## 2. ESLint Warning Breakdown (36 Warnings, 0 Errors)
Notable React hooks / compiler warnings observed in `eslint .`:
- `react-hooks/set-state-in-effect`: Synchronous `setState` inside `useEffect` in `academics/courses/page.tsx`, `accounts/approvals/page.tsx`, `crm/leads/page.tsx`, `components/students/student-conversation-card.tsx`, `student-follow-up-notes-card.tsx`, `student-raise-ticket-card.tsx`, `super-admin-delete-modal.tsx`.
- `react-hooks/immutability`: `setCourses` accessed before declaration in `app/(dashboard)/crm/leads/page.tsx:216`.
- `react-hooks/exhaustive-deps`: Missing dependencies in student dashboard profile components.

---

## 3. Regression Assessment
- All 2,591 unit/integration/security regression tests in Vitest and the PGlite PostgreSQL database workflow test suite passed on `main`.
- **However**, live integration against the production Supabase instance (`tgohtdzwehhjfahtgovq`) revealed runtime regressions/defects not caught by mocked unit tests, notably `permission denied for function get_current_user_role` on `/api/placement/jobs` and `/api/placement/enrollments`, incomplete logout cookie clearing in `/api/auth/logout`, and React hydration/render-loop errors on `/academics/schedule`, `/accounts/fees`, and `/accounts/approvals`.
