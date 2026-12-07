# Final Consolidated Enterprise Audit — Next-Gen LMS & CRM

**Audit date:** 2026-12-05  
**Source revision:** `main` / `7a41a2d75b1acccc37f4230bb717f4070f56d188`  
**Decision:** **NO-GO for production sign-off**  
**Mode:** Read-only database audit; static source review; no migrations or fixes applied.

## Executive decision

Production sign-off is **NO-GO**. This decision does not assert that production is currently compromised. It reflects (a) the user-reported staging tables with RLS disabled and anonymous/authenticated SELECT grants, (b) source-level storage, SAP transaction, and preview-environment risks, and (c) the inability in this environment to independently verify the live production schema, policies, advisor findings, deployed commit, or backup/restore posture.

No Supabase MCP tools were exposed after tool discovery; the available MCP tools were GitHub-only. Therefore, live observations below are explicitly attributed to the user and must not be read as independently reproduced by this audit. No credentials or API keys were read or disclosed. `.env` inspection was limited to extracting the Supabase project reference and preview environment flags. No code fixes, database writes, migrations, data changes, emails, or payment notifications were performed.

### Evidence classes

- **Source-verified:** inspected in the current `main` worktree; not proof that the same source is deployed.
- **User-reported live:** provided in the request; not independently queried here.
- **Prior-audit carry-forward:** documented in the existing audit files; not re-probed during this continuation.
- **Blocked:** requires read-only access to the named live Supabase project, Vercel configuration, or an approved test identity.

## Live database evidence supplied by the user

| Environment | Project reference | Reported state |
|---|---|---|
| Production | `tgohtdzwehhjfahtgovq` | Active/healthy; 53 public tables; RLS enabled on all 53 |
| Staging | `mzkrvvnmmjcjygwllabn` | Active/healthy; 53 public tables; RLS enabled on 46; 7 tables have RLS disabled |

The user also reports that **all seven staging tables with RLS disabled grant SELECT to both `anon` and `authenticated`**. Their names, row contents, other privileges, and whether the tables hold sensitive data were not supplied. Treat this as a staging exposure requiring immediate identification and external verification; do not infer that production has the same state.

## Workstream status

| # | Audit check | Status | What is and is not established |
|---:|---|---|---|
| 1 | Production/staging schema comparison | **BLOCKED** | Both are reported to have 53 public tables, but table/column/constraint/index/policy/function definitions were not retrieved for either environment. Equal table counts do not establish schema parity. |
| 2 | Security, performance, health advisors | **BLOCKED** | Supabase Advisor output and live query-health metrics were unavailable. “Active and healthy” is user-reported only. |
| 3 | RLS policies and table permissions | **FAIL in staging / partial in production** | User-reported staging RLS/grant gap above. Production RLS-enabled count is reported; policy contents and table grants remain unverified. |
| 4 | Cross-tenant and cross-institute isolation | **PARTIAL / BLOCKED live** | Migrations contain tenant boundaries and source includes tenant-scoped workflows; a dashboard service-role data-scope risk is source-verified below. No live role/tenant isolation test was run. |
| 5 | Foreign keys, constraints, indexes | **PARTIAL / BLOCKED live** | Static migrations include unique constraints, FKs, and indexes, including admission/onboarding controls. Actual production/staging definitions and data violations were not checked. |
| 6 | Functions, RPCs, triggers | **PARTIAL / BLOCKED live** | Static SQL reviewed. Migration application state and live function/trigger inventory are unknown. SAP renewal SQL has a source-level type mismatch (finding SAP-02). |
| 7 | SECURITY DEFINER and execution permissions | **PARTIAL / BLOCKED live** | Several helpers explicitly set search paths and restrict execution. New SAP RPC definitions do not explicitly revoke default PUBLIC execution; the migration says it is prepared for separate approval, and local API config does not expose `crm_private`. No live exploitability is established. |
| 8 | Storage bucket security | **FAIL / BLOCKED live** | Source has an unauthenticated signing endpoint and a broken generic live-storage client path. Bucket privacy/policies in production/staging were not queried. |
| 9 | Migration history/schema drift | **BLOCKED live** | 47 SQL migration files exist locally; no remote migration ledger was available. Local files cannot prove which migrations are applied. |
| 10 | Payment integrity/duplicate prevention | **PARTIAL** | Idempotency and unique receipt/payment identifiers exist in source/migrations; SAP persistence is not atomic with payment approval, and idempotency operation scope differs between code and schema. Live duplicate checks were not run. |
| 11 | Admissions/onboarding | **PARTIAL** | Source includes atomic admission-number allocation, admission idempotency, onboarding uniqueness, and checklist-gated LMS access. Focused local tests passed; live workflow and records were not inspected. |
| 12 | SAP allocation/payment consumption | **FAIL / BLOCKED live** | The payment handler performs SAP persistence after the payment transaction, and the prepared renewal RPC treats a JSONB column as a SQL array. Applied state and live allocations/payments are unknown. |
| 13 | Dashboard reconciliation | **PARTIAL / BLOCKED live** | Local dashboard tests passed. Service-role queries omit tenant filters for some data; the aggregator counts global open jobs and returns the fetched course list. Live cross-tenant effects were not tested. |
| 14 | Authentication/RBAC | **PARTIAL / BLOCKED live** | Middleware has a dot-path early bypass; prior audit reports additional handler-level auth/rate-limit issues. Focused onboarding auth tests passed locally; production role tests were not run. |
| 15 | Backup/recovery readiness | **BLOCKED** | No Supabase backup/PITR configuration, retention evidence, or restore drill was available. The application backup endpoint is not proof of managed database recovery readiness. |
| 16 | Production deployment readiness | **NO-GO** | Production deployed SHA/config, schema drift, advisor results, backup readiness, and staging cleanup are not verified; source has open P1 risks. |

