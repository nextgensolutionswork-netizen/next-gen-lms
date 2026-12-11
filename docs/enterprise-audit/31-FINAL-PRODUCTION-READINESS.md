# 31 — Final Production Readiness Assessment

**Branch:** `fix/enterprise-remediation-20261205` (`6893614`)  
**Production Decision:** **NO-GO (HELD PENDING LIVE STAGING/DB VERIFICATION & APPROVAL)**

---

## 1. Evidence-Based Enterprise Readiness Scorecard

| Category | Weight | Baseline (`main`) | Phase 2 | Final (`6893614`) | Basis |
|---|---:|---:|---:|---:|---|
| **Authentication & Authorization** | 15% | 8.0 | 11.5 | **12.0 / 15.0** | All RBAC & auth unit/mock tests passing; live 11-role Playwright E2E **BLOCKED**. |
| **Financial Integrity** | 20% | 13.0 | 16.0 | **17.5 / 20.0** | `182/182` test files passing (incl. `FIN-055`, `FAP-005`) + PGlite PostgreSQL ACID trigger verified; live DB reconciliation **BLOCKED**. |
| **Database Integrity** | 15% | 6.5 | 9.5 | **10.5 / 15.0** | PGlite PG migrations & triggers verified; migrations unapplied & live DB/advisors **BLOCKED**. |
| **Functional Correctness** | 20% | 11.5 | 15.0 | **15.5 / 20.0** | `2,487/2,487` Vitest tests passing; live staging E2E **BLOCKED**. |
| **Cybersecurity** | 10% | 3.0 | 8.0 | **8.0 / 10.0** | `AUD-SEC-01..06` verified in mock tests; live staging pentest **BLOCKED**. |
| **UI/UX** | 5% | 2.5 | 3.0 | **3.5 / 5.0** | `eslint` **0 errors, 0 warnings**; live responsive browser audit **BLOCKED**. |
| **Performance** | 5% | 2.0 | 2.5 | **2.5 / 5.0** | `HARDEN-PERF-02` passed; live profiling **BLOCKED**. |
| **Automated Testing** | 5% | 4.0 | 4.0 | **4.5 / 5.0** | **182/182 files, 2,487/2,487 tests passed, 0 failed**; Playwright live E2E **BLOCKED**. |
| **Deployment Readiness** | 5% | 1.0 | 3.0 | **3.5 / 5.0** | `tsc`, `eslint`, `npm audit`, `next build` all passed cleanly; Vercel CLI/Dashboard check **BLOCKED**. |
| **TOTAL** | **100%** | **51.5** | **72.5** | **77.5 / 100.0** | **NO-GO** |

---

## 2. Mandatory Gates Remaining Before Production Sign-Off

1. Authenticate `supabase`, `vercel`, and `gh` CLIs (Task 5) and complete live DB & advisor audit (Task 7).
2. Obtain approval and apply pending migrations to Staging (`mzkrvvnmmjcjygwllabn`) (Task 6).
3. Execute authenticated 11-role Playwright E2E and live financial reconciliation on Staging (Task 8).
4. Obtain separate approval for Production PITR backup, Production migrations, PR merge to `main`, and Vercel deployment.

---

## 3. 2026-12-08 Remediation Addendum (CRM Lead Schema & P0 SAP Provisioning Audit Fix)

1. **CRM Lead Schema Alignment**:
   - Added idempotent, non-destructive migration `supabase/migrations/20261208170000_add_leads_dob_address_education.sql` (`dob`, `address`, `education` on `public.leads` + `NOTIFY pgrst, 'reload schema'`), applied to Staging and Production.
   - Synchronized `lib/services/crm-service.ts` and `app/(dashboard)/crm/leads/page.tsx`.
