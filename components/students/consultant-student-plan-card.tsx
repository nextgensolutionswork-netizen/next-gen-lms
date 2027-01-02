'use client';

import * as React from 'react';
import { Save, CalendarDays, Clock, User, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import {
  fetchAuthoritativeConsultants,
  type EligibleConsultantOption,
} from '@/lib/services/consultant-service';
import {
  COURSE_PLAN_DURATION_OPTIONS,
  generateCoursePlanSchedule,
  normalizeTopicSchedule,
  reconcileTopicScheduleWithTemplate,
  resolveCoursePlanTemplate,
  type CoursePlanDurationDays,
} from '@/lib/data/course-plan-templates';
import type {
  StudentDashboardProfile,
  SupportTimeSlot,
  TopicScheduleItem,
} from '@/types';

interface ConsultantStudentPlanCardProps {
  studentId: string;
  courseId?: string | null;
  courseName?: string | null;
  instituteId?: string | null;
  canEdit: boolean;
}

const SHIFT_PLAN_OPTIONS = [
  'Morning Shift (6:00 AM – 10:00 AM)',
  'Day Shift (10:00 AM – 2:00 PM)',
  'Afternoon Shift (2:00 PM – 6:00 PM)',
  'Weekend Fast-Track',
  'Personal 1:1 Plan',
];

export function ConsultantStudentPlanCard({
  studentId,
  courseId,
  courseName,
  instituteId,
  canEdit,
}: ConsultantStudentPlanCardProps) {
  const toast = useToast();
  const [profile, setProfile] = React.useState<StudentDashboardProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [consultants, setConsultants] = React.useState<EligibleConsultantOption[]>([]);
  const [consultantsLoading, setConsultantsLoading] = React.useState(true);
  const [consultantsError, setConsultantsError] = React.useState<string | null>(null);
  const [selectedPlanDays, setSelectedPlanDays] = React.useState<CoursePlanDurationDays>(30);
  const savedPlanDaysRef = React.useRef<CoursePlanDurationDays | null>(null);
  const savedStartDateRef = React.useRef<string>('');
  const [message, setMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const templateDayLabelByTopic = React.useMemo(() => {
    const map = new Map<string, string>();
    const tpl = resolveCoursePlanTemplate(courseName || courseId);
    const mult =
      COURSE_PLAN_DURATION_OPTIONS.find((o) => o.days === selectedPlanDays)?.multiplier || 1;
    for (const item of tpl) {
      if (typeof item.dayStart === 'number' && typeof item.dayEnd === 'number') {
        const s = Math.round((item.dayStart - 1) * mult) + 1;
        const e = Math.max(s, Math.round(item.dayEnd * mult));
        const label = s === e ? `DAY ${s}` : `DAY ${s} & ${e}`;
        map.set(`${item.module}::${item.topic}`.toLowerCase(), label);
      }
    }
    return map;
  }, [courseName, courseId, selectedPlanDays]);

  const buildGeneratedSchedulePreservingActuals = React.useCallback(
    (days: CoursePlanDurationDays, startDateStr: string | null | undefined, existingRows: TopicScheduleItem[]) => {
      const generated = generateCoursePlanSchedule(days, startDateStr, courseName || courseId);
      const existingByTopic = new Map<string, TopicScheduleItem>();
      for (const r of existingRows || []) {
        const key = `${r.module || ''}::${r.topic || ''}`.toLowerCase();
        if (key !== '::') existingByTopic.set(key, r);
      }
      const mergedRows = generated.topic_schedule.map((row, idx) => {
        const key = `${row.module || ''}::${row.topic || ''}`.toLowerCase();
        const prev = existingByTopic.get(key);
        if (!prev) return row;
        return {
          ...row,
          actual_start_date: prev.actual_start_date || '',
          actual_end_date: prev.actual_end_date || '',
          status: prev.status || row.status,
        };
      });
      return { ...generated, topic_schedule: mergedRows };
    },
    [courseName, courseId]
  );

  React.useEffect(() => {
    let active = true;
    fetchAuthoritativeConsultants({ studentId, courseId, instituteId })
      .then((list) => {
        if (active) {
          setConsultants(list);
          setConsultantsError(null);
        }
      })
      .catch((err: any) => {
        if (active) {
          setConsultants([]);
          setConsultantsError(err?.message || 'Failed to load active consultants.');
        }
      })
      .finally(() => {
        if (active) setConsultantsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [studentId, courseId, instituteId]);

  const courseNameRef = React.useRef(courseName);
  const courseIdRef = React.useRef(courseId);
  React.useEffect(() => {
    courseNameRef.current = courseName;
    courseIdRef.current = courseId;
  }, [courseName, courseId]);

  React.useEffect(() => {
    let active = true;
    fetch(`/api/students/${encodeURIComponent(studentId)}/dashboard-profile`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && data.profile) {
          setProfile({
            ...data.profile,
            topic_schedule: reconcileTopicScheduleWithTemplate(
              data.profile.topic_schedule || [],
              data.profile.course_duration,
              data.profile.planned_start_date,
              courseNameRef.current || courseIdRef.current
            ),
          });
          savedStartDateRef.current = data.profile.planned_start_date || '';
          const match = String(data.profile.course_duration || '').match(/\b(30|45|60|90)\b/);
          if (match) {
            const parsedDays = Number(match[1]) as CoursePlanDurationDays;
            setSelectedPlanDays(parsedDays);
            savedPlanDaysRef.current = parsedDays;
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [studentId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    let effectiveCourseDuration = profile.course_duration;
    let effectivePlannedStart = profile.planned_start_date;
    let effectivePlannedEnd = profile.planned_end_date;
    let effectiveSchedule = profile.topic_schedule || [];

    if (
      savedPlanDaysRef.current !== selectedPlanDays ||
      savedStartDateRef.current !== (profile.planned_start_date || '') ||
      effectiveSchedule.length === 0
    ) {
      const generated = buildGeneratedSchedulePreservingActuals(
        selectedPlanDays,
        profile.planned_start_date,
        effectiveSchedule
      );
      effectiveCourseDuration = generated.course_duration;
      effectivePlannedStart = generated.planned_start_date;
      effectivePlannedEnd = generated.planned_end_date;
      effectiveSchedule = generated.topic_schedule;
    }

    if (effectivePlannedStart && effectivePlannedEnd && effectivePlannedEnd < effectivePlannedStart) {
      const msg = 'Planned End Date cannot be earlier than Planned Start Date.';
      setMessage({ type: 'error', text: msg });
      toast.error('Invalid date range', msg);
      return;
    }
    if (effectivePlannedStart && profile.actual_start_date && profile.actual_start_date < effectivePlannedStart) {
      const msg = 'Actual Start Date cannot be earlier than Planned Start Date.';
      setMessage({ type: 'error', text: msg });
      toast.error('Invalid date range', msg);
      return;
    }
    if (profile.actual_start_date && profile.actual_end_date && profile.actual_end_date < profile.actual_start_date) {
      const msg = 'Actual End Date cannot be earlier than Actual Start Date.';
      setMessage({ type: 'error', text: msg });
      toast.error('Invalid date range', msg);
      return;
    }
    for (const row of effectiveSchedule) {
      if (row.planned_start_date && row.planned_end_date && row.planned_end_date < row.planned_start_date) {
        const msg = `Planned End Date for "${row.topic || 'topic'}" cannot be earlier than its Planned Start Date.`;
        setMessage({ type: 'error', text: msg });
        toast.error('Invalid date range', msg);
        return;
      }
      if (row.planned_start_date && row.actual_start_date && row.actual_start_date < row.planned_start_date) {
        const msg = `Actual Start Date for "${row.topic || 'topic'}" cannot be earlier than its Planned Start Date.`;
        setMessage({ type: 'error', text: msg });
        toast.error('Invalid date range', msg);
        return;
      }
      if (row.actual_start_date && row.actual_end_date && row.actual_end_date < row.actual_start_date) {
        const msg = `Actual End Date for "${row.topic || 'topic'}" cannot be earlier than its Actual Start Date.`;
        setMessage({ type: 'error', text: msg });
        toast.error('Invalid date range', msg);
        return;
      }
    }
    try {
      setSaving(true);
      setMessage(null);
      const inProgressTopic = effectiveSchedule.find((t) => t.status === 'In Progress')?.topic;
      const completedTopics = effectiveSchedule.filter((t) => t.status === 'Completed');
      const lastCompletedTopic =
        completedTopics.length > 0 ? completedTopics[completedTopics.length - 1]?.topic : undefined;
      const derivedCurrentTopic = inProgressTopic ?? lastCompletedTopic ?? profile.current_topic;
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            course_duration: effectiveCourseDuration,
            consultant_id: profile.consultant_id,
            consultant_name: profile.consultant_name,
            support_time_slot: profile.support_time_slot,
            shift_plan: profile.shift_plan,
            current_topic: derivedCurrentTopic,
            planned_start_date: effectivePlannedStart,
            planned_end_date: effectivePlannedEnd,
            actual_start_date: profile.actual_start_date,
            actual_end_date: profile.actual_end_date,
            topic_schedule: effectiveSchedule,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        const msg = data?.error || 'Failed to save course plan.';
        setMessage({ type: 'error', text: msg });
        toast.error('Error saving course plan', msg);
        return;
      }
      savedPlanDaysRef.current = selectedPlanDays;
      savedStartDateRef.current = data.profile.planned_start_date || '';
      setProfile(data.profile);
      setMessage({ type: 'success', text: 'Course plan saved.' });
      toast.success('Course plan saved');
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error.';
      setMessage({ type: 'error', text: msg });
      toast.error('Error saving course plan', msg);
    } finally {
      setSaving(false);
    }
  };

  const persistPlanPatch = async (
    patch: Record<string, any>,
    successMsg: string
  ) => {
    try {
      setSaving(true);
      setMessage(null);
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        const msg = data?.error || 'Failed to save course plan.';
        setMessage({ type: 'error', text: msg });
        toast.error('Error saving course plan', msg);
        return;
      }
      setProfile(data.profile);
      setMessage({ type: 'success', text: successMsg });
      toast.success(successMsg);
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error.';
      setMessage({ type: 'error', text: msg });
      toast.error('Error saving course plan', msg);
    } finally {
      setSaving(false);
    }
  };

  const applyCoursePlanTemplate = async (days: CoursePlanDurationDays) => {
    if (!profile) return;
    setSelectedPlanDays(days);
    const generated = generateCoursePlanSchedule(
      days,
      profile.planned_start_date,
      courseName || courseId
    );
    setProfile({
      ...profile,
      course_duration: generated.course_duration,
      planned_start_date: generated.planned_start_date,
      planned_end_date: generated.planned_end_date,
      topic_schedule: generated.topic_schedule,
    });
    await persistPlanPatch(
      {
        course_duration: generated.course_duration,
        planned_start_date: generated.planned_start_date,
        planned_end_date: generated.planned_end_date,
        topic_schedule: generated.topic_schedule,
      },
      `${days}-day Course Plan generated and saved (Sundays excluded).`
    );
  };

  const updateTopicRow = (index: number, patch: Partial<TopicScheduleItem>) => {
    if (!profile) return;
    const list = [...(profile.topic_schedule || [])];
    list[index] = { ...list[index], ...patch };
    const inProgressTopic = list.find((t) => t.status === 'In Progress')?.topic;
    const completedTopics = list.filter((t) => t.status === 'Completed');
    const lastCompletedTopic =
      completedTopics.length > 0 ? completedTopics[completedTopics.length - 1]?.topic : '';
    setProfile({
      ...profile,
      topic_schedule: list,
      ...(patch.status !== undefined || patch.topic !== undefined
        ? { current_topic: inProgressTopic || lastCompletedTopic || '' }
        : {}),
    });
  };

  if (loading || !profile) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-xs text-slate-500">
          Loading student course plan...
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {message && (
        <div
          className={`p-2.5 rounded-lg border text-xs font-medium ${
            message.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {message.text}
        </div>
      )}

      {/* Course Plan vs Actual Dates + Topic Schedule */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between flex-wrap gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-emerald-600" />
              <span>Course Plan vs Actual</span>
            </CardTitle>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Select a 30 / 45 / 60 / 90-day plan (Sundays automatically excluded).
            </p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={selectedPlanDays}
                onChange={(e) => {
                  const nextDays = Number(e.target.value) as CoursePlanDurationDays;
                  setSelectedPlanDays(nextDays);
                  if (profile) {
                    const generated = buildGeneratedSchedulePreservingActuals(
                      nextDays,
                      profile.planned_start_date,
                      profile.topic_schedule || []
                    );
                    setProfile({
                      ...profile,
                      course_duration: generated.course_duration,
                      planned_start_date: generated.planned_start_date,
                      planned_end_date: generated.planned_end_date,
                      topic_schedule: generated.topic_schedule,
                    });
                  }
                }}
                aria-label="Course Plan Duration"
                className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
              >
                {COURSE_PLAN_DURATION_OPTIONS.map((opt) => (
                  <option key={opt.days} value={opt.days}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!profile) return;
                  const generated = buildGeneratedSchedulePreservingActuals(
                    selectedPlanDays,
                    profile.planned_start_date,
                    profile.topic_schedule || []
                  );
                  setProfile({
                    ...profile,
                    course_duration: generated.course_duration,
                    planned_start_date: generated.planned_start_date,
                    planned_end_date: generated.planned_end_date,
                    topic_schedule: generated.topic_schedule,
                  });
                  toast.info('Plan synced to template', 'Click Save to persist the updated Course Plan.');
                }}
                className="text-xs gap-1.5"
                title="Regenerate schedule from the official FICO/MM template while preserving actual dates"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync Plan
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saving}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
              >
                <Save className="h-3.5 w-3.5 mr-1.5" />
                {saving ? 'Saving...' : 'Save'}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="p-4 space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Input
              label="Planned Start Date"
              type="date"
              value={profile.planned_start_date || ''}
              disabled={!canEdit}
              onChange={(e) => {
                const nextStart = e.target.value;
                if (!nextStart) {
                  setProfile({ ...profile, planned_start_date: '' });
                  return;
                }
                const generated = buildGeneratedSchedulePreservingActuals(
                  selectedPlanDays,
                  nextStart,
                  profile.topic_schedule || []
                );
                setProfile({
                  ...profile,
                  course_duration: generated.course_duration,
                  planned_start_date: nextStart,
                  planned_end_date: generated.planned_end_date,
                  topic_schedule: generated.topic_schedule,
                });
              }}
            />
            <Input
              label="Planned End Date"
              type="date"
              min={profile.planned_start_date || undefined}
              value={profile.planned_end_date || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, planned_end_date: e.target.value })}
            />
            <Input
              label="Actual Start Date"
              type="date"
              min={profile.planned_start_date || undefined}
              value={profile.actual_start_date || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, actual_start_date: e.target.value })}
            />
            <Input
              label="Actual End Date"
              type="date"
              min={profile.actual_start_date || undefined}
              value={profile.actual_end_date || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, actual_end_date: e.target.value })}
            />
          </div>

          {(profile.topic_schedule || []).length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-2.5 py-2 w-36">Module</th>
                    <th className="px-2.5 py-2">Topic</th>
                    <th className="px-2 py-2 w-16">Days</th>
                    <th className="px-2 py-2">Planned Start</th>
                    <th className="px-2 py-2">Planned End</th>
                    <th className="px-2 py-2">Actual Start</th>
                    <th className="px-2 py-2">Actual End</th>
                    <th className="px-2 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(profile.topic_schedule || []).map((row, idx) => (
                    <tr key={row.id || idx}>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.module || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { module: e.target.value })}
                          placeholder="Module"
                          className="w-36 text-xs border border-slate-200 rounded px-2 py-1 bg-slate-50 font-medium text-slate-700"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.topic}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { topic: e.target.value })}
                          placeholder="Topic name"
                          className="w-full text-xs border border-slate-200 rounded px-2 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={
                            row.day_label ||
                            templateDayLabelByTopic.get(
                              `${row.module || ''}::${row.topic || ''}`.toLowerCase()
                            ) ||
                            `DAY ${idx + 1}`
                          }
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { day_label: e.target.value })}
                          className="w-24 text-xs border border-slate-200 rounded px-2 py-1 font-medium text-slate-700 text-center"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          value={row.planned_start_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { planned_start_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          min={row.planned_start_date || undefined}
                          value={row.planned_end_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { planned_end_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          min={row.planned_start_date || undefined}
                          value={row.actual_start_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { actual_start_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          min={row.actual_start_date || undefined}
                          value={row.actual_end_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { actual_end_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          value={row.status || 'Upcoming'}
                          disabled={!canEdit}
                          onChange={(e) =>
                            updateTopicRow(idx, { status: e.target.value as any })
                          }
                          className="text-xs border border-slate-200 rounded px-1.5 py-1 bg-white"
                        >
                          <option value="Upcoming">Upcoming</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Completed">Completed</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canEdit && (
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!profile) return;
                  const generated = buildGeneratedSchedulePreservingActuals(
                    selectedPlanDays,
                    profile.planned_start_date,
                    profile.topic_schedule || []
                  );
                  setProfile({
                    ...profile,
                    course_duration: generated.course_duration,
                    planned_start_date: generated.planned_start_date,
                    planned_end_date: generated.planned_end_date,
                    topic_schedule: generated.topic_schedule,
                  });
                  toast.info('Plan synced to template', 'Click Save to persist the updated Course Plan.');
                }}
                className="text-xs gap-1.5"
                title="Regenerate schedule from the official FICO/MM template while preserving actual dates"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync Plan
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={saving}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
              >
                <Save className="h-3.5 w-3.5 mr-1.5" />
                {saving ? 'Saving...' : 'Save'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Student-Submitted Personal, Education & Work Summary */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-sm flex items-center gap-2">
            <User className="h-4 w-4 text-slate-500" />
            <span>Student-Submitted Profile Details (Portal)</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Aadhar Name</span>
            <span className="font-medium text-slate-800">{profile.aadhar_full_name || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">WhatsApp</span>
            <span className="font-medium text-slate-800">{profile.whatsapp_number || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Native Place</span>
            <span className="font-medium text-slate-800">{profile.native_place || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Highest Qualification</span>
            <span className="font-medium text-slate-800">
              {profile.highest_qualification || '—'}
              {profile.year_of_passing ? ` (${profile.year_of_passing})` : ''}
            </span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Percentage / CGPA</span>
            <span className="font-medium text-slate-800">{profile.percentage_or_cgpa || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Work Experience</span>
            <span className="font-medium text-slate-800">{profile.total_work_experience || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Company</span>
            <span className="font-medium text-slate-800">{profile.current_or_last_company || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] uppercase text-slate-400 font-semibold block">Domain / Career Gap</span>
            <span className="font-medium text-slate-800">
              {profile.domain_experience || '—'}
              {profile.career_gap_duration ? ` / Gap: ${profile.career_gap_duration}` : ''}
            </span>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}