## Findings

### DB-01 — Staging tables are readable with RLS disabled

- **Severity:** P1
- **Affected environment:** Staging only, based on supplied evidence
- **Affected table/module:** Seven public tables; exact names not supplied
- **Evidence:** User-reported live check: 7/53 staging public tables have RLS disabled and all seven grant SELECT to `anon` and `authenticated`. Not independently reproduced in this environment.
- **Root cause:** RLS is disabled while Data API read privileges remain granted.
- **Business impact:** Anonymous or signed-in clients may read all rows those grants expose. Impact could include cross-tenant, student, financial, or operational data if any affected table contains it; table contents are unknown.
- **Recommended remediation:** First identify all seven names and data classifications. Under separate approval, revoke unnecessary `anon`/`authenticated` privileges; enable RLS and add least-privilege policies before restoring required access. Do not blanket-enable policies without testing the intended app flows.
- **Verification test:** Run the RLS/grant inventory query in the external verification section. Then, with approved test identities, verify anonymous reads return no rows/permission denied and that authorized same-tenant reads work while cross-tenant reads do not. Do not use production data for test writes.

### ENV-01 — Preview environment points at production Supabase

- **Severity:** P1
- **Affected environment:** Preview/staging configuration; production risk is indirect
- **Affected file/module:** `.env.preview`, `.env.example`, `middleware.ts`, `lib/supabase/db.ts`
- **Evidence:** A credential-safe local inspection found `.env.preview` has `NEXT_PUBLIC_APP_ENV=staging` while its Supabase project reference is the production ref `tgohtdzwehhjfahtgovq`; `.env.example` also has that production ref. `.env.local` points to staging. `middleware.ts` constructs a Supabase SSR client directly from `NEXT_PUBLIC_SUPABASE_URL`; unlike `isLiveSupabaseEnabled()` in `lib/supabase/db.ts`, this middleware setup does not apply the staging/production blocklist guard.
- **Root cause:** Preview/example configuration uses a production project reference, with inconsistent enforcement between middleware and server database helpers.
- **Business impact:** Preview authentication may contact production Auth; server code paths using the guarded helper may instead fail closed. Either outcome creates environment confusion, risks testing against production identities, and may block preview workflows. The actual Vercel Preview variables and deployed behavior were not inspected.
- **Recommended remediation:** Replace the preview Supabase URL/key configuration with staging-only values in all preview sources, remove live production values from example configuration, and apply one shared fail-closed environment guard to middleware and server clients. Keep real keys out of repository files.
- **Verification test:** In the Vercel Preview environment, safely log only the parsed project reference (never keys); verify it equals the staging reference. Verify middleware, login, and API requests do not contact production, while production deployment still targets production. Confirm no secrets are present in tracked files.

### STORAGE-01 — Generic storage helper cannot use the live Supabase Storage API