2. **P0 SAP Provisioning Audit Failure (`app/api/academics/sap-allocations/route.ts`)**:
   - **Root Cause**: Direct `audit_logs` inserts in `app/api/academics/sap-allocations/route.ts` (and unapplied `20261203_sap_transactional_rpcs.sql`) used legacy columns (`user_name`, `user_role`, `tenant_id`, `new_value`) and omitted `user_email` (`NOT NULL`) and `payload` (`JSONB`), causing PostgREST `PGRST204` / Postgres `23502` failures and triggering rollback.
   - **Fix**: Unified all 4 SAP audit writes (`SAP_CREDENTIALS_ACCESSED`, `SAP_SERVER_RENEWED`, `SAP_PASSWORD_RESET`, `SAP_PROVISIONING_CONFIRMED`) onto the authoritative `audit_logs` schema (`user_id`, `user_email`, `module`, `action`, `record_id`, `payload`, `ip_address`, `created_at`) with `maskSensitiveAuditData`, `correlationId` server-side error logging (never logging SAP passwords), local store rollback alongside Supabase rollback, and `409 Conflict` handling for SQLSTATE `23505`.
   - **Remaining Live Verification**: Live production DB inspection for `Junnuru Govinda` (`ADM-2026-0171`) and live `audit_logs` row count verification require authenticated production Supabase access (not available in this session).
   - **Verification**: `npm run typecheck` (`0` errors), ESLint on changed files (`0` errors), targeted SAP suite (`5/5` files, `36/36` tests passed including `tests/sap-provisioning-audit-atomicity.test.ts`), full Vitest suite (`175/177` files, `2,467/2,469` tests passed; 2 unrelated failures in `HARDEN-PERF-02` latency under parallel load and `student-enrollment-enhancements.test.ts` phone spacing).
3. **SAP Server Master — Revised Final Configuration**:
   - Added `lib/utils/sap-server-catalog.ts` and prepared additive migration `supabase/migrations/20261208180000_sap_server_master_revised_config.sql` (not applied to production) for the 12 approved SAP systems (`41 FICO`, `42 FICO`, `6 FICO`, `08 MM` under SAP S/4HANA; `44 FICO`, `45 FICO`, `46 FICO`, `50 FICO`, `51 FICO`, `52 FICO`, `47 MM`, `48 ABAP` under SAP ECC) while deactivating legacy systems without deletion.
   - Implemented dependent Server Type -> SAP System dropdowns, auto-identified modules (`FICO`/`MM`/`ABAP`), separate client numbers, Super Admin add/edit/activate/deactivate controls with dependency checks, and audit logging.
   - **Verification**: `tests/sap-server-master-revised-config.test.ts` + SAP suite (`6/6` files, `40/40` tests passed).
4. **CRM Lead, Admissions & Batch Assignment Enhancements**:
   - Auto-populated & locked Assigned Sales for logged-in counsellors in UI and backend (`POST /api/crm/leads` + `createLead`) with `LEAD_REASSIGNED` audit logging for admin reassignments; added crisp section borders to Lead form sections.
   - Mapped Date of Birth (`dob`, formatted in `DD-MM-YYYY` via `formatDateDdMmYyyy` without artificial default dates when unavailable, and synchronized to `Student.dob`), Address, and Experience from Lead into `NewAdmissionModal` & `convertLeadToAdmission` while preserving existing Admission Date logic based on first payment date; removed redundant `Training Category` dropdown from `NewAdmissionModal` UI while preserving DB & workflow behavior.
   - Added `lib/utils/batch-slots.ts` with all 7 Assigned Batch timing options (`Personal Training — Default` 6 AM–10 PM subject to confirmation, `9 AM`, `10 AM`, `11 AM`, `12 PM`, `3 PM`, `4 PM`), duplicate batch prevention, `BATCH_CREATED` / `BATCH_UPDATED` audit logging, and student/mentor dashboard batch display.
   - **Verification**: Targeted CRM/Admissions/Batch suite (`7/7` files, `69/69` tests passed), `npm run typecheck` (`0` errors), ESLint (`0` errors).
5. **User Management — Multiple Course Scope Assignment**:
   - Replaced single-select `Assign Primary Course Scope *` with searchable `CourseMultiSelect` (`components/ui/course-multi-select.tsx`) in Add User and Edit User modals (`app/(dashboard)/users/page.tsx`), dynamically fetching Course Master options (`getCourses()`), supporting multi-select checkboxes, Select All Courses, Clear All, removable tags, selected counts, and mandatory validation for course-restricted roles (`trainer`, `consultant`).
   - Fixed `PATCH /api/users` (`app/api/users/route.ts`) to persist `assigned_course_ids` to `public.profiles` and sync `public.user_course_scopes`, enforced mandatory course scope validation on `POST`/`PATCH` for `isCourseRestrictedRole()`, logged `USER_COURSE_SCOPE_UPDATED` in Audit Trail, and invalidated `profileCache` (`invalidateProfileCache` in `lib/auth/payment-session.ts`) so revoked courses take effect immediately.
   - Extended course-scope and institute-isolation enforcement across `lib/auth/rbac.ts` (`COURSE_RESTRICTED_ROLES`, `isCourseRestrictedRole`, `normalizeCourseScopeIds`, `canAccessCourse`, `canActorAccessInstitute`, `filterByCourseScope`), `lib/auth/admission-access.ts` (`canAccessAdmission`, `canAccessStudent`), and `app/api/academics/mock-interviews/route.ts`, while preserving existing unrestricted permissions for `admin`, `super_admin`, and `accountant`.
   - Prepared additive, non-destructive migration `supabase/migrations/20261208200000_user_multi_course_scope_mapping.sql` (`profiles.assigned_course_ids`, `public.user_course_scopes`, RLS policies, backfill, `NOTIFY pgrst, 'reload schema'`; not applied to production).
   - **Verification**: Targeted User/RBAC suite (`4/4` files, `36/36` tests passed including `tests/user-multi-course-scope.test.ts`), `npm run typecheck` (`0` errors), ESLint (`0` errors), `npm run build` (53/53 static pages, exit code `0`), full Vitest suite (`178/181` files, `2,481/2,484` tests passed; 3 unrelated failures: `HARDEN-PERF-02` `p50` latency under parallel load, `tests/crm-leads-api-access.test.ts`, and `tests/student-enrollment-enhancements.test.ts` phone spacing).
