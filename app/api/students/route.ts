import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import {
  STUDENT_DIRECTORY_ROLES,
  canAccessStudent,
  resolveCounsellorTeamMembers,
  resolveStudentScope,
  synchronizeStudentFromAdmission,
} from '@/lib/auth/admission-access';
import { store } from '@/lib/services/data-store';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Admission, Student, UserProfile } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STUDENT_LIST_COLUMNS = [
  'id',
  'user_id',
  'admission_id',
  'student_code',
  'student_unique_id',
  'admission_number',
  'full_name',
  'email',
  'phone',
  'alternate_phone',
  'photo_url',
  'profile_photo',
  'course_id',
  'batch_id',
  'institute_id',
  'institute_name',
  'trainer_id',
  'joining_date',
  'status',
  'total_fee',
  'paid_amount',
  'outstanding_amount',
  'attendance_percentage',
  'course_progress',
  'placement_status',
  'tenant_id',
  'created_at',
  'updated_at',
].join(',');

const STUDENT_ADMISSION_COLUMNS =
  'id,admission_number,course_id,counsellor_id,counsellor_name,institute_id,institute_name,training_category,training_mode';

function sanitizePostgrestFilterValue(raw: string): string {
  return raw.replace(/[,()]/g, ' ').trim();
}

function stripSensitiveFinancialFields(student: Student, role: UserProfile['role']): Student {
  if (role === 'consultant' || role === 'trainer' || role === 'support' || role === 'placement_coordinator') {
    const { total_fee: _tf, paid_amount: _pa, outstanding_amount: _oa, ...rest } = student as any;
    return rest as Student;
  }
  return student;
}

