'use client';

import * as React from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppPageContainer, AppPageHeader, AppEmptyState, AppErrorState } from '@/components/ui/app-design-system';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate } from '@/lib/utils/formatters';
import type { StudentAccessRejoinCase } from '@/types';

export default function AccessRevocationPage() {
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
        throw new Error(data?.error || 'Failed to load access revocation queue.');
      }
      setCases(Array.isArray(data.cases) ? data.cases : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load access revocation tasks.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canAccess) {
      void loadPendingRemovals(false);
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canAccess, loadPendingRemovals]);

  const handleConfirmRevocation = async (rc: StudentAccessRejoinCase) => {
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
        throw new Error(json?.error || 'Failed to complete access revocation.');
      }
      const msg = `${rc.student_name} access terminated and moved to Rejoin Queue.`;
      setSuccessMsg(msg);
      toast.success('Access revocation completed', msg);
      await loadPendingRemovals(true);
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to complete access revocation.';
      setError(errMsg);
      toast.error('Access revocation failed', errMsg);
    } finally {
      setRemovingId(null);
    }
  };

  if (!authLoading && !canAccess) {
    return (
      <AppPageContainer>
        <AppErrorState
          title="Access Denied"
          message="Only Onboarding Team or Super Admin can access Access Revocation."
        />
      </AppPageContainer>
    );
  }

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Access Revocation"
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
          title="Error loading access revocation queue"
          message={error}
          onRetry={() => void loadPendingRemovals(true)}
        />
      )}

      <Card className="border-slate-200 overflow-hidden">
        <CardContent className="p-0">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
              Loading pending access revocations...
            </div>
          ) : cases.length === 0 ? (
            <AppEmptyState
              icon={CheckCircle2}
              title="No pending access revocations"
              description="Students whose portal access is revoked by Sales will appear here for termination."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[10px] text-slate-600 uppercase border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-3.5 py-2.5">Student</th>
                    <th className="px-3.5 py-2.5">Course</th>
                    <th className="px-3.5 py-2.5">Revoked By</th>
                    <th className="px-3.5 py-2.5">Reason / Note</th>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {cases.map((rc) => {
                    const isBusy = removingId === rc.id;
                    const hasActive = rc.has_active_checklist !== false;
                    return (
                      <tr key={rc.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-3.5 py-2">
                          <p className="font-semibold text-slate-900 leading-tight">{rc.student_name}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 leading-tight">
                            <span>{rc.mobile_number || '—'}</span>
                            {rc.institute_name && (
                              <>
                                <span className="text-slate-300">•</span>
                                <span>{rc.institute_name}</span>
                              </>
                            )}
                          </p>
                        </td>
                        <td className="px-3.5 py-2 text-slate-700 font-medium">
                          {rc.course_name || '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <p className="font-medium text-slate-800 leading-tight">
                            {rc.revoked_by_name || '—'}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                            {formatDate(rc.revoked_at)}
                            {rc.planned_rejoin_date ? ` • Rejoin: ${formatDate(rc.planned_rejoin_date)}` : ''}
                          </p>
                        </td>
                        <td className="px-3.5 py-2 text-slate-600 max-w-[260px] leading-snug">
                          {rc.revoke_note || '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <Badge variant={hasActive ? 'warning' : 'secondary'} className="text-[10px]">
                            {hasActive ? 'Active Access' : 'Access Cleared'}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="sap"
                            disabled={isBusy}
                            onClick={() => void handleConfirmRevocation(rc)}
                            className="h-7 px-3 text-[11px]"
                          >
                            {isBusy
                              ? 'Processing...'
                              : hasActive
                                ? 'Confirm Revocation'
                                : 'Mark Cleared'}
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
