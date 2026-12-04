'use client';

import * as React from 'react';
import {
  UserCheck,
  Target,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Unlock,
  MessageSquarePlus,
  Award,
  Plus,
  ClipboardList,
  RefreshCw,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';

export default function PersonalTrainingDashboardPage() {
  const { user, role } = useAuth();
  const [plans, setPlans] = React.useState<any[]>([]);
  const [metrics, setMetrics] = React.useState<any>({
    totalPlans: 0,
    activePlans: 0,
    inactiveOver3Days: 0,
    interviewReady: 0,
    unassignedMentors: 0,
  });
  const [loading, setLoading] = React.useState(true);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<'management' | 'consultant' | 'inactive'>(
    role === 'trainer' ? 'consultant' : 'management'
  );
  const [selectedPlanId, setSelectedPlanId] = React.useState<string>('');

  // Plan & Mentor Assignment Form State
  const [formStudentId, setFormStudentId] = React.useState('');
  const [formMentorId, setFormMentorId] = React.useState('');
  const [formPlanTitle, setFormPlanTitle] = React.useState('1-on-1 Personal SAP Mentorship Roadmap');
  const [formStudyGoal, setFormStudyGoal] = React.useState('');

  // Topic Builder & Daily Note Form State
  const [topicTitle, setTopicTitle] = React.useState('');
  const [topicNotes, setTopicNotes] = React.useState('');
  const [dailySummary, setDailySummary] = React.useState('');
  const [dailyBlockers, setDailyBlockers] = React.useState('');
  const [fullMockScore, setFullMockScore] = React.useState('80');
  const [readinessStatus, setReadinessStatus] = React.useState('Ready for Placement');

  const isAdmin = role === 'super_admin' || role === 'admin';
  const isConsultant = role === 'trainer';

  const loadWorkspace = React.useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/personal-training', { credentials: 'same-origin', cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Failed to load workspace (${res.status})`);
      setPlans(json.plans || []);
      setMetrics(json.metrics || {});
      if (json.plans?.length && !selectedPlanId) {
        setSelectedPlanId(json.plans[0].id);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load Personal Training workspace.');
    } finally {
      setLoading(false);
    }
  }, [selectedPlanId]);

  React.useEffect(() => {
    void Promise.resolve().then(() => loadWorkspace());
  }, [loadWorkspace]);

  const callAction = async (payload: Record<string, any>, successLabel: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch('/api/personal-training', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Action failed (${res.status})`);
      setSuccessMsg(successLabel);
      await loadWorkspace();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Operation failed');
    }
  };

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) || plans[0];
  const mentors = (store.users || []).filter((u) => ['trainer', 'admin', 'super_admin'].includes(u.role) && u.is_active !== false);
  const students = store.students || [];
  const inactivePlans = plans.filter((p) => p.is_inactive_over_3_days);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">1-on-1 Personal Training LMS</h1>
          <p className="text-xs text-slate-500 mt-1">
            Dedicated mentor assignments, personalized topic progression gates, mock interview approvals, and 3-day inactivity tracking.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => loadWorkspace()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Workspace
        </Button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">
          {successMsg}
        </div>
      )}

      {/* Overall Management Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Total Plans</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{metrics.totalPlans || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Active Mentorships</p>
            <p className="text-2xl font-bold text-blue-700 mt-1">{metrics.activePlans || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Inactive &gt; 3 Days</p>
            <p className="text-2xl font-bold text-rose-600 mt-1">{metrics.inactiveOver3Days || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Interview Ready</p>
            <p className="text-2xl font-bold text-emerald-600 mt-1">{metrics.interviewReady || 0}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Unassigned Mentor</p>
            <p className="text-2xl font-bold text-amber-600 mt-1">{metrics.unassignedMentors || 0}</p>
          </CardContent>
        </Card>
      </div>

      {/* Role-Specific Dashboard Switcher */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <Button
          size="sm"
          variant={activeTab === 'management' ? 'sap' : 'outline'}
          onClick={() => setActiveTab('management')}
        >
          <ClipboardList className="h-4 w-4 mr-1.5" />
          Overall Management & Mentor Assignment
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'consultant' ? 'sap' : 'outline'}
          onClick={() => setActiveTab('consultant')}
        >
          <UserCheck className="h-4 w-4 mr-1.5" />
          Consultant & Topic Mock Desk
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'inactive' ? 'sap' : 'outline'}
          onClick={() => setActiveTab('inactive')}
        >
          <AlertTriangle className="h-4 w-4 mr-1.5 text-amber-500" />
          Inactive Follow-Up Watchlist ({inactivePlans.length})
        </Button>
      </div>

      {activeTab === 'management' && isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Assign Mentor & Create Student Training Plan</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid grid-cols-1 md:grid-cols-4 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void callAction(
                  {
                    action: 'ASSIGN_MENTOR',
                    student_id: formStudentId,
                    mentor_id: formMentorId || null,
                    plan_title: formPlanTitle,
                    study_goal: formStudyGoal,
                  },
                  'Personal training plan & mentor assignment saved.'
                );
              }}
            >
              <select
                value={formStudentId}
                onChange={(e) => setFormStudentId(e.target.value)}
                required
                className="h-9 rounded-md border border-slate-300 px-3 text-xs bg-white"
              >
                <option value="">Select Student...</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.student_code})
                  </option>
                ))}
              </select>
              <select
                value={formMentorId}
                onChange={(e) => setFormMentorId(e.target.value)}
                className="h-9 rounded-md border border-slate-300 px-3 text-xs bg-white"
              >
                <option value="">Select Consultant / Mentor...</option>
                {mentors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} ({m.role})
                  </option>
                ))}
              </select>
              <Input
                value={formPlanTitle}
                onChange={(e) => setFormPlanTitle(e.target.value)}
                placeholder="Roadmap Title"
                required
                className="h-9 text-xs"
              />
              <Button type="submit" variant="sap" size="sm" className="h-9">
                <Plus className="h-4 w-4 mr-1.5" />
                Save Plan & Mentor
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {activeTab === 'inactive' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Students Inactive &gt; 3 Days (Follow-up Required)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {inactivePlans.length === 0 ? (
              <p className="text-xs text-slate-500">All active personal training students have logged recent activity within 3 days.</p>
            ) : (
              inactivePlans.map((p) => (
                <div key={p.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg border border-rose-200 bg-rose-50/40">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{p.student_name} — {p.plan_title}</p>
                    <p className="text-xs text-rose-700">
                      Mentor: {p.mentor_name || 'Unassigned'} · Inactive for {p.days_inactive} days
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      callAction(
                        { action: 'MARK_FOLLOWUP', plan_id: p.id, notes: `Follow-up completed by ${user?.full_name || 'Staff'}` },
                        `Follow-up recorded for ${p.student_name}.`
                      )
                    }
                  >
                    Mark Follow-Up Completed
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Selected Plan Interactive Topic Roadmap, Mock Approvals & Daily Updates */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-sm">Personal Training Students ({plans.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {plans.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelectedPlanId(p.id)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  selectedPlan?.id === p.id ? 'border-[#0A6ED1] bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-xs text-slate-900">{p.student_name}</span>
                  <Badge variant={p.is_inactive_over_3_days ? 'destructive' : 'outline'}>
                    {p.avg_topic_progress || 0}%
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-500 mt-1 truncate">{p.plan_title}</p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Mentor: {p.mentor_name || 'Unassigned'} · {p.interview_readiness_status}
                </p>
              </button>
            ))}
          </CardContent>
        </Card>

        {selectedPlan && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">{selectedPlan.student_name} — {selectedPlan.plan_title}</CardTitle>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Mentor: {selectedPlan.mentor_name || 'Unassigned'} · Readiness: <strong>{selectedPlan.interview_readiness_status}</strong>
                    {selectedPlan.full_mock_score != null ? ` (Full Mock: ${selectedPlan.full_mock_score}/100)` : ''}
                  </p>
                </div>
                <Badge variant={selectedPlan.is_inactive_over_3_days ? 'destructive' : 'secondary'}>
                  {selectedPlan.status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Add Topic */}
              {(isAdmin || isConsultant) && (
                <form
                  className="flex flex-col sm:flex-row gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void callAction(
                      { action: 'ADD_TOPIC', plan_id: selectedPlan.id, topic_title: topicTitle, topic_notes: topicNotes },
                      'Study topic added.'
                    ).then(() => {
                      setTopicTitle('');
                      setTopicNotes('');
                    });
                  }}
                >
                  <Input
                    value={topicTitle}
                    onChange={(e) => setTopicTitle(e.target.value)}
                    placeholder="New study topic (e.g. O2C Pricing & Credit Control)"
                    required
                    className="h-9 text-xs"
                  />
                  <Button type="submit" size="sm" variant="outline" className="h-9 shrink-0">
                    Add Topic
                  </Button>
                </form>
              )}

              {/* Topic List & Mock Approval Gate */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                  Topic Progress & Mentor Mock Approval Gate
                </h3>
                {(selectedPlan.topics || []).map((t: any) => (
                  <div key={t.id} className="p-3 rounded-lg border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {t.is_unlocked ? (
                          <Unlock className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <Lock className="h-4 w-4 text-slate-400" />
                        )}
                        <span className="text-xs font-semibold text-slate-900">
                          {t.topic_order}. {t.topic_title}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <Badge variant="outline">{t.learning_status} ({t.progress_percentage}%)</Badge>
                        <Badge variant={t.mock_status === 'Pass' ? 'default' : 'secondary'}>
                          Mock: {t.mock_status}{t.mock_score != null ? ` (${t.mock_score})` : ''}
                        </Badge>
                      </div>
                    </div>
                    {t.mentor_feedback && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded">
                        Mentor Feedback: {t.mentor_feedback}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {t.is_unlocked && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() =>
                            callAction(
                              { action: 'UPDATE_TOPIC_PROGRESS', topic_id: t.id, progress_percentage: 100 },
                              `Marked "${t.topic_title}" complete.`
                            )
                          }
                        >
                          Mark 100% Complete
                        </Button>
                      )}
                      {(isAdmin || isConsultant) && (
                        <>
                          <Button
                            size="sm"
                            variant="sap"
                            className="h-7 text-[11px]"
                            onClick={() =>
                              callAction(
                                {
                                  action: 'RECORD_TOPIC_MOCK',
                                  topic_id: t.id,
                                  mock_status: 'Pass',
                                  mock_score: 85,
                                  mentor_feedback: 'Approved for next study topic',
                                  approve_next_topic: true,
                                },
                                `Mock passed & next topic unlocked after "${t.topic_title}".`
                              )
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                            Pass Mock & Unlock Next
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] text-rose-600"
                            onClick={() =>
                              callAction(
                                {
                                  action: 'RECORD_TOPIC_MOCK',
                                  topic_id: t.id,
                                  mock_status: 'Fail',
                                  mock_score: 45,
                                  mentor_feedback: 'Needs revision before progressing',
                                  approve_next_topic: false,
                                },
                                `Recorded revision needed on "${t.topic_title}".`
                              )
                            }
                          >
                            Mark Revision Needed
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Full Mock Interview & Readiness */}
              {(isAdmin || isConsultant) && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4 text-blue-600" />
                    <span className="text-xs font-bold text-slate-800">Full Mock Interview & Placement Readiness</span>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={fullMockScore}
                      onChange={(e) => setFullMockScore(e.target.value)}
                      className="h-8 w-24 text-xs bg-white"
                    />
                    <select
                      value={readinessStatus}
                      onChange={(e) => setReadinessStatus(e.target.value)}
                      className="h-8 rounded-md border border-slate-300 px-2 text-xs bg-white"
                    >
                      <option value="In Preparation">In Preparation</option>
                      <option value="Mock Pending">Mock Pending</option>
                      <option value="Ready for Placement">Ready for Placement</option>
                      <option value="Cleared">Cleared</option>
                    </select>
                    <Button
                      size="sm"
                      variant="sap"
                      className="h-8 text-xs"
                      onClick={() =>
                        callAction(
                          {
                            action: 'RECORD_FULL_MOCK',
                            plan_id: selectedPlan.id,
                            full_mock_score: Number(fullMockScore || 0),
                            interview_readiness_status: readinessStatus,
                          },
                          'Full mock interview readiness saved.'
                        )
                      }
                    >
                      Save Full Mock Readiness
                    </Button>
                  </div>
                </div>
              )}

              {/* Daily Status Updates */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase text-slate-500 tracking-wider">Daily Status Check-Ins</h3>
                <form
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void callAction(
                      {
                        action: 'ADD_DAILY_UPDATE',
                        plan_id: selectedPlan.id,
                        summary: dailySummary,
                        blockers: dailyBlockers,
                      },
                      'Daily status check-in logged.'
                    ).then(() => {
                      setDailySummary('');
                      setDailyBlockers('');
                    });
                  }}
                >
                  <Input
                    value={dailySummary}
                    onChange={(e) => setDailySummary(e.target.value)}
                    placeholder="Daily study / coaching update..."
                    required
                    className="h-8 text-xs sm:col-span-2"
                  />
                  <Button type="submit" size="sm" variant="outline" className="h-8 text-xs">
                    <MessageSquarePlus className="h-3.5 w-3.5 mr-1" />
                    Post Update
                  </Button>
                </form>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {(selectedPlan.daily_updates || []).map((u: any) => (
                    <div key={u.id} className="p-2.5 rounded border border-slate-200 text-xs">
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-800">{u.author_name} ({u.author_role})</span>
                        <span>{u.update_date}</span>
                      </div>
                      <p className="text-slate-700 mt-1">{u.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
