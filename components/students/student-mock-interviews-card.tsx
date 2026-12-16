'use client';

import * as React from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Plus,
  History,
  MessageSquare,
  Award,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { store } from '@/lib/services/data-store';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { matchesCourseId, getCourses, getModulesForCourse } from '@/lib/services/academics-service';
import {
  DEFAULT_RUBRIC_SCORES,
  MockRubricFields,
  isRubricComplete,
} from '@/components/academics/mock-rubric-fields';
import { formatModuleTitle } from '@/lib/utils/module-labels';
import type {
  CourseModule,
  MockInterviewRubricScores,
  MockInterviewStatus,
  ModuleMockInterview,
} from '@/types';

interface StudentMockInterviewsCardProps {
  studentId: string;
  studentName: string;
  courseId: string;
  batchId?: string;
  canEvaluate: boolean;
}

const STATUS_BADGE_VARIANT: Record<MockInterviewStatus, 'success' | 'danger' | 'warning' | 'info' | 'secondary'> = {
  Cleared: 'success',
  'Not Cleared': 'danger',
  Reattempt: 'info',
  Scheduled: 'info',
  Absent: 'warning',
  Pending: 'secondary',
};

export function StudentMockInterviewsCard({
  studentId,
  studentName,
  courseId,
  batchId,
  canEvaluate,
}: StudentMockInterviewsCardProps) {
  const [interviews, setInterviews] = React.useState<ModuleMockInterview[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [evalModalOpen, setEvalModalOpen] = React.useState(false);
  const [selectedModule, setSelectedModule] = React.useState<CourseModule | null>(null);
  const [evalStatus, setEvalStatus] = React.useState<MockInterviewStatus>('Cleared');
  const [evalScore, setEvalScore] = React.useState('');
  const [evalRubric, setEvalRubric] = React.useState<MockInterviewRubricScores>(DEFAULT_RUBRIC_SCORES);
  const [evalDate, setEvalDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [evalRemarks, setEvalRemarks] = React.useState('');
  const [evalInternalNotes, setEvalInternalNotes] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState('');

  const [historyModule, setHistoryModule] = React.useState<CourseModule | null>(null);

  const [courseModules, setCourseModules] = React.useState<CourseModule[]>(() =>
    (store.modules || [])
      .filter((m) => matchesCourseId(m.course_id, courseId))
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
  );

  const fetchStudentMockPayload = React.useCallback(async () => {
    const [res] = await Promise.all([
      fetch(`/api/academics/mock-interviews?student_id=${encodeURIComponent(studentId)}`, { cache: 'no-store' }),
      getCourses().catch(() => []),
    ]);
    const mods = await getModulesForCourse(courseId).catch(() =>
      (store.modules || []).filter((m) => matchesCourseId(m.course_id, courseId))
    );
    const data = await res.json();
    return { mods, data };
  }, [studentId, courseId]);

  const loadData = React.useCallback(async () => {
    try {
      setLoading(true);
      const { mods, data } = await fetchStudentMockPayload();
      setCourseModules(mods.slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0)));
      if (data?.success && Array.isArray(data.interviews)) {
        setInterviews(data.interviews);
      }
    } catch (err) {
      console.error('Failed to load student mock interviews:', err);
    } finally {
      setLoading(false);
    }
  }, [fetchStudentMockPayload]);

  React.useEffect(() => {
    if (!studentId) return;
    let active = true;
    fetchStudentMockPayload()
      .then(({ mods, data }) => {
        if (!active) return;
        setCourseModules(mods.slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0)));
        if (data?.success && Array.isArray(data.interviews)) {
          setInterviews(data.interviews);
        }
      })
      .catch((err) => {
        console.error('Failed to load student mock interviews:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [studentId, fetchStudentMockPayload]);

  const summary = React.useMemo(() => {
    let cleared = 0;
    let notCleared = 0;
    let pending = 0;
    for (const mod of courseModules) {
      const latest = interviews
        .filter((i) => i.module_id === mod.id)
        .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1))[0];
      const st = latest?.status || 'Pending';
      if (st === 'Cleared') cleared++;
      else if (st === 'Not Cleared') notCleared++;
      else pending++;
    }
    return { total: courseModules.length, cleared, notCleared, pending };
  }, [courseModules, interviews]);

  const openEval = (mod: CourseModule) => {
    setSelectedModule(mod);
    setEvalStatus('Cleared');
    setEvalScore('');
    setEvalRubric({ ...DEFAULT_RUBRIC_SCORES });
    setEvalDate(new Date().toISOString().slice(0, 10));
    setEvalRemarks('');
    setEvalInternalNotes('');
    setFormError('');
    setEvalModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedModule) return;
    if (!isRubricComplete(evalRubric)) {
      setFormError('Please enter all 8 evaluation parameters (0–5 each).');
      return;
    }
    if (!evalRemarks.trim()) {
      setFormError('Please enter remarks for the student.');
      return;
    }

    try {
      setSubmitting(true);
      setFormError('');
      const res = await fetch('/api/academics/mock-interviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: studentId,
          course_id: courseId,
          module_id: selectedModule.id,
          batch_id: batchId || null,
          status: evalStatus,
          score: evalScore.trim() === '' ? null : Number(evalScore),
          topics: formatModuleTitle(selectedModule.title) || null,
          rubric_scores: evalRubric,
          remarks: evalRemarks.trim(),
          internal_notes: evalInternalNotes.trim() || null,
          interview_date: new Date(evalDate).toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setFormError(data?.error || 'Failed to save mock interview.');
        return;
      }
      setEvalModalOpen(false);
      await loadData();
    } catch (err: any) {
      setFormError(err?.message || 'Unexpected error.');
    } finally {
      setSubmitting(false);
    }
  };

  const historyRecords = React.useMemo(() => {
    if (!historyModule) return [];
    return interviews
      .filter((i) => i.module_id === historyModule.id)
      .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1));
  }, [historyModule, interviews]);

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Total Modules</p>
              <p className="text-xl font-bold text-slate-900">{summary.total}</p>
            </div>
            <Clock className="h-4 w-4 text-slate-400" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Cleared</p>
              <p className="text-xl font-bold text-emerald-600">{summary.cleared}</p>
            </div>
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Not Cleared</p>
              <p className="text-xl font-bold text-rose-600">{summary.notCleared}</p>
            </div>
            <XCircle className="h-4 w-4 text-rose-500" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase">Pending</p>
              <p className="text-xl font-bold text-amber-600">{summary.pending}</p>
            </div>
            <Clock className="h-4 w-4 text-amber-500" />
          </CardContent>
        </Card>
      </div>

      {/* Module-by-Module Table */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-base">Module-Wise Mock Interview Tracking</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading mock interview history...</div>
          ) : courseModules.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No modules configured for this course yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Module</th>
                    <th className="px-4 py-3">Latest Status</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Latest Remarks</th>
                    <th className="px-4 py-3">Evaluated</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {courseModules.map((mod) => {
                    const modRecords = interviews
                      .filter((i) => i.module_id === mod.id)
                      .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1));
                    const latest = modRecords[0] || null;
                    const status: MockInterviewStatus = latest?.status || 'Pending';

                    return (
                      <tr key={mod.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3 font-medium text-slate-800">
                          {mod.order_index}. {formatModuleTitle(mod.title)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={STATUS_BADGE_VARIANT[status]}>{status}</Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium">
                          {latest?.score !== null && latest?.score !== undefined ? `${latest.score}/100` : '—'}
                        </td>
                        <td className="px-4 py-3">{modRecords.length}</td>
                        <td className="px-4 py-3 max-w-[260px]">
                          {latest?.remarks ? (
                            <span className="text-slate-700 line-clamp-2">{latest.remarks}</span>
                          ) : (
                            <span className="text-slate-400 italic">No remarks</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {latest ? (
                            <div>
                              <div>{formatDate(latest.interview_date)}</div>
                              <div className="text-[10px] text-slate-400">{latest.evaluated_by_name || 'Staff'}</div>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={modRecords.length === 0}
                              onClick={() => setHistoryModule(mod)}
                              className="text-[11px] h-7 px-2"
                            >
                              <History className="h-3 w-3 mr-1" />
                              History
                            </Button>
                            {canEvaluate && (
                              <Button
                                size="sm"
                                onClick={() => openEval(mod)}
                                className="text-[11px] h-7 px-2.5 bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
                              >
                                <Plus className="h-3 w-3 mr-1" />
                                Evaluate
                              </Button>
                            )}
                          </div>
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

      {/* Log Attempt Modal */}
      <Modal
        isOpen={evalModalOpen}
        onClose={() => setEvalModalOpen(false)}
        title={`Log Mock Interview — ${studentName}`}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {selectedModule && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800">
              Module {selectedModule.order_index}: {formatModuleTitle(selectedModule.title)}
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
                placeholder="e.g. 85"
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
            <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks for Student *</label>
            <textarea
              rows={3}
              value={evalRemarks}
              onChange={(e) => setEvalRemarks(e.target.value)}
              placeholder="Enter strengths, gaps, and next steps..."
              className="w-full text-xs border border-slate-300 rounded-lg p-2.5 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Internal Staff Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={evalInternalNotes}
              onChange={(e) => setEvalInternalNotes(e.target.value)}
              placeholder="Optional internal notes..."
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
        isOpen={Boolean(historyModule)}
        onClose={() => setHistoryModule(null)}
        title={historyModule ? `Attempt History — ${historyModule.title}` : 'Attempt History'}
      >
        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
          {historyRecords.map((rec) => (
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
      </Modal>
    </div>
  );
}

