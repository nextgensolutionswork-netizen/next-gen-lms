import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { STUDENT_DASHBOARD_SUMMARY_COLUMNS } from '@/lib/db/projections';
import { getInstitutes } from '@/lib/services/institute-service';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import type {
  MockInterviewSlot,
  ModuleMockInterview,
  Student,
  StudentDoubt,
} from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'trainer', 'admin', 'super_admin'] as const;

function getKolkataTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getKolkataWeekBounds(): { startYmd: string; endYmd: string } {
  const todayYmd = getKolkataTodayYmd();
  const [y, m, d] = todayYmd.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = utc.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(utc.getTime() + diffToMon * 86400000);
  const sun = new Date(mon.getTime() + 6 * 86400000);
  return {
    startYmd: mon.toISOString().slice(0, 10),
    endYmd: sun.toISOString().slice(0, 10),
  };
}

function getKolkataMonthPrefix(): string {
  return getKolkataTodayYmd().slice(0, 7); // YYYY-MM
}

function toYmd(isoOrYmd?: string | null): string {
  if (!isoOrYmd) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrYmd)) return isoOrYmd;
  const d = new Date(isoOrYmd);
  if (Number.isNaN(d.getTime())) return String(isoOrYmd).slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

const STATUS_ORDER = [
  'Active',
  'Inactive',
  'Removed',
  'Reassigned',
  'Completed',
  'Placements',
  'Placed',
] as const;