- **Severity:** P1
- **Affected environment:** Any deployment using the generic storage helper; live effect not runtime-tested
- **Affected table/module:** `lib/supabase/db.ts`, `lib/services/storage-service.ts`, `/api/upload`, `lib/services/pdf-service.ts`
- **Evidence:** `getDb()` returns a wrapper containing `from` and `auth`, but no `storage` property. `storage-service.ts` calls `getDb().storage` for upload, signed URL creation, deletion, bucket listing, and public URLs. `uploadFile()` catches storage errors and returns a mock/local URL with `isMock: true` rather than failing. The catch makes a live-storage integration failure success-shaped.
- **Root cause:** Storage APIs are called on the RLS query-builder wrapper rather than a Supabase client that exposes `.storage`, followed by a silent simulation fallback.
- **Business impact:** Generic documents, resumes, assignments, and generated PDFs may appear uploaded while not being durably stored in Supabase; links/deletions can fail or point to simulated resources. Specific endpoints that use `createAdminClient().storage` are separate and are not covered by this finding.
- **Recommended remediation:** Use the correct authenticated/admin Supabase Storage client for each server-side operation, retain bucket/object authorization, and surface live-storage failures rather than returning mock success. No fix was made pending approval.
- **Verification test:** Add a unit test with an injected Storage client asserting upload/read/delete behavior and that a live failure is returned as an error. For external read-only verification, inspect existing known objects and their bucket policies; do not upload or delete objects during this audit.

### STORAGE-02 — Unauthenticated endpoint mints signed storage URLs

- **Severity:** P1 (unauthenticated signing is source-verified; private-object disclosure is not established)
- **Affected environment:** Any deployment built from this source
- **Affected file/module:** `app/api/storage/signed-url/route.ts`, `app/api/storage/signed/route.ts`, `middleware.ts`, `lib/services/storage-service.ts`
- **Evidence:** Both `GET` and `POST` in `/api/storage/signed-url` have no handler authentication/authorization. Middleware classifies every path beginning `/api/storage/signed` as public, which includes `/api/storage/signed-url`. The helper signs arbitrary paths for configured buckets other than `payment-proofs`; when its live Supabase call fails, it falls back to HMAC signing with a source-defined default secret. The download route attempts an anonymous Supabase download and can return verification metadata if download fails. Therefore, actual private-object read access is **not proven** and depends on live bucket privacy/policies.
- **Root cause:** Public route prefix overlaps the signing endpoint; no object ownership/tenant check; fallback signing secret is shared in source.
- **Business impact:** Anonymous callers can obtain valid application signatures for arbitrary configured bucket/path pairs. This creates a credentialed-looking access path and may expose content if any target bucket/object is public or otherwise readable. It also makes audit and incident attribution unreliable. No live object access was attempted.
- **Recommended remediation:** Authenticate both handlers; authorize bucket/path against the requesting user, tenant, and object relationship; remove the default secret and fail closed if secret configuration is absent; narrow middleware’s public exception to the exact download route. Keep payment proofs on their dedicated authenticated endpoint.
- **Verification test:** Unauthenticated signing requests must return 401; cross-tenant object requests must return 403; valid authorized reads should be short-lived. Test with existing staging objects and test identities only; do not create or delete objects.

### STORAGE-03 — Onboarding documents are configured as a public bucket

- **Severity:** P1 conditional configuration risk
- **Affected environment:** Any environment where the bucket is provisioned with the source configuration
- **Affected table/module:** `lib/services/storage-service.ts` (`documents`), onboarding UI
- **Evidence:** `STORAGE_BUCKETS.documents` has `public: true`, while its description identifies government IDs, marksheets, degrees, and other student verification documents. The onboarding UI uses `bucket="documents"`. `ensureStorageBuckets()` creates missing buckets using that `public` flag, but no caller was found in the inspected `app`/`lib` source. Existing live bucket privacy was not queried.
- **Root cause:** Sensitive onboarding data is mapped to a bucket configuration marked public.
- **Business impact:** If that bucket exists as public, object URLs may bypass application-level identity checks and expose student PII. This is not confirmed as a live exposure because the provisioning function has no discovered caller and remote bucket state is unknown.
- **Recommended remediation:** Set the documents bucket private, define tenant/owner-aware storage policies, and verify any already-existing bucket’s `public` flag before release. Do not rely on obscurity of object paths.
- **Verification test:** Query `storage.buckets` and `storage.objects` policies in both projects; unauthenticated retrieval of a known non-public test document must be denied. Do not upload, modify, or remove objects during the audit.

