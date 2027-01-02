'use client';

import * as React from 'react';
import dynamic from 'next/dynamic';
import {
  LayoutDashboard,
  User,
  Briefcase,
  CalendarDays,
  Award,
  CheckCircle2,
  Save,
  Clock,
  AlertCircle,
  MessageSquare,
  Ticket,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { validatePhoneNumber, parseStoredPhone } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { formatDate, formatDateDdMmYyyy } from '@/lib/utils/formatters';
import { reconcileTopicScheduleWithTemplate } from '@/lib/data/course-plan-templates';
import { formatModuleTitle } from '@/lib/utils/module-labels';
import { INDIAN_STATE_CODES } from '@/lib/services/finance-formatters';
import {
  fetchAuthoritativeConsultants,
  type EligibleConsultantOption,
} from '@/lib/services/consultant-service';
const ConsultantStudentPlanCard = dynamic(
  () => import('@/components/students/consultant-student-plan-card').then((m) => m.ConsultantStudentPlanCard),
  { ssr: false }
);
const StudentMockInterviewsCard = dynamic(
  () => import('@/components/students/student-mock-interviews-card').then((m) => m.StudentMockInterviewsCard),
  { ssr: false }
);
const MockInterviewSlotsCard = dynamic(
  () => import('@/components/academics/mock-interview-slots-card').then((m) => m.MockInterviewSlotsCard),
  { ssr: false }
);
const StudentFollowUpNotesCard = dynamic(
  () => import('@/components/students/student-follow-up-notes-card').then((m) => m.StudentFollowUpNotesCard),
  { ssr: false }
);
const StudentConversationCard = dynamic(
  () => import('@/components/students/student-conversation-card').then((m) => m.StudentConversationCard),
  { ssr: false }
);
const StudentRaiseTicketCard = dynamic(
  () => import('@/components/students/student-raise-ticket-card').then((m) => m.StudentRaiseTicketCard),
  { ssr: false }
);
import { useToast } from '@/components/ui/toast';
import {
  COURSE_PLAN_DURATION_OPTIONS,
  generateCoursePlanSchedule,
  resolveCoursePlanTemplate,
  type CoursePlanDurationDays,
} from '@/lib/data/course-plan-templates';
import type {
  CourseModule,
  ModuleMockInterview,
  Student,
  StudentDashboardProfile,
  StudentDoubt,
  SupportTimeSlot,
} from '@/types';

interface StudentDashboardHubProps {
  student: Student;
  courseName: string;
  modules: CourseModule[];
  mockInterviews: ModuleMockInterview[];
  mode?: 'student' | 'staff';
  canEditStudentFields?: boolean;
  canEditConsultantFields?: boolean;
  canEvaluateMocks?: boolean;
  onConsultantStatusChange?: (status: string | null) => void;
  onStudentContactUpdated?: (updates: {
    full_name?: string;
    phone?: string;
    alternate_phone?: string;
    email?: string;
    city?: string;
    state?: string;
  }) => void;
}

type DashboardSubTab =
  | 'overview'
  | 'personal'
  | 'education'
  | 'course_plan'
  | 'mock_interview'
  | 'follow_up_notes'
  | 'conversation'
  | 'raise_ticket';

function getRatingInfo(pct: number | null | undefined): {
  score: number;
  label: string;
  variant: 'success' | 'info' | 'warning' | 'danger' | 'secondary';
} {
  if (pct === null || pct === undefined) {
    return { score: 0, label: 'Pending', variant: 'secondary' };
  }
  if (pct >= 80) return { score: 5, label: 'Excellent – Strong Knowledge', variant: 'success' };
  if (pct >= 70) return { score: 4, label: 'Good – Minor Improvement Required', variant: 'info' };
  if (pct >= 50) return { score: 3, label: 'Average – Needs More Practice', variant: 'warning' };
  if (pct >= 40) return { score: 2, label: 'Below Average – Weak Knowledge', variant: 'danger' };
  return { score: 1, label: 'Poor – Requires Retraining', variant: 'danger' };
}

export function StudentDashboardHub({
  student,
  courseName,
  modules,
  mockInterviews,
  mode = 'student',
  canEditStudentFields = true,
  canEditConsultantFields = false,
  canEvaluateMocks = false,
  onConsultantStatusChange,
  onStudentContactUpdated,
}: StudentDashboardHubProps) {
  const [consultants, setConsultants] = React.useState<EligibleConsultantOption[]>([]);
  const [consultantsLoading, setConsultantsLoading] = React.useState(canEditConsultantFields);
  const [consultantsError, setConsultantsError] = React.useState<string | null>(null);
  const toast = useToast();
  const [activeTab, setActiveTab] = React.useState<DashboardSubTab>('overview');
  const [profile, setProfile] = React.useState<StudentDashboardProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveMessage, setSaveMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [studentTickets, setStudentTickets] = React.useState<StudentDoubt[]>([]);

  React.useEffect(() => {
    if (!canEditConsultantFields) return;
    let active = true;
    fetchAuthoritativeConsultants({
      studentId: student.id,
      courseId: student.course_id,
      instituteId: student.institute_id,
    })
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
  }, [canEditConsultantFields, student.id, student.course_id, student.institute_id]);

  const courseNameRef = React.useRef(courseName);
  const courseIdRef = React.useRef(student.course_id);
  const onConsultantStatusChangeRef = React.useRef(onConsultantStatusChange);
  React.useEffect(() => {
    courseNameRef.current = courseName;
    courseIdRef.current = student.course_id;
    onConsultantStatusChangeRef.current = onConsultantStatusChange;
  }, [courseName, student.course_id, onConsultantStatusChange]);

  React.useEffect(() => {
    let active = true;
    const loadTimer = window.setTimeout(() => {
      if (active) {
        setLoading(true);
        setLoadError(null);
      }
    }, 0);
    fetch(`/api/students/${encodeURIComponent(student.id)}/dashboard-profile`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (data?.success && data.profile) {
          setProfile({
            ...data.profile,
            topic_schedule: reconcileTopicScheduleWithTemplate(
              data.profile.topic_schedule || [],
              data.profile.course_duration,
              data.profile.planned_start_date,
              courseNameRef.current || courseIdRef.current
            ),
          });
          onConsultantStatusChangeRef.current?.(data.profile.consultant_student_status || null);
        } else {
          setLoadError(data?.error || 'Unable to load Student Dashboard profile.');
        }
      })
      .catch((err: any) => {
        if (active) setLoadError(err?.message || 'Unable to load Student Dashboard profile.');
      })
      .finally(() => {
        window.clearTimeout(loadTimer);
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(loadTimer);
    };
  }, [student.id]);

  React.useEffect(() => {
    let active = true;
    fetch(`/api/students/${encodeURIComponent(student.id)}/tickets`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && Array.isArray(data.tickets)) {
          setStudentTickets(data.tickets);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [student.id]);

  const handleSaveStudentSections = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    // Client-side pre-submit validation (prevents unnecessary API hits)
    const parsedMob = parseStoredPhone(profile.mobile_number || '');
    const mobCheck = validatePhoneNumber(
      parsedMob.dialCode || '+91',
      parsedMob.nationalNumber || profile.mobile_number || '',
      'Mobile Number',
      true
    );
    if (!mobCheck.isValid) {
      setSaveMessage({ type: 'error', text: mobCheck.error || 'Please enter a valid mobile number.' });
      return;
    }

    let normalizedAlt = '';
    if ((profile.alternate_mobile_number || '').trim()) {
      const parsedAlt = parseStoredPhone(profile.alternate_mobile_number || '');
      const altCheck = validatePhoneNumber(
        parsedAlt.dialCode || '+91',
        parsedAlt.nationalNumber || profile.alternate_mobile_number || '',
        'Alternate Mobile Number',
        false
      );
      if (!altCheck.isValid) {
        setSaveMessage({ type: 'error', text: altCheck.error || 'Please enter a valid alternate mobile number.' });
        return;
      }
      normalizedAlt = altCheck.normalized || '';
    }

    let normalizedWa = mobCheck.normalized || profile.mobile_number || '';
    if (!profile.whatsapp_same_as_mobile) {
      const parsedWa = parseStoredPhone(profile.whatsapp_number || '');
      const waCheck = validatePhoneNumber(
        parsedWa.dialCode || '+91',
        parsedWa.nationalNumber || profile.whatsapp_number || '',
        'WhatsApp Number',
        true
      );
      if (!waCheck.isValid) {
        setSaveMessage({ type: 'error', text: waCheck.error || 'Please enter a valid WhatsApp number.' });
        return;
      }
      normalizedWa = waCheck.normalized || profile.whatsapp_number || '';
    }

    const emailCheck = validateEmailAddress(profile.email || '', 'Email ID', true);
    if (!emailCheck.isValid) {
      setSaveMessage({ type: 'error', text: emailCheck.error || 'Please enter a valid email address.' });
      return;
    }

    try {
      setSaving(true);
      setSaveMessage(null);
      const res = await fetch(
        `/api/students/${encodeURIComponent(student.id)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            aadhar_full_name: profile.aadhar_full_name,
            dob: profile.dob,
            gender: profile.gender,
            mobile_number: mobCheck.normalized || profile.mobile_number,
            alternate_mobile_number: normalizedAlt,
            whatsapp_same_as_mobile: profile.whatsapp_same_as_mobile,
            whatsapp_number: normalizedWa,
            email: emailCheck.normalized || profile.email,
            current_city: profile.current_city,
            state: profile.state,
            native_place: profile.native_place,
            current_address: profile.current_address,
            highest_qualification: profile.highest_qualification,
            year_of_passing: profile.year_of_passing,
            percentage_or_cgpa: profile.percentage_or_cgpa,
            current_employment_status: profile.current_employment_status,
            total_work_experience: profile.total_work_experience,
            current_or_last_company: profile.current_or_last_company,
            domain_experience: profile.domain_experience,
            career_gap_duration: profile.career_gap_duration,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setSaveMessage({ type: 'error', text: data?.error || 'Failed to save changes.' });
        return;
      }
      setProfile(data.profile);
      onStudentContactUpdated?.({
        full_name: data.profile.aadhar_full_name || undefined,
        phone: data.profile.mobile_number || undefined,
        alternate_phone: data.profile.alternate_mobile_number || undefined,
        email: data.profile.email || undefined,
        city: data.profile.current_city || undefined,
        state: data.profile.state || undefined,
      });
      setSaveMessage({ type: 'success', text: 'Profile details saved successfully.' });
    } catch (err: any) {
      setSaveMessage({ type: 'error', text: err?.message || 'Unexpected error saving profile.' });
    } finally {
      setSaving(false);
    }
  };

  const templateDayLabelByTopic = React.useMemo(() => {
    const map = new Map<string, string>();
    const tpl = resolveCoursePlanTemplate(courseName || student.course_id);
    const durationMatch = String(profile?.course_duration || '').match(/\b(30|45|60|90)\b/);
    const planDays = (durationMatch ? Number(durationMatch[1]) : 30) as CoursePlanDurationDays;
    const mult = COURSE_PLAN_DURATION_OPTIONS.find((o) => o.days === planDays)?.multiplier || 1;
    for (const item of tpl) {
      if (typeof item.dayStart === 'number' && typeof item.dayEnd === 'number') {
        const s = Math.round((item.dayStart - 1) * mult) + 1;
        const e = Math.max(s, Math.round(item.dayEnd * mult));
        const label = s === e ? `DAY ${s}` : `DAY ${s} & ${e}`;
        map.set(`${item.module}::${item.topic}`.toLowerCase(), label);
      }
    }
    return map;
  }, [courseName, student.course_id, profile?.course_duration]);

  const handleSaveOverviewConsultantFields = async () => {
    if (!profile) return;
    try {
      setSaving(true);
      setSaveMessage(null);
      const inProgressTopic = (profile.topic_schedule || []).find((t) => t.status === 'In Progress')?.topic || '';
      const patchPayload: Record<string, any> = {
        course_duration: profile.course_duration,
        consultant_id: profile.consultant_id,
        consultant_name: profile.consultant_name,
        support_time_slot: profile.support_time_slot,
        shift_plan: profile.shift_plan,
        current_topic: inProgressTopic || profile.current_topic,
        consultant_student_status: profile.consultant_student_status || 'Active',
      };
      const durationMatch = String(profile.course_duration || '').match(/\b(30|45|60|90)\b/);
      if (durationMatch) {
        const days = Number(durationMatch[1]) as CoursePlanDurationDays;
        const currentTotalDays = (profile.topic_schedule || []).reduce(
          (sum, t) => sum + (Number(t.days) || 0),
          0
        );
        if (!profile.topic_schedule || profile.topic_schedule.length === 0 || currentTotalDays !== days) {
          const generated = generateCoursePlanSchedule(
            days,
            profile.planned_start_date,
            courseName || student.course_id
          );
          patchPayload.course_duration = generated.course_duration;
          patchPayload.planned_start_date = generated.planned_start_date;
          patchPayload.planned_end_date = generated.planned_end_date;
          patchPayload.topic_schedule = generated.topic_schedule;
        }
      }
      const res = await fetch(
        `/api/students/${encodeURIComponent(student.id)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchPayload),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setSaveMessage({ type: 'error', text: data?.error || 'Failed to save overview.' });
        return;
      }
      setProfile(data.profile);
      onConsultantStatusChange?.(data.profile.consultant_student_status || null);
      setSaveMessage({ type: 'success', text: 'Overview details saved.' });
      toast.success('Overview details saved');
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error.';
      setSaveMessage({ type: 'error', text: msg });
      toast.error('Error saving overview', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStudentCourseActuals = async () => {
    if (!profile) return;
    if (profile.actual_start_date && profile.actual_end_date && profile.actual_end_date < profile.actual_start_date) {
      const msg = 'Actual End Date cannot be earlier than Actual Start Date.';
      setSaveMessage({ type: 'error', text: msg });
      toast.error('Invalid date range', msg);
      return;
    }
    for (const row of profile.topic_schedule || []) {
      if (row.actual_start_date && row.actual_end_date && row.actual_end_date < row.actual_start_date) {
        const msg = `Actual End Date for "${row.topic || 'topic'}" cannot be earlier than its Actual Start Date.`;
        setSaveMessage({ type: 'error', text: msg });
        toast.error('Invalid date range', msg);
        return;
      }
    }
    try {
      setSaving(true);
      setSaveMessage(null);
      const res = await fetch(
        `/api/students/${encodeURIComponent(student.id)}/dashboard-profile`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            actual_start_date: profile.actual_start_date || null,
            actual_end_date: profile.actual_end_date || null,
            topic_schedule: profile.topic_schedule || [],
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        const msg = data?.error || 'Failed to save course progress.';
        setSaveMessage({ type: 'error', text: msg });
        toast.error('Error saving course progress', msg);
        return;
      }
      setProfile(data.profile);
      setSaveMessage({ type: 'success', text: 'Course progress saved.' });
      toast.success('Course progress saved');
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error.';
      setSaveMessage({ type: 'error', text: msg });
      toast.error('Error saving course progress', msg);
    } finally {
      setSaving(false);
    }
  };

  // Progress metrics for Overview ring
  const sortedModules = React.useMemo(
    () => modules.slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
    [modules]
  );

  const progressStats = React.useMemo(() => {
    const totalMilestones = Math.max(sortedModules.length, 10);
    let passed = 0;
    let needsImprovement = 0;
    for (const m of sortedModules) {
      const latest = mockInterviews
        .filter((i) => i.module_id === m.id)
        .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1))[0];
      if (latest?.status === 'Cleared') passed++;
      else if (latest?.status === 'Not Cleared') needsImprovement++;
    }
    const upcoming = Math.max(0, totalMilestones - passed - needsImprovement);
    const pct = totalMilestones > 0 ? Math.round((passed / totalMilestones) * 100) : 0;
    return { totalMilestones, passed, needsImprovement, upcoming, pct };
  }, [sortedModules, mockInterviews]);

  const isPersonalCourseName = /personal\s*training/i.test(courseName || '');
  const isNormalTraining =
    !isPersonalCourseName &&
    (student.training_category === 'Normal Training' ||
      (/normal\s*training/i.test(courseName || '') && student.training_category !== 'Personal Training'));

  const subTabs: Array<{ id: DashboardSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
    { id: 'personal', label: 'Personal Information', icon: <User className="h-3.5 w-3.5" /> },
    { id: 'education', label: 'Education & Work Experience', icon: <Briefcase className="h-3.5 w-3.5" /> },
    { id: 'course_plan', label: 'Course Plan vs Actual', icon: <CalendarDays className="h-3.5 w-3.5" /> },
    { id: 'mock_interview', label: 'Mock Interview', icon: <Award className="h-3.5 w-3.5" /> },
    { id: 'follow_up_notes', label: 'Follow-up Notes', icon: <MessageSquare className="h-3.5 w-3.5" /> },
    { id: 'conversation', label: 'Conversation', icon: <MessageSquare className="h-3.5 w-3.5" /> },
    { id: 'raise_ticket', label: 'Raise a Ticket', icon: <Ticket className="h-3.5 w-3.5" /> },
  ];

  if (loading) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-xs text-slate-500 animate-pulse">
          Loading your Student Dashboard...
        </CardContent>
      </Card>
    );
  }

  if (!profile) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-xs text-rose-600">
          {loadError || 'Unable to load Student Dashboard profile.'}
        </CardContent>
      </Card>
    );
  }

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (progressStats.pct / 100) * ringCircumference;

  return (
    <div className="space-y-4">
      {/* 5-Tab Sub Navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex flex-wrap gap-1 shadow-2xs">
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setActiveTab(t.id);
              setSaveMessage(null);
            }}
            className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === t.id
                ? 'bg-[#0A6ED1] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base font-bold text-slate-900">
                    My Learning Dashboard
                  </CardTitle>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Joining Date
                </span>
                <span className="font-semibold text-slate-900 mt-0.5 block">
                  {student.joining_date ? formatDate(student.joining_date) : '—'}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Date of Birth
                </span>
                <span className="font-semibold text-slate-900 mt-0.5 block">
                  {formatDateDdMmYyyy(profile.dob || student.dob)}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Name
                </span>
                <span className="font-semibold text-slate-900 mt-0.5 block">
                  {profile.aadhar_full_name || student.full_name}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Course
                </span>
                <span className="font-semibold text-slate-900 mt-0.5 block">{courseName}</span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Duration
                </span>
                {canEditConsultantFields ? (
                  <select
                    value={profile.course_duration || ''}
                    onChange={(e) => setProfile({ ...profile, course_duration: e.target.value })}
                    className="mt-1 h-8 w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 text-slate-800"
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
                ) : (
                  <span className="font-semibold text-slate-900 mt-0.5 block">
                    {profile.course_duration || 'Assigned by Consultant'}
                  </span>
                )}
              </div>
              {!isNormalTraining && (
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Assigned Consultant
                </span>
                {canEditConsultantFields ? (
                  <>
                    <select
                      value={profile.consultant_id || ''}
                      disabled={consultantsLoading || Boolean(consultantsError)}
                      onChange={(e) => {
                        const sel = consultants.find((c) => c.id === e.target.value);
                        setProfile({
                          ...profile,
                          consultant_id: e.target.value || null,
                          consultant_name: sel?.full_name || null,
                        });
                      }}
                      className="mt-1 w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-slate-800 disabled:bg-slate-100"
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
                          {c.full_name}
                        </option>
                      ))}
                    </select>
                    {consultantsError && (
                      <p className="mt-1 text-[11px] text-rose-600">{consultantsError}</p>
                    )}
                    {!consultantsLoading && !consultantsError && consultants.length === 0 && (
                      <p className="mt-1 text-[11px] text-amber-700">
                        No active consultants available.
                      </p>
                    )}
                  </>
                ) : (
                  <span className="font-semibold text-slate-900 mt-0.5 block">
                    {profile.consultant_name || 'Pending Assignment'}
                  </span>
                )}
              </div>
              )}
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Support Time Slot
                </span>
                {canEditConsultantFields ? (
                  <select
                    value={
                      profile.support_time_slot === '6 AM – 2 PM'
                        ? '6:00 AM'
                        : profile.support_time_slot === '9 AM – 6 PM'
                        ? '9:00 AM'
                        : profile.support_time_slot === '2 PM – 10 PM'
                        ? '2:00 PM'
                        : profile.support_time_slot || ''
                    }
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        support_time_slot: (e.target.value || null) as SupportTimeSlot | null,
                      })
                    }
                    className="mt-1 w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-slate-800"
                  >
                    <option value="">Select Slot...</option>
                    <option value="6:00 AM">6 AM to 2 PM</option>
                    <option value="9:00 AM">9 AM to 6 PM</option>
                    <option value="2:00 PM">2 PM to 10 PM</option>
                  </select>
                ) : (
                  <span className="font-semibold text-slate-900 mt-0.5 block">
                    {profile.support_time_slot ? (
                      <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                        <Clock className="h-3 w-3" />
                        {profile.support_time_slot === '6:00 AM'
                          ? '6 AM to 2 PM'
                          : profile.support_time_slot === '9:00 AM'
                          ? '9 AM to 6 PM'
                          : profile.support_time_slot === '2:00 PM'
                          ? '2 PM to 10 PM'
                          : profile.support_time_slot}
                      </span>
                    ) : (
                      'Not Assigned'
                    )}
                  </span>
                )}
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Current Topic
                </span>
                {(() => {
                  const schedule = profile.topic_schedule || [];
                  const inProgressTopic =
                    schedule.find((t) => t.status === 'In Progress')?.topic || '';
                  const completedTopics = schedule.filter((t) => t.status === 'Completed');
                  const lastCompletedTopic =
                    completedTopics.length > 0
                      ? completedTopics[completedTopics.length - 1]?.topic || ''
                      : '';
                  const displayTopic =
                    inProgressTopic || lastCompletedTopic || profile.current_topic || '';
                  return canEditConsultantFields ? (
                    <Input
                      value={displayTopic}
                      placeholder="Set a topic to In Progress or Completed in Course Plan"
                      readOnly
                      className="mt-1 h-8 text-xs bg-slate-100 text-slate-700 cursor-not-allowed"
                    />
                  ) : (
                    <span className="font-semibold text-slate-900 mt-0.5 block">
                      {displayTopic || formatModuleTitle(sortedModules[0]?.title) || '—'}
                    </span>
                  );
                })()}
              </div>
              <div>
                <span className="text-[11px] text-slate-400 uppercase font-semibold block">
                  Student Status
                </span>
                {canEditConsultantFields ? (
                  <select
                    value={profile.consultant_student_status || 'Active'}
                    onChange={(e) =>
                      setProfile({
                        ...profile,
                        consultant_student_status: e.target.value as any,
                      })
                    }
                    className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800"
                  >
                    {[
                      'Active',
                      'Inactive',
                      'Removed',
                      'Reassigned',
                      'Completed',
                      'Moved to Placements',
                      'Placed',
                    ].map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  (() => {
                    const effectiveStatus = profile.consultant_student_status || student.status || 'Active';
                    const badgeVariant =
                      effectiveStatus === 'Active' || effectiveStatus === 'Placed' || effectiveStatus === 'Completed'
                        ? 'success'
                        : effectiveStatus === 'Inactive' || effectiveStatus === 'Removed'
                        ? 'danger'
                        : 'secondary';
                    return (
                      <div className="mt-1">
                        <Badge variant={badgeVariant}>{effectiveStatus}</Badge>
                      </div>
                    );
                  })()
                )}
              </div>
              {canEditConsultantFields && (
                <div className="col-span-2 sm:col-span-3 flex items-center justify-between pt-2 border-t border-slate-100">
                  {saveMessage ? (
                    <span
                      className={`text-xs font-medium ${
                        saveMessage.type === 'success' ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {saveMessage.text}
                    </span>
                  ) : (
                    <span />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving}
                    onClick={handleSaveOverviewConsultantFields}
                    className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
                  >
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                    {saving ? 'Saving...' : 'Save Overview'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2 border-b border-slate-100">
                <CardTitle className="text-sm font-bold text-slate-800">Training Progress</CardTitle>
              </CardHeader>
              <CardContent className="p-4 flex items-center gap-4">
                <div className="relative h-28 w-28 shrink-0 flex items-center justify-center">
                  <svg className="h-28 w-28 -rotate-90" viewBox="0 0 100 100">
                    <circle
                      cx="50"
                      cy="50"
                      r={ringRadius}
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="10"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r={ringRadius}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <div className="absolute text-center">
                    <span className="text-lg font-extrabold text-slate-900 block leading-none">
                      {progressStats.pct}%
                    </span>
                    <span className="text-[10px] text-slate-500">Completed</span>
                  </div>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-700">
                    {progressStats.passed} of {progressStats.totalMilestones} milestones cleared
                  </div>
                  <div className="text-emerald-700 font-medium">
                    {progressStats.passed} topics passed
                  </div>
                  <div className="text-rose-700 font-medium">
                    {progressStats.needsImprovement} require improvement
                  </div>
                  <div className="text-slate-500">{progressStats.upcoming} upcoming milestones</div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2 border-b border-slate-100">
                <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
                  <Ticket className="h-4 w-4 text-[#0A6ED1]" />
                  <span>Support Ticket Summary</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {(() => {
                  const now = new Date();
                  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
                  const dayOfWeek = now.getDay();
                  const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
                  const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday).getTime();
                  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

                  const summarize = (cutoffMs: number) => {
                    let raised = 0;
                    let resolved = 0;
                    let pending = 0;
                    for (const t of studentTickets) {
                      const createdMs = Date.parse(t.created_at || '');
                      const isResolved = t.status === 'Resolved' || t.status === 'Closed';
                      const resolvedMs = Date.parse(t.resolved_at || t.updated_at || t.created_at || '');
                      if (!Number.isNaN(createdMs) && createdMs >= cutoffMs) {
                        raised += 1;
                        if (!isResolved) pending += 1;
                      }
                      if (isResolved && !Number.isNaN(resolvedMs) && resolvedMs >= cutoffMs) {
                        resolved += 1;
                      }
                    }
                    return { raised, resolved, pending };
                  };

                  const todayStats = summarize(startOfToday);
                  const weekStats = summarize(startOfWeek);
                  const monthStats = summarize(startOfMonth);

                  const rows = [
                    {
                      label: 'Tickets Raised',
                      today: todayStats.raised,
                      week: weekStats.raised,
                      month: monthStats.raised,
                      cls: 'text-slate-900',
                    },
                    {
                      label: 'Tickets Closed',
                      today: todayStats.resolved,
                      week: weekStats.resolved,
                      month: monthStats.resolved,
                      cls: 'text-emerald-700',
                    },
                    {
                      label: 'Tickets Pending',
                      today: todayStats.pending,
                      week: weekStats.pending,
                      month: monthStats.pending,
                      cls: 'text-amber-700',
                    },
                  ];

                  return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-100">
                          <tr>
                            <th className="px-3 py-2.5">Particulars</th>
                            <th className="px-2.5 py-2.5 text-right">Today</th>
                            <th className="px-2.5 py-2.5 text-right">This Week</th>
                            <th className="px-3 py-2.5 text-right">This Month</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {rows.map((r) => (
                            <tr key={r.label} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2.5 font-semibold text-slate-800">{r.label}</td>
                              <td className={`px-2.5 py-2.5 text-right font-bold ${r.cls}`}>{r.today}</td>
                              <td className={`px-2.5 py-2.5 text-right font-bold ${r.cls}`}>{r.week}</td>
                              <td className={`px-3 py-2.5 text-right font-bold ${r.cls}`}>{r.month}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: PERSONAL INFORMATION (Student-editable) */}
      {activeTab === 'personal' && (
        <Card>
          <CardHeader className="pb-3 border-b border-slate-100">
            <CardTitle className="text-base font-bold text-slate-900">
              Personal Information
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <form onSubmit={handleSaveStudentSections} className="space-y-4 text-xs">
              {saveMessage && (
                <div
                  className={`p-2.5 rounded-lg border text-xs font-medium ${
                    saveMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {saveMessage.text}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Input
                  label="Full Name (As per Aadhar) *"
                  value={profile.aadhar_full_name || ''}
                  onChange={(e) => setProfile({ ...profile, aadhar_full_name: e.target.value })}
                  required
                />
                <Input
                  label="Date of Birth"
                  type="date"
                  value={profile.dob || ''}
                  onChange={(e) => setProfile({ ...profile, dob: e.target.value })}
                />
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Gender
                  </label>
                  <select
                    value={profile.gender || ''}
                    onChange={(e) => setProfile({ ...profile, gender: e.target.value as any })}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  >
                    <option value="">Select Gender</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>

                <PhoneInput
                  label="Mobile Number *"
                  value={profile.mobile_number || ''}
                  onChange={(val) => setProfile({ ...profile, mobile_number: val })}
                  required
                />
                <PhoneInput
                  label="Alternate Mobile Number"
                  value={profile.alternate_mobile_number || ''}
                  onChange={(val) =>
                    setProfile({ ...profile, alternate_mobile_number: val })
                  }
                />
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
                      WhatsApp Number *
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={profile.whatsapp_same_as_mobile}
                        onChange={(e) =>
                          setProfile({
                            ...profile,
                            whatsapp_same_as_mobile: e.target.checked,
                            whatsapp_number: e.target.checked
                              ? profile.mobile_number
                              : profile.whatsapp_number,
                          })
                        }
                      />
                      <span>Same as Mobile</span>
                    </label>
                  </div>
                  <PhoneInput
                    value={
                      profile.whatsapp_same_as_mobile
                        ? profile.mobile_number || ''
                        : profile.whatsapp_number || ''
                    }
                    disabled={profile.whatsapp_same_as_mobile}
                    onChange={(val) => setProfile({ ...profile, whatsapp_number: val })}
                    required
                  />
                </div>

                <Input
                  label="Email ID *"
                  type="email"
                  value={profile.email || ''}
                  onChange={(e) => setProfile({ ...profile, email: e.target.value })}
                  required
                />
                <Input
                  label="Current City *"
                  value={profile.current_city || ''}
                  onChange={(e) => setProfile({ ...profile, current_city: e.target.value })}
                  required
                />
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    State *
                  </label>
                  <select
                    value={profile.state || ''}
                    onChange={(e) => setProfile({ ...profile, state: e.target.value })}
                    required
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  >
                    <option value="">Select State</option>
                    {Object.values(INDIAN_STATE_CODES).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label="Native Place"
                  value={profile.native_place || ''}
                  onChange={(e) => setProfile({ ...profile, native_place: e.target.value })}
                />
                <div className="md:col-span-2">
                  <Input
                    label="Current Address"
                    value={profile.current_address || ''}
                    onChange={(e) => setProfile({ ...profile, current_address: e.target.value })}
                  />
                </div>
              </div>

              {canEditStudentFields && (
                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={saving}
                    className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
                  >
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                    {saving ? 'Saving...' : 'Save Personal Information'}
                  </Button>
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {/* TAB 3: EDUCATION & WORK EXPERIENCE (Student-editable) */}
      {activeTab === 'education' && (
        <Card>
          <CardHeader className="pb-3 border-b border-slate-100">
            <CardTitle className="text-base font-bold text-slate-900">
              Education & Work Experience
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <form onSubmit={handleSaveStudentSections} className="space-y-5 text-xs">
              {saveMessage && (
                <div
                  className={`p-2.5 rounded-lg border text-xs font-medium ${
                    saveMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {saveMessage.text}
                </div>
              )}

              <div>
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] mb-2">
                  Section A: Education Qualification
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Input
                    label="Highest Qualification *"
                    placeholder="e.g. B.Com / MBA / B.Tech"
                    value={profile.highest_qualification || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, highest_qualification: e.target.value })
                    }
                    required
                  />
                  <Input
                    label="Year of Passing *"
                    placeholder="e.g. 2022"
                    value={profile.year_of_passing || ''}
                    onChange={(e) => setProfile({ ...profile, year_of_passing: e.target.value })}
                    required
                  />
                  <Input
                    label="Percentage / CGPA"
                    placeholder="e.g. 78% or 8.2 CGPA"
                    value={profile.percentage_or_cgpa || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, percentage_or_cgpa: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] mb-2">
                  Section B: Professional Experience
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                      Current Employment Status *
                    </label>
                    <select
                      value={profile.current_employment_status || ''}
                      onChange={(e) =>
                        setProfile({ ...profile, current_employment_status: e.target.value })
                      }
                      required
                      className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                    >
                      <option value="">Select Status</option>
                      <option value="Employed">Employed</option>
                      <option value="Unemployed">Unemployed</option>
                      <option value="Student">Student</option>
                      <option value="Career Gap">Career Gap</option>
                    </select>
                  </div>
                  <Input
                    label="Total Work Experience *"
                    placeholder="e.g. 3 Years / Fresher"
                    value={profile.total_work_experience || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, total_work_experience: e.target.value })
                    }
                    required
                  />
                  <Input
                    label="Current / Last Company Name"
                    placeholder="Company name"
                    value={profile.current_or_last_company || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, current_or_last_company: e.target.value })
                    }
                  />
                  <Input
                    label="Functional / Domain Experience"
                    placeholder="e.g. Finance & Accounts, Supply Chain"
                    value={profile.domain_experience || ''}
                    onChange={(e) => setProfile({ ...profile, domain_experience: e.target.value })}
                  />
                  <Input
                    label="Career Gap Duration (if applicable)"
                    placeholder="e.g. 6 Months / N/A"
                    value={profile.career_gap_duration || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, career_gap_duration: e.target.value })
                    }
                  />
                </div>
              </div>

              {canEditStudentFields && (
                <div className="flex justify-end pt-2 border-t border-slate-100">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={saving}
                    className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
                  >
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                    {saving ? 'Saving...' : 'Save Education & Experience'}
                  </Button>
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {/* TAB 4: COURSE PLAN VS ACTUAL */}
      {activeTab === 'course_plan' &&
        (canEditConsultantFields ? (
          <ConsultantStudentPlanCard
            studentId={student.id}
            courseId={student.course_id}
            courseName={courseName}
            instituteId={student.institute_id}
            canEdit={true}
          />
        ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-base font-bold text-slate-900">
                Course Plan vs Actual
              </CardTitle>
              {mode === 'student' && canEditStudentFields && (
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  onClick={handleSaveStudentCourseActuals}
                  className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
                >
                  <Save className="h-3.5 w-3.5 mr-1.5" />
                  {saving ? 'Saving...' : 'Save Progress'}
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-[11px] font-semibold text-slate-500 uppercase block">
                  Planned Start Date
                </span>
                <span className="text-sm font-bold text-slate-900 mt-1 block">
                  {profile.planned_start_date ? formatDateDdMmYyyy(profile.planned_start_date) : '—'}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-[11px] font-semibold text-slate-500 uppercase block">
                  Planned End Date
                </span>
                <span className="text-sm font-bold text-slate-900 mt-1 block">
                  {profile.planned_end_date ? formatDateDdMmYyyy(profile.planned_end_date) : '—'}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <span className="text-[11px] font-semibold text-emerald-700 uppercase block">
                  Actual Start Date
                </span>
                {mode === 'student' && canEditStudentFields ? (
                  <input
                    type="date"
                    value={profile.actual_start_date || ''}
                    onChange={(e) => setProfile({ ...profile, actual_start_date: e.target.value })}
                    className="mt-1 w-full text-xs bg-white border border-emerald-300 rounded px-2 py-1 text-emerald-900"
                  />
                ) : (
                  <span className="text-sm font-bold text-emerald-900 mt-1 block">
                    {profile.actual_start_date ? formatDateDdMmYyyy(profile.actual_start_date) : '—'}
                  </span>
                )}
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <span className="text-[11px] font-semibold text-emerald-700 uppercase block">
                  Actual End Date
                </span>
                {mode === 'student' && canEditStudentFields ? (
                  <input
                    type="date"
                    min={profile.actual_start_date || undefined}
                    value={profile.actual_end_date || ''}
                    onChange={(e) => setProfile({ ...profile, actual_end_date: e.target.value })}
                    className="mt-1 w-full text-xs bg-white border border-emerald-300 rounded px-2 py-1 text-emerald-900"
                  />
                ) : (
                  <span className="text-sm font-bold text-emerald-900 mt-1 block">
                    {profile.actual_end_date ? formatDateDdMmYyyy(profile.actual_end_date) : '—'}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-sm font-bold text-slate-800">
                Topic-wise Schedule
              </CardTitle>
              {profile.course_duration && (
                <Badge variant="outline" className="text-[11px] bg-blue-50 text-blue-700 border-blue-200">
                  Plan: {profile.course_duration} (Excl. Sundays)
                </Badge>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {!profile.topic_schedule || profile.topic_schedule.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Your consultant will publish your topic-wise schedule shortly.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="px-4 py-2.5">Module</th>
                        <th className="px-4 py-2.5">Topic</th>
                        <th className="px-4 py-2.5">Days</th>
                        <th className="px-4 py-2.5">Planned Start</th>
                        <th className="px-4 py-2.5">Planned End</th>
                        <th className="px-4 py-2.5">Actual Start</th>
                        <th className="px-4 py-2.5">Actual End</th>
                        <th className="px-4 py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {profile.topic_schedule.map((item, idx) => (
                        <tr key={item.id || idx}>
                          <td className="px-4 py-2.5">
                            <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]">
                              {item.module || 'SAP Module'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-slate-800">
                            {idx + 1}. {item.topic}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap font-medium text-slate-700">
                            {item.day_label ||
                              templateDayLabelByTopic.get(
                                `${item.module || ''}::${item.topic || ''}`.toLowerCase()
                              ) ||
                              `DAY ${idx + 1}`}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {item.planned_start_date ? formatDateDdMmYyyy(item.planned_start_date) : '—'}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {item.planned_end_date ? formatDateDdMmYyyy(item.planned_end_date) : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            {mode === 'student' && canEditStudentFields ? (
                              <input
                                type="date"
                                min={item.planned_start_date || undefined}
                                value={item.actual_start_date || ''}
                                onChange={(e) => {
                                  const nextList = [...(profile.topic_schedule || [])];
                                  nextList[idx] = { ...nextList[idx], actual_start_date: e.target.value };
                                  setProfile({ ...profile, topic_schedule: nextList });
                                }}
                                className="text-xs border border-slate-200 rounded px-1.5 py-1 bg-white"
                              />
                            ) : (
                              item.actual_start_date ? formatDateDdMmYyyy(item.actual_start_date) : '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {mode === 'student' && canEditStudentFields ? (
                              <input
                                type="date"
                                min={item.actual_start_date || undefined}
                                value={item.actual_end_date || ''}
                                onChange={(e) => {
                                  const nextList = [...(profile.topic_schedule || [])];
                                  nextList[idx] = { ...nextList[idx], actual_end_date: e.target.value };
                                  setProfile({ ...profile, topic_schedule: nextList });
                                }}
                                className="text-xs border border-slate-200 rounded px-1.5 py-1 bg-white"
                              />
                            ) : (
                              item.actual_end_date ? formatDateDdMmYyyy(item.actual_end_date) : '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {mode === 'student' && canEditStudentFields ? (
                              <select
                                value={item.status || 'Upcoming'}
                                onChange={(e) => {
                                  const nextList = [...(profile.topic_schedule || [])];
                                  nextList[idx] = { ...nextList[idx], status: e.target.value as any };
                                  setProfile({ ...profile, topic_schedule: nextList });
                                }}
                                className="text-xs border border-slate-200 rounded px-1.5 py-1 bg-white"
                              >
                                <option value="Upcoming">Upcoming</option>
                                <option value="In Progress">In Progress</option>
                                <option value="Completed">Completed</option>
                              </select>
                            ) : (
                              <Badge
                                variant={
                                  item.status === 'Completed'
                                    ? 'success'
                                    : item.status === 'In Progress'
                                    ? 'info'
                                    : 'secondary'
                                }
                              >
                                {item.status || 'Upcoming'}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
        ))}

      {/* TAB 5: MOCK INTERVIEW */}
      {activeTab === 'mock_interview' && (
        <div className="space-y-4">
          <MockInterviewSlotsCard
            mode={mode}
            studentId={student.id}
            courseId={student.course_id}
            modules={sortedModules}
            maxMocksReached={mockInterviews.length >= 10}
          />
          <StudentMockInterviewsCard
            studentId={student.id}
            studentName={student.full_name}
            courseId={student.course_id}
            batchId={student.batch_id}
            canEvaluate={canEvaluateMocks}
          />
          <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-indigo-900">
              <AlertCircle className="h-4 w-4 text-indigo-600 shrink-0" />
              <span>
                <strong>Remock Policy:</strong> Scores below <strong>50%</strong> require a remock
                after <strong>3 days</strong>. Maximum <strong>10 mock interviews</strong> in total.
              </span>
            </div>
            <Badge variant="outline" className="bg-white text-indigo-800 border-indigo-300">
              {mockInterviews.length} / 10 Mocks Recorded
            </Badge>
          </div>

          <Card>
            <CardHeader className="pb-3 border-b border-slate-100">
              <CardTitle className="text-sm font-bold text-slate-900">
                Mock Interview Evaluation Scorecard (Max 5 per parameter · Total 40)
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {(() => {
                const SCORECARD_TOPICS: Array<{ label: string; matchers: string[] }> = [
                  { label: 'General Ledger Accounting', matchers: ['general ledger', 'gl'] },
                  { label: 'Accounts Payables', matchers: ['accounts payable', 'ap'] },
                  { label: 'Accounts receivables', matchers: ['accounts receivable', 'ar'] },
                  { label: 'Controlling', matchers: ['controlling'] },
                  { label: 'S4HANA - Asset Accounting', matchers: ['s4hana', 's4 hana', 'asset accounting'] },
                  { label: 'Full mock', matchers: ['full mock', 'final mock'] },
                ];

                const findMatchingRecord = (matchers: string[]) => {
                  const matching = mockInterviews
                    .filter((rec) => {
                      const mod = sortedModules.find((m) => m.id === rec.module_id);
                      const haystack = `${mod?.title || ''} ${rec.topics || ''}`.toLowerCase();
                      return matchers.some((m) => haystack.includes(m));
                    })
                    .sort((a, b) => (b.attempt_number || 1) - (a.attempt_number || 1));
                  return matching[0] || null;
                };

                return (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] text-left">
                      <thead className="bg-slate-50 uppercase text-slate-500 border-b border-slate-100">
                        <tr>
                          <th className="px-3 py-2.5">Topic</th>
                          <th className="px-3 py-2.5">Mock Interview Date</th>
                          <th className="px-2 py-2.5 text-center">Communication</th>
                          <th className="px-2 py-2.5 text-center">Business Process</th>
                          <th className="px-2 py-2.5 text-center">Configuration</th>
                          <th className="px-2 py-2.5 text-center">Master Data</th>
                          <th className="px-2 py-2.5 text-center">Transaction Data</th>
                          <th className="px-2 py-2.5 text-center">T Codes</th>
                          <th className="px-2 py-2.5 text-center">Entries</th>
                          <th className="px-2 py-2.5 text-center">Tables</th>
                          <th className="px-3 py-2.5 text-center">Total (40)</th>
                          <th className="px-3 py-2.5">Status / Rating</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {SCORECARD_TOPICS.map(({ label, matchers }) => {
                          const rec = findMatchingRecord(matchers);
                          const r = rec?.rubric_scores;
                          const total40 =
                            rec?.total_score !== null && rec?.total_score !== undefined
                              ? rec.total_score
                              : r
                              ? Number(r.communication ?? 0) +
                                Number(r.business_process ?? 0) +
                                Number(r.configuration ?? 0) +
                                Number(r.master_data ?? 0) +
                                Number(r.transaction_data ?? r.transaction ?? 0) +
                                Number(r.t_codes ?? 0) +
                                Number(r.entries ?? r.accounting_entry ?? 0) +
                                Number(r.tables ?? 0)
                              : null;
                          const pct =
                            rec?.score !== null && rec?.score !== undefined
                              ? rec.score
                              : total40 !== null
                              ? Math.round((total40 / 40) * 100)
                              : null;
                          const rating = getRatingInfo(pct);

                          return (
                            <tr key={label} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2.5 font-medium text-slate-800">
                                {label}
                                {rec?.remarks && (
                                  <div className="text-[10px] text-slate-500 font-normal mt-0.5">
                                    {rec.remarks}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                                {rec ? (
                                  <>
                                    {formatDate(rec.interview_date)}
                                    <div className="text-[10px] text-slate-400">
                                      Attempt #{rec.attempt_number}
                                    </div>
                                  </>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="px-2 py-2.5 text-center">{r?.communication ?? '—'}</td>
                              <td className="px-2 py-2.5 text-center">{r?.business_process ?? '—'}</td>
                              <td className="px-2 py-2.5 text-center">{r?.configuration ?? '—'}</td>
                              <td className="px-2 py-2.5 text-center">{r?.master_data ?? '—'}</td>
                              <td className="px-2 py-2.5 text-center">
                                {r ? (r.transaction_data ?? r.transaction ?? '—') : '—'}
                              </td>
                              <td className="px-2 py-2.5 text-center">{r?.t_codes ?? '—'}</td>
                              <td className="px-2 py-2.5 text-center">
                                {r ? (r.entries ?? r.accounting_entry ?? '—') : '—'}
                              </td>
                              <td className="px-2 py-2.5 text-center">{r?.tables ?? '—'}</td>
                              <td className="px-3 py-2.5 text-center font-bold text-slate-900">
                                {total40 !== null ? `${total40}/40` : pct !== null ? `${pct}%` : '—'}
                              </td>
                              <td className="px-3 py-2.5">
                                {rec ? (
                                  <div className="flex flex-col gap-1">
                                    <Badge
                                      variant={
                                        rec.status === 'Cleared'
                                          ? 'success'
                                          : rec.status === 'Not Cleared'
                                          ? 'danger'
                                          : 'secondary'
                                      }
                                    >
                                      {rec.status}
                                    </Badge>
                                    {pct !== null && (
                                      <span className="text-[10px] text-slate-600">
                                        {pct}% ({rating.score}/5)
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <Badge variant="secondary">Pending</Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()}
            </CardContent>
          </Card>

          {/* Rating Scale Reference */}
          <Card>
            <CardHeader className="pb-2 border-b border-slate-100">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Rating Scale
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
              {[
                { score: 5, label: 'Excellent – Strong Knowledge', pct: '80%+', cls: 'bg-emerald-50 border-emerald-200 text-emerald-800' },
                { score: 4, label: 'Good – Minor Improvement', pct: '70%+', cls: 'bg-blue-50 border-blue-200 text-blue-800' },
                { score: 3, label: 'Average – Needs Practice', pct: '50%+', cls: 'bg-amber-50 border-amber-200 text-amber-800' },
                { score: 2, label: 'Below Average – Weak', pct: '40%+', cls: 'bg-orange-50 border-orange-200 text-orange-800' },
                { score: 1, label: 'Poor – Requires Retraining', pct: '< 40%', cls: 'bg-rose-50 border-rose-200 text-rose-800' },
              ].map((item) => (
                <div key={item.score} className={`p-2 rounded-lg border ${item.cls}`}>
                  <div className="font-bold flex items-center justify-between">
                    <span>Score {item.score}</span>
                    <span>{item.pct}</span>
                  </div>
                  <div className="text-[11px] mt-0.5">{item.label}</div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 6: FOLLOW-UP NOTES (TWO-WAY STUDENT & CONSULTANT) */}
      {activeTab === 'follow_up_notes' && (
        <StudentFollowUpNotesCard studentId={student.id} mode={mode} />
      )}

      {/* TAB 7: CONVERSATION (AUTO-SYNCED TWO-WAY STUDENT & CONSULTANT CHAT) */}
      {activeTab === 'conversation' && (
        <StudentConversationCard studentId={student.id} mode={mode} />
      )}

      {/* TAB 8: RAISE A TICKET (SUPPORT & DOUBT TICKETING) */}
      {activeTab === 'raise_ticket' && (
        <StudentRaiseTicketCard studentId={student.id} mode={mode} modules={sortedModules} />
      )}
    </div>
  );
}

