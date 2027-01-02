'use client';

import * as React from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppPageContainer, AppPageHeader, AppEmptyState, AppErrorState } from '@/components/ui/app-design-system';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate } from '@/lib/utils/formatters';
import type { StudentAccessRejoinCase } from '@/types';

export default function PendingChecklistRemovalPage() {
  const { role, isLoading: authLoading } = useAuth();
  const toast = useToast();
  const [cases, setCases] = React.useState<StudentAccessRejoinCase[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);
  const [removingId, setRemovingId] = React.useState<string | null>(null);

  const canAccess = role === 'onboarding_team' || role === 'super_admin';

  const loadPendingRemovals = React.useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/rejoin-cases?view=pending_checklist_removal', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load pending checklist removals.');
      }
      setCases(Array.isArray(data.cases) ? data.cases : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load pending checklist removal tasks.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!authLoading && canAccess) {
        void loadPendingRemovals(false);
      } else if (!authLoading) {
        setLoading(false);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authLoading, canAccess, loadPendingRemovals]);

  const handleRemoveChecklist = async (rc: StudentAccessRejoinCase) => {
    setRemovingId(rc.id);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/rejoin-cases/${encodeURIComponent(rc.id)}/remove-checklist`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to remove active checklist.');
      }
      const msg = `${rc.student_name} removed from active checklist and transferred to Sales Wants to Rejoin.`;
      setSuccessMsg(msg);
      toast.success('Checklist removal completed', msg);
      await loadPendingRemovals(true);
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to complete checklist removal.';
      setError(errMsg);
      toast.error('Checklist removal failed', errMsg);
    } finally {
      setRemovingId(null);
    }
  };

  if (!authLoading && !canAccess) {
    return (
      <AppPageContainer>
        <AppErrorState
          title="Access Denied"
          message="Only Onboarding Team or Super Admin can access Pending Checklist Removal."
        />
      </AppPageContainer>
    );
  }

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Pending Checklist Removal"
        description="Revoked students awaiting active onboarding checklist removal before transfer to Sales Wants to Rejoin."
        icon={ShieldAlert}
        badge={
          <Badge variant="warning" className="text-xs">
            {cases.length} Pending
          </Badge>
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadPendingRemovals(true)}
            disabled={loading || refreshing}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
        }
      />

      {successMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 font-bold px-1"
          >
            ×
          </button>
        </div>
      )}

      {error && (
        <AppErrorState
          title="Error loading checklist removal queue"
          message={error}
          onRetry={() => void loadPendingRemovals(true)}
        />
      )}

      <Card className="border-slate-200 overflow-hidden">
        <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <span>Revoked Students Awaiting Checklist Removal ({cases.length})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
              Loading pending checklist removal tasks...
            </div>
          ) : cases.length === 0 ? (
            <AppEmptyState
              icon={CheckCircle2}
              title="No pending checklist removal tasks"
              description="When Sales revokes a student's portal access, they will appear here for checklist removal."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-3.5 py-2.5">Student Name</th>
                    <th className="px-3.5 py-2.5">Mobile Number</th>
                    <th className="px-3.5 py-2.5">Institute</th>
                    <th className="px-3.5 py-2.5">Course</th>
                    <th className="px-3.5 py-2.5">Sales Person</th>
                    <th className="px-3.5 py-2.5">Revoked Date</th>
                    <th className="px-3.5 py-2.5">Rejoin Date</th>
                    <th className="px-3.5 py-2.5">Note</th>
                    <th className="px-3.5 py-2.5">Checklist Status</th>
                    <th className="px-3.5 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {cases.map((rc) => {
                    const isBusy = removingId === rc.id;
                    const hasActive = rc.has_active_checklist !== false;
                    return (
                      <tr key={rc.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                          {rc.student_name}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {rc.mobile_number || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {rc.institute_name || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {rc.course_name || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {rc.revoked_by_name || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 whitespace-nowrap">
                          {formatDate(rc.revoked_at)}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {rc.planned_rejoin_date ? formatDate(rc.planned_rejoin_date) : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 max-w-[180px] truncate" title={rc.revoke_note || ''}>
                          {rc.revoke_note || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <Badge variant={hasActive ? 'warning' : 'secondary'} className="text-[10px]">
                            {rc.checklist_status_label || (hasActive ? 'Active Checklist' : 'No Active Checklist')}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="sap"
                            disabled={isBusy}
                            onClick={() => void handleRemoveChecklist(rc)}
                            className="h-7 px-2.5 text-xs"
                          >
                            {isBusy
                              ? 'Processing...'
                              : hasActive
                                ? 'Remove from Active Checklist'
                                : 'Mark Checklist Cleared'}
                          </Button>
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
    </AppPageContainer>
  );
}
