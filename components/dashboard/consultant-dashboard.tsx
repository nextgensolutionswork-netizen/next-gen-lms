'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Users,
  CalendarClock,
  CheckCircle2,
  Award,
  Clock,
  ArrowRight,
  RefreshCw,
  BookOpen,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate } from '@/lib/utils/formatters';
import type {
  ConsultantShift,
  MockInterviewSlot,
  ModuleMockInterview,
  Student,
} from '@/types';

const SHIFT_LABELS: Record<ConsultantShift, string> = {
  '9_to_6': '9 AM – 6 PM (9–1 & 2–6)',
  '6_to_2': '6 AM – 2 PM Shift',
  '2_to_10': '2 PM – 10 PM Shift',
};

export function ConsultantDashboard() {
  const { user } = useAuth();

  const [students, setStudents] = React.useState<Student[]>([]);
  const [studentsLoading, setStudentsLoading] = React.useState(true);

  const [slots, setSlots] = React.useState<MockInterviewSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = React.useState(true);

  const [interviews, setInterviews] = React.useState<ModuleMockInterview[]>([]);
  const [interviewsLoading, setInterviewsLoading] = React.useState(true);

  const [shift, setShift] = React.useState<ConsultantShift>('9_to_6');
  const [refreshing, setRefreshing] = React.useState(false);

  const loadAll = React.useCallback(async (isManual = false) => {
    if (!user) return;
    if (isManual) setRefreshing(true);

    // Fire all 4 endpoints independently so each card renders as soon as its data arrives
    const studentsPromise = fetch('/api/students', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        const list = Array.isArray(d?.students)
          ? d.students
          : Array.isArray(d?.data)
          ? d.data
          : [];
        setStudents(list);
      })
      .catch(() => {})
      .finally(() => setStudentsLoading(false));

    const slotsPromise = fetch('/api/academics/mock-interview-slots', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        if (Array.isArray(d?.slots)) setSlots(d.slots);
      })
      .catch(() => {})
      .finally(() => setSlotsLoading(false));

    const interviewsPromise = fetch('/api/academics/mock-interviews', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        if (Array.isArray(d?.interviews)) setInterviews(d.interviews);
      })
      .catch(() => {})
      .finally(() => setInterviewsLoading(false));

    const shiftPromise = fetch('/api/academics/consultant-shift', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        if (d?.shift) setShift(d.shift);
      })
      .catch(() => {});

    await Promise.allSettled([studentsPromise, slotsPromise, interviewsPromise, shiftPromise]);
    if (isManual) setRefreshing(false);
  }, [user]);

  React.useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const studentById = React.useMemo(() => {
    const map = new Map<string, Student>();
    for (const s of students) map.set(s.id, s);
    return map;
  }, [students]);

  const activeStudentsCount = React.useMemo(
    () => students.filter((s) => s.status === 'Active').length,
    [students]
  );
  const completedStudentsCount = React.useMemo(
    () => students.filter((s) => s.status === 'Completed').length,
    [students]
  );

  const bookedSlots = React.useMemo(
    () =>
      slots
        .filter((s) => s.status === 'Booked')
        .sort((a, b) => (a.slot_date || '').localeCompare(b.slot_date || '')),
    [slots]
  );
  const availableSlots = React.useMemo(
    () => slots.filter((s) => s.status === 'Available'),
    [slots]
  );

  const clearedCount = React.useMemo(
    () => interviews.filter((i) => i.status === 'Cleared').length,
    [interviews]
  );
  const reattemptCount = React.useMemo(
    () => interviews.filter((i) => i.status === 'Reattempt').length,
    [interviews]
  );

  const recentEvaluations = React.useMemo(
    () =>
      [...interviews]
        .sort((a, b) =>
          (b.interview_date || b.created_at || '').localeCompare(
            a.interview_date || a.created_at || ''
          )
        )
        .slice(0, 6),
    [interviews]
  );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">
              Welcome, {user?.full_name || 'Consultant'}
            </h1>
            <Badge variant="info" className="text-[11px]">
              Consultant Workspace
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 bg-slate-100 px-2.5 py-1 rounded-md">
              <Clock className="h-3.5 w-3.5 text-[#0A6ED1]" />
              Support Shift: {SHIFT_LABELS[shift] || shift}
            </span>
            <span>Showing your assigned, onboarded students &amp; mock interview queue</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadAll(true)}
            disabled={refreshing}
            className="text-xs h-8"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Link href="/academics/mock-interviews">
            <Button variant="sap" size="sm" className="text-xs h-8">
              <CalendarClock className="h-3.5 w-3.5 mr-1.5" />
              Manage Mock Slots
            </Button>
          </Link>
        </div>
      </div>

      {/* 4 Key KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href="/students" className="block group">
          <Card className="h-full border-slate-200 group-hover:border-[#0A6ED1]/50 transition-colors">
            <CardContent className="p-4 flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Assigned Students
                </p>
                {studentsLoading ? (
                  <div className="h-7 w-16 bg-slate-200 rounded animate-pulse" />
                ) : (
                  <p className="text-2xl font-bold text-slate-900">{students.length}</p>
                )}
                <p className="text-[11px] text-slate-500">
                  {activeStudentsCount} Active · {completedStudentsCount} Completed
                </p>
              </div>
              <div className="h-9 w-9 rounded-lg bg-blue-50 text-[#0A6ED1] flex items-center justify-center">
                <Users className="h-4 w-4" />
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/academics/mock-interviews" className="block group">
          <Card className="h-full border-slate-200 group-hover:border-[#0A6ED1]/50 transition-colors">
            <CardContent className="p-4 flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Booked Mock Slots
                </p>
                {slotsLoading ? (
                  <div className="h-7 w-16 bg-slate-200 rounded animate-pulse" />
                ) : (
                  <p className="text-2xl font-bold text-slate-900">{bookedSlots.length}</p>
                )}
                <p className="text-[11px] text-slate-500">
                  Awaiting your evaluation
                </p>
              </div>
              <div className="h-9 w-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <CalendarClock className="h-4 w-4" />
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/academics/mock-interviews" className="block group">
          <Card className="h-full border-slate-200 group-hover:border-[#0A6ED1]/50 transition-colors">
            <CardContent className="p-4 flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Open Published Slots
                </p>
                {slotsLoading ? (
                  <div className="h-7 w-16 bg-slate-200 rounded animate-pulse" />
                ) : (
                  <p className="text-2xl font-bold text-slate-900">{availableSlots.length}</p>
                )}
                <p className="text-[11px] text-slate-500">
                  Available for student booking
                </p>
              </div>
              <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Sparkles className="h-4 w-4" />
              </div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/academics/mock-interviews" className="block group">
          <Card className="h-full border-slate-200 group-hover:border-[#0A6ED1]/50 transition-colors">
            <CardContent className="p-4 flex items-start justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Mocks Evaluated
                </p>
                {interviewsLoading ? (
                  <div className="h-7 w-16 bg-slate-200 rounded animate-pulse" />
                ) : (
                  <p className="text-2xl font-bold text-slate-900">{interviews.length}</p>
                )}
                <p className="text-[11px] text-slate-500">
                  {clearedCount} Cleared · {reattemptCount} Reattempt
                </p>
              </div>
              <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Award className="h-4 w-4" />
              </div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Booked Mock Interviews */}
        <Card className="border-slate-200">
          <CardHeader className="py-3.5 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-600" />
              <span>Upcoming Booked Mock Interviews</span>
            </CardTitle>
            <Link
              href="/academics/mock-interviews"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>Open Mock Desk</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {slotsLoading ? (
              <div className="p-4 space-y-2.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : bookedSlots.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <CalendarClock className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-xs font-medium text-slate-600">
                  No booked mock interviews right now.
                </p>
                <p className="text-[11px] text-slate-400">
                  You currently have {availableSlots.length} open slot
                  {availableSlots.length === 1 ? '' : 's'} published for students.
                </p>
                <Link href="/academics/mock-interviews" className="inline-block pt-1">
                  <Button variant="outline" size="sm" className="text-xs">
                    Publish Availability Slot
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {bookedSlots.slice(0, 6).map((slot) => (
                  <div
                    key={slot.id}
                    className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {slot.booked_student_name || 'Assigned Student'}
                        </span>
                        <Badge variant="warning" className="text-[10px]">
                          Booked
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate mt-0.5">
                        {slot.mock_topic || 'Mock Interview'} • {formatDate(slot.slot_date)} ({slot.slot_time})
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {slot.booked_student_id ? (
                        <Link href={`/students/${slot.booked_student_id}`}>
                          <Button variant="outline" size="sm" className="text-[11px] h-7 px-2.5">
                            Student Profile
                          </Button>
                        </Link>
                      ) : (
                        <Link href="/academics/mock-interviews">
                          <Button variant="outline" size="sm" className="text-[11px] h-7 px-2.5">
                            Evaluate
                          </Button>
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Assigned Students */}
        <Card className="border-slate-200">
          <CardHeader className="py-3.5 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Users className="h-4 w-4 text-[#0A6ED1]" />
              <span>My Assigned Students</span>
            </CardTitle>
            <Link
              href="/students"
              className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
            >
              <span>View All ({students.length})</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {studentsLoading ? (
              <div className="p-4 space-y-2.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : students.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Users className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-xs font-medium text-slate-600">
                  No onboarded students assigned yet.
                </p>
                <p className="text-[11px] text-slate-400">
                  Students appear here automatically once their onboarding checklist is completed.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {students.slice(0, 6).map((stu) => (
                  <div
                    key={stu.id}
                    className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/students/${stu.id}`}
                          className="text-xs font-bold text-slate-900 hover:text-[#0A6ED1] truncate"
                        >
                          {stu.full_name}
                        </Link>
                        <Badge
                          variant={stu.status === 'Active' ? 'success' : 'secondary'}
                          className="text-[10px]"
                        >
                          {stu.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {stu.course_name || 'SAP Course'} • Enrolled {formatDate(stu.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link href={`/students/${stu.id}`}>
                        <Button variant="outline" size="sm" className="text-[11px] h-7 px-2.5">
                          <BookOpen className="h-3 w-3 mr-1" />
                          Open
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Mock Evaluations */}
      <Card className="border-slate-200">
        <CardHeader className="py-3.5 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>Recent Mock Evaluations</span>
          </CardTitle>
          <Link
            href="/academics/mock-interviews"
            className="text-xs font-semibold text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
          >
            <span>All Evaluations</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {interviewsLoading ? (
            <div className="p-4 space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : recentEvaluations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No mock interview evaluations recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Module / Topics</th>
                    <th className="py-2.5 px-4">Attempt</th>
                    <th className="py-2.5 px-4">Score</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {recentEvaluations.map((ev) => {
                    const stu = studentById.get(ev.student_id);
                    const scoreVal = ev.total_score ?? ev.score;
                    return (
                      <tr key={ev.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold text-slate-800">
                          <Link
                            href={`/students/${ev.student_id}`}
                            className="hover:text-[#0A6ED1] hover:underline"
                          >
                            {stu?.full_name || 'Student'}
                          </Link>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {ev.topics || ev.module_id}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          #{ev.attempt_number || 1}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800">
                          {scoreVal != null ? `${scoreVal}%` : '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <Badge
                            variant={
                              ev.status === 'Cleared'
                                ? 'success'
                                : ev.status === 'Reattempt'
                                ? 'warning'
                                : 'secondary'
                            }
                            className="text-[10px]"
                          >
                            {ev.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 px-4 text-slate-500">
                          {formatDate(ev.interview_date || ev.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