### SAP-01 — Payment approval and SAP allocation persistence are separate commits

- **Severity:** P1
- **Affected environment:** Live Supabase mode; deployment behavior not runtime-tested
- **Affected file/module:** `app/api/fees/payments/route.ts`, `public.sap_server_allocations`
- **Evidence:** The `SERVER_FEE` approval path completes `paymentTransaction()` first, then performs a separate `sap_server_allocations` upsert. Its failure is caught and logged as a warning; the approved payment response continues.
- **Root cause:** SAP allocation persistence is outside the authoritative payment transaction/RPC, and failure does not roll back or mark the payment for reconciliation.
- **Business impact:** A payment can be approved while the associated SAP allocation/consumed-payment state is absent or stale. This can cause paid access not to activate, enable duplicate consumption on retry, or leave financial and service records inconsistent.
- **Recommended remediation:** After approval, persist payment consumption and allocation state in one database transaction/RPC with row locks and a unique consumption constraint; surface failure as a reconciliation-required state. Obtain approval before implementing or applying migrations.
- **Verification test:** Inject allocation persistence failure and prove approval cannot appear fully successful with divergent state. Concurrently attempt to consume one payment for two allocations and assert exactly one succeeds. Use a disposable staging fixture only after approval.

### SAP-02 — Prepared renewal RPC treats a JSONB field as a SQL array

- **Severity:** P1 conditional on migration/RPC use
- **Affected environment:** Any environment where both relevant migrations are applied and the renewal RPC is invoked
- **Affected file/module:** `supabase/migrations/20261203134700_sap_entitlements_and_renewals.sql`, `supabase/migrations/20261203_sap_transactional_rpcs.sql`
- **Evidence:** The entitlement migration defines `sap_server_allocations.applied_payment_ids` as `jsonb DEFAULT '[]'::jsonb`. The prepared `renew_sap_allocation_tx` uses `applied_payment_ids @> ARRAY[p_payment_id]::text[]` and `array_append(..., p_payment_id)`, which are array operations, not JSONB operations. The RPC migration header says it is prepared for separate approval and is not executed automatically; live application state is unknown.
- **Root cause:** Column type and RPC expression types disagree.
- **Business impact:** If invoked against the JSONB schema, the renewal call is expected to fail at runtime when the mismatched operator/function is evaluated, preventing renewal/payment consumption.
- **Recommended remediation:** Align the column and operations: either use JSONB containment/append functions consistently or migrate the column to `text[]` with a reviewed data-preserving migration. Confirm the chosen representation in both environments before approval.
- **Verification test:** In a disposable PostgreSQL test database, create the exact schema from the migration pair and execute the renewal RPC with a fixture payment; assert a successful JSONB/array-consistent update and duplicate-consumption rejection. Do not execute this against production or staging as part of this read-only audit.

### IDEMP-01 — Durable idempotency key scope differs from the in-memory scope

- **Severity:** P2
- **Affected environment:** Live mode and local fallback
- **Affected file/module:** `lib/services/idempotency-service.ts`, `supabase/migrations/20261125_idempotency_keys.sql`
- **Evidence:** The in-memory key includes tenant, actor, **operation**, and key. The database primary key is `(tenant_id, actor_id, key)` and does not include operation. On a database conflict, the lookup filters by tenant, actor, and key but not operation, and does not reject a different stored operation.
- **Root cause:** The operation is part of the application’s logical identity but not part of the durable uniqueness/read predicates.
- **Business impact:** Reusing a key across two operations for the same actor/tenant can block the second operation or replay a prior operation’s result; in-memory and database behavior can differ. This is not evidence that duplicate payments have occurred.
- **Recommended remediation:** Choose and document one contract. Either make keys globally unique per actor/tenant and reject operation mismatch, or include `operation` in the durable key and every select/update/delete predicate.
- **Verification test:** Use one actor/tenant/key with same payload across two operation names; assert deterministic conflict or independent results per the chosen contract, including concurrent requests on separate processes.

### DASH-01 — Service-role dashboard reads do not scope every module by tenant

