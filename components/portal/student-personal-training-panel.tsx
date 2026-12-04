'use client';

import * as React from 'react';
import { Lock, Unlock, CheckCircle2, MessageSquarePlus, Award, UserCheck } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function StudentPersonalTrainingPanel() {
  const [plan, setPlan] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);
  const [dailySummary, setDailySummary] = React.useState('');

  const loadPlan = React.useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/personal-training', { credentials: 'same-origin', cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `Failed to load personal training plan (${res.status})`);
      setPlan((json.plans || [])[0] || null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load personal mentorship roadmap.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void Promise.resolve().then(() => loadPlan());
  }, [loadPlan]);

  const sendAction = async (payload: Record<string, any>, label: string) => {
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
      if (!res.ok) throw new Error(json?.error || `Update failed (${res.status})`);
      setSuccessMsg(label);
      await loadPlan();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save update');
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500 bg-white border border-slate-200 rounded-xl animate-pulse">
        Loading 1-on-1 Personal Training Roadmap...
      </div>
    );
  }

  if (!plan) {
    return (
      <Card>
        <CardContent className="p-6 text-center space-y-2">
          <UserCheck className="h-8 w-8 text-blue-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">1-on-1 Personal Mentorship Plan Not Yet Assigned</p>
          <p className="text-xs text-slate-500">
            Your dedicated SAP consultant will create your personalized study plan and topic mock schedule shortly.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{errorMsg}</div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">{successMsg}</div>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">{plan.plan_title}</CardTitle>
              <p className="text-xs text-slate-500 mt-0.5">
                Assigned Mentor: <strong>{plan.mentor_name || 'Pending Assignment'}</strong> · Readiness:{' '}
                <strong>{plan.interview_readiness_status}</strong>
                {plan.full_mock_score != null ? ` (Full Mock: ${plan.full_mock_score}/100)` : ''}
              </p>
            </div>
            <Badge variant="outline">Progress: {plan.avg_topic_progress || 0}%</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {(plan.topics || []).map((t: any) => (
            <div key={t.id} className="p-3 rounded-lg border border-slate-200 space-y-2 bg-white">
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
                  <Badge variant={t.mock_status === 'Pass' ? 'default' : 'secondary'}>Mock: {t.mock_status}</Badge>
                </div>
              </div>
              {t.mentor_feedback && (
                <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded">
                  Consultant Feedback: {t.mentor_feedback}
                </p>
              )}
              {t.is_unlocked && t.progress_percentage < 100 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() =>
                    sendAction(
                      { action: 'UPDATE_TOPIC_PROGRESS', topic_id: t.id, progress_percentage: 100 },
                      `Marked "${t.topic_title}" 100% complete — ready for mentor mock check.`
                    )
                  }
                >
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                  Mark Study Complete
                </Button>
              )}
            </div>
          ))}

          {plan.full_mock_score != null && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 flex items-center gap-2 text-xs text-blue-900">
              <Award className="h-4 w-4 text-blue-700 shrink-0" />
              <span>
                Full Mock Evaluation: <strong>{plan.full_mock_score}/100</strong> — Status:{' '}
                <strong>{plan.interview_readiness_status}</strong>
              </span>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 space-y-2">
            <h4 className="text-xs font-bold uppercase text-slate-500">Daily Student Status Update</h4>
            <form
              className="flex flex-col sm:flex-row gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void sendAction(
                  { action: 'ADD_DAILY_UPDATE', plan_id: plan.id, summary: dailySummary },
                  'Daily study check-in submitted to your mentor.'
                ).then(() => setDailySummary(''));
              }}
            >
              <Input
                value={dailySummary}
                onChange={(e) => setDailySummary(e.target.value)}
                placeholder="Share today's SAP practice progress or blockers..."
                required
                className="h-8 text-xs"
              />
              <Button type="submit" size="sm" variant="sap" className="h-8 text-xs shrink-0">
                <MessageSquarePlus className="h-3.5 w-3.5 mr-1" />
                Submit Daily Check-In
              </Button>
            </form>
            {(plan.daily_updates || []).slice(0, 5).map((u: any) => (
              <div key={u.id} className="p-2 rounded border border-slate-200 text-xs">
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-800">{u.author_name} ({u.author_role})</span>
                  <span>{u.update_date}</span>
                </div>
                <p className="text-slate-700 mt-1">{u.summary}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