function normalizePagination(pageParam: string | null, pageSizeParam: string | null) {
  const rawPage = pageParam !== null ? Number(pageParam) : 1;
  const rawSize = pageSizeParam !== null ? Number(pageSizeParam) : 25;
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(50, Math.floor(rawSize)) : 25;
  return { page, pageSize };
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!STUDENT_DIRECTORY_ROLES.includes(actor.role as any)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Student directory access required.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const { searchParams } = request.nextUrl;
    const courseId = searchParams.get('course_id') || undefined;
    const batchId = searchParams.get('batch_id') || undefined;
    const consultantId = searchParams.get('consultant_id') || undefined;
    const status = searchParams.get('status') || undefined;
    const instituteId = searchParams.get('institute_id') || undefined;
    const trainingType = searchParams.get('training_type')?.trim().toLowerCase() || undefined;
    const search = searchParams.get('search')?.trim() || undefined;
    const isExport = searchParams.get('export') === 'true';
    const includeSummary = searchParams.get('include_summary') === 'true';
    const { page: requestedPage, pageSize } = normalizePagination(
      searchParams.get('page'),
      searchParams.get('page_size')
    );

    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const scope = await resolveStudentScope(actor, teamMembers);

    let students: Student[] = [];
    let totalItems = 0;
    let totalPages = 1;
    let page = requestedPage;
    let summary:
      | {
          totalStudents: number;
          activeLearners: number;
          inactiveLearners: number;
          completedLearners: number;
          feeDueAccounts: number;
        }
      | undefined;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      store.reconcileAuthoritativeCourses();
      const coursesById = new Map((store.courses || []).map((c) => [c.id, c]));

      // Short-circuit roles with empty assigned sets before querying students
      if (actor.role === 'consultant' && (!scope.consultantStudentIds || scope.consultantStudentIds.size === 0)) {
        return NextResponse.json(
          {
            success: true,
            count: 0,
            students: [],
            ...(!isExport
              ? {
                  pagination: {
                    page: 1,
                    pageSize,
                    totalItems: 0,
                    totalPages: 1,
                    hasNextPage: false,
                    hasPreviousPage: false,
                  },
                }
              : {}),
            ...(includeSummary
              ? {
                  summary: {
                    totalStudents: 0,
                    activeLearners: 0,
                    inactiveLearners: 0,
                    completedLearners: 0,
                    feeDueAccounts: 0,
                  },
                }
              : {}),
          },
          { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
        );
      }

      // Consultant status filter maps to student_dashboard_profiles.consultant_student_status
      let consultantStatusStudentIds: string[] | null = null;
      if (actor.role === 'consultant' && status && status !== 'All' && scope.consultantStudentIds?.size) {
        const assignedIds = Array.from(scope.consultantStudentIds);
        const { data: statusRows, error: statusErr } = await db
          .from('student_dashboard_profiles')
          .select('student_id, consultant_student_status')
          .in('student_id', assignedIds);
        if (statusErr) throw new Error('Unable to filter consultant student statuses.');
        const statusMap = new Map<string, string>(
          (statusRows || []).map((r: any) => [String(r.student_id), String(r.consultant_student_status || 'Active')])
        );
        consultantStatusStudentIds = assignedIds.filter((id) => (statusMap.get(id) || 'Active') === status);
        if (consultantStatusStudentIds.length === 0) {
          return NextResponse.json(
            {
              success: true,
              count: 0,
              students: [],
              ...(!isExport
                ? {
                    pagination: {
                      page: 1,
                      pageSize,
                      totalItems: 0,
                      totalPages: 1,
                      hasNextPage: false,
                      hasPreviousPage: false,
                    },
                  }
                : {}),
            },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
      }

      let counsellorAdmissionIds: string[] | null = null;
      if (actor.role === 'counsellor' || actor.role === 'counsellor_lead') {
        const allowedIds = scope.counsellorIds || [actor.id];
        const { data: admRows, error: admErr } = await db
          .from('admissions')
          .select('id')
          .eq('tenant_id', scope.tenant)
          .in('counsellor_id', allowedIds);
        if (admErr) throw new Error('Unable to resolve counsellor student scope.');
        counsellorAdmissionIds = (admRows || []).map((r: any) => String(r.id));
        if (counsellorAdmissionIds.length === 0) {
          return NextResponse.json(
            {
              success: true,
              count: 0,
              students: [],
              ...(!isExport
                ? {
                    pagination: {
                      page: 1,
                      pageSize,
                      totalItems: 0,
                      totalPages: 1,
                      hasNextPage: false,
                      hasPreviousPage: false,
                    },
                  }
                : {}),
              ...(includeSummary
                ? { summary: { total: 0, active: 0, inactive: 0, completed: 0, dueCount: 0 } }
                : {}),
            },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
      }

      // Personal training filter maps to existing courses / admissions (no new tables or columns)
      let personalTrainingCourseIds: string[] | null = null;
      if (trainingType === 'personal') {
        const matchedIds = new Set<string>();
        for (const c of store.courses || []) {
          if ((c.course_name || '').trim().toLowerCase().includes('personal training')) {
            matchedIds.add(c.id);
          }
        }
        const { data: ptCourses } = await db
          .from('courses')
          .select('id, course_name')
          .ilike('course_name', '%personal training%');
        for (const c of ptCourses || []) {
          if (c?.id) matchedIds.add(String(c.id));
        }
        personalTrainingCourseIds = Array.from(matchedIds);
        if (personalTrainingCourseIds.length === 0) {
          return NextResponse.json(
            {
              success: true,
              count: 0,
              students: [],
              ...(!isExport
                ? {
                    pagination: {
                      page: 1,
                      pageSize,
                      totalItems: 0,
                      totalPages: 1,
                      hasNextPage: false,
                      hasPreviousPage: false,
                    },
                  }
                : {}),
              ...(includeSummary
                ? {
                    summary: {
                      totalStudents: 0,
                      activeLearners: 0,
                      inactiveLearners: 0,
                      completedLearners: 0,
                      feeDueAccounts: 0,
                    },
                  }
                : {}),
            },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
      }

      const applyRoleAndScope = (query: any) => {
        let q = query.eq('tenant_id', scope.tenant);
        if (actor.role === 'student') {
          // OBS-AUTH-002: Scope students strictly by authoritative user_id/id within tenant (no email.eq widening)
          const safeId = sanitizePostgrestFilterValue(actor.id);
          q = q.or(`user_id.eq.${safeId},id.eq.${safeId}`);
        } else if ((actor.role === 'counsellor' || actor.role === 'counsellor_lead') && counsellorAdmissionIds) {
          q = q.in('admission_id', counsellorAdmissionIds);
        } else if (actor.role === 'consultant') {
          const targetIds = consultantStatusStudentIds || Array.from(scope.consultantStudentIds || []);
          q = q.in('id', targetIds);
        } else if (actor.role === 'onboarding_team' && scope.onboardingStudentIds?.size) {
          q = q.in('id', Array.from(scope.onboardingStudentIds));
        } else if (actor.role === 'trainer' && Array.isArray(actor.assigned_course_ids) && actor.assigned_course_ids.length > 0) {
          q = q.in('course_id', actor.assigned_course_ids);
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
        return q;
      };

      // Explicit consultant filter maps to student_dashboard_profiles.consultant_id
      let consultantFilterStudentIds: string[] | null = null;
      if (consultantId && consultantId !== 'All') {
        const { data: cRows, error: cErr } = await db
          .from('student_dashboard_profiles')
          .select('student_id')
          .eq('consultant_id', consultantId);
        if (cErr) throw new Error('Unable to filter by consultant.');
        consultantFilterStudentIds = (cRows || [])
          .map((r: any) => String(r.student_id || ''))
          .filter(Boolean);
        if (consultantFilterStudentIds.length === 0) {
          return NextResponse.json(
            {
              success: true,
              count: 0,
              students: [],
              ...(!isExport
                ? {
                    pagination: {
                      page: 1,
                      pageSize,
                      totalItems: 0,
                      totalPages: 1,
                      hasNextPage: false,
                      hasPreviousPage: false,
                    },
                  }
                : {}),
            },
            { headers: { 'Cache-Control': 'private, no-cache, no-store, must-revalidate' } }
          );
        }
      }

      // Phone/profile search enrichment so formatted phone numbers (+61 401 916 990 vs +61401916990)
      // and mobile_number stored in student_dashboard_profiles always match
      let searchDashStudentIds: string[] = [];
      const searchDigits = search ? search.replace(/\D/g, '') : '';
      const searchDigitPattern =
        searchDigits.length >= 4 ? searchDigits.split('').join('%') : '';
      if (search) {
        const safeSearch = sanitizePostgrestFilterValue(search);
        const dashOrParts: string[] = [];
        if (safeSearch) {
          dashOrParts.push(
            `mobile_number.ilike.%${safeSearch}%`,
            `alternate_mobile_number.ilike.%${safeSearch}%`,
            `email.ilike.%${safeSearch}%`,
            `aadhar_full_name.ilike.%${safeSearch}%`
          );
        }
        if (searchDigitPattern) {
          dashOrParts.push(
            `mobile_number.ilike.%${searchDigitPattern}%`,
            `alternate_mobile_number.ilike.%${searchDigitPattern}%`
          );
        }
        if (dashOrParts.length > 0) {
          const { data: dashSearchRows } = await db
            .from('student_dashboard_profiles')
            .select('student_id')
            .or(dashOrParts.join(','));
          searchDashStudentIds = (dashSearchRows || [])
            .map((r: any) => String(r.student_id || ''))
            .filter(Boolean);
        }
      }

      const applyQueryFilters = (query: any) => {
        let q = applyRoleAndScope(query);
        if (courseId && courseId !== 'All') q = q.eq('course_id', courseId);
        if (personalTrainingCourseIds) q = q.in('course_id', personalTrainingCourseIds);
        if (batchId && batchId !== 'All') q = q.eq('batch_id', batchId);
        if (consultantFilterStudentIds) q = q.in('id', consultantFilterStudentIds);
        if (status && status !== 'All' && actor.role !== 'consultant') q = q.eq('status', status);
        if (instituteId && instituteId !== 'All') {
          if (instituteId === 'unassigned') {
            q = q.is('institute_id', null).is('institute_name', null);
          } else {
            const safeInst = sanitizePostgrestFilterValue(instituteId);
            if (safeInst) q = q.or(`institute_id.eq.${safeInst},institute_name.eq.${safeInst}`);
          }
        }
        if (search) {
          const safeSearch = sanitizePostgrestFilterValue(search);
          const orParts: string[] = [];
          if (safeSearch) {
            orParts.push(
              `full_name.ilike.%${safeSearch}%`,
              `student_code.ilike.%${safeSearch}%`,
              `student_unique_id.ilike.%${safeSearch}%`,
              `admission_number.ilike.%${safeSearch}%`,
              `email.ilike.%${safeSearch}%`,
              `phone.ilike.%${safeSearch}%`,
              `alternate_phone.ilike.%${safeSearch}%`
            );
          }
          if (searchDigitPattern) {
            orParts.push(
              `phone.ilike.%${searchDigitPattern}%`,
              `alternate_phone.ilike.%${searchDigitPattern}%`
            );
          }
          if (searchDashStudentIds.length > 0) {
            orParts.push(`id.in.(${searchDashStudentIds.join(',')})`);
          }
          if (orParts.length > 0) {
            q = q.or(orParts.join(','));
          }
        }
        return q;
      };

      const applySummaryScope = (query: any) => {
        let q = applyRoleAndScope(query);
        if (personalTrainingCourseIds) q = q.in('course_id', personalTrainingCourseIds);
        return q;
      };

      const summaryPromise = includeSummary
        ? Promise.all([
            applySummaryScope(db.from('students').select('id', { count: 'exact', head: true })),
            applySummaryScope(db.from('students').select('id', { count: 'exact', head: true })).eq('status', 'Active'),
            applySummaryScope(db.from('students').select('id', { count: 'exact', head: true })).eq('status', 'Inactive'),
            applySummaryScope(db.from('students').select('id', { count: 'exact', head: true })).eq('status', 'Completed'),
            actor.role === 'consultant'
              ? Promise.resolve({ count: 0 })
              : applySummaryScope(db.from('students').select('id', { count: 'exact', head: true })).gt('outstanding_amount', 0),
          ])
        : Promise.resolve(null);

      if (isExport) {
        const exportRows: Student[] = [];
        const [summaryResults] = await Promise.all([
          summaryPromise,
          (async () => {
            for (let offset = 0; ; offset += 1000) {
              const res = await applyQueryFilters(db.from('students').select(STUDENT_LIST_COLUMNS))
                .order('created_at', { ascending: false })
                .order('id', { ascending: true })
                .range(offset, offset + 999);
              if (res.error) throw new Error('Unable to export student directory.');
              exportRows.push(...((res.data || []) as Student[]));
              if (!res.data || res.data.length < 1000) break;
            }
          })(),
        ]);
        students = exportRows;
        totalItems = students.length;
        if (summaryResults) {
          const [totalRes, activeRes, inactiveRes, completedRes, dueRes] = summaryResults;
          summary = {
            totalStudents: totalRes.count ?? totalItems,
            activeLearners: activeRes.count ?? 0,
            inactiveLearners: inactiveRes.count ?? 0,
            completedLearners: completedRes.count ?? 0,
            feeDueAccounts: dueRes.count ?? 0,
          };
        }
      } else {
        const offset = (requestedPage - 1) * pageSize;
        const [res, summaryResults] = await Promise.all([
          applyQueryFilters(db.from('students').select(STUDENT_LIST_COLUMNS, { count: 'exact' }))
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1),
          summaryPromise,
        ]);
        if (res.error) throw new Error('Unable to load student directory.');

        totalItems = typeof res.count === 'number' ? res.count : (res.data || []).length;
        totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        page = Math.min(requestedPage, totalPages);

        if (page !== requestedPage && totalItems > 0) {
          const clampedOffset = (page - 1) * pageSize;
          const retry = await applyQueryFilters(db.from('students').select(STUDENT_LIST_COLUMNS))
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(clampedOffset, clampedOffset + pageSize - 1);
          if (retry.error) throw new Error('Unable to load student directory.');
          students = (retry.data || []) as Student[];
        } else {
          students = (res.data || []) as Student[];
        }

        if (summaryResults) {
          const [totalRes, activeRes, inactiveRes, completedRes, dueRes] = summaryResults;
          summary = {
            totalStudents: totalRes.count ?? totalItems,
            activeLearners: activeRes.count ?? 0,
            inactiveLearners: inactiveRes.count ?? 0,
            completedLearners: completedRes.count ?? 0,
            feeDueAccounts: dueRes.count ?? 0,
          };
        }
      }

      // Page-scoped enrichment (only for the <= 25 / <= 50 rows on the current page)
      if (students.length > 0) {
        const pageStudentIds = students.map((s) => s.id).filter(Boolean);
        const pageAdmissionIds = Array.from(new Set(students.map((s) => s.admission_id).filter(Boolean)));
        const [profileResult, admResult] = await Promise.all([
          db
            .from('student_dashboard_profiles')
            .select('student_id, consultant_student_status, consultant_id, consultant_name, mobile_number, updated_at')
            .in('student_id', pageStudentIds),
          pageAdmissionIds.length > 0
            ? db.from('admissions').select(STUDENT_ADMISSION_COLUMNS).in('id', pageAdmissionIds)
            : Promise.resolve({ data: [], error: null }),
        ]);

        const dashByStudentId = new Map<
          string,
          {
            status?: string;
            consultant_id?: string;
            consultant_name?: string;
            mobile_number?: string;
            updated_at?: string;
          }
        >();
        for (const r of profileResult.data || []) {
          if (!r.student_id) continue;
          dashByStudentId.set(String(r.student_id), {
            status: r.consultant_student_status ? String(r.consultant_student_status) : undefined,
            consultant_id: r.consultant_id ? String(r.consultant_id) : undefined,
            consultant_name: r.consultant_name ? String(r.consultant_name) : undefined,
            mobile_number: r.mobile_number ? String(r.mobile_number) : undefined,
            updated_at: r.updated_at ? String(r.updated_at) : undefined,
          });
        }
        const admissionsById = new Map<string, Admission>(
          ((admResult.data || []) as Admission[]).map((a) => [a.id, a])
        );

        // Batch-load authoritative course names ONLY for course IDs used by the current page/export
        const pageCourseIds = Array.from(
          new Set(
            students
              .flatMap((s) => {
                const adm = s.admission_id ? admissionsById.get(s.admission_id) : undefined;
                return [adm?.course_id, s.course_id];
              })
              .filter((cid): cid is string => typeof cid === 'string' && cid.trim().length > 0)
              .map((cid) => cid.trim())
          )
        );
        const dbCoursesById = new Map<string, { id: string; course_name: string }>();
        if (pageCourseIds.length > 0) {
          const CHUNK_SIZE = 500;
          for (let i = 0; i < pageCourseIds.length; i += CHUNK_SIZE) {
            const chunk = pageCourseIds.slice(i, i + CHUNK_SIZE);
            const { data: courseRows } = await db
              .from('courses')
              .select('id, course_name')
              .in('id', chunk);
            for (const c of courseRows || []) {
              if (c?.id && c?.course_name) {
                dbCoursesById.set(String(c.id), {
                  id: String(c.id),
                  course_name: String(c.course_name),
                });
              }
            }
          }
        }

        const missingCounsellorIds = Array.from(
          new Set(
            ((admResult.data || []) as Admission[])
              .filter((a) => a.counsellor_id && !a.counsellor_name?.trim())
              .map((a) => String(a.counsellor_id))
          )
        );
        const counsellorNameById = new Map<string, string>();
        if (missingCounsellorIds.length > 0) {
          const { data: counsellorProfiles } = await db
            .from('profiles')
            .select('id, full_name')
            .in('id', missingCounsellorIds);
          for (const cp of counsellorProfiles || []) {
            if (cp?.id && cp?.full_name) {
              counsellorNameById.set(String(cp.id), String(cp.full_name));
            }
          }
        }

        students = students.map((s) => {
          const rawAdm = s.admission_id ? admissionsById.get(s.admission_id) : undefined;
          const linkedAdmission =
            rawAdm && rawAdm.counsellor_id && !rawAdm.counsellor_name?.trim()
              ? { ...rawAdm, counsellor_name: counsellorNameById.get(String(rawAdm.counsellor_id)) || rawAdm.counsellor_name }
              : rawAdm;
          const effectiveCourseId = linkedAdmission?.course_id || s.course_id;
          const dbCourse = effectiveCourseId ? dbCoursesById.get(effectiveCourseId) : undefined;
          const fallbackCourse = effectiveCourseId ? coursesById.get(effectiveCourseId) : undefined;
          const course = (dbCourse || fallbackCourse) as typeof fallbackCourse;
          const synced = synchronizeStudentFromAdmission(s, linkedAdmission, course, counsellorNameById);
          const dash = dashByStudentId.get(s.id);
          const dashTs = dash?.updated_at ? new Date(dash.updated_at).getTime() : 0;
          const stuTs = synced.updated_at ? new Date(synced.updated_at).getTime() : 0;
          const withDash = {
            ...synced,
            ...(dash?.status ? { consultant_student_status: dash.status } : {}),
            ...(dash?.consultant_id ? { consultant_id: dash.consultant_id } : {}),
            ...(dash?.consultant_name ? { consultant_name: dash.consultant_name } : {}),
            ...(dash?.mobile_number && (!stuTs || dashTs >= stuTs) ? { phone: dash.mobile_number } : {}),
          } as Student;
          return stripSensitiveFinancialFields(withDash, actor.role);
        });
      }
    } else {
      // Test / in-memory store mode (zero GET-time reconciliation side effects)
      const admissionsById = new Map((store.admissions || []).map((a) => [a.id, a]));
      const admissionsByNumber = new Map(
        (store.admissions || []).filter((a) => a.admission_number).map((a) => [a.admission_number, a])
      );
      const coursesById = new Map((store.courses || []).map((c) => [c.id, c]));
      const dashByStudentId = new Map(
        (store.studentDashboardProfiles || [])
          .filter((p) => p.student_id)
          .map((p) => [p.student_id, p])
      );

      const counsellorNameById = new Map<string, string>();
      const actorTenant = tenantId(actor);
      for (const u of store.users || []) {
        if (u?.id && u?.full_name && tenantId(u) === actorTenant) {
          counsellorNameById.set(String(u.id), u.full_name.trim());
        }
      }

      let scoped = (store.students || [])
        .map((s) => {
          const linkedAdmission =
            admissionsById.get(s.admission_id) ||
            (s.admission_number ? admissionsByNumber.get(s.admission_number) : undefined);
          const course = coursesById.get(linkedAdmission?.course_id || s.course_id);
          const synced = synchronizeStudentFromAdmission(s, linkedAdmission, course, counsellorNameById);
          const dash = dashByStudentId.get(s.id);
          const dashTs = dash?.updated_at ? new Date(dash.updated_at).getTime() : 0;
          const stuTs = synced.updated_at ? new Date(synced.updated_at).getTime() : 0;
          return {
            ...synced,
            ...(dash?.consultant_student_status ? { consultant_student_status: dash.consultant_student_status } : {}),
            ...(dash?.consultant_id ? { consultant_id: dash.consultant_id } : {}),
            ...(dash?.consultant_name ? { consultant_name: dash.consultant_name } : {}),
            ...(dash?.mobile_number && (!stuTs || dashTs >= stuTs) ? { phone: dash.mobile_number } : {}),
          } as Student;
        })
        .filter((s) => {
          const linkedAdmission =
            admissionsById.get(s.admission_id) ||
            (s.admission_number ? admissionsByNumber.get(s.admission_number) : undefined);
          return canAccessStudent(scope, s, linkedAdmission);
        });

      if (includeSummary) {
        summary = {
          totalStudents: scoped.length,
          activeLearners: scoped.filter(
            (s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Active'
          ).length,
          inactiveLearners: scoped.filter(
            (s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Inactive'
          ).length,
          completedLearners: scoped.filter(
            (s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Completed'
          ).length,
          feeDueAccounts: scoped.filter((s) => (s.outstanding_amount || 0) > 0).length,
        };
      }

      if (courseId && courseId !== 'All') scoped = scoped.filter((s) => s.course_id === courseId);
      if (trainingType === 'personal') {
        scoped = scoped.filter(
          (s) =>
            (s.course_name || '').trim().toLowerCase().includes('personal training') ||
            (s.training_category || '').trim().toLowerCase().includes('personal')
        );
      }
      if (batchId && batchId !== 'All') scoped = scoped.filter((s) => s.batch_id === batchId);
      if (consultantId && consultantId !== 'All') scoped = scoped.filter((s) => s.consultant_id === consultantId);
      if (status && status !== 'All') {
        scoped = scoped.filter((s) =>
          actor.role === 'consultant'
            ? ((s as any).consultant_student_status || s.status || 'Active') === status
            : s.status === status
        );
      }
      if (instituteId && instituteId !== 'All') {
        scoped = scoped.filter((s) =>
          instituteId === 'unassigned'
            ? !s.institute_id && !s.institute_name
            : s.institute_id === instituteId || s.institute_name === instituteId
        );
      }
      if (search) {
        const q = search.toLowerCase();
        const qDigits = search.replace(/\D/g, '');
        scoped = scoped.filter(
          (s) =>
            s.full_name?.toLowerCase().includes(q) ||
            s.student_code?.toLowerCase().includes(q) ||
            s.student_unique_id?.toLowerCase().includes(q) ||
            s.admission_number?.toLowerCase().includes(q) ||
            s.email?.toLowerCase().includes(q) ||
            (s.phone != null && String(s.phone).toLowerCase().includes(q)) ||
            (qDigits.length >= 4 &&
              ((s.phone != null && String(s.phone).replace(/\D/g, '').includes(qDigits)) ||
                (s.alternate_phone != null && String(s.alternate_phone).replace(/\D/g, '').includes(qDigits))))
        );
      }

      scoped.sort((a, b) => {
        const cmp = (b.created_at || '').localeCompare(a.created_at || '');
        return cmp !== 0 ? cmp : (a.id || '').localeCompare(b.id || '');
      });

      totalItems = scoped.length;
      if (isExport) {
        students = scoped.map((s) => stripSensitiveFinancialFields(s, actor.role));
      } else {
        totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
        page = Math.min(requestedPage, totalPages);
        const start = (page - 1) * pageSize;
        students = scoped.slice(start, start + pageSize).map((s) => stripSensitiveFinancialFields(s, actor.role));
      }
    }

    return NextResponse.json(
      {
        success: true,
        count: totalItems,
        students,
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
        ...(summary ? { summary } : {}),
      },
      {
        headers: {
          'Cache-Control': 'private, no-cache, no-store, must-revalidate',
        },
      }
    );
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Failed to retrieve students.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized') ? 401 : message.startsWith('Forbidden') ? 403 : 500,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}