function normalizeStudentStatus(raw?: string | null): string {
  const s = (raw || 'Active').trim();
  const lower = s.toLowerCase();
  if (lower === 'active') return 'Active';
  if (lower === 'inactive' || lower === 'paused' || lower === 'hold') return 'Inactive';
  if (lower === 'removed' || lower === 'dropped') return 'Removed';
  if (lower === 'reassigned') return 'Reassigned';
  if (lower === 'completed') return 'Completed';
  if (lower === 'placements' || lower === 'placement') return 'Placements';
  if (lower === 'placed') return 'Placed';
  return s || 'Active';
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor) || 'default';
    const { searchParams } = req.nextUrl;

    const courseIdsParams = searchParams.getAll('course_ids');
    const singleCourseId = searchParams.get('course_id');
    const selectedCourseIds = Array.from(
      new Set(
        courseIdsParams
          .flatMap((v) => v.split(','))
          .map((v) => v.trim())
          .filter((v) => v && v.toLowerCase() !== 'all')
      )
    );
    // Backward compatibility: fall back to single course_id when course_ids is absent
    const effectiveCourseIds =
      selectedCourseIds.length > 0
        ? selectedCourseIds
        : singleCourseId && singleCourseId.trim() && singleCourseId.trim().toLowerCase() !== 'all'
        ? [singleCourseId.trim()]
        : [];
    const trainingModeFilter = searchParams.get('training_mode') || 'All';
    const topicStatusFilter = searchParams.get('topic_status') || 'Active';

    const todayYmd = getKolkataTodayYmd();
    const weekBounds = getKolkataWeekBounds();
    const monthPrefix = getKolkataMonthPrefix();

    let students: Student[] = [];
    let profiles: Array<{
      student_id: string;
      consultant_student_status?: string | null;
      current_topic?: string | null;
      planned_start_date?: string | null;
      planned_end_date?: string | null;
      actual_start_date?: string | null;
      actual_end_date?: string | null;
    }> = [];
    let slots: MockInterviewSlot[] = [];
    let interviews: ModuleMockInterview[] = [];
    let tickets: StudentDoubt[] = [];
    let coursesList: Array<{ id: string; course_name: string }> = [];

    const isConsultant = actor.role === 'consultant' || actor.role === 'trainer';
    const assignedIdsSet = isConsultant
      ? await resolveConsultantStudentIds(actor)
      : null;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const assignedIds = assignedIdsSet ? Array.from(assignedIdsSet) : null;

      if (isConsultant && (!assignedIds || assignedIds.length === 0)) {
        // Still load slots created by this consultant and active courses
        const [{ data: slotRows }, { data: courseRows }] = await Promise.all([
          db
            .from('mock_interview_slots')
            .select('status, slot_date, booked_student_id')
            .eq('tenant_id', actorTenant)
            .eq('consultant_id', actor.id),
          getCachedCourseRead('course-list:name-asc', () =>
            db.from('courses').select('id, course_name').order('course_name', { ascending: true })
          ),
        ]);
        slots = (slotRows || []) as MockInterviewSlot[];
        coursesList = (courseRows || []) as Array<{ id: string; course_name: string }>;
      } else {
        let stuQuery = db
          .from('students')
          .select(STUDENT_DASHBOARD_SUMMARY_COLUMNS)
          .eq('tenant_id', actorTenant);
        if (assignedIds) {
          stuQuery = stuQuery.in('id', assignedIds);
        }

        const profileQuery = assignedIds
          ? db
              .from('student_dashboard_profiles')
              .select(
                'student_id, consultant_student_status, current_topic, planned_start_date, planned_end_date, actual_start_date, actual_end_date'
              )
              .in('student_id', assignedIds)
          : db
              .from('student_dashboard_profiles')
              .select(
                'student_id, consultant_student_status, current_topic, planned_start_date, planned_end_date, actual_start_date, actual_end_date'
              )
              .eq('tenant_id', actorTenant);

        let slotQuery = db
          .from('mock_interview_slots')
          .select('status, slot_date, booked_student_id')
          .eq('tenant_id', actorTenant);
        if (isConsultant) {
          slotQuery = slotQuery.eq('consultant_id', actor.id);
        }

        let interviewQuery = db
          .from('module_mock_interviews')
          .select('student_id, status, interview_date')
          .eq('tenant_id', actorTenant);
        if (assignedIds) {
          interviewQuery = interviewQuery.in('student_id', assignedIds);
        }

        let ticketQuery = db
          .from('student_doubts')
          .select('student_id, status, created_at, resolved_at, updated_at');
        if (assignedIds) {
          ticketQuery = ticketQuery.in('student_id', assignedIds);
        }

        const courseQuery = getCachedCourseRead('course-list:name-asc', () =>
          db.from('courses').select('id, course_name').order('course_name', { ascending: true })
        );

        const [stuRes, profRes, slotRes, intRes, tickRes, courseRes] = await Promise.all([
          stuQuery,
          profileQuery,
          slotQuery,
          interviewQuery,
          ticketQuery,
          courseQuery,
        ]);

        students = (stuRes.data || []) as Student[];
        profiles = (profRes.data || []) as any[];
        slots = (slotRes.data || []) as MockInterviewSlot[];
        interviews = (intRes.data || []) as ModuleMockInterview[];
        tickets = (tickRes.data || []) as StudentDoubt[];
        coursesList = (courseRes.data || []) as Array<{ id: string; course_name: string }>;
      }
    } else {
      coursesList = (store.courses || [])
        .filter((c) => ((c as any).tenant_id || 'default') === actorTenant)
        .map((c) => ({ id: c.id, course_name: c.course_name }));
      students = (store.students || []).filter((s) => {
        if ((s.tenant_id || 'default') !== actorTenant) return false;
        if (assignedIdsSet) return assignedIdsSet.has(s.id);
        return true;
      });
      const stuSet = new Set(students.map((s) => s.id));
      slots = (store.mockInterviewSlots || []).filter(
        (sl) =>
          (sl.tenant_id || 'default') === actorTenant &&
          (!isConsultant || sl.consultant_id === actor.id)
      );
      interviews = (store.moduleMockInterviews || []).filter(
        (iv) =>
          (iv.tenant_id || 'default') === actorTenant &&
          (!assignedIdsSet || stuSet.has(iv.student_id))
      );
      tickets = (store.doubts || []).filter(
        (t) =>
          ((t as any).tenant_id || 'default') === actorTenant &&
          (!assignedIdsSet || stuSet.has(t.student_id))
      );
    }

    // Build filter option lists dynamically from authorized courses
    // Preserve the 3 standard FICO courses first, and also include any other course assigned to authorized students
    const ALLOWED_COURSE_NAMES = [
      'FICO Direct Placement',
      'FICO Training To Placement',
      'SAP FICO PERSONAL TRAINING',
    ] as const;
    const allInstitutes = getInstitutes({ activeOnly: true });
    const courseOptionMap = new Map<string, string>();
    for (const targetName of ALLOWED_COURSE_NAMES) {
      const matched =
        coursesList.find(
          (c) => c.course_name?.trim().toLowerCase() === targetName.toLowerCase()
        ) ||
        students.find(
          (s) => s.course_name?.trim().toLowerCase() === targetName.toLowerCase()
        );
      if (matched && 'id' in matched && matched.course_name) {
        const cId = 'course_id' in matched ? matched.course_id : matched.id;
        if (cId) {
          courseOptionMap.set(cId, targetName);
          continue;
        }
      }
      courseOptionMap.set(targetName, targetName);
    }
    for (const s of students) {
      if (s.course_id && s.course_name && !courseOptionMap.has(s.course_id)) {
        const normalizedExisting = Array.from(courseOptionMap.values()).some(
          (name) => name.trim().toLowerCase() === s.course_name!.trim().toLowerCase()
        );
        if (!normalizedExisting) {
          courseOptionMap.set(s.course_id, s.course_name.trim());
        }
      }
    }

    // Deduplicate students by stable ID to prevent double-counting and enrich course_name when absent
    const courseNameById = new Map<string, string>();
    for (const c of coursesList) {
      if (c?.id && c?.course_name) {
        courseNameById.set(c.id, c.course_name);
      }
    }
    const uniqueStudentsMap = new Map<string, Student>();
    for (const s of students) {
      if (s?.id && !uniqueStudentsMap.has(s.id)) {
        uniqueStudentsMap.set(
          s.id,
          s.course_name || !s.course_id
            ? s
            : { ...s, course_name: courseNameById.get(s.course_id) || undefined }
        );
      }
    }
    const uniqueStudents = Array.from(uniqueStudentsMap.values());

    // Build selected course matcher sets (stable course IDs + name fallback for legacy callers)
    const selectedCourseIdSet = new Set(effectiveCourseIds);
    const selectedCourseNameSet = new Set(
      effectiveCourseIds.map((token) => {
        const optionName = courseOptionMap.get(token);
        return (optionName || token).trim().toLowerCase();
      })
    );

    // Apply top-bar filters to unique students
    const hasCourseFilter = effectiveCourseIds.length > 0;
    const filteredStudents = uniqueStudents.filter((s) => {
      if (hasCourseFilter) {
        const matchesId = Boolean(s.course_id && selectedCourseIdSet.has(s.course_id));
        const matchesName = Boolean(
          s.course_name && selectedCourseNameSet.has(s.course_name.trim().toLowerCase())
        );
        if (!matchesId && !matchesName) {
          return false;
        }
      }
      if (trainingModeFilter !== 'All') {
        const modeVal = (s as any).training_mode || 'Online';
        if (modeVal !== trainingModeFilter) return false;
      }
      return true;
    });

    const filteredStudentIdSet = new Set(filteredStudents.map((s) => s.id));
    const profileByStudentId = new Map<string, (typeof profiles)[number]>();
    for (const p of profiles) {
      profileByStudentId.set(p.student_id, p);
    }

    // 1. Student Status Distribution
    const statusCounts: Record<string, number> = {
      Active: 0,
      Inactive: 0,
      Removed: 0,
      Reassigned: 0,
      Completed: 0,
      Placements: 0,
      Placed: 0,
    };

    const studentEffectiveStatus = new Map<string, string>();
    for (const s of filteredStudents) {
      const prof = profileByStudentId.get(s.id);
      const st = normalizeStudentStatus(prof?.consultant_student_status || s.status);
      studentEffectiveStatus.set(s.id, st);
      statusCounts[st] = (statusCounts[st] || 0) + 1;
    }

    const totalStudents = filteredStudents.length;
    const studentStatusDistribution = STATUS_ORDER.map((label) => ({
      status: label,
      count: statusCounts[label] || 0,
      percentage: totalStudents > 0 ? Math.round(((statusCounts[label] || 0) / totalStudents) * 100) : 0,
    }));

    // 2. Mock Interview Summary (Today vs This Week + Pass Rate)
    const filteredInterviews = interviews.filter(
      (i) => (i.student_id ? filteredStudentIdSet.has(i.student_id) : !hasCourseFilter)
    );
    const filteredSlots = slots.filter(
      (sl) =>
        sl.booked_student_id
          ? filteredStudentIdSet.has(sl.booked_student_id)
          : !hasCourseFilter
    );

    const isToday = (ymd: string) => ymd === todayYmd;
    const isThisWeek = (ymd: string) => ymd >= weekBounds.startYmd && ymd <= weekBounds.endYmd;

    const evaluatedStatuses = new Set(['Cleared', 'Reattempt', 'Not Cleared']);

    const pendingToday =
      filteredInterviews.filter((i) => i.status === 'Pending' && isToday(toYmd(i.interview_date)))
        .length +
      filteredSlots.filter((sl) => sl.status === 'Booked' && isToday(toYmd(sl.slot_date))).length;
    const pendingWeek =
      filteredInterviews.filter(
        (i) => i.status === 'Pending' && isThisWeek(toYmd(i.interview_date))
      ).length +
      filteredSlots.filter((sl) => sl.status === 'Booked' && isThisWeek(toYmd(sl.slot_date)))
        .length;

    const reattemptToday = filteredInterviews.filter(
      (i) => i.status === 'Reattempt' && isToday(toYmd(i.interview_date))
    ).length;
    const reattemptWeek = filteredInterviews.filter(
      (i) => i.status === 'Reattempt' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const clearedToday = filteredInterviews.filter(
      (i) => i.status === 'Cleared' && isToday(toYmd(i.interview_date))
    ).length;
    const clearedWeek = filteredInterviews.filter(
      (i) => i.status === 'Cleared' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const notClearedToday = filteredInterviews.filter(
      (i) => i.status === 'Not Cleared' && isToday(toYmd(i.interview_date))
    ).length;
    const notClearedWeek = filteredInterviews.filter(
      (i) => i.status === 'Not Cleared' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const absentToday = filteredInterviews.filter(
      (i) => i.status === 'Absent' && isToday(toYmd(i.interview_date))
    ).length;
    const absentWeek = filteredInterviews.filter(
      (i) => i.status === 'Absent' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const completedWeek = filteredInterviews.filter(
      (i) => evaluatedStatuses.has(i.status) && isThisWeek(toYmd(i.interview_date))
    ).length;
    const passRateThisWeek =
      completedWeek > 0 ? Math.round((clearedWeek / completedWeek) * 100) : 0;

    const mockInterviewSummary = {
      rows: [
        { label: 'Cleared', today: clearedToday, week: clearedWeek },
        { label: 'Pending', today: pendingToday, week: pendingWeek },
        { label: 'Not Cleared', today: notClearedToday, week: notClearedWeek },
        { label: 'Reattempt', today: reattemptToday, week: reattemptWeek },
        { label: 'Absent', today: absentToday, week: absentWeek },
      ],
      passRateThisWeek,
    };

    // 3. Support Ticket Summary
    const filteredTickets = tickets.filter((t) => filteredStudentIdSet.has(t.student_id));
    const nowMs = Date.now();
    const OVERDUE_MS = 48 * 3600 * 1000;

    const resolvedTicketsCount = filteredTickets.filter(
      (t) => t.status === 'Resolved' || t.status === 'Closed'
    ).length;
    const openTicketsCount = filteredTickets.filter(
      (t) => t.status === 'Open' || t.status === 'Assigned' || t.status === 'Reopened'
    ).length;
    const inProgressTicketsCount = filteredTickets.filter(
      (t) => t.status === 'In Progress'
    ).length;
    const overdueTicketsCount = filteredTickets.filter((t) => {
      if (t.status === 'Resolved' || t.status === 'Closed') return false;
      const createdMs = new Date(t.created_at).getTime();
      return !Number.isNaN(createdMs) && nowMs - createdMs > OVERDUE_MS;
    }).length;

    const totalTickets = filteredTickets.length;
    const supportTicketSummary = {
      total: totalTickets,
      resolved: resolvedTicketsCount,
      open: openTicketsCount,
      inProgress: inProgressTicketsCount,
      overdue: overdueTicketsCount,
      resolvedPct: totalTickets > 0 ? Math.round((resolvedTicketsCount / totalTickets) * 100) : 0,
      openPct: totalTickets > 0 ? Math.round((openTicketsCount / totalTickets) * 100) : 0,
      inProgressPct: totalTickets > 0 ? Math.round((inProgressTicketsCount / totalTickets) * 100) : 0,
    };

    // 4. Current Topic-wise Student Distribution
    const topicCounts = new Map<string, number>();
    for (const s of filteredStudents) {
      const st = studentEffectiveStatus.get(s.id) || 'Active';
      if (topicStatusFilter !== 'All' && st !== topicStatusFilter) continue;
      const rawTopic = profileByStudentId.get(s.id)?.current_topic?.trim();
      const topicLabel = rawTopic || 'Not Assigned';
      topicCounts.set(topicLabel, (topicCounts.get(topicLabel) || 0) + 1);
    }
    const topicDistribution = Array.from(topicCounts.entries())
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // 5. Consultant Performance (This Month)
    const monthEvaluations = filteredInterviews.filter(
      (i) => evaluatedStatuses.has(i.status) && toYmd(i.interview_date).startsWith(monthPrefix)
    );
    const mocksConductedMonth = monthEvaluations.length;
    const mocksPassedMonth = monthEvaluations.filter((i) => i.status === 'Cleared').length;
    const passPercentageMonth =
      mocksConductedMonth > 0 ? Math.round((mocksPassedMonth / mocksConductedMonth) * 100) : 0;

    const monthResolvedTickets = filteredTickets.filter(
      (t) =>
        (t.status === 'Resolved' || t.status === 'Closed') &&
        toYmd(t.resolved_at || t.updated_at).startsWith(monthPrefix)
    );
    let totalResolutionHours = 0;
    let resolutionSamples = 0;
    for (const t of monthResolvedTickets) {
      const startMs = new Date(t.created_at).getTime();
      const endMs = new Date(t.resolved_at || t.updated_at).getTime();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        totalResolutionHours += (endMs - startMs) / 3600000;
        resolutionSamples += 1;
      }
    }
    const avgResolutionHours =
      resolutionSamples > 0 ? Math.round((totalResolutionHours / resolutionSamples) * 10) / 10 : 0;

    // Following training plan %: students with planned_end_date whose actual_end_date (or today if active) <= planned_end_date
    let planEligible = 0;
    let planOnTrack = 0;
    for (const s of filteredStudents) {
      const prof = profileByStudentId.get(s.id);
      if (prof?.planned_end_date) {
        planEligible += 1;
        const compareYmd = prof.actual_end_date || todayYmd;
        if (compareYmd <= prof.planned_end_date) {
          planOnTrack += 1;
        }
      }
    }
    const followingTrainingPlanPct =
      planEligible > 0 ? Math.round((planOnTrack / planEligible) * 100) : 0;

    const consultantPerformance = {
      mocksConducted: mocksConductedMonth,
      mocksPassed: mocksPassedMonth,
      passPercentage: passPercentageMonth,
      ticketsResolved: monthResolvedTickets.length,
      avgResolutionHours,
      studentsCompleted: statusCounts.Completed || 0,
      studentsPlaced: statusCounts.Placed || 0,
      followingTrainingPlanPct,
    };

    return NextResponse.json({
      success: true,
      filters: {
        institutes: allInstitutes.map((i) => ({ id: i.id, name: i.name })),
        courses: Array.from(courseOptionMap.entries()).map(([id, name]) => ({ id, name })),
        selectedCourseIds: effectiveCourseIds,
      },
      totalStudents,
      statusCounts,
      studentStatusDistribution,
      mockInterviewSummary,
      supportTicketSummary,
      topicDistribution,
      consultantPerformance,
    });
  } catch (err: any) {
    console.error('[API /dashboard/consultant] GET error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load consultant dashboard.' },
      { status: 500 }
    );
  }
}