- **Severity:** P2
- **Affected environment:** Live Supabase mode; actual tenant exposure not runtime-tested
- **Affected file/module:** `app/api/dashboard/metrics/route.ts`, `lib/services/dashboard-aggregation-service.ts`
- **Evidence:** The route uses `createAdminClient()` and queries `courses`, `batches`, `batch_students`, and `job_openings` without tenant predicates. Only `expenses` is filtered in the query. The aggregation helper counts all open `jobOpenings`; the response returns all fetched course IDs/names. It does relationship-filter batches for non-default tenant/institute views, but does not apply that same scope to job openings or the course list. Whether those catalogs are intentionally shared is not established.
- **Root cause:** Privileged service-role queries bypass RLS and depend on downstream filtering that is incomplete for these modules.
- **Business impact:** A tenant-scoped dashboard may show other tenants’ course names and global open-job counts; broader row exposure is not established from the response shown.
- **Recommended remediation:** Decide which catalogs are global. Add explicit tenant/institute scope before aggregation and response for tenant-owned data; do not rely on RLS for a service-role client.
- **Verification test:** With two tenants containing distinct courses/jobs, call the dashboard as each tenant and assert no foreign course names or tenant-specific counts are included. Use isolated synthetic data only after approval.

### DB-FN-01 — Prepared SECURITY DEFINER SAP functions lack explicit execution ACLs

- **Severity:** P2 conditional risk; no live exploitability established
- **Affected environment:** Unknown until migration application and API exposure are checked
- **Affected file/module:** `supabase/migrations/20261203_sap_transactional_rpcs.sql`, `crm_private`
- **Evidence:** Two `SECURITY DEFINER` functions accept actor identity/role as parameters and write allocation credentials/audit rows; this migration contains no explicit `REVOKE EXECUTE`/`GRANT EXECUTE`. PostgreSQL grants function execution to PUBLIC by default unless changed. The earlier helper migration grants schema usage to `authenticated`; however local `supabase/config.toml` exposes only `public` and `graphql_public`, and the SAP RPC migration is labelled not automatically executed. Remote exposure/application is unknown.
- **Root cause:** The migration does not explicitly establish a least-privilege function ACL or bind supplied actor claims to `auth.uid()`/database role.
- **Business impact:** If the schema is exposed and migration applied, authenticated callers could have a route to invoke privileged operations without a verified actor/role check. This conditional risk must not be represented as a confirmed live vulnerability.
- **Recommended remediation:** Explicitly revoke execution from `PUBLIC`, `anon`, and `authenticated`; grant only to the intended service role; validate actor identity and role inside the function even for server-only use.
- **Verification test:** Inspect `prosecdef`, `proconfig`, and expanded ACLs in both databases. If exposed, test authenticated RPC invocation is denied and service-role invocation is constrained to valid authorized operations.

### AUTH-01 — Middleware bypasses authentication for any pathname containing a dot

- **Severity:** P1 conditional exposure
- **Affected environment:** Any deployment using the current middleware source
- **Affected file/module:** `middleware.ts`
- **Evidence:** The middleware returns `NextResponse.next()` before authentication whenever `pathname.includes('.')`. Whether this exposes a specific sensitive route depends on whether that route has its own handler-level authorization; prior audit records identify several handlers that relied on middleware.
- **Root cause:** A broad “static asset” heuristic treats any dotted route as a static file.
- **Business impact:** A protected dotted API/page path may skip middleware authentication and role checks. No live bypass request was made.
- **Recommended remediation:** Restrict the bypass to known static prefixes/extensions or configure the framework matcher to exclude actual static assets; maintain handler-level authentication on APIs.
- **Verification test:** For each protected route, request a dotted path without a session and assert 401/redirect; verify actual static assets remain accessible.

## Prior-audit carry-forward items

The existing files in this audit folder document the following open items. They are **not re-certified by this continuation**; verify current branch and deployed state before treating them as resolved or active:

- **P1:** Missing production security headers/wildcard CORS (prior live header evidence), API handlers without local auth, login rate limiting, `counsellor_lead` permission mismatch, bank-account tenant filtering, Institute Master persistence, and live-mode profile/student lookup issues.
- **P2:** `student_unique_sequences` migration absent from the audited `main` history; `sap_password` column ACL migration application unknown; PostgREST filter interpolation risk; dashboard role/scope concerns.
- See [06-SECURITY-AUDIT.md](./06-SECURITY-AUDIT.md), [04-DATABASE-INTEGRITY-AUDIT.md](./04-DATABASE-INTEGRITY-AUDIT.md), [05-FINANCIAL-RECONCILIATION.md](./05-FINANCIAL-RECONCILIATION.md), and [09-CONSOLIDATED-DEFECT-REGISTER.md](./09-CONSOLIDATED-DEFECT-REGISTER.md) for the original locations, evidence, and recommendations. No claim is made here that their live deployment status is current.
- Earlier summary files rated storage signing and preview isolation as P0. This continuation rates them P1 because private-object disclosure and actual deployed Preview behavior were not demonstrated; this is a severity reassessment, **not** a resolution or production approval.

