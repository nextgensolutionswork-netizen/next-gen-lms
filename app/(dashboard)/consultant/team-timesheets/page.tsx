'use client';

import * as React from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Users,
  Eye,
  ShieldAlert,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import {
  AppPageContainer,
  AppPageHeader,
  AppFilterBar,
  AppSelect,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { TimesheetStatusBadge } from '@/components/timesheets/timesheet-status-badge';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import {
  formatDurationCompact,
  formatDurationHoursMinutes,
  formatIstTimeDisplay,
  getActivityTypeLabel,
} from '@/lib/utils/timesheet-utils';
import type { ConsultantTimesheetEntry, ConsultantTimesheetSubmission } from '@/types';

interface SubmissionWithEntries extends ConsultantTimesheetSubmission {
  entries?: ConsultantTimesheetEntry[];
}

export default function TeamTimesheetsPage() {
  const { role } = useAuth();
  const toast = useToast();
  const isManager = role === 'admin' || role === 'super_admin';

  const [submissions, setSubmissions] = React.useState<SubmissionWithEntries[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [statusFilter, setStatusFilter] = React.useState('SUBMITTED');
  const [selectedSub, setSelectedSub] = React.useState<SubmissionWithEntries | null>(null);
  const [returnSub, setReturnSub] = React.useState<SubmissionWithEntries | null>(null);
  const [returnReason, setReturnReason] = React.useState('');
  const [actionBusy, setActionBusy] = React.useState(false);

  const loadSubmissions = React.useCallback(async () => {
    if (!isManager) return;
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (statusFilter !== 'All') sp.set('status', statusFilter);
      const res = await fetch(`/api/consultant/timesheets/team?${sp.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setSubmissions(json.submissions || []);
      }
    } catch {
      toast.error('Failed to load team timesheets.');
    } finally {
      setLoading(false);
    }
  }, [isManager, statusFilter, toast]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSubmissions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSubmissions]);

  const handleReview = async (
    submissionId: string,
    action: 'APPROVE' | 'RETURN',
    reason?: string
  ) => {
    setActionBusy(true);
    try {
      const res = await fetch('/api/consultant/timesheets/team/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          submission_id: submissionId,
          action,
          return_reason: reason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Review action failed.');
      }
      toast.success(
        action === 'APPROVE'
          ? 'Timesheet approved and locked.'
          : 'Timesheet returned to consultant for correction.'
      );
      setSelectedSub(null);
      setReturnSub(null);
      setReturnReason('');
      loadSubmissions();
    } catch (err: any) {
      toast.error(err.message || 'Unable to process review.');
    } finally {
      setActionBusy(false);
    }
  };

  if (!isManager) {
    return (
      <AppPageContainer>
        <AppEmptyState
          icon={ShieldAlert}
          title="Management Access Required"
          description="Only authorized management (Admin / Super Admin) can review team timesheets."
        />
      </AppPageContainer>
    );
  }

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Team Timesheets"
        description="Review, approve, or return submitted consultant daily timesheets."
        icon={Users}
      />

      <AppFilterBar>
        <AppSelect
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter submissions by status"
        >
          <option value="All">All Submissions</option>
          <option value="SUBMITTED">Pending Approval (Submitted)</option>
          <option value="APPROVED">Approved</option>
          <option value="RETURNED">Returned for Correction</option>
        </AppSelect>
      </AppFilterBar>

      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading submissions...</div>
          ) : submissions.length === 0 ? (
            <AppEmptyState
              title="No timesheet submissions found"
              description="Submitted consultant timesheets will appear here for review."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Consultant</th>
                    <th className="px-4 py-3">Reporting Date</th>
                    <th className="px-4 py-3">Activities</th>
                    <th className="px-4 py-3">Daily Total</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {submissions.map((sub) => (
                    <tr key={sub.id} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {sub.consultant_name || sub.consultant_user_id}
                      </td>
                      <td className="px-4 py-3">{sub.reporting_date}</td>
                      <td className="px-4 py-3">{sub.total_entries}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatDurationHoursMinutes(sub.total_minutes)}
                      </td>
                      <td className="px-4 py-3">
                        <TimesheetStatusBadge status={sub.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedSub(sub)}
                          >
                            <Eye className="h-3.5 w-3.5 mr-1" />
                            Review
                          </Button>
                          {sub.status === 'SUBMITTED' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="border-rose-300 text-rose-700 hover:bg-rose-50"
                                onClick={() => setReturnSub(sub)}
                                disabled={actionBusy}
                              >
                                <RotateCcw className="h-3.5 w-3.5 mr-1" />
                                RETURN FOR CORRECTION
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                                onClick={() => handleReview(sub.id, 'APPROVE')}
                                disabled={actionBusy}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                APPROVE
                              </Button>
                            </>
                          )}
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

      {/* Review Details Modal */}
      {selectedSub && (
        <Modal
          isOpen={Boolean(selectedSub)}
          onClose={() => setSelectedSub(null)}
          title={`Timesheet Review — ${selectedSub.consultant_name || ''} (${selectedSub.reporting_date})`}
          className="max-w-4xl"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-50 p-3 rounded-lg text-xs">
              <div>
                Daily Total:{' '}
                <strong className="text-slate-900">
                  {formatDurationHoursMinutes(selectedSub.total_minutes)}
                </strong>{' '}
                ({selectedSub.total_entries} activities)
              </div>
              <TimesheetStatusBadge status={selectedSub.status} />
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-3 py-2">Activity</th>
                    <th className="px-3 py-2">Student / Ticket</th>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Duration</th>
                    <th className="px-3 py-2">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(selectedSub.entries || []).map((e) => (
                    <tr key={e.id}>
                      <td className="px-3 py-2 font-medium">
                        {getActivityTypeLabel(e.activity_type)}
                      </td>
                      <td className="px-3 py-2">
                        <div>{e.student_name || 'Internal'}</div>
                        {e.ticket_number && (
                          <div className="text-[11px] text-[#0A6ED1]">{e.ticket_number}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {formatIstTimeDisplay(e.start_time_ist)} – {formatIstTimeDisplay(e.end_time_ist)}
                      </td>
                      <td className="px-3 py-2 font-semibold">
                        {formatDurationCompact(e.duration_minutes)}
                      </td>
                      <td className="px-3 py-2 max-w-xs truncate">{e.description || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selectedSub.status === 'SUBMITTED' && (
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="border-rose-300 text-rose-700 hover:bg-rose-50"
                  onClick={() => setReturnSub(selectedSub)}
                  disabled={actionBusy}
                >
                  RETURN FOR CORRECTION
                </Button>
                <Button
                  type="button"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={() => handleReview(selectedSub.id, 'APPROVE')}
                  disabled={actionBusy}
                >
                  APPROVE
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Return Reason Modal */}
      {returnSub && (
        <Modal
          isOpen={Boolean(returnSub)}
          onClose={() => {
            setReturnSub(null);
            setReturnReason('');
          }}
          title="Return Timesheet for Correction"
        >
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Provide a clear reason for returning{' '}
              <strong>{returnSub.consultant_name || 'Consultant'}</strong>&apos;s timesheet for{' '}
              <strong>{returnSub.reporting_date}</strong>.
            </p>
            <textarea
              rows={3}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Enter correction reason (mandatory)..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setReturnSub(null);
                  setReturnReason('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-rose-600 hover:bg-rose-700 text-white"
                disabled={!returnReason.trim() || actionBusy}
                onClick={() => handleReview(returnSub.id, 'RETURN', returnReason)}
              >
                Confirm Return
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </AppPageContainer>
  );
}
