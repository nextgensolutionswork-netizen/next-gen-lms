'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Plus,
  History,
  BookOpen,
  Users,
  MessageSquare,
  Award,
  RefreshCw,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { store } from '@/lib/services/data-store';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { matchesCourseId, getCourses } from '@/lib/services/academics-service';
import { getStudents } from '@/lib/services/student-service';
import { isCourseRestrictedRole, normalizeCourseScopeIds } from '@/lib/auth/rbac';
import {
  DEFAULT_RUBRIC_SCORES,
  MockRubricFields,
  isRubricComplete,
} from '@/components/academics/mock-rubric-fields';
import { MockInterviewSlotsCard } from '@/components/academics/mock-interview-slots-card';
import { formatModuleTitle } from '@/lib/utils/module-labels';
import type {
  Course,
  CourseModule,
  MockInterviewRubricScores,
  MockInterviewSlot,
  MockInterviewStatus,
  ModuleMockInterview,
  Student,
} from '@/types';

const STATUS_BADGE_VARIANT: Record<MockInterviewStatus, 'success' | 'danger' | 'warning' | 'info' | 'secondary'> = {
  Cleared: 'success',
  'Not Cleared': 'danger',
  Reattempt: 'info',
  Scheduled: 'info',
  Absent: 'warning',
  Pending: 'secondary',
};

