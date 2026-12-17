# FILE CHANGE SUMMARY (PHASE 1 REMEDIATION)

**Branch:** `main` (No commits, branches, or pushes performed; existing pre-existing uncommitted changes preserved untouched)

## Modified Application Files
1. `app/api/auth/logout/route.ts` — Clears all `sb-*` Supabase auth cookies and signs out request-scoped SSR client (`DEF-SA-002`).
2. `lib/services/placement-service.ts` & `app/api/placement/jobs/route.ts` & `app/api/placement/enrollments/route.ts` — Passes authenticated request-scoped Supabase server client so RLS executes as `authenticated` (`DEF-SA-001`).
3. `app/api/crm/history/route.ts` — Returns `400` when `leadId` query parameter is missing (`DEF-SA-006`).
4. `app/api/admin/delete/route.ts` — Returns `400` for empty/invalid JSON body on `DELETE` (`DEF-SA-013`).
5. `lib/services/dashboard-enhancements-service.ts`, `app/api/dashboard/enhancements/route.ts`, `components/dashboard/dashboard-enhancements-section.tsx` — Preserves and displays full aggregate counts (`thisMonthCollectionCount`, `thisMonthOutstandingCount`, `totalOutstandingCount`) instead of 10-item preview slice lengths (`DEF-SA-005`).
6. `lib/services/audit-query-service.ts` & `app/api/audit-logs/route.ts` — Sanitizes upstream HTML/WAF error responses and returns `400` (`DEF-SA-007`).
7. `app/(dashboard)/accounts/installments/page.tsx` — Redirects `/accounts/installments` to `/accounts/fees` (`DEF-SA-009`).
8. `app/api/admissions/route.ts` — Validates `institute_id` / `institute_name` on live admissions (`DEF-SA-010`).
9. `proxy.ts` — Redirects non-student authenticated users away from `/portal` to their role workspace (`DEF-SA-011`).
10. `lib/hooks/use-pagination.ts` — Moves `window.history.replaceState` out of React `setPageState` updater into `useEffect` (`DEF-SA-008`).
11. `app/(dashboard)/accounts/fees/page.tsx` — Moves `window.location.search` initialization into `useEffect` to prevent SSR hydration mismatch (`DEF-SA-008`).

## New Migrations & Tests
12. `supabase/migrations/20261217100000_phase1_security_remediation.sql` (`DEF-SA-003` + `DEF-SA-001` RLS)
13. `supabase/migrations/20261217100100_remediate_missing_admission_institutes.sql` (`DEF-SA-010` data backfill)
14. `tests/phase1-super-admin-remediation.test.ts` (5 Vitest regression tests)
15. `tests/phase1-security-migration.cjs` (PGlite PostgreSQL migration & RLS validation)
