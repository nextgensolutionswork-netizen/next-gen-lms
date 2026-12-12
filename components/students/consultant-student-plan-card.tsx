'use client';

import * as React from 'react';
import { Save, Plus, Trash2, CalendarDays, Clock, User } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  fetchAuthoritativeConsultants,
  type EligibleConsultantOption,
} from '@/lib/services/consultant-service';
import {
  COURSE_PLAN_DURATION_OPTIONS,
  generateCoursePlanSchedule,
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
  instituteId,
  canEdit,
}: ConsultantStudentPlanCardProps) {
  const [profile, setProfile] = React.useState<StudentDashboardProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [consultants, setConsultants] = React.useState<EligibleConsultantOption[]>([]);
  const [consultantsLoading, setConsultantsLoading] = React.useState(true);
  const [consultantsError, setConsultantsError] = React.useState<string | null>(null);
  const [selectedPlanDays, setSelectedPlanDays] = React.useState<CoursePlanDurationDays>(30);
  const [message, setMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(
    null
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

  React.useEffect(() => {
    let active = true;
    fetch(`/api/students/${encodeURIComponent(studentId)}/dashboard-profile`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && data.profile) {
          setProfile(data.profile);
          const match = String(data.profile.course_duration || '').match(/\b(30|45|60|90)\b/);
          if (match) {
            setSelectedPlanDays(Number(match[1]) as CoursePlanDurationDays);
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
    try {
      setSaving(true);
      setMessage(null);
      const res = await fetch(
        `/api/students/${encodeURIComponent(studentId)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            course_duration: profile.course_duration,
            consultant_id: profile.consultant_id,
            consultant_name: profile.consultant_name,
            support_time_slot: profile.support_time_slot,
            shift_plan: profile.shift_plan,
            current_topic: profile.current_topic,
            planned_start_date: profile.planned_start_date,
            planned_end_date: profile.planned_end_date,
            actual_start_date: profile.actual_start_date,
            actual_end_date: profile.actual_end_date,
            topic_schedule: profile.topic_schedule || [],
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setMessage({ type: 'error', text: data?.error || 'Failed to save course plan.' });
        return;
      }
      setProfile(data.profile);
      setMessage({ type: 'success', text: 'Student dashboard plan saved.' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err?.message || 'Unexpected error.' });
    } finally {
      setSaving(false);
    }
  };

  const applyCoursePlanTemplate = (days: CoursePlanDurationDays) => {
    if (!profile) return;
    setSelectedPlanDays(days);
    const generated = generateCoursePlanSchedule(days, profile.planned_start_date);
    setProfile({
      ...profile,
      course_duration: generated.course_duration,
      planned_start_date: generated.planned_start_date,
      planned_end_date: generated.planned_end_date,
      topic_schedule: generated.topic_schedule,
    });
    setMessage({
      type: 'success',
      text: `Generated ${days}-day Course Plan (Sundays excluded). Click "Save Student Plan" to save.`,
    });
  };

  const addTopicRow = () => {
    if (!profile) return;
    const next: TopicScheduleItem = {
      id: crypto.randomUUID(),
      topic: '',
      days: 2,
      planned_start_date: '',
      planned_end_date: '',
      actual_start_date: '',
      actual_end_date: '',
      status: 'Upcoming',
    };
    setProfile({
      ...profile,
      topic_schedule: [...(profile.topic_schedule || []), next],
    });
  };

  const updateTopicRow = (index: number, patch: Partial<TopicScheduleItem>) => {
    if (!profile) return;
    const list = [...(profile.topic_schedule || [])];
    list[index] = { ...list[index], ...patch };
    setProfile({ ...profile, topic_schedule: list });
  };

  const removeTopicRow = (index: number) => {
    if (!profile) return;
    const list = [...(profile.topic_schedule || [])];
    list.splice(index, 1);
    setProfile({ ...profile, topic_schedule: list });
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

      {/* Consultant Overview Settings */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#0A6ED1]" />
            <span>Consultant Overview & Shift Allocation</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Course Duration
            </label>
            <select
              value={profile.course_duration || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, course_duration: e.target.value })}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800 disabled:bg-slate-100"
            >
              <option value="">Select Duration...</option>
              <option value="30 Days">30 Days</option>
              <option value="45 Days">45 Days</option>
              <option value="60 Days">60 Days</option>
              <option value="90 Days">90 Days</option>
              {profile.course_duration &&
                !['30 Days', '45 Days', '60 Days', '90 Days'].includes(profile.course_duration) && (
                  <option value={profile.course_duration}>{profile.course_duration}</option>
                )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Assigned Consultant
            </label>
            <select
              value={profile.consultant_id || ''}
              disabled={!canEdit || consultantsLoading || Boolean(consultantsError)}
              onChange={(e) => {
                const selected = consultants.find((c) => c.id === e.target.value);
                setProfile({
                  ...profile,
                  consultant_id: e.target.value || null,
                  consultant_name: selected?.full_name || null,
                });
              }}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800 disabled:bg-slate-100"
            >
              <option value="">
                {consultantsLoading
                  ? 'Loading consultants...'
                  : consultantsError
                  ? 'Unable to load consultants'
                  : consultants.length === 0
                  ? 'No active consultants available.'
                  : 'Select Consultant...'}
              </option>
              {profile.consultant_id &&
                !consultants.some((c) => c.id === profile.consultant_id) && (
                  <option value={profile.consultant_id} disabled>
                    {profile.consultant_name || profile.consultant_id} (Unavailable)
                  </option>
                )}
              {consultants.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_label}
                </option>
              ))}
            </select>
            {consultantsError && (
              <p className="mt-1 text-[11px] text-rose-600">{consultantsError}</p>
            )}
            {!consultantsLoading && !consultantsError && consultants.length === 0 && (
              <p className="mt-1 text-[11px] text-amber-700">No active consultants available.</p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Support Time Slot
            </label>
            <select
              value={profile.support_time_slot || ''}
              disabled={!canEdit}
              onChange={(e) =>
                setProfile({
                  ...profile,
                  support_time_slot: (e.target.value || null) as SupportTimeSlot | null,
                })
              }
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800 disabled:bg-slate-100"
            >
              <option value="">Select Slot...</option>
              <option value="6:00 AM">6:00 AM</option>
              <option value="9:00 AM">9:00 AM</option>
              <option value="2:00 PM">2:00 PM</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Shift / Course Plan
            </label>
            <select
              value={profile.shift_plan || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, shift_plan: e.target.value || null })}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800 disabled:bg-slate-100"
            >
              <option value="">Select Shift / Plan...</option>
              {SHIFT_PLAN_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <Input
              label="Current Topic"
              placeholder="e.g. Accounts Payable"
              value={profile.current_topic || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, current_topic: e.target.value })}
            />
          </div>
        </CardContent>
      </Card>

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
                onChange={(e) => setSelectedPlanDays(Number(e.target.value) as CoursePlanDurationDays)}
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
                variant="sap"
                size="sm"
                onClick={() => applyCoursePlanTemplate(selectedPlanDays)}
                className="text-xs"
              >
                Generate Plan
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={addTopicRow} className="text-xs">
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Topic Row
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
              onChange={(e) => setProfile({ ...profile, planned_start_date: e.target.value })}
            />
            <Input
              label="Planned End Date"
              type="date"
              value={profile.planned_end_date || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, planned_end_date: e.target.value })}
            />
            <Input
              label="Actual Start Date"
              type="date"
              value={profile.actual_start_date || ''}
              disabled={!canEdit}
              onChange={(e) => setProfile({ ...profile, actual_start_date: e.target.value })}
            />
            <Input
              label="Actual End Date"
              type="date"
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
                    {canEdit && <th className="px-2 py-2 w-10"></th>}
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
                          type="number"
                          min={1}
                          value={row.days}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { days: Number(e.target.value) || 1 })}
                          className="w-16 text-xs border border-slate-200 rounded px-2 py-1"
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
                          value={row.planned_end_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { planned_end_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          value={row.actual_start_date || ''}
                          disabled={!canEdit}
                          onChange={(e) => updateTopicRow(idx, { actual_start_date: e.target.value })}
                          className="text-xs border border-slate-200 rounded px-1.5 py-1"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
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
                      {canEdit && (
                        <td className="px-2 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => removeTopicRow(idx)}
                            className="text-rose-500 hover:text-rose-700 p-1"
                            title="Remove topic"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {canEdit && (
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button
                type="submit"
                size="sm"
                disabled={saving}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
              >
                <Save className="h-3.5 w-3.5 mr-1.5" />
                {saving ? 'Saving...' : 'Save Course Plan'}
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

