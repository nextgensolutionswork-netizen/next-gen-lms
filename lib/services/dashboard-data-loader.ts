import { CRM_ROLES } from '@/lib/auth/lead-access';
import { resolveCounsellorTeamMembers } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { resolveCanonicalCounsellorId } from '@/lib/services/counsellor-service';
import { getLeads } from '@/lib/services/crm-service';
import { store } from '@/lib/services/data-store';
import { localTeamMembers } from '@/lib/services/lead-security';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import type { UserProfile } from '@/types';

export interface DashboardRelationalLoadOptions {
  includeCourses?: boolean;
  includeBatches?: boolean;
  includeExpenses?: boolean;
  includeJobs?: boolean;
  includeSapAllocations?: boolean;
  includeLeads?: boolean;
}

export interface DashboardRelationalData {
  source: 'supabase_workflow_hybrid' | 'workflow_snapshot_fallback';
  students: any[];
  admissions: any[];
  feeAccounts: any[];
  payments: any[];
  studentPayments: any[];
  studentFees: any[];
  receipts: any[];
  courses: any[];
  batches: any[];
  batchStudents: any[];
  expenses: any[];
  jobOpenings: any[];
  sapAllocations: any[];
  leads: any[];
  unavailableModules: string[];
}

const POSTGREST_PAGE_SIZE = 1000;

async function fetchAllPagedRows(
  buildQuery: (from: number, to: number) => any
): Promise<{ data: any[]; error: any }> {
  const allRows: any[] = [];
  let from = 0;

  while (true) {
    const to = from + POSTGREST_PAGE_SIZE - 1;
    const res = await buildQuery(from, to);
    if (res?.error) {
      return { data: [], error: res.error };
    }
    const batch = Array.isArray(res?.data) ? res.data : [];
    allRows.push(...batch);
    if (batch.length < POSTGREST_PAGE_SIZE) {
      break;
    }
    from += POSTGREST_PAGE_SIZE;
  }

  return { data: allRows, error: null };
}

function buildAllowedCounsellorIds(actor: UserProfile, explicitTeamMembers?: string[]): Set<string> {
  const actorTenant = tenantId(actor);
  const canonicalActorId = resolveCanonicalCounsellorId(actor.id) || actor.id;
  if (actor.role === 'counsellor') {
    return new Set([actor.id, canonicalActorId]);
  }
  if (actor.role === 'counsellor_lead') {
    const teamMembers =
      explicitTeamMembers ||
      localTeamMembers
        .filter((m) => m.tenant_id === actorTenant && m.leader_id === actor.id)
        .map((m) => m.member_id);
    const ids = new Set<string>([actor.id, canonicalActorId]);
    for (const memberId of teamMembers) {
      ids.add(memberId);
      ids.add(resolveCanonicalCounsellorId(memberId) || memberId);
    }
    return ids;
  }
  return new Set<string>();
}

/**
 * Hybrid Dashboard Loader:
 * - Restores authoritative fee_workflow_state + dual-ledger reconciliation (feeAccounts,
 *   studentFees, studentPayments, payments, admissions, students, receipts) via read-only
 *   paymentTransaction so outstanding fees, hard balance counts, collections, and first-payment-date
 *   admissions remain 100% accurate.
 * - Preserves Phase 1E/1E.1/2.2 explicit-column, paginated relational queries for leads,
 *   courses, batches, batch_students, expenses, job_openings, and sap_server_allocations.
 */
