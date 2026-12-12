'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Send,
  Server,
  Users,
  BookOpen,
  MessageSquare,
  RefreshCw,
  Save,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDate } from '@/lib/utils/formatters';
import type {
  EnterpriseOnboardingActivityKey,
  OnboardingActivityRecord,
  OnboardingActivityStatus,
  OnboardingAuditEvent,
  OnboardingCase,
  OnboardingNotificationRecord,
  SapServerAllocation,
} from '@/types';

const STATUS_BADGE: Record<OnboardingActivityStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  in_progress: 'bg-blue-50 text-blue-800 border-blue-200',
  completed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  blocked: 'bg-rose-50 text-rose-800 border-rose-200',
  not_applicable: 'bg-slate-100 text-slate-600 border-slate-200',
};

interface BatchOption {
  id: string;
  name: string;
  course_id: string;
  timing?: string;
  is_personal_training: boolean;
}

interface ConsultantOption {
  id: string;
  name: string;
  role: string;
}

interface StaffOption {
  id: string;
  name: string;
}

export default function StudentOnboardingDetailPage() {
  const params = useParams();
  const caseId = String(params?.id || '');

  const [caseData, setCaseData] = React.useState<OnboardingCase | null>(null);
  const [notifications, setNotifications] = React.useState<OnboardingNotificationRecord[]>([]);
  const [sapAllocations, setSapAllocations] = React.useState<SapServerAllocation[]>([]);
  const [auditEvents, setAuditEvents] = React.useState<OnboardingAuditEvent[]>([]);
  const [availableBatches, setAvailableBatches] = React.useState<BatchOption[]>([]);
  const [availableConsultants, setAvailableConsultants] = React.useState<ConsultantOption[]>([]);
  const [onboardingStaff, setOnboardingStaff] = React.useState<StaffOption[]>([]);
  const [suggestedWhatsApp, setSuggestedWhatsApp] = React.useState<{
    groupName: string;
    inviteLinkPlaceholder: string;
  } | null>(null);

  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [actionBusy, setActionBusy] = React.useState<string | null>(null);

  // Per-activity form state
  const [statusMap, setStatusMap] = React.useState<Record<string, OnboardingActivityStatus>>({});
  const [staffMap, setStaffMap] = React.useState<Record<string, string>>({});
  const [dueDateMap, setDueDateMap] = React.useState<Record<string, string>>({});
  const [remarksMap, setRemarksMap] = React.useState<Record<string, string>>({});
  const [evidenceMap, setEvidenceMap] = React.useState<Record<string, string>>({});
  const [blockingReasonMap, setBlockingReasonMap] = React.useState<Record<string, string>>({});

  // Activity-specific state
  const [selectedBatchId, setSelectedBatchId] = React.useState('');
  const [selectedConsultantId, setSelectedConsultantId] = React.useState('');
  const [consultantSearch, setConsultantSearch] = React.useState('');
  const [driveFlags, setDriveFlags] = React.useState({
    drive_access_granted: false,
    lms_account_created: false,
    lms_access_enabled: false,
    learning_material_access: false,
    access_confirmed: false,
  });
  const [waCommunity, setWaCommunity] = React.useState({
    name: 'SAP Student Community',
    link: '',
    sentDate: '',
    confirmed: false,
  });
  const [waBatchGroup, setWaBatchGroup] = React.useState({
    name: '',
    link: '',
    sentDate: '',
    confirmed: false,
  });

  const loadDetail = React.useCallback(async () => {
    if (!caseId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding/enterprise?caseId=${encodeURIComponent(caseId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load onboarding case.');
      }
      const c: OnboardingCase = json.case;
      setCaseData(c);
      setNotifications(json.notifications || []);
      setSapAllocations(json.sapAllocations || []);
      setAuditEvents(json.auditEvents || []);
      setAvailableBatches(json.availableBatches || []);
      setAvailableConsultants(json.availableConsultants || []);
      setOnboardingStaff(json.onboardingStaff || []);
      setSuggestedWhatsApp(json.suggestedWhatsApp || null);

      const nextStatus: Record<string, OnboardingActivityStatus> = {};
      const nextStaff: Record<string, string> = {};
      const nextDue: Record<string, string> = {};
      const nextRemarks: Record<string, string> = {};
      const nextEvidence: Record<string, string> = {};
      const nextBlock: Record<string, string> = {};

      for (const act of c.activities || []) {
        nextStatus[act.activity_key] = act.status;
        nextStaff[act.activity_key] = act.assigned_staff_id || c.assigned_staff_id || '';
        nextDue[act.activity_key] = act.due_date || c.due_date || '';
        nextRemarks[act.activity_key] = act.remarks || '';
        nextEvidence[act.activity_key] = act.evidence || '';
        nextBlock[act.activity_key] = act.blocking_reason || '';

        if (act.activity_key === 'drive_lms_access') {
          const m = (act.metadata || {}) as Record<string, unknown>;
          setDriveFlags({
            drive_access_granted: Boolean(m.drive_access_granted),
            lms_account_created: Boolean(m.lms_account_created),
            lms_access_enabled: Boolean(m.lms_access_enabled),
            learning_material_access: Boolean(m.learning_material_access),
            access_confirmed: Boolean(m.access_confirmed),
          });
        }
        if (act.activity_key === 'whatsapp_community') {
          const m = (act.metadata || {}) as Record<string, unknown>;
          setWaCommunity({
            name: String(m.community_name || 'SAP Student Community'),
            link: String(m.community_invite_link || ''),
            sentDate: String(m.invitation_sent_date || ''),
            confirmed: Boolean(m.membership_confirmed),
          });
        }
        if (act.activity_key === 'whatsapp_batch_group') {
          const m = (act.metadata || {}) as Record<string, unknown>;
          setWaBatchGroup({
            name: String(m.group_name || json.suggestedWhatsApp?.groupName || ''),
            link: String(m.group_invite_link || json.suggestedWhatsApp?.inviteLinkPlaceholder || ''),
            sentDate: String(m.invitation_sent_date || ''),
            confirmed: Boolean(m.membership_confirmed),
          });
        }
      }
      setStatusMap(nextStatus);
      setStaffMap(nextStaff);
      setDueDateMap(nextDue);
      setRemarksMap(nextRemarks);
      setEvidenceMap(nextEvidence);
      setBlockingReasonMap(nextBlock);
      setSelectedBatchId(c.batch_id || '');
      setSelectedConsultantId(c.consultant_id || '');
    } catch (err: any) {
      setError(err?.message || 'Unable to load onboarding details.');
    } finally {
      setIsLoading(false);
    }
  }, [caseId]);

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadDetail();
    });
    return () => {
      active = false;
    };
  }, [loadDetail]);

  const handleUpdateActivity = async (
    activityKey: EnterpriseOnboardingActivityKey,
    status: OnboardingActivityStatus,
    extra: Record<string, unknown> = {}
  ) => {
    if (!caseData) return;
    setActionBusy(activityKey);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        action: 'update_activity',
        caseId: caseData.id,
        activityKey,
        status,
        remarks: remarksMap[activityKey] || undefined,
        evidence: evidenceMap[activityKey] || undefined,
        due_date: dueDateMap[activityKey] || undefined,
        assigned_staff_id: staffMap[activityKey] || undefined,
        blocking_reason:
          status === 'blocked'
            ? blockingReasonMap[activityKey] || remarksMap[activityKey] || 'Pending dependency resolution'
            : undefined,
        reopen_reason:
          caseData.status === 'completed' && status !== 'completed'
            ? remarksMap[activityKey] || blockingReasonMap[activityKey] || undefined
            : undefined,
        ...extra,
      };
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update activity.');
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('lms:onboarding-updated'));
      }
      await loadDetail();
    } catch (err: any) {
      setError(err?.message || 'Failed to update activity.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSendWelcome = async (resend = false) => {
    if (!caseData) return;
    setActionBusy('welcome_notification');
    setError(null);
    try {
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_welcome_kit',
          caseId: caseData.id,
          resend,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to send welcome notification.');
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('lms:onboarding-updated'));
      }
      await loadDetail();
    } catch (err: any) {
      setError(err?.message || 'Failed to send welcome notification.');
    } finally {
      setActionBusy(null);
    }
  };

  if (isLoading) {
    return (
      <div className="p-6 space-y-4">
        <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="h-40 bg-slate-100 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!caseData) {
    return (
      <div className="p-6 space-y-3">
        <Link href="/onboarding" className="inline-flex items-center text-xs text-[#0A6ED1] font-semibold">
          <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back to Student Onboarding
        </Link>
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
          {error || 'Onboarding case not found.'}
        </div>
      </div>
    );
  }

  const activities = caseData.activities || [];
  const applicableActivities = activities.filter((a) => a.status !== 'not_applicable');
  const completedCount = applicableActivities.filter((a) => a.status === 'completed').length;
  const pendingActivities = applicableActivities.filter((a) => a.status !== 'completed');
  const today = new Date().toISOString().slice(0, 10);
  const isCaseOverdue = caseData.status !== 'completed' && Boolean(caseData.due_date && caseData.due_date < today);
  const hasFailedWelcome = notifications.some((n) => n.status === 'failed');
  const filteredConsultants = availableConsultants.filter(
    (c) => !consultantSearch.trim() || c.name.toLowerCase().includes(consultantSearch.trim().toLowerCase())
  );

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/onboarding" className="inline-flex items-center text-xs text-[#0A6ED1] font-semibold mb-1">
            <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back to Student Onboarding
          </Link>
          <h1 className="text-xl font-bold text-slate-900">
            {caseData.student_name}{' '}
            <span className="text-sm font-mono text-slate-500">({caseData.case_number})</span>
          </h1>
          <p className="text-xs text-slate-500">
            LMS ID: {caseData.lms_id || 'Pending'} · Admission: {caseData.admission_number} ·{' '}
            {caseData.course_name} ({caseData.training_type || 'Normal Training'})
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Mobile: {caseData.student_phone} · Email: {caseData.student_email} · Admitted:{' '}
            {caseData.admission_date ? formatDate(caseData.admission_date) : '—'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isCaseOverdue && (
            <Badge className="text-xs bg-rose-100 text-rose-800 border-rose-200">
              Overdue (Due {formatDate(caseData.due_date!)})
            </Badge>
          )}
          <Badge className="text-xs capitalize">{caseData.status.replace('_', ' ')}</Badge>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadDetail()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Progress Bar & Summary Grid */}
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              Onboarding Completion Progress ({completedCount} / {applicableActivities.length} activities completed)
            </span>
            <span className="font-bold text-[#0A6ED1]">{caseData.completion_percentage ?? 0}%</span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0A6ED1] transition-all"
              style={{ width: `${caseData.completion_percentage ?? 0}%` }}
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs pt-2 border-t border-slate-100">
            <div>
              <span className="text-slate-400 block">Institute</span>
              <span className="font-semibold text-slate-800">{caseData.institute_name || 'Main Institute'}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Onboarding Owner</span>
              <span className="font-semibold text-slate-800">{caseData.assigned_staff_name || 'Unassigned'}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Counsellor</span>
              <span className="font-semibold text-slate-800">{caseData.counsellor_name || '—'}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Batch</span>
              <span className="font-semibold text-slate-800">{caseData.batch_name || 'Pending Assignment'}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Consultant</span>
              <span className="font-semibold text-slate-800">{caseData.consultant_name || 'Unassigned'}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Pending Requirements</span>
              <span className="font-semibold text-amber-700">{pendingActivities.length} remaining</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Seven Activity Checklist Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {activities.map((act: OnboardingActivityRecord) => {
          const actOverdue = act.status !== 'completed' && act.status !== 'not_applicable' && Boolean(act.due_date && act.due_date < today);
          return (
            <Card key={act.activity_key} className={actOverdue ? 'border-rose-300' : 'border-slate-200'}>
              <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
                <CardTitle className="text-sm font-bold text-slate-900">{act.title}</CardTitle>
                <div className="flex items-center gap-1.5">
                  {actOverdue && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-semibold">
                      Overdue
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${
                      STATUS_BADGE[act.status]
                    }`}
                  >
                    {act.status.replace('_', ' ')}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                  <div>Started: {act.started_at ? formatDate(act.started_at) : '—'}</div>
                  <div>Completed: {act.completed_at ? formatDate(act.completed_at) : '—'}</div>
                  <div>Completed By: {act.completed_by_name || '—'}</div>
                  <div>Target Due: {act.due_date ? formatDate(act.due_date) : '—'}</div>
                </div>

                {/* Activity-specific inputs */}
                {act.activity_key === 'batch_assignment' && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Assign Batch ({caseData.training_type || 'Normal Training'})
                    </label>
                    <select
                      aria-label="Select onboarding batch"
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(e.target.value)}
                      className="w-full h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                    >
                      <option value="">Select Batch (9 AM – 4 PM / PT Default)</option>
                      {availableBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} {b.timing ? `(${b.timing})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {act.activity_key === 'drive_lms_access' && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    {(
                      [
                        ['drive_access_granted', 'Google Drive Access'],
                        ['lms_account_created', 'LMS Account Created'],
                        ['lms_access_enabled', 'LMS Access Enabled'],
                        ['learning_material_access', 'Learning Material Access'],
                        ['access_confirmed', 'Access Verified & Confirmed'],
                      ] as const
                    ).map(([k, label]) => (
                      <label key={k} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={driveFlags[k]}
                          onChange={(e) => setDriveFlags((prev) => ({ ...prev, [k]: e.target.checked }))}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                )}

                {act.activity_key === 'class_consultant_assignment' && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-2">
                    <Input
                      placeholder="Search active consultant / trainer..."
                      value={consultantSearch}
                      onChange={(e) => setConsultantSearch(e.target.value)}
                      className="h-7 text-xs bg-white"
                    />
                    <select
                      aria-label="Select consultant or trainer"
                      value={selectedConsultantId}
                      onChange={(e) => setSelectedConsultantId(e.target.value)}
                      className="w-full h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                    >
                      <option value="">Select Academic Mentor &amp; Consultant</option>
                      {filteredConsultants.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.role})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {act.activity_key === 'whatsapp_community' && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-2">
                    <Input
                      placeholder="Community name"
                      value={waCommunity.name}
                      onChange={(e) => setWaCommunity((p) => ({ ...p, name: e.target.value }))}
                      className="h-7 text-xs bg-white"
                    />
                    <Input
                      placeholder="Invite link"
                      value={waCommunity.link}
                      onChange={(e) => setWaCommunity((p) => ({ ...p, link: e.target.value }))}
                      className="h-7 text-xs bg-white"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="date"
                        aria-label="Community invitation sent date"
                        value={waCommunity.sentDate}
                        onChange={(e) => setWaCommunity((p) => ({ ...p, sentDate: e.target.value }))}
                        className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                      />
                      <label className="flex items-center gap-1.5 text-[11px] font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={waCommunity.confirmed}
                          onChange={(e) => setWaCommunity((p) => ({ ...p, confirmed: e.target.checked }))}
                        />
                        <span>Membership Confirmed</span>
                      </label>
                    </div>
                  </div>
                )}

                {act.activity_key === 'whatsapp_batch_group' && (
                  <div className="p-2.5 rounded bg-slate-50 border border-slate-200 space-y-2">
                    <Input
                      placeholder="Batch group name"
                      value={waBatchGroup.name}
                      onChange={(e) => setWaBatchGroup((p) => ({ ...p, name: e.target.value }))}
                      className="h-7 text-xs bg-white"
                    />
                    <Input
                      placeholder="Batch group invite link"
                      value={waBatchGroup.link}
                      onChange={(e) => setWaBatchGroup((p) => ({ ...p, link: e.target.value }))}
                      className="h-7 text-xs bg-white"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="date"
                        aria-label="Batch group invitation sent date"
                        value={waBatchGroup.sentDate}
                        onChange={(e) => setWaBatchGroup((p) => ({ ...p, sentDate: e.target.value }))}
                        className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                      />
                      <label className="flex items-center gap-1.5 text-[11px] font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={waBatchGroup.confirmed}
                          onChange={(e) => setWaBatchGroup((p) => ({ ...p, confirmed: e.target.checked }))}
                        />
                        <span>Membership Confirmed</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Accountability Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    aria-label={`Status for ${act.title}`}
                    value={statusMap[act.activity_key] || act.status}
                    onChange={(e) =>
                      setStatusMap((prev) => ({
                        ...prev,
                        [act.activity_key]: e.target.value as OnboardingActivityStatus,
                      }))
                    }
                    className="h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="blocked">Blocked</option>
                  </select>
                  <select
                    aria-label={`Assigned employee for ${act.title}`}
                    value={staffMap[act.activity_key] || ''}
                    onChange={(e) => setStaffMap((prev) => ({ ...prev, [act.activity_key]: e.target.value }))}
                    className="h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                  >
                    <option value="">Assign Employee</option>
                    {onboardingStaff.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <input
                    type="date"
                    aria-label={`Target date for ${act.title}`}
                    value={dueDateMap[act.activity_key] || ''}
                    onChange={(e) => setDueDateMap((prev) => ({ ...prev, [act.activity_key]: e.target.value }))}
                    className="h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                  />
                </div>

                <Input
                  placeholder={
                    caseData.status === 'completed'
                      ? 'Remarks / mandatory reopen reason...'
                      : 'Remarks or delay / blocking reason...'
                  }
                  value={remarksMap[act.activity_key] ?? ''}
                  onChange={(e) => setRemarksMap((prev) => ({ ...prev, [act.activity_key]: e.target.value }))}
                  className="text-xs h-8"
                />
                <Input
                  placeholder="Supporting evidence (link, ticket ID, confirmation note)..."
                  value={evidenceMap[act.activity_key] ?? ''}
                  onChange={(e) => setEvidenceMap((prev) => ({ ...prev, [act.activity_key]: e.target.value }))}
                  className="text-xs h-8"
                />

                {act.blocking_reason && (
                  <p className="text-[11px] text-rose-700 bg-rose-50 p-2 rounded">Blocked: {act.blocking_reason}</p>
                )}

                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={actionBusy === act.activity_key}
                    onClick={() => {
                      const targetStatus = statusMap[act.activity_key] || act.status;
                      const extra: Record<string, unknown> = {};
                      if (act.activity_key === 'batch_assignment' && selectedBatchId) extra.batch_id = selectedBatchId;
                      if (act.activity_key === 'drive_lms_access') Object.assign(extra, driveFlags);
                      if (act.activity_key === 'class_consultant_assignment' && selectedConsultantId) {
                        extra.consultant_id = selectedConsultantId;
                      }
                      if (act.activity_key === 'whatsapp_community') {
                        extra.community_name = waCommunity.name;
                        extra.community_invite_link = waCommunity.link;
                        extra.invitation_sent_date = waCommunity.sentDate || undefined;
                        extra.membership_confirmed = waCommunity.confirmed;
                      }
                      if (act.activity_key === 'whatsapp_batch_group') {
                        extra.group_name = waBatchGroup.name || suggestedWhatsApp?.groupName;
                        extra.group_invite_link = waBatchGroup.link || suggestedWhatsApp?.inviteLinkPlaceholder;
                        extra.invitation_sent_date = waBatchGroup.sentDate || undefined;
                        extra.membership_confirmed = waBatchGroup.confirmed;
                      }
                      void handleUpdateActivity(act.activity_key, targetStatus, extra);
                    }}
                  >
                    <Save className="h-3 w-3 mr-1" /> Save Activity
                  </Button>

                  {act.activity_key === 'welcome_notification' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="sap"
                      disabled={actionBusy === act.activity_key}
                      onClick={() => void handleSendWelcome(act.status === 'completed' || hasFailedWelcome)}
                    >
                      <Send className="h-3 w-3 mr-1" />
                      {hasFailedWelcome
                        ? 'Retry Failed Notification'
                        : act.status === 'completed'
                          ? 'Resend Welcome Kit'
                          : 'Send Welcome Kit'}
                    </Button>
                  )}
                  {act.activity_key === 'drive_lms_access' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="sap"
                      disabled={actionBusy === act.activity_key}
                      onClick={() =>
                        void handleUpdateActivity('drive_lms_access', 'completed', {
                          ...driveFlags,
                          evidence: evidenceMap[act.activity_key] || 'Drive & LMS access verified and enabled',
                        })
                      }
                    >
                      <BookOpen className="h-3 w-3 mr-1" /> Confirm Drive &amp; LMS
                    </Button>
                  )}
                  {act.activity_key === 'sap_server_access' && (
                    <Link href="/academics/sap-servers?status=Pending%20Allocation">
                      <Button type="button" size="sm" variant="sap">
                        <Server className="h-3 w-3 mr-1" /> Open SAP Lab Servers
                      </Button>
                    </Link>
                  )}
                  {(act.activity_key === 'whatsapp_community' || act.activity_key === 'whatsapp_batch_group') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="sap"
                      disabled={actionBusy === act.activity_key}
                      onClick={() =>
                        void handleUpdateActivity(act.activity_key, 'completed', {
                          ...(act.activity_key === 'whatsapp_community'
                            ? {
                                community_name: waCommunity.name,
                                community_invite_link: waCommunity.link,
                                invitation_sent_date: waCommunity.sentDate || today,
                                membership_confirmed: waCommunity.confirmed,
                              }
                            : {
                                group_name: waBatchGroup.name || suggestedWhatsApp?.groupName,
                                group_invite_link: waBatchGroup.link || suggestedWhatsApp?.inviteLinkPlaceholder,
                                invitation_sent_date: waBatchGroup.sentDate || today,
                                membership_confirmed: waBatchGroup.confirmed,
                              }),
                          evidence: evidenceMap[act.activity_key] || 'WhatsApp membership manually confirmed',
                        })
                      }
                    >
                      <MessageSquare className="h-3 w-3 mr-1" /> Confirm Membership
                    </Button>
                  )}
                  {act.activity_key !== 'drive_lms_access' &&
                    act.activity_key !== 'whatsapp_community' &&
                    act.activity_key !== 'whatsapp_batch_group' &&
                    act.status !== 'completed' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={actionBusy === act.activity_key}
                        onClick={() =>
                          void handleUpdateActivity(act.activity_key, 'completed', {
                            ...(act.activity_key === 'batch_assignment' && selectedBatchId
                              ? { batch_id: selectedBatchId }
                              : {}),
                            ...(act.activity_key === 'class_consultant_assignment' && selectedConsultantId
                              ? { consultant_id: selectedConsultantId }
                              : {}),
                          })
                        }
                      >
                        <CheckCircle2 className="h-3 w-3 mr-1" /> Mark Completed
                      </Button>
                    )}
                  {act.status !== 'blocked' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy === act.activity_key}
                      onClick={() =>
                        void handleUpdateActivity(act.activity_key, 'blocked', {
                          blocking_reason:
                            blockingReasonMap[act.activity_key] ||
                            remarksMap[act.activity_key] ||
                            'Pending dependency resolution',
                        })
                      }
                    >
                      <Clock className="h-3 w-3 mr-1" /> Mark Blocked
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* SAP Server Details & Notification History & Audit Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <Server className="h-4 w-4 text-[#0A6ED1]" /> SAP Server Details
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs space-y-2">
            {sapAllocations.length === 0 ? (
              <p className="text-slate-500">No SAP server allocations recorded yet.</p>
            ) : (
              sapAllocations.map((a) => (
                <div key={a.id} className="p-2.5 rounded border border-slate-200 space-y-1">
                  <div className="font-semibold text-slate-900">
                    {a.server_type || 'SAP'} · {a.system_name}
                  </div>
                  <div className="text-slate-600">
                    Username: {a.sap_user_id || 'Pending'} · Client: {a.client_number || '—'}
                  </div>
                  <div className="text-slate-600">
                    Package: {a.is_complimentary ? `Complimentary (${a.entitlement_months || 0}m)` : `Paid (${a.entitlement_months || 0}m)`}
                  </div>
                  <div className="text-slate-500">
                    Status: {a.status} · Valid: {a.valid_from || '—'} → {a.valid_to || '—'}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <Send className="h-4 w-4 text-teal-600" /> Notification History
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs space-y-2">
            {notifications.length === 0 ? (
              <p className="text-slate-500">No onboarding notifications dispatched yet.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="p-2.5 rounded border border-slate-200 space-y-1">
                  <div className="font-semibold text-slate-900">{n.subject || n.notification_type}</div>
                  <div className="text-slate-500">
                    {n.channel.toUpperCase()} · {n.status.toUpperCase()} · {formatDate(n.created_at)}
                  </div>
                  {n.last_error && <div className="text-rose-700 text-[11px]">{n.last_error}</div>}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <Users className="h-4 w-4 text-indigo-600" /> Activity Timeline
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs space-y-2 max-h-64 overflow-y-auto">
            {auditEvents.length === 0 ? (
              <p className="text-slate-500">No activity timeline entries yet.</p>
            ) : (
              auditEvents.map((ev) => (
                <div key={ev.id} className="p-2 rounded border border-slate-100 bg-slate-50/70">
                  <div className="font-semibold text-slate-800">{ev.action}</div>
                  <div className="text-slate-600">{ev.details}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {ev.actor_name} · {formatDate(ev.timestamp)}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
