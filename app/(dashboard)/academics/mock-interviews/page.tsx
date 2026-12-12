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
import { store } from '@/lib/services/data-store';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { matchesBatchId, matchesCourseId, getCourses, getBatches } from '@/lib/services/academics-service';
import { getStudents } from '@/lib/services/student-service';
import {
  DEFAULT_RUBRIC_SCORES,
  MockRubricFields,
} from '@/components/academics/mock-rubric-fields';
import { MockInterviewSlotsCard } from '@/components/academics/mock-interview-slots-card';
import type {
  Batch,
  Course,
  CourseModule,
  MockInterviewRubricScores,
  MockInterviewStatus,
  ModuleMockInterview,
  Student,
} from '@/types';

const STATUS_BADGE_VARIANT: Record<MockInterviewStatus, 'success' | 'danger' | 'warning' | 'info' | 'secondary'> = {
  Cleared: 'success',
  'Not Cleared': 'danger',
  Scheduled: 'info',
  Absent: 'warning',
  Pending: 'secondary',
};

export default function ModuleMockInterviewsPage() {
  const { user } = useAuth();
  const [interviews, setInterviews] = React.useState<ModuleMockInterview[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  const [courses, setCourses] = React.useState<Course[]>(() => store.courses || []);
  const [batches, setBatches] = React.useState<Batch[]>(() => store.batches || []);
  const [allModules, setAllModules] = React.useState<CourseModule[]>(() => store.modules || []);
  const [allStudents, setAllStudents] = React.useState<Student[]>(() => store.students || []);
  const allLessons = React.useMemo(() => store.lessons || [], []);
  const allLessonProgress = React.useMemo(() => store.lessonProgress || [], []);

  const [selectedCourseId, setSelectedCourseId] = React.useState<string>('');
  const [selectedBatchId, setSelectedBatchId] = React.useState<string>('');
  const [selectedModuleId, setSelectedModuleId] = React.useState<string>('');
  const [statusFilter, setStatusFilter] = React.useState<string>('All');
  const [search, setSearch] = React.useState('');

  // Evaluation Modal state
  const [evalModalOpen, setEvalModalOpen] = React.useState(false);
  const [evalTarget, setEvalTarget] = React.useState<{
    student: Student;
    moduleId: string;
    moduleTitle: string;
  } | null>(null);
  const [evalStatus, setEvalStatus] = React.useState<MockInterviewStatus>('Cleared');
  const [evalScore, setEvalScore] = React.useState<string>('');
  const [evalTopics, setEvalTopics] = React.useState<string>('');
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

  const fetchInterviewPayload = React.useCallback(async () => {
    const [intRes, loadedCourses, loadedBatches, loadedStudents] = await Promise.all([
      fetch('/api/academics/mock-interviews', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      getCourses().catch(() => store.courses || []),
      getBatches().catch(() => store.batches || []),
      getStudents().catch(() => store.students || []),
    ]);
    return { intRes, loadedCourses, loadedBatches, loadedStudents };
  }, []);

  const loadInterviews = React.useCallback(async () => {
    try {
      setRefreshing(true);
      const { intRes, loadedCourses, loadedBatches, loadedStudents } = await fetchInterviewPayload();
      if (intRes?.success && Array.isArray(intRes.interviews)) {
        setInterviews(intRes.interviews);
      }
      setCourses(loadedCourses);
      setBatches(loadedBatches);
      setAllModules(
        Array.isArray(intRes?.modules) && intRes.modules.length > 0
          ? intRes.modules
          : [...(store.modules || [])]
      );
      setAllStudents(loadedStudents);
    } catch (err) {
      console.error('Failed to load mock interviews:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fetchInterviewPayload]);

  React.useEffect(() => {
    let active = true;
    fetchInterviewPayload()
      .then(({ intRes, loadedCourses, loadedBatches, loadedStudents }) => {
        if (!active) return;
        if (intRes?.success && Array.isArray(intRes.interviews)) {
          setInterviews(intRes.interviews);
        }
        setCourses(loadedCourses);
        setBatches(loadedBatches);
        setAllModules(
          Array.isArray(intRes?.modules) && intRes.modules.length > 0
            ? intRes.modules
            : [...(store.modules || [])]
        );
        setAllStudents(loadedStudents);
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
  }, [fetchInterviewPayload]);

  const filteredBatches = React.useMemo(() => {
    if (!selectedCourseId) return batches;
    return batches.filter((b) => matchesCourseId(b.course_id, selectedCourseId));
  }, [batches, selectedCourseId]);

  const filteredModules = React.useMemo(() => {
    if (!selectedCourseId) return allModules;
    return allModules
      .filter((m) => matchesCourseId(m.course_id, selectedCourseId))
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
  }, [allModules, selectedCourseId]);

  const effectiveModuleId = React.useMemo(
    () => (selectedModuleId && filteredModules.some((m) => m.id === selectedModuleId) ? selectedModuleId : ''),
    [filteredModules, selectedModuleId]
  );

  const effectiveBatchId = React.useMemo(
    () => (selectedBatchId && filteredBatches.some((b) => b.id === selectedBatchId) ? selectedBatchId : ''),
    [filteredBatches, selectedBatchId]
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
    if (selectedCourseId) {
      students = students.filter((s) => matchesCourseId(s.course_id, selectedCourseId));
    }
    if (effectiveBatchId) {
      students = students.filter((s) => matchesBatchId(s.batch_id, effectiveBatchId));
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
        const batchName = batches.find((b) => matchesBatchId(student.batch_id, b.id))?.batch_name || 'Unassigned';

        return {
          student,
          batchName,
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
    selectedCourseId,
    effectiveBatchId,
    effectiveModuleId,
    search,
    interviews,
    statusFilter,
    getModuleCompletionPct,
    batches,
  ]);

  const kpis = React.useMemo(() => {
    const total = rosterRows.length;
    const cleared = rosterRows.filter((r) => r.effectiveStatus === 'Cleared').length;
    const notCleared = rosterRows.filter((r) => r.effectiveStatus === 'Not Cleared').length;
    const pending = rosterRows.filter((r) => r.effectiveStatus === 'Pending' || r.effectiveStatus === 'Scheduled').length;
    return { total, cleared, notCleared, pending };
  }, [rosterRows]);

  const openEvalModal = (student: Student) => {
    const studentModules = allModules
      .filter((m) => matchesCourseId(m.course_id, student.course_id))
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
    const mod =
      (selectedModuleId ? studentModules.find((m) => m.id === selectedModuleId) : null) ||
      studentModules[0] ||
      filteredModules[0];
    setEvalTarget({
      student,
      moduleId: mod?.id || '',
      moduleTitle: mod?.title || 'Select Module',
    });
    setEvalStatus('Cleared');
    setEvalScore('');
    setEvalTopics(mod?.title || '');
    setEvalRubric({ ...DEFAULT_RUBRIC_SCORES });
    setEvalDate(new Date().toISOString().slice(0, 10));
    setEvalRemarks('');
    setEvalInternalNotes('');
    setFormError('');
    setEvalModalOpen(true);
  };

  const openHistoryModal = (student: Student, records: ModuleMockInterview[]) => {
    const mod = filteredModules.find((m) => m.id === selectedModuleId);
    setHistoryTarget({
      student,
      moduleTitle: mod?.title || 'All Modules',
      records,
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
          batch_id: evalTarget.student.batch_id || selectedBatchId || null,
          status: evalStatus,
          score: evalScore.trim() === '' ? null : Number(evalScore),
          topics: evalTopics.trim() || null,
          rubric_scores: evalRubric,
          remarks: evalRemarks.trim(),
          internal_notes: evalInternalNotes.trim() || null,
          interview_date: new Date(evalDate).toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setFormError(data?.error || 'Failed to save mock interview result.');
        return;
      }
      setEvalModalOpen(false);
      await loadInterviews();
    } catch (err: any) {
      setFormError(err?.message || 'Unexpected error saving mock interview.');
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
          {(selectedCourseId || selectedBatchId || selectedModuleId || statusFilter !== 'All' || search) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelectedCourseId('');
                setSelectedBatchId('');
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
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Pending / Scheduled</p>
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
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Course</label>
              <select
                value={selectedCourseId}
                onChange={(e) => setSelectedCourseId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
              >
                <option value="">All Courses</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.course_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">Batch</label>
              <select
                value={selectedBatchId}
                onChange={(e) => setSelectedBatchId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
              >
                <option value="">All Batches</option>
                {filteredBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_name}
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
                {filteredModules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.order_index}. {m.title}
                  </option>
                ))}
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
                <option value="Scheduled">Scheduled</option>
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
              {selectedModuleObj ? `Module: ${selectedModuleObj.title}` : 'Student Mock Interview Roster'}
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
                    <th className="px-4 py-3">Batch</th>
                    <th className="px-4 py-3">Module Progress</th>
                    <th className="px-4 py-3">Latest Status</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Latest Remarks</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {rosterRows.map(({ student, batchName, modulePct, latest, attemptsCount, allRecords, effectiveStatus }) => (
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
                      <td className="px-4 py-3 text-slate-700">{batchName}</td>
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
                            onClick={() => openEvalModal(student)}
                            className="text-[11px] h-7 px-2.5 bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
                          >
                            <Plus className="h-3 w-3 mr-1" />
                            {attemptsCount > 0 ? 'Log Attempt' : 'Evaluate'}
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

      {/* Evaluation Modal */}
      <Modal
        isOpen={evalModalOpen}
        onClose={() => setEvalModalOpen(false)}
        title={evalTarget ? `Mock Interview: ${evalTarget.student.full_name}` : 'Log Mock Interview'}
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
                        ? { ...prev, moduleId: e.target.value, moduleTitle: mod?.title || '' }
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
                        {m.order_index}. {m.title}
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
                <option value="Scheduled">Scheduled</option>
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
            topics={evalTopics}
            onTopicsChange={setEvalTopics}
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
              {submitting ? 'Saving...' : 'Save Mock Interview'}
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

