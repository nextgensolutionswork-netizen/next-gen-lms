import { createClient as createBrowserClient, SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from './admin';
import { createClient as createSessionClient, resolveSupabaseKey } from './client';
import { store } from '@/lib/services/data-store';
import {
  RlsAuthContext,
  resolveUserProfile,
  applyRlsSelectPolicy,
  checkRlsInsertPolicy,
  checkRlsUpdatePolicy,
  createAuthJwt,
  rlsContextStorage,
} from './rls';
import { UserProfile } from '@/types';

/**
 * Detects whether the current runtime is in a production environment.
 */
export function isProductionEnvironment(): boolean {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.NEXT_PUBLIC_APP_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production'
  ) {
    return true;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (url && url.includes('tgohtdzwehhjfahtgovq')) {
    return true;
  }
  return false;
}

/**
 * Checks whether live Supabase credentials are configured (non-mock).
 */
export function isLiveSupabaseEnabled(): boolean {
  if (process.env.VITEST && typeof window === 'undefined') {
    return false;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = resolveSupabaseKey(
    url,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  if (!url || !anonKey) return false;
  if (url.includes('mock-sap-lms') || anonKey.includes('mockAnonKey')) return false;

  // Staging Isolation Guardrail: Ensure staging cannot accidentally connect to production database
  const isStaging = (process.env.NODE_ENV as string) === 'staging' || process.env.NEXT_PUBLIC_APP_ENV === 'staging';
  const blocklist = process.env.PROD_SUPABASE_HOST_BLOCKLIST;
  if ((isStaging && url.includes('tgohtdzwehhjfahtgovq')) || (blocklist && url.includes(blocklist))) {
    throw new Error(
      'CRITICAL ISOLATION BLOCKER: Staging environment attempted to connect to production database (tgohtdzwehhjfahtgovq). Staging must connect exclusively to nextgen-lms-staging.'
    );
  }

  // Cross-Environment Key Guardrail: Warn if production database URL is paired with staging project key
  if (
    url.includes('tgohtdzwehhjfahtgovq') &&
    (anonKey.includes('ta86fl6G2CbwIzrnJMTLsQ_W0U3QjYe') || anonKey.includes('neiccpnxftfmmwnvtgdy'))
  ) {
    console.error(
      '[Supabase Guardrail] Production database URL (tgohtdzwehhjfahtgovq) is paired with staging API key. Supabase will reject requests with HTTP 401 Unauthorized.'
    );
  }

  return true;
}

/**
 * Maps PostgreSQL table names to local store arrays.
 */
function getStoreTableRecords(table: string): any[] {
  switch (table) {
    case 'courses':
      return store.courses;
    case 'course_modules':
      return store.modules;
    case 'lessons':
      return store.lessons;
    case 'leads':
      return store.leads;
    case 'lead_followups':
      return (store as any).leadFollowups || [];
    case 'admissions':
      return store.admissions;
    case 'students':
      return store.students;
    case 'batches':
      return store.batches;
    case 'batch_students':
      return (store as any).batchStudents || [];
    case 'batch_transfer_audits':
      return store.batchTransferAudits;
    case 'lesson_progress':
      return store.lessonProgress;
    case 'class_sessions':
      return store.classSessions;
    case 'attendance_records':
      return store.attendanceRecords;
    case 'assignments':
      return store.assignments;
    case 'assignment_submissions':
      return store.submissions;
    case 'quizzes':
      return store.quizzes;
    case 'quiz_questions':
      return store.quizQuestions;
    case 'quiz_attempts':
      return store.quizAttempts;
    case 'student_fee_accounts':
      return store.feeAccounts;
    case 'installments':
      return store.installments;
    case 'payments':
      return store.payments;
    case 'receipts':
      return store.receipts;
    case 'vendors':
      return store.vendors;
    case 'expenses':
      return store.expenses;
    case 'placement_profiles':
      return store.placementProfiles;
    case 'job_openings':
      return store.jobOpenings;
    case 'job_applications':
      return store.jobApplications;
    case 'certificates':
      return store.certificates;
    case 'student_doubts':
      return store.doubts;
    case 'doubt_messages': {
      const messages: any[] = [];
      for (const d of store.doubts) {
        if (d.messages) messages.push(...d.messages);
      }
      return messages;
    }
    case 'sap_server_systems':
      return store.sapSystems;
    case 'sap_server_allocations':
      return store.sapAllocations;
    case 'profiles':
      return store.users;
    case 'audit_logs':
      return store.auditLogs;
    case 'onboarding_cases':
      return store.onboardingCases;
    case 'onboarding_audit_logs':
      return store.onboardingAuditLogs;
    default:
      return [];
  }
}

/**
 * Creates an RLS-enforcing Query Builder for a specific table.
 * Executes queries against Supabase PostgreSQL if live Supabase is enabled,
 * and actively evaluates RLS policies in 002_rls_policies.sql and 005_student_doubts.sql
 * at the database and client layers.
 */
class RlsQueryBuilder<T = any> implements PromiseLike<{ data: T | null; error: any }> {
  private table: string;
  private user: UserProfile | null;
  private bypassRls: boolean;
  private liveClient?: SupabaseClient;
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private hasExplicitAction: boolean = false;
  private hasSelectAfterMutation: boolean = false;
  private selectColumns: string = '*';
  private payload: any = null;
  private upsertOptions?: { onConflict?: string; ignoreDuplicates?: boolean };
  private ops: Array<{ type: string; args: any[] }> = [];
  private filters: Array<(row: any) => boolean> = [];
  private orderColumn?: string;
  private orderAscending: boolean = true;
  private limitCount?: number;
  private rangeFrom?: number;
  private rangeTo?: number;
  private isSingle: boolean = false;
  private isMaybeSingle: boolean = false;

  constructor(
    table: string,
    user: UserProfile | null,
    bypassRls: boolean = false,
    liveClient?: SupabaseClient
  ) {
    this.table = table;
    this.user = user;
    this.bypassRls = bypassRls;
    this.liveClient = liveClient;
  }

  select(columns: string = '*'): this {
    if (!this.hasExplicitAction) {
      this.action = 'select';
      this.hasExplicitAction = true;
      this.selectColumns = columns;
    } else {
      // Called after mutation (insert, update, upsert, delete) to request representation
      this.hasSelectAfterMutation = true;
      this.selectColumns = columns;
    }
    return this;
  }

  insert(values: any): this {
    this.action = 'insert';
    this.hasExplicitAction = true;
    this.payload = values;
    return this;
  }

  update(values: any): this {
    this.action = 'update';
    this.hasExplicitAction = true;
    this.payload = values;
    return this;
  }

  upsert(values: any, options?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.action = 'upsert';
    this.hasExplicitAction = true;
    this.payload = values;
    this.upsertOptions = options;
    return this;
  }

  delete(): this {
    this.action = 'delete';
    this.hasExplicitAction = true;
    return this;
  }

  eq(column: string, value: any): this {
    this.ops.push({ type: 'eq', args: [column, value] });
    this.filters.push((row) => row[column] === value);
    return this;
  }

  neq(column: string, value: any): this {
    this.ops.push({ type: 'neq', args: [column, value] });
    this.filters.push((row) => row[column] !== value);
    return this;
  }

  gt(column: string, value: any): this {
    this.ops.push({ type: 'gt', args: [column, value] });
    this.filters.push((row) => row[column] > value);
    return this;
  }

  gte(column: string, value: any): this {
    this.ops.push({ type: 'gte', args: [column, value] });
    this.filters.push((row) => row[column] >= value);
    return this;
  }

  lt(column: string, value: any): this {
    this.ops.push({ type: 'lt', args: [column, value] });
    this.filters.push((row) => row[column] < value);
    return this;
  }

  lte(column: string, value: any): this {
    this.ops.push({ type: 'lte', args: [column, value] });
    this.filters.push((row) => row[column] <= value);
    return this;
  }

  like(column: string, pattern: string): this {
    this.ops.push({ type: 'like', args: [column, pattern] });
    const regex = new RegExp(`^${pattern.replace(/%/g, '.*')}$`);
    this.filters.push((row) => regex.test(String(row[column] || '')));
    return this;
  }

  ilike(column: string, pattern: string): this {
    this.ops.push({ type: 'ilike', args: [column, pattern] });
    const regex = new RegExp(`^${pattern.replace(/%/g, '.*')}$`, 'i');
    this.filters.push((row) => regex.test(String(row[column] || '')));
    return this;
  }

  in(column: string, values: any[]): this {
    this.ops.push({ type: 'in', args: [column, values] });
    const set = new Set(values);
    this.filters.push((row) => set.has(row[column]));
    return this;
  }

  or(conditionStr: string): this {
    this.ops.push({ type: 'or', args: [conditionStr] });
    // Parses comma-delimited conditions like "id.eq.X,ticket_number.eq.X"
    const subConds = conditionStr.split(',').map((cond) => {
      const parts = cond.split('.');
      return { col: parts[0]?.trim(), op: parts[1]?.trim(), val: parts[2]?.trim() };
    });

    this.filters.push((row) => {
      return subConds.some(({ col, op, val }) => {
        if (!col || !op) return false;
        if (op === 'eq') return String(row[col]) === String(val);
        if (op === 'neq') return String(row[col]) !== String(val);
        return false;
      });
    });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.ops.push({ type: 'order', args: [column, options] });
    this.orderColumn = column;
    this.orderAscending = options?.ascending ?? true;
    return this;
  }

  limit(count: number): this {
    this.ops.push({ type: 'limit', args: [count] });
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number): this {
    this.ops.push({ type: 'range', args: [from, to] });
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  single(): this {
    this.isSingle = true;
    return this;
  }

  maybeSingle(): this {
    this.isMaybeSingle = true;
    return this;
  }

  private async execute(): Promise<{ data: any; error: any }> {
    // 1. If Live Supabase is enabled, execute remote query with active auth token and chained modifiers
    if (this.liveClient && isLiveSupabaseEnabled()) {
      try {
        let liveQuery: any = this.liveClient.from(this.table);
        if (this.action === 'select') {
          liveQuery = liveQuery.select(this.selectColumns);
        } else if (this.action === 'insert') {
          liveQuery = liveQuery.insert(this.payload);
          if (this.hasSelectAfterMutation) {
            liveQuery = liveQuery.select(this.selectColumns);
          }
        } else if (this.action === 'update') {
          liveQuery = liveQuery.update(this.payload);
          if (this.hasSelectAfterMutation) {
            liveQuery = liveQuery.select(this.selectColumns);
          }
        } else if (this.action === 'upsert') {
          liveQuery = liveQuery.upsert(this.payload, this.upsertOptions);
          if (this.hasSelectAfterMutation) {
            liveQuery = liveQuery.select(this.selectColumns);
          }
        } else if (this.action === 'delete') {
          liveQuery = liveQuery.delete();
          if (this.hasSelectAfterMutation) {
            liveQuery = liveQuery.select(this.selectColumns);
          }
        }

        // Replay all query operations (eq, order, limit, etc.) on the PostgREST query
        for (const op of this.ops) {
          if (typeof liveQuery[op.type] === 'function') {
            liveQuery = liveQuery[op.type](...op.args);
          }
        }

        if (this.isSingle && typeof liveQuery.single === 'function') {
          liveQuery = liveQuery.single();
        } else if (this.isMaybeSingle && typeof liveQuery.maybeSingle === 'function') {
          liveQuery = liveQuery.maybeSingle();
        }

        const res = await liveQuery;
        if (!res.error) {
          return res;
        }

        // If single() error occurred (PGRST116), preserve real error details
        if (res.error.code === 'PGRST116') {
          return { data: null, error: res.error };
        }

        // In live Supabase mode or production, never fall back to mock/seed store records
        if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
          return { data: null, error: res.error };
        }
        console.warn(`Supabase query for ${this.table} returned error, evaluating fallback:`, res.error.message);
      } catch (liveErr) {
        if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
          return { data: null, error: liveErr };
        }
        console.warn(`Supabase query for ${this.table} failed, evaluating with local RLS:`, liveErr);
      }
    }

    // 2. Active Database RLS Policy Evaluation for local / memory store
    const rawRecords = getStoreTableRecords(this.table);

    // --- Action: SELECT ---
    if (this.action === 'select') {
      let filtered = this.bypassRls
        ? [...rawRecords]
        : applyRlsSelectPolicy(this.table, rawRecords, this.user);

      // Apply WHERE clauses
      for (const filterFn of this.filters) {
        filtered = filtered.filter(filterFn);
      }

      // Special join resolution for doubt_messages
      if (this.table === 'student_doubts' && this.selectColumns.includes('doubt_messages')) {
        filtered = filtered.map((d) => ({
          ...d,
          messages: d.messages || [],
        }));
      }

      // Apply ORDER BY
      if (this.orderColumn) {
        const col = this.orderColumn;
        const asc = this.orderAscending;
        filtered.sort((a, b) => {
          const valA = a[col];
          const valB = b[col];
          if (valA === valB) return 0;
          if (valA === undefined) return 1;
          if (valB === undefined) return -1;
          if (asc) return valA > valB ? 1 : -1;
          return valA < valB ? 1 : -1;
        });
      }

      // Apply RANGE / LIMIT
      if (this.rangeFrom !== undefined && this.rangeTo !== undefined) {
        filtered = filtered.slice(this.rangeFrom, this.rangeTo + 1);
      } else if (this.limitCount !== undefined) {
        filtered = filtered.slice(0, this.limitCount);
      }

      if (this.isSingle) {
        if (filtered.length === 0) {
          return { data: null, error: { message: 'Row not found', code: 'PGRST116' } };
        }
        if (filtered.length > 1) {
          return {
            data: null,
            error: {
              message: 'JSON object requested, multiple (or no) rows returned',
              details: `The result contains ${filtered.length} rows`,
              code: 'PGRST116',
            },
          };
        }
        return { data: filtered[0], error: null };
      }

      if (this.isMaybeSingle) {
        if (filtered.length > 1) {
          return {
            data: null,
            error: {
              message: 'JSON object requested, multiple (or no) rows returned',
              details: `The result contains ${filtered.length} rows`,
              code: 'PGRST116',
            },
          };
        }
        return { data: filtered[0] || null, error: null };
      }

      return { data: filtered, error: null };
    }

    // --- Action: INSERT ---
    if (this.action === 'insert') {
      const recordsToInsert = Array.isArray(this.payload) ? this.payload : [this.payload];

      if (!this.bypassRls) {
        for (const item of recordsToInsert) {
          const check = checkRlsInsertPolicy(this.table, item, this.user);
          if (!check.allowed) {
            return {
              data: null,
              error: {
                message: check.error || `new row violates row-level security policy for table "${this.table}"`,
                code: '42501',
              },
            };
          }
        }
      }

      for (const item of recordsToInsert) {
        rawRecords.unshift(item);
      }
      store.persist();

      let returnData: any;
      if (Array.isArray(this.payload)) {
        returnData = recordsToInsert;
      } else if (this.isSingle || this.isMaybeSingle) {
        returnData = recordsToInsert[0];
      } else if (this.hasSelectAfterMutation) {
        returnData = recordsToInsert;
      } else {
        returnData = recordsToInsert[0];
      }

      return {
        data: returnData,
        error: null,
      };
    }

    // --- Action: UPDATE ---
    if (this.action === 'update') {
      let matching = [...rawRecords];
      for (const filterFn of this.filters) {
        matching = matching.filter(filterFn);
      }

      if (!this.bypassRls) {
        for (const existing of matching) {
          const check = checkRlsUpdatePolicy(this.table, existing.id, this.payload, existing, this.user);
          if (!check.allowed) {
            return {
              data: null,
              error: {
                message: check.error || `update violates row-level security policy for table "${this.table}"`,
                code: '42501',
              },
            };
          }
        }
      }

      for (const existing of matching) {
        Object.assign(existing, this.payload, { updated_at: new Date().toISOString() });
      }
      store.persist();

      if (this.isSingle) {
        if (matching.length === 0) {
          return { data: null, error: { message: 'Row not found', code: 'PGRST116' } };
        }
        if (matching.length > 1) {
          return {
            data: null,
            error: {
              message: 'JSON object requested, multiple (or no) rows returned',
              details: `The result contains ${matching.length} rows`,
              code: 'PGRST116',
            },
          };
        }
        return { data: matching[0], error: null };
      }
      if (this.isMaybeSingle) {
        if (matching.length > 1) {
          return {
            data: null,
            error: {
              message: 'JSON object requested, multiple (or no) rows returned',
              details: `The result contains ${matching.length} rows`,
              code: 'PGRST116',
            },
          };
        }
        return { data: matching[0] || null, error: null };
      }

      return { data: matching, error: null };
    }

    // --- Action: UPSERT ---
    if (this.action === 'upsert') {
      const recordsToUpsert = Array.isArray(this.payload) ? this.payload : [this.payload];

      if (!this.bypassRls) {
        for (const item of recordsToUpsert) {
          const existing = rawRecords.find((r) => r.id === item.id);
          const check = existing
            ? checkRlsUpdatePolicy(this.table, item.id, item, existing, this.user)
            : checkRlsInsertPolicy(this.table, item, this.user);

          if (!check.allowed) {
            return {
              data: null,
              error: {
                message: check.error || `upsert violates row-level security policy for table "${this.table}"`,
                code: '42501',
              },
            };
          }
        }
      }

      for (const item of recordsToUpsert) {
        const idx = rawRecords.findIndex((r) => r.id === item.id);
        if (idx >= 0) {
          rawRecords[idx] = { ...rawRecords[idx], ...item };
        } else {
          rawRecords.unshift(item);
        }
      }
      store.persist();

      return { data: recordsToUpsert, error: null };
    }

    // --- Action: DELETE ---
    if (this.action === 'delete') {
      if (!this.bypassRls && (!this.user || (this.user.role !== 'super_admin' && this.user.role !== 'admin'))) {
        return {
          data: null,
          error: {
            message: `delete violates row-level security policy for table "${this.table}"`,
            code: '42501',
          },
        };
      }

      return { data: [], error: null };
    }

    return { data: null, error: null };
  }

  then<TResult1 = { data: T | null; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: T | null; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

/**
 * Returns an active Supabase client instance.
 * Automatically injects auth UID and role policies to ensure PostgreSQL evaluates RLS
 * on every single SQL query.
 *
 * @param auth Optional user context (userId, UserProfile, JWT, or AuthContext).
 */
export function getDb(auth?: RlsAuthContext | string | UserProfile): any {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mock-sap-lms.supabase.co';
  const anonKey = resolveSupabaseKey(
    url,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  const user = resolveUserProfile(auth);
  const isBypass = typeof auth === 'object' && auth !== null && 'bypassRls' in auth ? Boolean(auth.bypassRls) : false;

  // 1. If explicit administrative bypass requested, connect using service role
  if (isBypass && typeof window === 'undefined') {
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceRoleKey && !serviceRoleKey.includes('mockServiceRoleKey')) {
      return createAdminClient();
    }
  }

  // 2. Prepare user JWT with auth.uid() and role claims so PostgREST enforces RLS natively
  let userToken: string | undefined;
  if (user) {
    userToken = createAuthJwt(user.id, user.role, user.email);
  } else if (typeof auth === 'object' && auth !== null && 'token' in auth && auth.token) {
    userToken = auth.token;
  }

  let liveClient: SupabaseClient | undefined;
  if (isLiveSupabaseEnabled()) {
    liveClient = typeof window !== 'undefined' ? createSessionClient() : createBrowserClient(url, anonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: typeof window !== 'undefined',
      },
      global: {
        headers: userToken ? { Authorization: `Bearer ${userToken}` } : {},
      },
    });
  }

  // 3. Return client with RLS-enforcing query builders
  return {
    from: (table: string) => new RlsQueryBuilder(table, user, isBypass, liveClient),
    auth: liveClient?.auth || {
      getUser: async () => ({ data: { user: user ? { id: user.id, email: user.email } : null }, error: null }),
      signInWithPassword: async () => ({ data: null, error: null }),
      signOut: async () => ({ error: null }),
    },
  };
}

export const createClient = getDb;

/**
 * Runs a callback within an explicit RLS auth context.
 */
export function runWithAuth<T>(auth: RlsAuthContext | UserProfile | string, callback: () => T): T {
  const context: RlsAuthContext = typeof auth === 'string'
    ? { userId: auth }
    : 'id' in auth
    ? { userId: auth.id, role: auth.role, email: auth.email }
    : auth;

  return rlsContextStorage.run(context, callback);
}
