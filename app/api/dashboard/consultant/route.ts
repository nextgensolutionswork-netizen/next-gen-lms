import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { getInstitutes } from '@/lib/services/institute-service';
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

    const courseFilter = searchParams.get('course_id') || 'All';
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
            .select('*')
            .eq('tenant_id', actorTenant)
            .eq('consultant_id', actor.id),
          db
            .from('courses')
            .select('id, course_name')
            .order('course_name', { ascending: true }),
        ]);
        slots = (slotRows || []) as MockInterviewSlot[];
        coursesList = (courseRows || []) as Array<{ id: string; course_name: string }>;
      } else {
        let stuQuery = db
          .from('students')
          .select('*')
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
          .select('*')
          .eq('tenant_id', actorTenant);
        if (isConsultant) {
          slotQuery = slotQuery.eq('consultant_id', actor.id);
        }

        let interviewQuery = db
          .from('module_mock_interviews')
          .select('*')
          .eq('tenant_id', actorTenant);
        if (assignedIds) {
          interviewQuery = interviewQuery.in('student_id', assignedIds);
        }

        let ticketQuery = db
          .from('student_doubts')
          .select('*')
          .eq('tenant_id', actorTenant);
        if (assignedIds) {
          ticketQuery = ticketQuery.in('student_id', assignedIds);
        }

        const courseQuery = db
          .from('courses')
          .select('id, course_name')
          .order('course_name', { ascending: true });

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

    // Build filter option lists from courses table + assigned students
    const allInstitutes = getInstitutes({ activeOnly: true });
    const courseOptionMap = new Map<string, string>();
    for (const c of coursesList) {
      if (c.id && c.course_name) {
        courseOptionMap.set(c.id, c.course_name);
      }
    }
    for (const s of students) {
      if (s.course_id && s.course_name && !courseOptionMap.has(s.course_id)) {
        courseOptionMap.set(s.course_id, s.course_name);
      }
    }

    // Apply top-bar filters to students
    const filteredStudents = students.filter((s) => {
      if (courseFilter !== 'All' && (s.course_id || '') !== courseFilter) {
        return false;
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

    // 2. Mock Interview Summary (Today vs This Week + Pass Rate + Queue Counts)
    const filteredInterviews = interviews.filter(
      (i) => !i.student_id || filteredStudentIdSet.has(i.student_id)
    );
    const filteredSlots = slots.filter(
      (sl) => !sl.booked_student_id || filteredStudentIdSet.has(sl.booked_student_id)
    );

    const isToday = (ymd: string) => ymd === todayYmd;
    const isThisWeek = (ymd: string) => ymd >= weekBounds.startYmd && ymd <= weekBounds.endYmd;

    const slotsBookedToday = filteredSlots.filter(
      (sl) => sl.booked_student_id && isToday(toYmd(sl.booked_at || sl.slot_date))
    ).length;
    const slotsBookedWeek = filteredSlots.filter(
      (sl) => sl.booked_student_id && isThisWeek(toYmd(sl.booked_at || sl.slot_date))
    ).length;

    const scheduledToday = filteredSlots.filter(
      (sl) => sl.status === 'Booked' && isToday(toYmd(sl.slot_date))
    ).length;
    const scheduledWeek = filteredSlots.filter(
      (sl) => sl.status === 'Booked' && isThisWeek(toYmd(sl.slot_date))
    ).length;

    const evaluatedStatuses = new Set(['Cleared', 'Reattempt', 'Not Cleared']);
    const completedToday = filteredInterviews.filter(
      (i) => evaluatedStatuses.has(i.status) && isToday(toYmd(i.interview_date))
    ).length;
    const completedWeek = filteredInterviews.filter(
      (i) => evaluatedStatuses.has(i.status) && isThisWeek(toYmd(i.interview_date))
    ).length;

    const passedToday = filteredInterviews.filter(
      (i) => i.status === 'Cleared' && isToday(toYmd(i.interview_date))
    ).length;
    const passedWeek = filteredInterviews.filter(
      (i) => i.status === 'Cleared' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const remockToday = filteredInterviews.filter(
      (i) => i.status === 'Reattempt' && isToday(toYmd(i.interview_date))
    ).length;
    const remockWeek = filteredInterviews.filter(
      (i) => i.status === 'Reattempt' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const cancelledToday = filteredSlots.filter(
      (sl) => sl.status === 'Cancelled' && isToday(toYmd(sl.slot_date))
    ).length;
    const cancelledWeek = filteredSlots.filter(
      (sl) => sl.status === 'Cancelled' && isThisWeek(toYmd(sl.slot_date))
    ).length;

    const noShowToday = filteredInterviews.filter(
      (i) => i.status === 'Absent' && isToday(toYmd(i.interview_date))
    ).length;
    const noShowWeek = filteredInterviews.filter(
      (i) => i.status === 'Absent' && isThisWeek(toYmd(i.interview_date))
    ).length;

    const passRateThisWeek =
      completedWeek > 0 ? Math.round((passedWeek / completedWeek) * 100) : 0;

    // Pending Re-Mock: latest attempt per (student_id, module_id) that is 'Reattempt'
    const latestByStudentModule = new Map<string, ModuleMockInterview>();
    for (const iv of filteredInterviews) {
      const key = `${iv.student_id}::${iv.module_id}`;
      const existing = latestByStudentModule.get(key);
      if (
        !existing ||
        (iv.attempt_number || 1) > (existing.attempt_number || 1) ||
        (iv.created_at || '') > (existing.created_at || '')
      ) {
        latestByStudentModule.set(key, iv);
      }
    }
    const pendingReMockCount = Array.from(latestByStudentModule.values()).filter(
      (iv) => iv.status === 'Reattempt'
    ).length;

    const pendingConfirmationCount = filteredSlots.filter(
      (sl) => sl.status === 'Available' && toYmd(sl.slot_date) >= todayYmd
    ).length;
    const pendingEvaluationCount = filteredSlots.filter(
      (sl) => sl.status === 'Booked'
    ).length;
    const upcomingMocksCount = filteredSlots.filter(
      (sl) => sl.status === 'Booked' && toYmd(sl.slot_date) >= todayYmd
    ).length;

    const mockInterviewSummary = {
      rows: [
        { label: 'Requests Received', today: slotsBookedToday, week: slotsBookedWeek },
        { label: 'Scheduled', today: scheduledToday, week: scheduledWeek },
        { label: 'Completed', today: completedToday, week: completedWeek },
        { label: 'Passed', today: passedToday, week: passedWeek },
        { label: 'Re-Mock Required', today: remockToday, week: remockWeek },
        { label: 'Cancelled', today: cancelledToday, week: cancelledWeek },
        { label: 'Student No-Show', today: noShowToday, week: noShowWeek },
      ],
      passRateThisWeek,
      pendingConfirmation: pendingConfirmationCount,
      pendingEvaluation: pendingEvaluationCount,
      pendingReMock: pendingReMockCount,
      upcomingMocks: upcomingMocksCount,
    };

    // 3. Support Ticket Summary
    const filteredTickets = tickets.filter((t) => filteredStudentIdSet.has(t.student_id));
    const nowMs = Date.now();
    const OVERDUE_MS = 48 * 3600 * 1000;

    const resolvedTicketsCount = filteredTickets.filter(
      (t) => t.status === 'Resolved' || t.status === 'Closed'
    ).length;
    const openTicketsCount = filteredTickets.filter(
      (t) => t.status === 'Open' || t.status === 'Assigned'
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