export default function ModuleMockInterviewsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [interviews, setInterviews] = React.useState<ModuleMockInterview[]>([]);
  const [bookedSlots, setBookedSlots] = React.useState<MockInterviewSlot[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  const [courses, setCourses] = React.useState<Course[]>(() => store.courses || []);
  const [serverAssignedCourseIds, setServerAssignedCourseIds] = React.useState<string[] | null>(null);
  const [allModules, setAllModules] = React.useState<CourseModule[]>(() => store.modules || []);
  const [allStudents, setAllStudents] = React.useState<Student[]>(() => store.students || []);
  const allLessons = React.useMemo(() => store.lessons || [], []);
  const allLessonProgress = React.useMemo(() => store.lessonProgress || [], []);

  const [selectedCourseId, setSelectedCourseId] = React.useState<string>('');
  const [selectedModuleId, setSelectedModuleId] = React.useState<string>('');
  const [statusFilter, setStatusFilter] = React.useState<string>('All');
  const [search, setSearch] = React.useState('');

  // Evaluation / Log Attempt Modal state
  const [evalModalOpen, setEvalModalOpen] = React.useState(false);
  const [evalTarget, setEvalTarget] = React.useState<{
    student: Student;
    moduleId: string;
    moduleTitle: string;
    mode: 'evaluate' | 'log_attempt';
  } | null>(null);
  const [evalStatus, setEvalStatus] = React.useState<MockInterviewStatus>('Cleared');
  const [evalScore, setEvalScore] = React.useState<string>('');
  const [evalRubric, setEvalRubric] = React.useState<MockInterviewRubricScores>(DEFAULT_RUBRIC_SCORES);
  const [evalDate, setEvalDate] = React.useState<string>(() => new Date().toISOString().slice(0, 10));
  const [evalRemarks, setEvalRemarks] = React.useState<string>('');
  const [evalInternalNotes, setEvalInternalNotes] = React.useState<string>('');
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string>('');

  // History Modal state
  const [historyModalOpen, setHistoryModalOpen] = React.useState(false);
  const [historyTarget, setHistoryTarget] = React.useState<{
    student: Student;
    moduleTitle: string;
    records: ModuleMockInterview[];
  } | null>(null);

  const loadInterviews = React.useCallback(async () => {
    try {
      setRefreshing(true);
      const coursesPromise = getCourses()
        .then((loadedCourses) => setCourses(loadedCourses))
        .catch(() => setCourses(store.courses || []));
      const studentsPromise = getStudents()
        .then((loadedStudents) => setAllStudents(loadedStudents))
        .catch(() => setAllStudents(store.students || []));

      const [intRes, slotsRes] = await Promise.all([
        fetch('/api/academics/mock-interviews', { cache: 'no-store' })
          .then((r) => r.json())
          .catch(() => null),
        fetch('/api/academics/mock-interview-slots', { cache: 'no-store' })
          .then((r) => r.json())
          .catch(() => null),
      ]);
      if (intRes?.success && Array.isArray(intRes.interviews)) {
        setInterviews(intRes.interviews);
      }
      if (slotsRes?.success && Array.isArray(slotsRes.slots)) {
        setBookedSlots(slotsRes.slots.filter((s: MockInterviewSlot) => s.status === 'Booked'));
      }
      if (intRes?.success && Array.isArray(intRes.assignedCourseIds)) {
        setServerAssignedCourseIds(intRes.assignedCourseIds);
      }
      setAllModules(
        Array.isArray(intRes?.modules) && intRes.modules.length > 0
          ? intRes.modules
          : [...(store.modules || [])]
      );
      setLoading(false);
      await Promise.all([coursesPromise, studentsPromise]);
    } catch (err) {
      console.error('Failed to load mock interviews:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void getCourses()
      .then((loadedCourses) => {
        if (active) setCourses(loadedCourses);
      })
      .catch(() => {
        if (active) setCourses(store.courses || []);
      });
    void getStudents()
      .then((loadedStudents) => {
        if (active) setAllStudents(loadedStudents);
      })
      .catch(() => {
        if (active) setAllStudents(store.students || []);
      });
    Promise.all([
      fetch('/api/academics/mock-interviews', { cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/academics/mock-interview-slots', { cache: 'no-store' })
        .then((r) => r.json())
        .catch(() => null),
    ])
      .then(([intRes, slotsRes]) => {
        if (!active) return;
        if (intRes?.success && Array.isArray(intRes.interviews)) {
          setInterviews(intRes.interviews);
        }
        if (slotsRes?.success && Array.isArray(slotsRes.slots)) {
          setBookedSlots(slotsRes.slots.filter((s: MockInterviewSlot) => s.status === 'Booked'));
        }
        if (intRes?.success && Array.isArray(intRes.assignedCourseIds)) {
          setServerAssignedCourseIds(intRes.assignedCourseIds);
        }
        setAllModules(
          Array.isArray(intRes?.modules) && intRes.modules.length > 0
            ? intRes.modules
            : [...(store.modules || [])]
        );
      })
      .catch((err) => {
        console.error('Failed to load mock interviews:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const isRestrictedCourseUser = isCourseRestrictedRole(user?.role);
  const scopedCourseIds = React.useMemo(
    () => normalizeCourseScopeIds(serverAssignedCourseIds ?? user?.assigned_course_ids),
    [serverAssignedCourseIds, user?.assigned_course_ids]
  );

  const visibleCourses = React.useMemo(() => {
    if (!isRestrictedCourseUser) return courses;
    if (scopedCourseIds.length === 0) return [];
    return courses.filter((c) => scopedCourseIds.some((id) => matchesCourseId(c.id, id)));
  }, [courses, isRestrictedCourseUser, scopedCourseIds]);

  const effectiveCourseId = React.useMemo(
    () => (selectedCourseId && visibleCourses.some((c) => c.id === selectedCourseId) ? selectedCourseId : ''),
    [visibleCourses, selectedCourseId]
  );

  const filteredModules = React.useMemo(() => {
    if (!effectiveCourseId) {
      if (!isRestrictedCourseUser) return allModules;
      if (scopedCourseIds.length === 0) return [];
      return allModules.filter((m) => scopedCourseIds.some((id) => matchesCourseId(m.course_id, id)));
    }
    return allModules
      .filter((m) => matchesCourseId(m.course_id, effectiveCourseId))
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
  }, [allModules, effectiveCourseId, isRestrictedCourseUser, scopedCourseIds]);

  const effectiveModuleId = React.useMemo(
    () => (selectedModuleId && filteredModules.some((m) => m.id === selectedModuleId) ? selectedModuleId : ''),
    [filteredModules, selectedModuleId]
  );

  const getModuleCompletionPct = React.useCallback(
    (studentId: string, moduleId: string) => {
      const moduleLessons = allLessons.filter((l) => l.module_id === moduleId);
      if (moduleLessons.length === 0) return 0;
      const completed = moduleLessons.filter((l) =>
        allLessonProgress.some((p) => p.student_id === studentId && p.lesson_id === l.id && p.is_completed)
      ).length;
      return Math.round((completed / moduleLessons.length) * 100);
    },
    [allLessons, allLessonProgress]
  );

  const rosterRows = React.useMemo(() => {
    let students = allStudents.filter((s) => s.status !== 'Dropped');
    if (isRestrictedCourseUser) {
      students =
        scopedCourseIds.length === 0
          ? []
          : students.filter((s) => scopedCourseIds.some((id) => matchesCourseId(s.course_id, id)));
    }
    if (effectiveCourseId) {
      students = students.filter((s) => matchesCourseId(s.course_id, effectiveCourseId));
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      students = students.filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          s.student_code.toLowerCase().includes(q) ||
          s.email.toLowerCase().includes(q)
      );
    }

    return students
      .map((student) => {
        const moduleRecords = interviews
          .filter((i) => i.student_id === student.id && (!effectiveModuleId || i.module_id === effectiveModuleId))
          .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1));

        const latest = moduleRecords[0] || null;
        const effectiveStatus: MockInterviewStatus = latest?.status || 'Pending';
        const modulePct = effectiveModuleId ? getModuleCompletionPct(student.id, effectiveModuleId) : student.course_progress || 0;

        return {
          student,
          modulePct,
          latest,
          attemptsCount: moduleRecords.length,
          allRecords: moduleRecords,
          effectiveStatus,
        };
      })
      .filter((row) => statusFilter === 'All' || row.effectiveStatus === statusFilter);
  }, [
    allStudents,
    isRestrictedCourseUser,
    scopedCourseIds,
    effectiveCourseId,
    effectiveModuleId,
    search,
    interviews,
    statusFilter,
    getModuleCompletionPct,
  ]);

  const kpis = React.useMemo(() => {
    const total = rosterRows.length;
    const cleared = rosterRows.filter((r) => r.effectiveStatus === 'Cleared').length;
    const notCleared = rosterRows.filter((r) => r.effectiveStatus === 'Not Cleared').length;
    const pending = rosterRows.filter(
      (r) =>
        r.effectiveStatus === 'Pending' ||
        r.effectiveStatus === 'Reattempt' ||
        r.effectiveStatus === 'Scheduled'
    ).length;
    return { total, cleared, notCleared, pending };
  }, [rosterRows]);

  const openEvalModal = (student: Student, mode: 'evaluate' | 'log_attempt' = effectiveModuleId ? 'log_attempt' : 'evaluate') => {
    const studentModules = allModules
      .filter((m) => matchesCourseId(m.course_id, student.course_id))
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

    // Item 14: Pre-fill COURSE MODULE * from the student's booked slot topic
    const studentBookedSlot = bookedSlots
      .filter((s) => s.booked_student_id === student.id && s.status === 'Booked')
      .sort((a, b) => (b.slot_date || '').localeCompare(a.slot_date || ''))[0];

    let bookedMod: CourseModule | undefined;
    if (studentBookedSlot) {
      if (studentBookedSlot.module_id) {
        bookedMod =
          studentModules.find((m) => m.id === studentBookedSlot.module_id) ||
          allModules.find((m) => m.id === studentBookedSlot.module_id);
      }
      if (!bookedMod && studentBookedSlot.mock_topic) {
        const topicLower = studentBookedSlot.mock_topic.trim().toLowerCase();
        bookedMod =
          studentModules.find(
            (m) =>
              m.title.trim().toLowerCase() === topicLower ||
              formatModuleTitle(m.title).toLowerCase() === topicLower
          ) ||
          allModules.find(
            (m) =>
              m.title.trim().toLowerCase() === topicLower ||
              formatModuleTitle(m.title).toLowerCase() === topicLower
          );
      }
    }

    const selectedMod = effectiveModuleId
      ? studentModules.find((m) => m.id === effectiveModuleId) ||
        filteredModules.find((m) => m.id === effectiveModuleId)
      : undefined;

    const mod =
      mode === 'log_attempt'
        ? selectedMod || bookedMod
        : bookedMod || selectedMod;
    setEvalTarget({
      student,
      moduleId: mod?.id || '',
      moduleTitle: mod ? formatModuleTitle(mod.title) : '',
      mode,
    });
    setEvalStatus('Cleared');
    setEvalScore('');
    setEvalRubric({ ...DEFAULT_RUBRIC_SCORES });
    setEvalDate(studentBookedSlot?.slot_date || new Date().toISOString().slice(0, 10));
    setEvalRemarks('');
    setEvalInternalNotes('');
    setFormError('');
    setEvalModalOpen(true);
  };

  const openHistoryModal = (student: Student, records: ModuleMockInterview[]) => {
    const mod = effectiveModuleId
      ? filteredModules.find((m) => m.id === effectiveModuleId) ||
        allModules.find((m) => m.id === effectiveModuleId)
      : undefined;
    const filteredRecords = effectiveModuleId
      ? records.filter((r) => r.module_id === effectiveModuleId)
      : records;
    setHistoryTarget({
      student,
      moduleTitle: mod?.title || 'All Modules',
      records: filteredRecords,
    });
    setHistoryModalOpen(true);
  };

  const handleSaveEvaluation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evalTarget) return;
    if (!evalTarget.moduleId) {
      setFormError('Please select a module for this evaluation.');
      return;
    }
    if (!isRubricComplete(evalRubric)) {
      setFormError('Please enter all 8 evaluation parameters (0–5 each).');
      return;
    }
    if (!evalRemarks.trim()) {
      setFormError('Please enter remarks or feedback for the student.');
      return;
    }
    if (evalScore.trim() !== '') {
      const n = Number(evalScore);
      if (Number.isNaN(n) || n < 0 || n > 100) {
        setFormError('Score must be between 0 and 100.');
        return;
      }
    }

    try {
      setSubmitting(true);
      setFormError('');
      const res = await fetch('/api/academics/mock-interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          student_id: evalTarget.student.id,
          course_id: evalTarget.student.course_id || selectedCourseId,
          module_id: evalTarget.moduleId,
          batch_id: evalTarget.student.batch_id || null,
          status: evalStatus,
          score: evalScore.trim() === '' ? null : Number(evalScore),
          topics: evalTarget.moduleTitle || null,
          rubric_scores: evalRubric,
          remarks: evalRemarks.trim(),
          internal_notes: evalInternalNotes.trim() || null,
          interview_date: new Date(evalDate).toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        const msg = data?.error || 'Failed to save mock interview result.';
        setFormError(msg);
        toast.error('Error saving mock interview', msg);
        return;
      }
      toast.success('Mock interview evaluation saved', `${evalTarget.student.full_name} — ${evalStatus}`);
      setEvalModalOpen(false);
      await loadInterviews();
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error saving mock interview.';
      setFormError(msg);
      toast.error('Error saving mock interview', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const selectedModuleObj = filteredModules.find((m) => m.id === selectedModuleId);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-xl font-bold text-slate-900">Module Mock Interviews</h1>
          {!loading && (
            <Badge variant="outline" className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
              {rosterRows.length} Students
            </Badge>
          )}
          {refreshing && !loading && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5"
            >
              <RefreshCw className="h-3 w-3 animate-spin motion-reduce:animate-none" />
              <span>Refreshing...</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {(selectedCourseId || selectedModuleId || statusFilter !== 'All' || search) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelectedCourseId('');
                setSelectedModuleId('');
                setStatusFilter('All');
                setSearch('');
              }}
              className="text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50"
            >
              Reset Filters
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadInterviews()}
            disabled={refreshing}
            className="text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing' : 'Refresh'}
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-4 animate-pulse space-y-2">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-12 bg-slate-200 rounded" />
            </Card>
          ))}
        </div>
      ) : (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Students in View</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">{kpis.total}</p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Users className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Cleared</p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">{kpis.cleared}</p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Not Cleared (Retake)</p>
              <p className="text-2xl font-bold text-rose-600 mt-1">{kpis.notCleared}</p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <XCircle className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Pending / Reattempt</p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{kpis.pending}</p>
            </div>
            <div className="h-9 w-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Course</label>
              <select
                value={effectiveCourseId}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
              >
                <option value="">All Courses</option>
                {visibleCourses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.course_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Module</label>
              <select
                value={selectedModuleId}
                onChange={(e) => setSelectedModuleId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
              >
                <option value="">All Modules</option>
                {filteredModules.map((m) => {
                  const formatted = formatModuleTitle(m.title);
                  const label = /^s4\s*hana$/i.test(m.title.trim())
                    ? formatted
                    : `${m.order_index}. ${formatted}`;
                  return (
                    <option key={m.id} value={m.id}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Mock Status</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
              >
                <option value="All">All Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Reattempt">Reattempt</option>
                <option value="Cleared">Cleared</option>
                <option value="Not Cleared">Not Cleared</option>
                <option value="Absent">Absent</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Search Student</label>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, code, email..."
                  className="pl-8 text-xs h-[34px]"
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Consultant Slot Timings & Mock Topics */}
      <MockInterviewSlotsCard
        mode="staff"
        courseId={selectedCourseId || undefined}
        modules={filteredModules}
      />

      {/* Student Roster & Evaluation Table */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#0A6ED1]" />
            <CardTitle className="text-sm font-bold text-slate-800">
              {selectedModuleObj ? `Module: ${formatModuleTitle(selectedModuleObj.title)}` : 'Student Mock Interview Roster'}
            </CardTitle>
          </div>
          <span className="text-xs text-slate-500">
            Logged in as <span className="font-semibold text-slate-700">{user?.full_name || 'Staff'}</span>
          </span>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <tbody className="divide-y divide-slate-100">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td className="px-4 py-3"><div className="h-3.5 w-32 bg-slate-200 rounded mb-1" /><div className="h-2.5 w-20 bg-slate-100 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-24 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-5 w-20 bg-slate-200 rounded-full" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-12 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-10 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-36 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3 text-right"><div className="h-7 w-20 bg-slate-200 rounded ml-auto" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : rosterRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No students match the selected course, batch, module, or status filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Module Progress</th>
                    <th className="px-4 py-3">Latest Status</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Latest Remarks</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {rosterRows.map(({ student, modulePct, latest, attemptsCount, allRecords, effectiveStatus }) => (
                    <tr key={student.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <Link
                          href={`/students/${student.id}`}
                          className="font-semibold text-[#0A6ED1] hover:underline block"
                        >
                          {student.full_name}
                        </Link>
                        <span className="text-[11px] text-slate-500">{student.student_code}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 min-w-[110px]">
                          <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                modulePct >= 80 ? 'bg-emerald-500' : modulePct >= 40 ? 'bg-blue-500' : 'bg-amber-500'
                              }`}
                              style={{ width: `${modulePct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-semibold text-slate-700 w-8 text-right">{modulePct}%</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={STATUS_BADGE_VARIANT[effectiveStatus]}>{effectiveStatus}</Badge>
                        {latest?.interview_date && (
                          <div className="text-[10px] text-slate-400 mt-1">{formatDate(latest.interview_date)}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">
                        {latest?.score !== null && latest?.score !== undefined ? `${latest.score}/100` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {attemptsCount}
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        {latest?.remarks ? (
                          <div>
                            <p className="text-slate-700 line-clamp-2">{latest.remarks}</p>
                            {latest.evaluated_by_name && (
                              <p className="text-[10px] text-slate-400 mt-0.5">By {latest.evaluated_by_name}</p>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No remarks yet</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openHistoryModal(student, allRecords)}
                            disabled={allRecords.length === 0}
                            className="text-[11px] h-7 px-2"
                          >
                            <History className="h-3 w-3 mr-1" />
                            History
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => openEvalModal(student, 'evaluate')}
                            className="text-[11px] h-7 px-2.5 bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
                          >
                            <Plus className="h-3 w-3 mr-1" />
                            Evaluate
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => openEvalModal(student, 'log_attempt')}
                            className="text-[11px] h-7 px-2.5 bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
                          >
                            <Plus className="h-3 w-3 mr-1" />
                            Log Attempt
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Evaluation / Log Attempt Modal */}
      <Modal
        isOpen={evalModalOpen}
        onClose={() => setEvalModalOpen(false)}
        title={
          evalTarget
            ? `${evalTarget.mode === 'log_attempt' ? 'Log Attempt' : 'Evaluate Mock Interview'}: ${evalTarget.student.full_name}`
            : 'Mock Interview'
        }
      >
        <form onSubmit={handleSaveEvaluation} className="space-y-4">
          {evalTarget && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                  Course Module *
                </label>
                <select
                  value={evalTarget.moduleId}
                  onChange={(e) => {
                    const mod = allModules.find((m) => m.id === e.target.value);
                    setEvalTarget((prev) =>
                      prev
                        ? { ...prev, moduleId: e.target.value, moduleTitle: mod ? formatModuleTitle(mod.title) : '' }
                        : null
                    );
                  }}
                  className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-800"
                  required
                >
                  <option value="">Select a module...</option>
                  {(() => {
                    const matched = allModules
                      .filter((m) => matchesCourseId(m.course_id, evalTarget.student.course_id))
                      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
                    const list = matched.length > 0 ? matched : [...allModules].sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
                    return list.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.order_index}. {formatModuleTitle(m.title)}
                      </option>
                    ));
                  })()}
                </select>
              </div>
              <div className="text-slate-500">
                Student Code: {evalTarget.student.student_code} • This will be recorded as a new attempt in the student&apos;s history.
              </div>
            </div>
          )}

          {formError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Result *</label>
              <select
                value={evalStatus}
                onChange={(e) => setEvalStatus(e.target.value as MockInterviewStatus)}
                className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="Cleared">Cleared</option>
                <option value="Not Cleared">Not Cleared</option>
                <option value="Reattempt">Reattempt</option>
                <option value="Absent">Absent</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Score (0–100, Optional)</label>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={evalScore}
                onChange={(e) => setEvalScore(e.target.value)}
                placeholder="e.g. 82"
                className="text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Interview Date *</label>
              <Input
                type="date"
                value={evalDate}
                onChange={(e) => setEvalDate(e.target.value)}
                required
                className="text-xs"
              />
            </div>
          </div>

          <MockRubricFields
            rubric={evalRubric}
            onChange={setEvalRubric}
          />

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Remarks for Student *
            </label>
            <textarea
              rows={3}
              value={evalRemarks}
              onChange={(e) => setEvalRemarks(e.target.value)}
              placeholder="Enter strengths, gaps, topics to revise, or clearance feedback..."
              className="w-full text-xs border border-slate-300 rounded-lg p-2.5 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Internal Staff Notes (Optional, hidden from student)
            </label>
            <textarea
              rows={2}
              value={evalInternalNotes}
              onChange={(e) => setEvalInternalNotes(e.target.value)}
              placeholder="Optional internal notes for trainers / placement team..."
              className="w-full text-xs border border-slate-300 rounded-lg p-2.5 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setEvalModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
            >
              {submitting
                ? 'Saving...'
                : evalTarget?.mode === 'log_attempt'
                ? 'Log Attempt'
                : 'Save Evaluation'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Attempt History Modal */}
      <Modal
        isOpen={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title={historyTarget ? `Mock Interview History — ${historyTarget.student.full_name}` : 'Attempt History'}
      >
        {historyTarget && (
          <div className="space-y-3">
            <div className="text-xs text-slate-500">
              Module: <span className="font-semibold text-slate-800">{historyTarget.moduleTitle}</span>
            </div>
            <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
              {historyTarget.records.map((rec) => (
                <div key={rec.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-800">Attempt #{rec.attempt_number}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {allModules.find((m) => m.id === rec.module_id)?.title || rec.topics || 'Module'}
                      </Badge>
                      <Badge variant={STATUS_BADGE_VARIANT[rec.status]}>{rec.status}</Badge>
                      {rec.score !== null && rec.score !== undefined && (
                        <span className="inline-flex items-center text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 px-2 py-0.5 rounded">
                          <Award className="h-3 w-3 mr-1 text-amber-500" />
                          {rec.score}/100
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">{formatDateTime(rec.interview_date)}</span>
                  </div>
                  <div className="text-xs text-slate-700 flex items-start gap-1.5">
                    <MessageSquare className="h-3.5 w-3.5 text-slate-400 mt-0.5 shrink-0" />
                    <span>{rec.remarks || 'No remarks recorded.'}</span>
                  </div>
                  {rec.internal_notes && (
                    <div className="text-[11px] text-slate-500 bg-white border border-slate-200 rounded px-2 py-1">
                      <span className="font-semibold">Internal Note:</span> {rec.internal_notes}
                    </div>
                  )}
                  <div className="text-[10px] text-slate-400">
                    Evaluated by {rec.evaluated_by_name || 'Staff'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