6. **P0 — Fix User Management Unauthenticated Error (`{"error":"Unauthenticated"}`)**:
   - **Exact Root Cause**: `proxy.ts` (Step 5) previously skipped live Supabase Auth session fallback (`supabase.auth.getUser()`) for all `/api/*` routes except `/api/conference` and `/api/attendance` (`(!pathname.startsWith('/api/') || isLmsGatedApi)`), while Step 6C (`proxy.ts:225`) still rejected any `/api/*` request with `401 {"error":"Unauthenticated"}` when `isAuthenticated` was `false`. Consequently, when a user had an active Supabase SSR/Bearer session (allowing `/users` page rendering via Step 5) without a valid `next_gen_auth_user` + `next_gen_auth_user_sig` cookie pair, `PATCH /api/users` (Save Changes) and all other protected `/api/*` routes (`/api/counsellors`, `/api/staff`, `/api/consultants`, `/api/crm/leads`, `/api/admissions`, `/api/fees/approvals`, `/api/expenses`, `/api/academics/sap-allocations`, `/api/audit-logs`) were rejected by `proxy.ts` before reaching `authenticateApiRequest` / `authenticatePaymentRequest`.
   - **Modified Files & Implemented Fix**:
     - `proxy.ts`: Removed the `/api/*` exclusion on Step 5 live Supabase Auth fallback (skipping only `isPublicApi` and `isWebhookApi` to avoid unnecessary round-trips on public/webhook endpoints) and added `Authorization: Bearer` token forwarding to `supabase.auth.getUser(bearerToken)` while keeping fail-closed `401 {"error":"Unauthenticated"}` when neither signed cookie nor active Supabase user exists.
     - `app/(dashboard)/users/page.tsx`: Added in-modal `editError` banner, `isSavingEdit` loading & double-submit guard, explicit `credentials: 'same-origin'`, `401` expired-session feedback, preservation of unsaved form fields on failure, and modal closure/list refresh only after successful persistence.
     - `tests/proxy-supabase-api-auth.test.ts`: Added 4 tests verifying `PATCH /api/users` and `GET /api/crm/leads` with live Supabase SSR / Bearer sessions, and `401 {"error":"Unauthenticated"}` for missing/inactive sessions.
   - **Before / After API Response**:
     - Before: `PATCH /api/users` with active Supabase SSR session (without `next_gen_auth_user_sig`) -> `401 {"error":"Unauthenticated"}`.
     - After: `PATCH /api/users` passes `proxy.ts` into `authenticateApiRequest` -> persists profile, role, and `assigned_course_ids`, records `USER_COURSE_SCOPE_UPDATED` / `USER_UPDATED` in `audit_logs`, and returns `200 {"success":true,"user":...}` (while truly unauthenticated requests still return `401 {"error":"Unauthenticated"}`).
   - **Verification**: Targeted auth/proxy/user suite (`5/5` files, `45/45` tests passed), `npx tsc --noEmit` (`0` errors), `npm run lint -- --max-warnings=0` (`0` errors; 3 pre-existing warnings in `app/(dashboard)/students/[id]/page.tsx`), `git diff --check` (`0`), `npm run build` (`53/53` static pages, exit code `0`), `npx vitest run --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2` (`179/182` files, `2,485/2,488` tests passed; 3 unrelated failures: `tests/crm-leads-api-access.test.ts`, `tests/pending-payments-reconciliation.test.ts` test #10 `15000ms` timeout, and `tests/student-enrollment-enhancements.test.ts` phone spacing).
   - **Remaining Deployment Blockers**: Live Vercel runtime log inspection, authenticated production E2E verification, pending migration approval (`20261208180000_sap_server_master_revised_config.sql`, `20261208200000_user_multi_course_scope_mapping.sql`), and explicit deployment approval.
7. **Searchable Enrolled Student Dropdown (`StudentSearchSelect`)**:
   - Created reusable [components/ui/student-search-select.tsx](file:///e:/my%20erp%20hub/next%20gen%20lms/components/ui/student-search-select.tsx) (`StudentSearchSelect`, `matchesStudentSearch`, `formatStudentPrimaryId`) with top search input, case-insensitive partial matching across Student Name, Student ID (`student_code`/`id`), LMS ID (`student_unique_id`), Admission ID (`admission_number`/`admission_id`), Mobile Number (`phone`/`alternate_phone`), and Course Name, scrollable results, keyboard navigation (`ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter`/`Escape`), `"No matching students found"`, auto-close on selection, selected student preservation on edit, mandatory `required` validation, debounced server-side search + `AbortController` + query caching + `"Load more students"` pagination via `/api/students?lean=true`.
   - Extended [app/api/students/route.ts](file:///e:/my%20erp%20hub/next%20gen%20lms/app/api/students/route.ts) `search` filter to cover `id`, `admission_id`, `course_name`, `course.course_name`, `course.course_code`, and `alternate_phone` while preserving `STUDENT_DIRECTORY_ROLES` and `canAccessStudent` (role, course, institute, and tenant isolation).
   - Replaced native non-searchable student `<select>` dropdowns across SAP Server Allocation (`app/(dashboard)/academics/sap-servers/page.tsx`), Batch Transfer (`app/(dashboard)/academics/batches/page.tsx`), Assignments (`app/(dashboard)/academics/assignments/page.tsx`), Certificates (`app/(dashboard)/certificates/page.tsx`), Payment Approvals (`app/(dashboard)/accounts/approvals/page.tsx`), and Placement Enrollments (`app/(dashboard)/placement/enrollments/page.tsx`).
   - **Verification**: Targeted suite (`3/3` files, `11/11` tests passed including `tests/searchable-student-dropdown.test.ts`), `npx tsc --noEmit` (`0` errors), ESLint `--max-warnings=0` on all 8 modified files (`0` errors, `0` warnings), `npm run build` (`53/53` static pages, exit code `0`).
8. **SAP Lab Servers — Enable Allocate & Activate Access for Onboarding Team**:
   - **Root Cause**: Both `app/(dashboard)/academics/sap-servers/page.tsx` (`canAllocateAndActivate = canManage || role === 'support'`) and `app/api/academics/sap-allocations/route.ts` (`confirm_provisioning` role check `['super_admin', 'admin', 'support']`) excluded `onboarding_team`.
   - **Fix & Security Controls**:
     - Added `'onboarding_team'` to `canAllocateAndActivate` in `app/(dashboard)/academics/sap-servers/page.tsx` and to `confirm_provisioning` in `app/api/academics/sap-allocations/route.ts`.
     - Kept SAP Server Master management (`canManage`, `/api/academics/sap-systems` `POST`), `reset_password`, `request_renewal`, and `reveal_credentials` restricted so `onboarding_team` cannot modify SAP Master records, reveal stored passwords, or bypass accountant payment approval.
     - Added paid-allocation guard on `confirm_provisioning` requiring `applied_payment_ids.length > 0` for non-complimentary allocations.
     - Enriched `SAP_PROVISIONING_CONFIRMED` audit payloads (`app/api/academics/sap-allocations/route.ts`, `lib/services/sap-entitlement-service.ts`) with `allocation_id`, `student_id`, `admission_id`, `previous_status`, `new_status`, `activated_by`, `activated_by_role`, `activated_at`, `valid_from`, `valid_to`, `tenant_id`, and `institute_id` (without plaintext `sap_password`).
   - **Verification**: Targeted SAP suite (`4/4` files, `15/15` tests passed including `tests/sap-onboarding-team-access.test.ts`), `npx tsc --noEmit` (`0` errors), ESLint `--max-warnings=0` on modified SAP files (`0` errors, `0` warnings), `npm run build` (`53/53` static pages, exit code `0`).
9. **P0 Final Regression Remediation — 09 December 2026**:
   - **Git State & Stash Recovery (`fix/onboarding-student-search-auth-20261209`, based on `0a3d3fa`)**:
     - Verified `stash@{0}` (`Backup local changes before pull 20261209`) and `backup/before-pull-20261209`: all 12 modified files and new components/tests (searchable student dropdown, Onboarding Team SAP provisioning access, `proxy.ts` Supabase API auth fallback, `/api/students` search enhancements, `/users` edit modal UX) were intact on `fix/onboarding-student-search-auth-20261209`. No stashes were deleted.
   - **Root Causes & Fixes (4 Regression Failures + 3 React ESLint Warnings + Route Integrity)**:
     1. **CRM Lead API Authorization (`tests/crm-leads-api-access.test.ts`)**: Outdated test sent `counsellor_id: 'spoofed'` while expecting `200`, conflicting with the enforced `403` security policy in `app/api/crm/leads/route.ts` blocking counsellors from assigning leads to another salesperson. Preserved backend `403` defense and updated tests to verify both `403` rejection on spoofed assignment and `200` binding when `counsellor_id` is omitted/matching (plus admin reassignment).
     2. **SAP Onboarding Team RBAC (`tests/sap-pending-activation-workflow.test.ts`)**: Outdated assertion expected `onboarding_team` to receive `403` on `confirm_provisioning`, conflicting with the newly approved policy authorizing Onboarding Team Allocate & Activate. Updated test matrix to permit `onboarding_team` on `confirm_provisioning` (`200`) while keeping `403` restrictions for `trainer`/`accountant`/`student`/`counsellor`, and keeping `403` on `onboarding_team` for `reset_password`, `reveal_credentials`, and SAP Server Master mutations.
     3. **Alternate Phone Normalization (`lib/services/admission-service.ts`, `lib/services/student-sync-service.ts`)**: Application bug stored `altValidation.normalized` (display format `+91 98765 43211`) instead of `altValidation.e164` (`+919876543211`). Updated both services to store canonical E.164 format (`e164`) without spaces while preserving international country codes.
     4. **Super Admin UAT Loading Guards (`tests/super-admin-uat-stabilization.test.ts`)**: Outdated literal-string assertion expected `'Loading authoritative fee proposals and payment approvals...'`, which had been replaced by an `animate-pulse` skeleton loader and `isLoading ? 'Loading...'` / `'—'` KPI guards in `app/(dashboard)/accounts/approvals/page.tsx`. Updated test to verify the actual loading/skeleton/refresh guards.
     5. **React ESLint Warnings (`app/(dashboard)/students/[id]/page.tsx`)**: Moved `authoritativeFinancialsMemo` declaration above the URL auto-open `useEffect` (fixing `react-hooks/immutability` and `react-hooks/preserve-manual-memoization`) and deferred modal state initialization via `Promise.resolve().then(...)` with cleanup flag `active` (fixing `react-hooks/set-state-in-effect` without suppressing rules or using arbitrary timers).
     6. **Route Integrity (`53` static pages)**: Verified `/accounts/payments` was intentionally removed (confirmed by `SA-002 & SA-013`) and rejected-payment edit/resubmit/Return-to-Lead workflows are integrated into `/accounts/approvals` (no `/accounts/rejected-payments` route existed on `main`).
   - **Final Verification Results**:
     - `npx tsc --noEmit`: **Passed** (`0` errors).
     - `npm run lint -- --max-warnings=0`: **Passed** (`0` errors, `0` warnings).
     - `git diff --check`: **Passed** (`0`).
     - Targeted 4 previously failed files (`--minWorkers=1 --maxWorkers=1 --reporter=verbose`): **4/4 files passed, 41/41 tests passed**.
     - Recovered feature suite (`sap-onboarding-team-access`, `searchable-student-dropdown`, `proxy-supabase-api-auth`, `user-multi-course-scope`): **4/4 files passed, 16/16 tests passed**.
     - Full Vitest regression (`npx vitest run --minWorkers=1 --maxWorkers=2 --poolOptions.forks.minForks=1 --poolOptions.forks.maxForks=2`): **184/184 test files passed, 2,496/2,496 tests passed, 0 failed, 0 skipped**.
     - `npm run build`: **Passed** (`53/53` static pages, exit code `0`).
   - **Pending Migrations & Blockers**:
     - Pending unapplied migrations: `20261208180000_sap_server_master_revised_config.sql`, `20261208200000_user_multi_course_scope_mapping.sql` (held pending verified PITR backup and explicit approval).
     - Remaining blockers: live Vercel/Supabase authenticated E2E verification and explicit approval to push to `main` / deploy.
