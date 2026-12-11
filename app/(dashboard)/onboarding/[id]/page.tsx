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

export default function StudentOnboardingDetailPage() {
  const params = useParams();
  const caseId = String(params?.id || '');

  const [caseData, setCaseData] = React.useState<OnboardingCase | null>(null);
  const [notifications, setNotifications] = React.useState<OnboardingNotificationRecord[]>([]);
  const [sapAllocations, setSapAllocations] = React.useState<SapServerAllocation[]>([]);
  const [auditEvents, setAuditEvents] = React.useState<OnboardingAuditEvent[]>([]);
  const [suggestedWhatsApp, setSuggestedWhatsApp] = React.useState<{
    groupName: string;
    inviteLinkPlaceholder: string;
  } | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [actionBusy, setActionBusy] = React.useState<string | null>(null);
  const [remarksMap, setRemarksMap] = React.useState<Record<string, string>>({});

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
      setCaseData(json.case);
      setNotifications(json.notifications || []);
      setSapAllocations(json.sapAllocations || []);
      setAuditEvents(json.auditEvents || []);
      setSuggestedWhatsApp(json.suggestedWhatsApp || null);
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
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_activity',
          caseId: caseData.id,
          activityKey,
          status,
          remarks: remarksMap[activityKey] || undefined,
          ...extra,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update activity.');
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
  const pendingActivities = activities.filter(
    (a) => a.status !== 'completed' && a.status !== 'not_applicable'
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
        </div>
        <div className="flex items-center gap-2">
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
            <span className="font-semibold text-slate-700">Onboarding Completion Progress</span>
            <span className="font-bold text-[#0A6ED1]">{caseData.completion_percentage ?? 0}%</span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#0A6ED1] transition-all"
              style={{ width: `${caseData.completion_percentage ?? 0}%` }}
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100">
            <div>
              <span className="text-slate-400 block">Institute</span>
              <span className="font-semibold text-slate-800">{caseData.institute_name || 'Main Institute'}</span>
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
        {activities.map((act: OnboardingActivityRecord) => (
          <Card key={act.activity_key} className="border-slate-200">
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-slate-900">{act.title}</CardTitle>
              <span
                className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${
                  STATUS_BADGE[act.status]
                }`}
              >
                {act.status.replace('_', ' ')}
              </span>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-600">
                <div>Owner: {act.assigned_staff_name || caseData.assigned_staff_name || 'Unassigned'}</div>
                <div>Due: {act.due_date ? formatDate(act.due_date) : '—'}</div>
                <div>Completed: {act.completed_at ? formatDate(act.completed_at) : '—'}</div>
                <div>By: {act.completed_by_name || '—'}</div>
              </div>
              {act.evidence && <p className="text-[11px] text-emerald-700 bg-emerald-50 p-2 rounded">{act.evidence}</p>}
              {act.blocking_reason && (
                <p className="text-[11px] text-rose-700 bg-rose-50 p-2 rounded">Blocked: {act.blocking_reason}</p>
              )}

              <Input
                placeholder="Add activity remarks or justification..."
                value={remarksMap[act.activity_key] ?? ''}
                onChange={(e) => setRemarksMap((prev) => ({ ...prev, [act.activity_key]: e.target.value }))}
                className="text-xs h-8"
              />

              <div className="flex flex-wrap gap-1.5">
                {act.activity_key === 'welcome_notification' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="sap"
                    disabled={actionBusy === act.activity_key}
                    onClick={() => void handleSendWelcome(act.status === 'completed')}
                  >
                    <Send className="h-3 w-3 mr-1" />
                    {act.status === 'completed' ? 'Resend Welcome Kit' : 'Send Welcome Kit'}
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
                        drive_access_granted: true,
                        lms_account_created: true,
                        lms_access_enabled: true,
                        learning_material_access: true,
                        access_confirmed: true,
                        evidence: 'Drive & LMS access verified and enabled',
                      })
                    }
                  >
                    <BookOpen className="h-3 w-3 mr-1" /> Confirm Drive & LMS Access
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
                        membership_confirmed: true,
                        group_name: suggestedWhatsApp?.groupName,
                        group_invite_link: suggestedWhatsApp?.inviteLinkPlaceholder,
                        invitation_sent_date: new Date().toISOString().slice(0, 10),
                        evidence: 'WhatsApp membership manually confirmed',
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
                      onClick={() => void handleUpdateActivity(act.activity_key, 'completed')}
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
                        blocking_reason: remarksMap[act.activity_key] || 'Pending dependency resolution',
                      })
                    }
                  >
                    <Clock className="h-3 w-3 mr-1" /> Mark Blocked
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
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
                  <div className="font-semibold text-slate-900">{a.system_name}</div>
                  <div className="text-slate-600">User ID: {a.sap_user_id} · Client: {a.client_number}</div>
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