## Focused test execution

Ran the following local Vitest suites against the repository test harness (not either Supabase project):

```text
tests/storage-security-verification.test.ts
tests/sap-pending-activation-workflow.test.ts
tests/financial-authoritative-persistence.test.ts
tests/admission-concurrency-atomicity.test.ts
tests/onboarding-api.test.ts
tests/dashboard-metrics.test.ts
```

**Result:** 6 files passed; 76 tests passed. The output included expected injected rollback/validation errors within tests. These results validate only the covered mocked/local behavior. They do **not** establish live RLS, storage bucket access, deployed middleware behavior, applied migrations, payment ledger consistency, or recovery readiness.

## Exact external read-only verification queries

Run each query independently against production and staging using Supabase MCP/Dashboard SQL (or an approved read-only connection). Compare normalized outputs offline. Do not run any `ALTER`, `CREATE`, `DROP`, `INSERT`, `UPDATE`, `DELETE`, migration, or seed operation during this audit.

### 1. Schema columns

```sql
SELECT table_name, ordinal_position, column_name, data_type, udt_name,
       is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
ORDER BY table_name, ordinal_position;
```

Also compare public views/materialized views and user-defined types, which are not represented by the columns query:

```sql
SELECT 'view' AS object_type, table_name AS object_name, view_definition AS definition
FROM information_schema.views
WHERE table_schema = 'public'
UNION ALL
SELECT 'materialized_view', c.relname, pg_get_viewdef(c.oid, true)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'm'
UNION ALL
SELECT CASE t.typtype WHEN 'e' THEN 'enum' ELSE 'domain' END,
       t.typname,
       CASE WHEN t.typtype = 'e'
            THEN (SELECT STRING_AGG(e.enumlabel, ',' ORDER BY e.enumsortorder)
                  FROM pg_enum e WHERE e.enumtypid = t.oid)
            ELSE format_type(t.typbasetype, t.typtypmod)
       END
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd')
UNION ALL
SELECT 'sequence', sequence_name,
       CONCAT_WS('|', data_type, start_value, min_value, max_value, increment, cycle_option)
FROM information_schema.sequences
WHERE sequence_schema = 'public'
UNION ALL
SELECT 'extension', e.extname, e.extversion
FROM pg_extension e
JOIN pg_namespace n ON n.oid = e.extnamespace
WHERE n.nspname = 'public'
ORDER BY 1, 2;
```

### 2. Constraints and indexes

```sql
SELECT 'constraint' AS object_type,
       n.nspname || '.' || c.relname || '.' || con.conname AS object_name,
       pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
UNION ALL
SELECT 'index',
       schemaname || '.' || tablename || '.' || indexname,
       indexdef
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY 1, 2, 3;
```

### 3. RLS flags, effective table privileges, and policies

```sql
SELECT n.nspname AS schema_name, c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls,
       r.role_name, p.privilege_type,
       has_table_privilege(r.role_name, c.oid, p.privilege_type) AS effective_privilege
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
                   ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS p(privilege_type)
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname, r.role_name, p.privilege_type;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

SELECT grantee, table_name, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
ORDER BY table_name, grantee, privilege_type;
```

### 4. Functions, SECURITY DEFINER, search paths, and execution ACLs

```sql
SELECT n.nspname AS schema_name, p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef AS security_definer, p.proconfig AS function_settings,
       pg_get_functiondef(p.oid) AS function_definition,
       COALESCE(grantee.rolname, 'PUBLIC') AS grantee,
       acl.privilege_type, acl.is_grantable
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl ON true
LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
WHERE n.nspname IN ('public', 'crm_private')
ORDER BY n.nspname, p.proname, arguments, grantee;
```

### 5. Triggers

```sql
SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name,
       pg_get_triggerdef(t.oid, true) AS definition,
       p.proname AS function_name
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_proc p ON p.oid = t.tgfoid
WHERE NOT t.tgisinternal AND n.nspname IN ('public', 'storage')
ORDER BY n.nspname, c.relname, t.tgname;
```

### 6. Storage bucket privacy and storage policies