export async function loadDashboardRelationalData(
  actor: UserProfile,
  options: DashboardRelationalLoadOptions = {}
): Promise<DashboardRelationalData> {
  const {
    includeCourses = true,
    includeBatches = false,
    includeExpenses = false,
    includeJobs = false,
    includeSapAllocations = false,
    includeLeads = false,
  } = options;

  const unavailableModules: string[] = [];
  const teamMembers =
    actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

  if (!isLiveSupabaseEnabled()) {
    const [scopedSnapshot, leads] = await Promise.all([
      paymentTransaction(actor, () => visibleWorkflowSnapshot(actor, teamMembers), true, true),
      includeLeads && CRM_ROLES.includes(actor.role)
        ? getLeads({}, actor).catch(() => {
            unavailableModules.push('leads');
            return [] as any[];
          })
        : Promise.resolve([] as any[]),
    ]);

    store.reconcileDualLedgers();

    return {
      source: 'workflow_snapshot_fallback',
      students: scopedSnapshot.students || [],
      admissions: scopedSnapshot.admissions || [],
      feeAccounts: scopedSnapshot.feeAccounts || [],
      payments: scopedSnapshot.payments || [],
      studentPayments: scopedSnapshot.studentPayments || [],
      studentFees: scopedSnapshot.studentFees || [],
      receipts: scopedSnapshot.receipts || [],
      courses: store.courses || [],
      batches: store.batches || [],
      batchStudents: (store as any).batchStudents || [],
      expenses: store.expenses || [],
      jobOpenings: store.jobOpenings || [],
      sapAllocations: store.sapAllocations || [],
      leads,
      unavailableModules,
    };
  }

  const db = createAdminClient();
  const actorTenant = tenantId(actor);
  const isCounsellorScoped = actor.role === 'counsellor' || actor.role === 'counsellor_lead';
  const allowedCounsellorIds = isCounsellorScoped
    ? buildAllowedCounsellorIds(actor, teamMembers)
    : new Set<string>();

  const coursesQuery = includeCourses
    ? fetchAllPagedRows((from, to) =>
        db
          .from('courses')
          .select('id, course_name, course_code, price, status, category, duration_weeks')
          .order('id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  const batchesQuery = includeBatches
    ? fetchAllPagedRows((from, to) =>
        db
          .from('batches')
          .select('id, batch_code, batch_name, course_id, trainer_id, training_mode, start_date, end_date, status')
          .order('id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  const batchStudentsQuery = includeBatches
    ? fetchAllPagedRows((from, to) =>
        db
          .from('batch_students')
          .select('batch_id, student_id, status')
          .order('batch_id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  const expensesQuery = includeExpenses
    ? fetchAllPagedRows((from, to) =>
        db
          .from('expenses')
          .select('id, tenant_id, institute_id, amount, expense_date, category, notes, status')
          .eq('tenant_id', actorTenant)
          .order('id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  const jobsQuery = includeJobs
    ? fetchAllPagedRows((from, to) =>
        db
          .from('job_openings')
          .select('id, company_name, position, job_title, status, module')
          .order('id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  const sapQuery = includeSapAllocations
    ? fetchAllPagedRows((from, to) =>
        db
          .from('sap_server_allocations')
          .select(
            'id, tenant_id, institute_id, student_id, server_type, status, valid_from, valid_to, is_complimentary, entitlement_amount, complimentary_consumed, provisioning_status'
          )
          .eq('tenant_id', actorTenant)
          .order('id', { ascending: true })
          .range(from, to)
      )
    : Promise.resolve({ data: null, error: null });

  let leadsQuery: Promise<{ data: any[] | null; error: any }> = Promise.resolve({
    data: [],
    error: null,
  });
  if (includeLeads && CRM_ROLES.includes(actor.role)) {
    const ids = Array.from(allowedCounsellorIds).filter(Boolean);
    if (isCounsellorScoped && ids.length === 0) {
      leadsQuery = Promise.resolve({ data: [], error: null });
    } else {
      leadsQuery = fetchAllPagedRows((from, to) => {
        let lq = db
          .from('leads')
          .select(
            'id, tenant_id, institute_id, institute_name, counsellor_id, created_by, stage, demo_date, follow_up_date, lead_source, created_at, lead_code, full_name, phone, interested_course_id'
          )
          .eq('tenant_id', actorTenant)
          .order('id', { ascending: true })
          .range(from, to);
        if (isCounsellorScoped) {
          const quoted = ids.map((id) => `"${id}"`).join(',');
          lq = lq.or(`counsellor_id.in.(${quoted}),created_by.in.(${quoted})`);
        }
        return lq;
      });
    }
  }

  const [
    scopedSnapshot,
    coursesRes,
    batchesRes,
    batchStudentsRes,
    expensesRes,
    jobsRes,
    sapRes,
    leadsRes,
  ] = await Promise.all([
    paymentTransaction(actor, () => visibleWorkflowSnapshot(actor, teamMembers), true, true),
    coursesQuery,
    batchesQuery,
    batchStudentsQuery,
    expensesQuery,
    jobsQuery,
    sapQuery,
    leadsQuery,
  ]);

  if (coursesRes.error) {
    throw new Error('Database unavailable: Failed to load courses.');
  }
  if (expensesRes.error) {
    throw new Error('Database unavailable: Failed to load expenses.');
  }

  // Reconcile dual ledgers in-memory only (readOnly = true, zero DB writes)
  store.reconcileDualLedgers();

  let leads: any[] = [];
  if (includeLeads && CRM_ROLES.includes(actor.role)) {
    if (leadsRes.error) {
      unavailableModules.push('leads');
    } else {
      leads = (leadsRes.data || []) as any[];
    }
  }

  if (includeBatches && batchesRes.error) {
    unavailableModules.push('batches');
  }
  if (includeJobs && jobsRes.error) {
    unavailableModules.push('job_openings');
  }

  return {
    source: 'supabase_workflow_hybrid',
    students: scopedSnapshot.students || [],
    admissions: scopedSnapshot.admissions || [],
    feeAccounts: scopedSnapshot.feeAccounts || [],
    payments: scopedSnapshot.payments || [],
    studentPayments: scopedSnapshot.studentPayments || [],
    studentFees: scopedSnapshot.studentFees || [],
    receipts: scopedSnapshot.receipts || [],
    courses:
      Array.isArray(coursesRes.data) && coursesRes.data.length > 0
        ? (coursesRes.data as any[])
        : store.courses || [],
    batches: batchesRes.error ? [] : ((batchesRes.data || []) as any[]),
    batchStudents: batchStudentsRes.error ? [] : ((batchStudentsRes.data || []) as any[]),
    expenses: (expensesRes.data || []) as any[],
    jobOpenings: jobsRes.error ? [] : ((jobsRes.data || []) as any[]),
    sapAllocations: sapRes.error ? [] : ((sapRes.data || []) as any[]),
    leads,
    unavailableModules,
  };
}
