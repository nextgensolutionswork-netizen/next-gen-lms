import { normalizePaymentFields } from '@/lib/services/payment-entry-rules';
import { authorizedLead } from '@/lib/services/lead-security';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { createAdmissionWorkflow, CreateAdmissionInput } from '@/lib/services/admission-service';
import {
  resolvePhoneWithCountry,
  validateAlternatePhoneNumber,
} from '@/lib/utils/phone-validation';
import {
  extractPhoneSearchVariants,
  matchesEnterpriseSearch,
  matchesPhoneSearch,
} from '@/lib/utils/search-utils';
import {
  ADMISSION_READ_ROLES,
  ADMISSION_WRITE_ROLES,
  assertAdmissionAccess,
  canAccessAdmission,
  resolveAdmissionScope,
  resolveCounsellorTeamMembers,
  validateAdmissionRegistrationOwnership,
} from '@/lib/auth/admission-access';
import { resolveCanonicalCounsellorId, validateCounsellorAssignment } from '@/lib/services/counsellor-service';
import { resolveValidatedConsultant } from '@/lib/services/consultant-service';
import { getAdmissionFirstVerifiedPaymentDate } from '@/lib/services/admission-calculation-service';
import { DashboardPeriod, isDateInPeriod, unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { recordAuditLog } from '@/lib/services/audit-service';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { idempotencyService } from '@/lib/services/idempotency-service';
import { emitSyncEvent } from '@/lib/services/sync-events';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { COURSE_PORTAL_COLUMNS, PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import type { Admission, Course, UserProfile } from '@/types';

async function ensureStaffProfileLoaded(staffId: string | undefined | null, fallbackTenant: string) {
  if (!staffId || !isLiveSupabaseEnabled()) return;
  const trimmed = staffId.trim();
  if (!trimmed) return;
  if ((store.users || []).some((u) => u.id === trimmed)) return;

  try {
    const adminDb = createAdminClient();
    const { data: profile } = await adminDb
      .from('profiles')
      .select(PROFILE_AUTH_COLUMNS)
      .eq('id', trimmed)
      .maybeSingle();

    if (profile && profile.id) {
      store.users.push({
        id: profile.id,
        email: profile.email || '',
        full_name: profile.full_name || 'Staff Member',
        role: profile.role || 'counsellor',
        phone: profile.phone || undefined,
        is_active: typeof profile.is_active === 'boolean' ? profile.is_active : true,
        tenant_id: profile.tenant_id || fallbackTenant,
        institute_id: profile.institute_id ?? null,
        allowed_institutes: profile.allowed_institutes || [],
        tenant_wide_access: Boolean(profile.tenant_wide_access),
        assigned_course_ids: profile.assigned_course_ids || [],
        can_act_as_consultant: (profile as any).can_act_as_consultant,
        designation: (profile as any).designation ?? undefined,
        specialization: (profile as any).specialization ?? undefined,
        created_at: profile.created_at || new Date().toISOString(),
        updated_at: profile.updated_at || profile.created_at || new Date().toISOString(),
      } as UserProfile);
    }
  } catch (err) {
    console.warn('[Admissions API] Failed to load staff profile from Supabase:', err);
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  student_name: z.string().min(1),
  country_code: z.string().trim().max(20).optional(),
  phone: z.string().min(1),
  email: z.string().email(),
  course_id: z.string().min(1),
  course_fee: z.number().finite().positive(),
  discount: z.number().finite().nonnegative(),
  charges: z.number().finite().nonnegative().optional(),
  collect_initial_payment: z.boolean().optional(),
  initial_payment_amount: z.number().finite().nonnegative().optional(),
  payment_mode: z.enum([
    'Cash',
    'UPI',
    'Card',
    'Other',
    'Payment Gateway',
    'Credit Card',
    'Debit Card',
    'Net Banking',
    'Bank Transfer',
    'Cheque',
  ]).optional(),
  payment_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(
      (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
      'Invalid payment date'
    )
    .optional(),
  transaction_reference: z.string().trim().max(200).nullable().optional(),
  bank_upi_reference: z.string().trim().max(200).optional(),
  payment_proof_url: z
    .string()
    .max(4096)
    .refine(
      (v) => !v || v.startsWith('/api/fees/proof?path=') || /^https:\/\//i.test(v),
      'Attach valid payment proof'
    )
    .optional(),
  alternate_phone: z.string().trim().max(50).optional(),
  photo_url: z.string().max(4096).optional(),
  our_bank_profile_id: z.string().trim().max(200).optional(),
  our_bank_name: z.string().trim().max(200).optional(),
  our_bank_account_name: z.string().trim().max(200).optional(),
  our_bank_account_id: z.string().trim().max(100).optional(),
  our_upi_details: z.string().trim().max(200).optional(),
  idempotency_key: z.string().trim().max(200).optional(),
  payment_plan: z.string().optional(),
  counsellor_id: z.string().optional(),
  consultant_id: z.string().trim().max(200).nullable().optional(),
  consultant_name: z.string().trim().max(200).nullable().optional(),
  require_consultant: z.boolean().optional(),
  lean: z.boolean().optional(),
}).passthrough();

const ADMISSION_LIST_COLUMNS = [
  'id',
  'contact_id',
  'tenant_id',
  'institute_id',
  'institute_name',
  'admission_number',
  'student_unique_id',
  'student_name',
  'phone',
  'alternate_phone',
  'email',
  'course_id',
  'training_mode',
  'training_category',
  'batch_id',
  'trainer_id',
  'admission_date',
  'course_fee',
  'discount',
  'net_payable',
  'payment_plan',
  'counsellor_id',
  'counsellor_name',
  'lead_id',
  'status',
  'created_at',
  'updated_at',
].join(',');

function sanitizePostgrestFilterValue(raw: string): string {
  return raw.replace(/[,()]/g, ' ').trim();
}

function stripSensitiveAdmissionFinancials(adm: Admission, role: UserProfile['role']): Admission {
  if (role === 'onboarding_team' || role === 'trainer' || role === 'consultant' || role === 'support' || role === 'placement_coordinator') {
    const { course_fee: _cf, discount: _d, net_payable: _np, ...rest } = adm as any;
    return rest as Admission;
  }
  return adm;
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_READ_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission access required.');
    }

    const sp = request.nextUrl.searchParams;
    const isExport = sp.get('export') === 'true';
    const statusFilter = sp.get('status') || undefined;
    const instituteFilter = sp.get('institute_id') || undefined;
    const counsellorFilter = sp.get('counsellor_id') || undefined;
    const courseFilter = sp.get('course_id') || undefined;
    const trainingModeFilter = sp.get('training_mode') || undefined;
    const trainingCategoryFilter = sp.get('training_category') || undefined;
    const search = sp.get('search')?.trim() || undefined;
    const periodParam = (sp.get('period') || 'all').toLowerCase() as DashboardPeriod;
    const dateFrom = sp.get('from') || undefined;
    const dateTo = sp.get('to') || undefined;

    const rawPage = sp.get('page') !== null ? Number(sp.get('page')) : 1;
    const rawPageSize = sp.get('page_size') !== null ? Number(sp.get('page_size')) : 25;
    const requestedPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
    const pageSize = Number.isFinite(rawPageSize) && rawPageSize >= 1 ? Math.min(50, Math.floor(rawPageSize)) : 25;

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    let onboardingStudentIds: Set<string> | undefined;
    if (actor.role === 'onboarding_team') {
      if (isLiveSupabaseEnabled()) {
        const { data: onbRows } = await createAdminClient()
          .from('onboarding_cases')
          .select('student_id, admission_id')
          .eq('tenant_id', tenantId(actor));
        onboardingStudentIds = new Set(
          (onbRows || []).flatMap((c: any) => [c.student_id, c.admission_id].filter(Boolean))
        );
      } else {
        onboardingStudentIds = new Set(
          (store.onboardingCases || [])
            .filter((c) => tenantId(c) === tenantId(actor))
            .flatMap((c) => [c.student_id, c.admission_id].filter(Boolean))
        );
      }
    }
    const scope = await resolveAdmissionScope(actor, teamMembers, onboardingStudentIds);

    let admissions: Admission[] = [];
    let totalItems = 0;
    let totalPages = 1;
    let page = requestedPage;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const applyScopeAndFilters = (query: any) => {
        let q = query.eq('tenant_id', scope.tenant);
        if (actor.role === 'counsellor' || actor.role === 'counsellor_lead') {
          const allowedIds = scope.counsellorIds || [actor.id];
          q = q.in('counsellor_id', allowedIds);
        } else if (actor.role === 'student') {
          const safeId = sanitizePostgrestFilterValue(actor.id);
          const safeEmail = sanitizePostgrestFilterValue(actor.email || '');
          q = safeEmail
            ? q.or(`student_id.eq.${safeId},email.eq.${safeEmail}`)
            : q.eq('student_id', safeId);
        } else if (actor.role === 'onboarding_team' && scope.onboardingStudentIds?.size) {
          q = q.in('id', Array.from(scope.onboardingStudentIds));
        }
        if (
          actor.role !== 'super_admin' &&
          actor.role !== 'counsellor' &&
          actor.role !== 'counsellor_lead' &&
          actor.role !== 'student' &&
          Array.isArray(actor.allowed_institutes) &&
          actor.allowed_institutes.length > 0
        ) {
          q = q.in('institute_id', actor.allowed_institutes);
        }

        if (statusFilter && statusFilter !== 'All') q = q.eq('status', statusFilter);
        if (courseFilter && courseFilter !== 'All') q = q.eq('course_id', courseFilter);
        if (trainingModeFilter && trainingModeFilter !== 'All') q = q.eq('training_mode', trainingModeFilter);
        if (trainingCategoryFilter && trainingCategoryFilter !== 'All') q = q.eq('training_category', trainingCategoryFilter);
        if (counsellorFilter && counsellorFilter !== 'All') {
          if (counsellorFilter === 'Unassigned') {
            q = q.is('counsellor_id', null);
          } else {
            q = q.eq('counsellor_id', counsellorFilter);
          }
        }
        if (instituteFilter && instituteFilter !== 'All') {
          if (instituteFilter === 'unassigned') {
            q = q.is('institute_id', null).is('institute_name', null);
          } else {
            const safeInst = sanitizePostgrestFilterValue(instituteFilter);
            if (safeInst) q = q.or(`institute_id.eq.${safeInst},institute_name.eq.${safeInst}`);
          }
        }
        if (dateFrom) q = q.gte('admission_date', dateFrom);
        if (dateTo) q = q.lte('admission_date', dateTo);
        if (search) {
          const safeSearch = sanitizePostgrestFilterValue(search);
          const phoneVariants = extractPhoneSearchVariants(search);
          const orParts: string[] = [];
          if (safeSearch) {
            orParts.push(
              `student_name.ilike.%${safeSearch}%`,
              `admission_number.ilike.%${safeSearch}%`,
              `email.ilike.%${safeSearch}%`,
              `phone.ilike.%${safeSearch}%`,
              `student_unique_id.ilike.%${safeSearch}%`
            );
          }
          if (phoneVariants.postgrestDigitPattern) {
            orParts.push(
              `phone.ilike.%${phoneVariants.postgrestDigitPattern}%`,
              `alternate_phone.ilike.%${phoneVariants.postgrestDigitPattern}%`
            );
          }
          if (searchContactIds.length > 0) {
            orParts.push(`contact_id.in.(${searchContactIds.join(',')})`);
          }
          if (orParts.length > 0) {
            q = q.or(orParts.join(','));
          }
        }
        return q;
      };

      let searchContactIds: string[] = [];
      if (search) {
        const safeSearch = sanitizePostgrestFilterValue(search);
        const phoneVariants = extractPhoneSearchVariants(search);
        const contactOrParts: string[] = [];
        if (safeSearch) {
          contactOrParts.push(
            `full_name.ilike.%${safeSearch}%`,
            `email.ilike.%${safeSearch}%`,
            `phone.ilike.%${safeSearch}%`,
            `alternate_phone.ilike.%${safeSearch}%`
          );
        }
        if (phoneVariants.postgrestDigitPattern) {
          contactOrParts.push(
            `phone.ilike.%${phoneVariants.postgrestDigitPattern}%`,
            `alternate_phone.ilike.%${phoneVariants.postgrestDigitPattern}%`
          );
        }
        if (contactOrParts.length > 0) {
          const { data: cSearchRows } = await db
            .from('contacts')
            .select('id, phone, alternate_phone')
            .or(contactOrParts.join(','));
          searchContactIds = (cSearchRows || [])
            .filter((r: any) => {
              if (!phoneVariants.isPhoneLike) return true;
              return (
                matchesPhoneSearch(r.phone, search) ||
                matchesPhoneSearch(r.alternate_phone, search)
              );
            })
            .map((r: any) => String(r.id || ''))
            .filter(Boolean);
        }
      }

      if (isExport || (periodParam && periodParam !== 'all')) {
        const allRows: Admission[] = [];
        for (let offset = 0; ; offset += 1000) {
          const res = await applyScopeAndFilters(db.from('admissions').select(ADMISSION_LIST_COLUMNS))
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(offset, offset + 999);
          if (res.error) throw new Error(`Failed to load admissions: ${res.error.message || 'Database error'}`);
          allRows.push(...((res.data || []) as Admission[]));
          if (!res.data || res.data.length < 1000) break;
        }
        admissions = allRows;
      } else {
        const offset = (requestedPage - 1) * pageSize;
        const res = await applyScopeAndFilters(db.from('admissions').select(ADMISSION_LIST_COLUMNS, { count: 'exact' }))
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (res.error) throw new Error(`Failed to load admissions: ${res.error.message || 'Database error'}`);

        totalItems = typeof res.count === 'number' ? res.count : (res.data || []).length;
        totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        page = Math.min(requestedPage, totalPages);

        if (page !== requestedPage && totalItems > 0) {
          const clampedOffset = (page - 1) * pageSize;
          const retry = await applyScopeAndFilters(db.from('admissions').select(ADMISSION_LIST_COLUMNS))
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(clampedOffset, clampedOffset + pageSize - 1);
          if (retry.error) throw new Error(`Failed to load admissions: ${retry.error.message || 'Database error'}`);
          admissions = (retry.data || []) as Admission[];
        } else {
          admissions = (res.data || []) as Admission[];
        }
      }

      if (admissions.length > 0) {
        const admIds = admissions.map((a) => a.id).filter(Boolean);
        const studentIds = Array.from(new Set(admissions.map((a) => a.student_id).filter(Boolean) as string[]));
        const missingCounsellorIds = Array.from(
          new Set(admissions.filter((a) => a.counsellor_id && !a.counsellor_name?.trim()).map((a) => a.counsellor_id!))
        );
        const courseIds = Array.from(
          new Set(admissions.map((a) => a.course_id).filter(Boolean) as string[])
        );
        const batchIds = Array.from(
          new Set(admissions.map((a) => a.batch_id).filter(Boolean) as string[])
        );
        const contactIds = Array.from(
          new Set(admissions.map((a: any) => a.contact_id).filter(Boolean) as string[])
        );

        const [stuRes, faRes, payRes, spRes, profRes, courseRes, batchRes, contactRes] = await Promise.all([
          admIds.length > 0
            ? db.from('students').select('id,admission_id').in('admission_id', admIds)
            : Promise.resolve({ data: [], error: null }),
          admIds.length > 0
            ? db
                .from('student_fee_accounts')
                .select('id,admission_id,student_id,net_payable,total_paid,outstanding_amount')
                .in('admission_id', admIds)
            : Promise.resolve({ data: [], error: null }),
          studentIds.length > 0
            ? db.from('payments').select('id,student_id,fee_account_id,amount,payment_date,status,created_at,tenant_id').in('student_id', studentIds)
            : Promise.resolve({ data: [], error: null }),
          Promise.resolve({ data: [], error: null }),
          missingCounsellorIds.length > 0
            ? db.from('profiles').select('id,full_name').in('id', missingCounsellorIds)
            : Promise.resolve({ data: [], error: null }),
          courseIds.length > 0
            ? getCachedCourseRead(`course-names:${[...courseIds].sort().join(',')}`, () =>
                db.from('courses').select('id,course_name').in('id', courseIds)
              )
            : Promise.resolve({ data: [], error: null }),
          batchIds.length > 0
            ? db.from('batches').select('id,batch_name,mode').in('id', batchIds)
            : Promise.resolve({ data: [], error: null }),
          contactIds.length > 0
            ? db.from('contacts').select('id,full_name,email,phone,alternate_phone').in('id', contactIds)
            : Promise.resolve({ data: [], error: null }),
        ]);

        const contactById = new Map<string, any>(
          (contactRes.data || []).filter((c: any) => c.id).map((c: any) => [String(c.id), c])
        );

        const linkedStudents = stuRes.data || [];
        const linkedFeeAccounts = faRes.data || [];
        const unifiedPayments = unifyDualLedgerPayments(
          (payRes.data || []) as any[],
          (spRes.data || []) as any[],
          { students: linkedStudents as any[], feeAccounts: linkedFeeAccounts as any[] }
        );
        const userNameById = new Map<string, string>(
          (profRes.data || []).filter((u: any) => u.id && u.full_name).map((u: any) => [u.id, u.full_name])
        );
        const courseNameById = new Map<string, string>(
          (courseRes.data || []).filter((c: any) => c.id && c.course_name).map((c: any) => [c.id, c.course_name])
        );
        const batchById = new Map<string, { batch_name?: string; mode?: string }>(
          (batchRes.data || []).filter((b: any) => b.id).map((b: any) => [b.id, b])
        );

        const feeAccountByAdmId = new Map<string, any>(
          linkedFeeAccounts
            .filter((fa: any) => fa.admission_id)
            .map((fa: any) => [String(fa.admission_id), fa])
        );

        admissions = admissions.map((adm: any) => {
          const first = getAdmissionFirstVerifiedPaymentDate(adm, unifiedPayments, {
            students: linkedStudents as any[],
            feeAccounts: linkedFeeAccounts as any[],
          });
          const linkedBatch = adm.batch_id ? batchById.get(adm.batch_id) : undefined;
          const contact = adm.contact_id ? contactById.get(String(adm.contact_id)) : undefined;
          const fa = feeAccountByAdmId.get(String(adm.id));
          const resolvedStudentId =
            adm.student_id ||
            (linkedStudents as any[]).find((s) => s.admission_id === adm.id)?.id ||
            fa?.student_id;
          const admUnifiedPayments = unifiedPayments
            .filter(
              (p: any) =>
                (resolvedStudentId && p.student_id === resolvedStudentId) ||
                (fa?.id && p.fee_account_id === fa.id)
            )
            .sort(
              (a: any, b: any) =>
                new Date(b.created_at || b.payment_date || 0).getTime() -
                new Date(a.created_at || a.payment_date || 0).getTime()
            );
          const latestAdmPayment = admUnifiedPayments[0];
          const isPaymentRejected =
            latestAdmPayment?.verification_status === 'Rejected' ||
            latestAdmPayment?.status === 'Rejected';
          const computedOutstanding =
            fa && typeof fa.outstanding_amount === 'number'
              ? Math.max(0, Number(fa.outstanding_amount))
              : undefined;
          return stripSensitiveAdmissionFinancials(
            {
              ...adm,
              ...(contact
                ? {
                    student_name: contact.full_name || adm.student_name,
                    email: contact.email ?? adm.email,
                    phone: contact.phone ?? adm.phone,
                    alternate_phone: contact.alternate_phone ?? adm.alternate_phone,
                  }
                : {}),
              course_name:
                adm.course_name?.trim() ||
                (adm.course_id ? courseNameById.get(adm.course_id) : undefined) ||
                undefined,
              batch_name: adm.batch_name?.trim() || linkedBatch?.batch_name || undefined,
              training_mode: adm.training_mode || linkedBatch?.mode || undefined,
              effective_admission_date: first.ymd,
              ...(computedOutstanding !== undefined ? { outstanding_amount: computedOutstanding } : {}),
              is_payment_rejected: isPaymentRejected,
              counsellor_name:
                adm.counsellor_name?.trim() ||
                (adm.counsellor_id ? userNameById.get(adm.counsellor_id) : undefined) ||
                undefined,
            },
            actor.role
          );
        });
      }

      if (periodParam && periodParam !== 'all') {
        const customRange = dateFrom && dateTo ? { startDate: dateFrom, endDate: dateTo } : null;
        admissions = admissions.filter((a: any) => a.effective_admission_date && isDateInPeriod(a.effective_admission_date, periodParam, customRange));
        totalItems = admissions.length;
        if (!isExport) {
          totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
          page = Math.min(requestedPage, totalPages);
          const start = (page - 1) * pageSize;
          admissions = admissions.slice(start, start + pageSize);
        }
      }
    } else {
      const userNameById = new Map(
        (store.users || []).filter((u) => u.full_name).map((u) => [u.id, u.full_name])
      );
      let scoped = (store.admissions || []).filter((a) => canAccessAdmission(scope, a));

      if (statusFilter && statusFilter !== 'All') scoped = scoped.filter((a) => a.status === statusFilter);
      if (courseFilter && courseFilter !== 'All') scoped = scoped.filter((a) => a.course_id === courseFilter);
      if (trainingModeFilter && trainingModeFilter !== 'All') scoped = scoped.filter((a) => a.training_mode === trainingModeFilter);
      if (trainingCategoryFilter && trainingCategoryFilter !== 'All') scoped = scoped.filter((a) => a.training_category === trainingCategoryFilter);
      if (counsellorFilter && counsellorFilter !== 'All') {
        if (counsellorFilter === 'Unassigned') {
          scoped = scoped.filter((a) => !a.counsellor_id || a.counsellor_id.trim() === '');
        } else {
          const canonical = resolveCanonicalCounsellorId(counsellorFilter) || counsellorFilter;
          scoped = scoped.filter((a) => a.counsellor_id === counsellorFilter || a.counsellor_id === canonical);
        }
      }
      if (instituteFilter && instituteFilter !== 'All') {
        scoped = scoped.filter((a) =>
          instituteFilter === 'unassigned'
            ? !a.institute_id && !a.institute_name
            : a.institute_id === instituteFilter || a.institute_name === instituteFilter
        );
      }
      if (dateFrom) scoped = scoped.filter((a) => (a.admission_date || '') >= dateFrom);
      if (dateTo) scoped = scoped.filter((a) => (a.admission_date || '') <= dateTo);
      if (search) {
        scoped = scoped.filter((a) =>
          matchesEnterpriseSearch(
            search,
            [a.student_name, a.admission_number, a.email, a.student_unique_id],
            [a.phone, a.alternate_phone]
          )
        );
      }

      scoped.sort((a, b) => {
        const cmp = (b.created_at || '').localeCompare(a.created_at || '');
        return cmp !== 0 ? cmp : (a.id || '').localeCompare(b.id || '');
      });

      const unifiedPayments = unifyDualLedgerPayments(
        store.payments || [],
        store.studentPayments || [],
        { students: store.students || [], feeAccounts: store.feeAccounts || [], receipts: store.receipts || [] }
      );

      if (periodParam && periodParam !== 'all') {
        const customRange = dateFrom && dateTo ? { startDate: dateFrom, endDate: dateTo } : null;
        scoped = scoped.filter((adm) => {
          const first = getAdmissionFirstVerifiedPaymentDate(adm, unifiedPayments, {
            students: store.students || [],
            feeAccounts: store.feeAccounts || [],
          });
          return first.ymd ? isDateInPeriod(first.ymd, periodParam, customRange) : false;
        });
      }

      totalItems = scoped.length;
      let pageSlice = scoped;
      if (!isExport) {
        totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;
        pageSlice = scoped.slice(start, start + pageSize);
      }

      admissions = pageSlice.map((adm: any) => {
        const first = getAdmissionFirstVerifiedPaymentDate(adm, unifiedPayments, {
          students: store.students || [],
          feeAccounts: store.feeAccounts || [],
        });
        return stripSensitiveAdmissionFinancials(
          {
            ...adm,
            effective_admission_date: first.ymd,
            counsellor_name:
              adm.counsellor_name?.trim() ||
              (adm.counsellor_id ? userNameById.get(adm.counsellor_id) : undefined) ||
              undefined,
          },
          actor.role
        );
      });
    }

    return NextResponse.json(
      {
        success: true,
        count: totalItems,
        admissions,
        ...(!isExport
          ? {
              pagination: {
                page,
                pageSize,
                totalItems,
                totalPages,
                hasNextPage: page < totalPages,
                hasPreviousPage: page > 1,
              },
            }
          : {}),
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Admission access denied.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden') || message.includes('Access denied')
        ? 403
        : /database|unavailable|failed to load|failed to retrieve|bootstrap/i.test(message)
          ? 503
          : 500;
    return NextResponse.json(
      { success: false, error: message },
      { status, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  let actor: Awaited<ReturnType<typeof authenticatePaymentRequest>> | undefined;
  let input: CreateAdmissionInput | undefined;
  let targetTenant = 'default';
  let acquiredIdempotency = false;
  try {
    actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_WRITE_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission registration requires counsellor access.');
    }

    let authorizedLeadRecord: Awaited<ReturnType<typeof authorizedLead>> | undefined;
    try {
      input = schema.parse(normalizePaymentFields(await request.json())) as unknown as CreateAdmissionInput;
      targetTenant = actor.tenant_id || 'default';

      const [leadRes, courseRes] = await Promise.all([
        input.lead_id ? authorizedLead(input.lead_id, actor) : Promise.resolve(undefined),
        isLiveSupabaseEnabled()
          ? createAdminClient().from('courses').select(COURSE_PORTAL_COLUMNS).eq('id', input.course_id).maybeSingle()
          : Promise.resolve({ data: { id: input.course_id }, error: null }),
      ]);
      authorizedLeadRecord = leadRes;
      if (courseRes.error) {
        throw new Error(`Authoritative course verification failed: ${courseRes.error.message}`);
      }
      if (!courseRes.data) {
        throw new Error('Selected course is unavailable in the authoritative database. Admission cannot be saved without a valid course master record.');
      }
      if (isLiveSupabaseEnabled()) {
        const authCourse = courseRes.data as unknown as Course;
        if (!store.courses) store.courses = [];
        const existingIdx = store.courses.findIndex((c) => c.id === authCourse.id);
        if (existingIdx >= 0) {
          store.courses[existingIdx] = { ...store.courses[existingIdx], ...authCourse };
        } else {
          store.courses.push(authCourse);
        }
      }

      const phoneCheck = resolvePhoneWithCountry(input.country_code, input.phone, 'Phone number', true);
      if (!phoneCheck.isValid) {
        throw new Error(phoneCheck.error || 'Please enter a valid phone number.');
      }
      if (input.alternate_phone && input.alternate_phone.trim()) {
        const altCheck = validateAlternatePhoneNumber(input.alternate_phone, 'Alternate mobile number');
        if (!altCheck.isValid) {
          throw new Error(altCheck.error || 'Please enter a valid alternate mobile number.');
        }
      }
      if (input.initial_payment_amount && input.initial_payment_amount > 0) {
        const mode = input.payment_mode || 'UPI';
        if (mode !== 'Cash' && !/^[0-9]{5}$/.test((input.transaction_reference ?? '').trim())) {
          throw new Error('Please enter exactly 5 digits.');
        }
      }

      // Check idempotency only after input validations succeed
      if (input.idempotency_key) {
        const existing = await idempotencyService.acquireAsync(input.idempotency_key, actor.id, targetTenant, input, 'admission_create');
        if (existing.isExisting && existing.result) {
          return NextResponse.json(existing.result);
        }
        acquiredIdempotency = true;
      }
    } catch (valErr) {
      if (acquiredIdempotency && input?.idempotency_key && actor) {
        await idempotencyService.failAsync(input.idempotency_key, actor.id, targetTenant, 'admission_create');
        acquiredIdempotency = false;
      }
      throw valErr;
    }

    // Resolve verified team members for counsellor_lead
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;

    // Enforce strict registration ownership: carry forward CRM lead's counsellor_id when omitted
    const effectiveRequestedCounsellorId =
      input.counsellor_id?.trim() || authorizedLeadRecord?.counsellor_id || undefined;
    await Promise.all([
      ensureStaffProfileLoaded(effectiveRequestedCounsellorId, targetTenant),
      ensureStaffProfileLoaded(input.consultant_id, targetTenant),
    ]);
    const { counsellor_id: assignedCounsellorId, counsellor_name: assignedCounsellorName } =
      validateAdmissionRegistrationOwnership(actor, effectiveRequestedCounsellorId, store.users, teamMembers);
    const resolvedInstituteId = input.institute_id ?? authorizedLeadRecord?.institute_id ?? undefined;
    const resolvedInstituteName = input.institute_name?.trim() || authorizedLeadRecord?.institute_name?.trim() || undefined;
    if (isLiveSupabaseEnabled() && !resolvedInstituteId && !resolvedInstituteName) {
      return NextResponse.json(
        { success: false, error: 'Institute selection is required when creating an admission.' },
        { status: 400 }
      );
    }
    if (input.require_consultant === true && (!input.consultant_id || !String(input.consultant_id).trim())) {
      return NextResponse.json(
        { success: false, error: 'Assigned consultant is required when creating an admission.' },
        { status: 400 }
      );
    }
    const assignedConsultant = resolveValidatedConsultant(input.consultant_id, store.users, {
      tenant: targetTenant,
      instituteId: resolvedInstituteId ?? null,
      courseId: input.course_id,
    });

    const currentActor = actor;
    const currentInput = input;
    const isLean = Boolean((currentInput as any).lean);
    const data = await paymentTransaction(currentActor, async () => {
      const result = await createAdmissionWorkflow(
        {
          ...currentInput,
          counsellor_id: assignedCounsellorId,
          counsellor_name: assignedCounsellorName,
          consultant_id: assignedConsultant?.id ?? null,
          consultant_name: assignedConsultant?.full_name ?? null,
          institute_id: resolvedInstituteId,
          institute_name: resolvedInstituteName,
        },
        currentActor.id,
        true
      );
      if (isLean) {
        return { result };
      }
      return { result, snapshot: visibleWorkflowSnapshot(currentActor, teamMembers) };
    });

    const responsePayload = { success: true, ...data };
    if (input.idempotency_key) {
      await idempotencyService.completeAsync(input.idempotency_key, actor.id, targetTenant, responsePayload, 'admission_create');
    }

    emitSyncEvent('admissions', 'created', {
      entity_id: (data as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });
    emitSyncEvent('onboarding', 'created', {
      entity_id: (data as any)?.result?.admission?.id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });

    return NextResponse.json(responsePayload);
  } catch (error) {
    if (acquiredIdempotency && input?.idempotency_key && actor) {
      await idempotencyService.failAsync(input.idempotency_key, actor.id, targetTenant, 'admission_create');
    }
    const message = error instanceof Error ? error.message : 'Admission failed.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : (error as any)?.statusCode || 400,
      }
    );
  }
}

const assignCounsellorSchema = z.object({
  admission_id: z.string().min(1),
  counsellor_id: z.string().min(1),
});

export async function PATCH(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'counsellor_lead'].includes(actor.role)) {
      throw new Error('Forbidden: Only administrators or counsellor leads can assign admission counsellors.');
    }

    const { admission_id, counsellor_id } = assignCounsellorSchema.parse(await request.json());
    const targetTenant = tenantId(actor);
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    let onboardingStudentIds: Set<string> | undefined;
    if (actor.role === 'onboarding_team') {
      if (isLiveSupabaseEnabled()) {
        const { data: onbRows } = await createAdminClient()
          .from('onboarding_cases')
          .select('student_id, admission_id')
          .eq('tenant_id', tenantId(actor));
        onboardingStudentIds = new Set(
          (onbRows || []).flatMap((c: any) => [c.student_id, c.admission_id].filter(Boolean))
        );
      } else {
        onboardingStudentIds = new Set(
          (store.onboardingCases || [])
            .filter((c) => tenantId(c) === tenantId(actor))
            .flatMap((c) => [c.student_id, c.admission_id].filter(Boolean))
        );
      }
    }
    const scope = await resolveAdmissionScope(actor, teamMembers, onboardingStudentIds);

    const data = await paymentTransaction(actor, async () => {
      const admission = (store.admissions || []).find(
        (a) => a.id === admission_id && tenantId(a) === targetTenant
      );
      if (!admission) {
        throw new Error('Admission record not found.');
      }
      assertAdmissionAccess(scope, admission);

      if (actor.role === 'counsellor_lead') {
        const allowedIds = new Set([actor.id, ...(teamMembers || [])]);
        if (!allowedIds.has(counsellor_id)) {
          throw new Error('Forbidden: Sales Leads can only assign admissions to themselves or verified team members.');
        }
      }

      const assigned = validateCounsellorAssignment(counsellor_id, store.users || [], targetTenant);

      if (isLiveSupabaseEnabled()) {
        const adminDb = createAdminClient();
        const { error: dbErr } = await adminDb
          .from('admissions')
          .update({
            counsellor_id: assigned.id,
            counsellor_name: assigned.full_name,
            updated_at: new Date().toISOString(),
          })
          .eq('id', admission.id)
          .eq('tenant_id', targetTenant);
        if (dbErr) {
          throw new Error(`Failed to update admission counsellor in database: ${dbErr.message}`);
        }
      }

      const oldValues = {
        counsellor_id: admission.counsellor_id ?? null,
        counsellor_name: admission.counsellor_name ?? null,
      };
      admission.counsellor_id = assigned.id;
      admission.counsellor_name = assigned.full_name;
      admission.updated_at = new Date().toISOString();

      for (const stu of store.students || []) {
        if (stu.admission_id === admission.id) {
          stu.counsellor_id = assigned.id;
          stu.counsellor_name = assigned.full_name;
        }
      }
      for (const fa of store.feeAccounts || []) {
        if (fa.admission_id === admission.id) {
          (fa as any).counsellor_id = assigned.id;
        }
      }
      for (const sf of store.studentFees || []) {
        if (sf.enrollment_id === admission.id || sf.admission_number === admission.admission_number) {
          sf.counsellor_id = assigned.id;
          sf.counsellor_name = assigned.full_name;
        }
      }

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action: 'ADMISSION_COUNSELLOR_ASSIGNED',
        module: 'ADMISSIONS',
        record_id: admission.id,
        old_value: oldValues,
        new_value: { counsellor_id: assigned.id, counsellor_name: assigned.full_name },
      });

      return { admission, snapshot: visibleWorkflowSnapshot(actor, teamMembers) };
    });

    emitSyncEvent('admissions', 'updated', {
      entity_id: admission_id,
      tenant_id: targetTenant,
      actor_id: actor.id,
    });

    return NextResponse.json({ success: true, ...data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Counsellor assignment failed.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : message.includes('not found')
          ? 404
          : 400,
      }
    );
  }
}