```sql
SELECT id, name, public, file_size_limit, allowed_mime_types
FROM storage.buckets
ORDER BY id;

SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'storage'
ORDER BY tablename, policyname;
```

### 7. Applied migration history

```sql
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version;
```

Compare this result separately to the 47 local migration files. Report missing, remote-only, and ordering differences; do not apply anything during comparison.

### 8. Cross-tenant and institute referential checks

```sql
SELECT a.id AS admission_id, a.tenant_id AS admission_tenant,
       l.tenant_id AS lead_tenant, a.lead_id
FROM public.admissions a
JOIN public.leads l ON l.id = a.lead_id
WHERE COALESCE(a.tenant_id, 'default') <> COALESCE(l.tenant_id, 'default');

SELECT s.id AS student_id, s.tenant_id AS student_tenant,
       a.tenant_id AS admission_tenant, s.admission_id
FROM public.students s
JOIN public.admissions a ON a.id = s.admission_id
WHERE COALESCE(s.tenant_id, 'default') <> COALESCE(a.tenant_id, 'default');

SELECT tenant_id, institute_id, COUNT(*) AS row_count
FROM public.students
GROUP BY tenant_id, institute_id
ORDER BY tenant_id, institute_id;
```

Repeat institute distributions for admissions, leads, payments, receipts, onboarding cases, and SAP allocations where those columns exist. A missing column is a schema-drift result, not a reason to silently omit that module.

### 9. Duplicate prevention and SAP payment consumption

```sql
SELECT tenant_id, actor_id, key, COUNT(*) AS copies
FROM public.idempotency_keys
GROUP BY tenant_id, actor_id, key
HAVING COUNT(*) > 1;

SELECT tenant_id, transaction_reference, COUNT(*) AS copies,
       ARRAY_AGG(id::text ORDER BY id::text) AS payment_ids
FROM public.payments
WHERE transaction_reference IS NOT NULL
  AND BTRIM(transaction_reference) <> ''
GROUP BY tenant_id, transaction_reference
HAVING COUNT(*) > 1;

SELECT payment_id, COUNT(*) AS allocation_uses
FROM public.sap_server_allocations a
CROSS JOIN LATERAL jsonb_array_elements_text(
  COALESCE(a.applied_payment_ids, '[]'::jsonb)
) AS consumed(payment_id)
GROUP BY payment_id
HAVING COUNT(*) > 1;
```

### 10. Basic database health snapshot

```sql
SELECT current_database() AS database_name,
       current_setting('server_version') AS server_version,
       pg_postmaster_start_time() AS server_started_at,
       now() AS observed_at;

SELECT datname, numbackends, xact_commit, xact_rollback,
       deadlocks, conflicts, stats_reset
FROM pg_stat_database
WHERE datname = current_database();

SELECT schemaname, relname, n_live_tup, n_dead_tup,
       last_vacuum, last_autovacuum, last_analyze, last_autoanalyze
FROM pg_stat_user_tables
WHERE schemaname = 'public'
ORDER BY n_dead_tup DESC, relname;
```

SQL snapshots are not substitutes for Supabase Security/Performance Advisor output, service availability monitoring, backup configuration, or a restore drill. Retrieve those from each project’s Dashboard/Advisor and backup settings. No advisor result should be marked passed until collected.

## Required close-out gates before production GO

1. Identify and remediate the seven staging tables’ RLS/grant state under approved change control; then run anonymous, authenticated, and cross-tenant denial tests.
2. Correct preview environment isolation and verify the actual Vercel Preview and Production project references without disclosing keys.
3. Resolve or formally accept the storage signing and generic storage client risks; verify private bucket policies and documents-bucket privacy.
4. Make SAP payment approval/allocation consumption atomic and resolve the JSONB/array RPC mismatch before enabling renewal RPCs.
5. Compare complete schema, migration history, policies, grants, functions, triggers, and indexes across both projects.
6. Collect Security and Performance Advisor reports; review findings with remediation owner/severity.
7. Reconcile production financial totals and run authenticated role/tenant checks using approved test identities.
8. Verify managed backups/PITR/retention and complete a documented restore drill in a non-production environment.
9. Confirm the deployed Vercel commit equals the reviewed source and that builds, typecheck, and release smoke tests pass. Do not use prior local test results as live production verification.

**Approval gate:** No fixes or migrations were implemented. Obtain explicit approval before changing source, project configuration, live database policies, records, objects, or migration state.
