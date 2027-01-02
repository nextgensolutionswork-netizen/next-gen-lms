'use client';

import * as React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  AlertCircle,
  Briefcase,
  ShieldCheck,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { formatDate } from '@/lib/utils/formatters';
import type { FinalMockPlacementEligibility } from '@/lib/utils/placement-eligibility';

interface MoveToPlacementCardProps {
  studentId: string;
  studentName: string;
  canTransfer: boolean;
  onTransferred?: () => void;
}

export function MoveToPlacementCard({
  studentId,
  studentName,
  canTransfer,
  onTransferred,
}: MoveToPlacementCardProps) {
  const [eligibility, setEligibility] = React.useState<FinalMockPlacementEligibility | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = React.useState<string | null>(null);

  const fetchEligibility = React.useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/move-to-placement`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Unable to verify placement eligibility.');
      }
      setEligibility(json.eligibility as FinalMockPlacementEligibility);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to verify placement eligibility.');
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchEligibility();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchEligibility]);

  const handleConfirmTransfer = async () => {
    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/move-to-placement`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to move student to Placement.');
      }
      setConfirmOpen(false);
      setActionSuccess(json?.message || 'Student successfully transferred to Placement.');
      await fetchEligibility();
      onTransferred?.();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to move student to Placement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Card className="border-slate-200">
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 pb-3">
          <div className="space-y-0.5">
            <CardTitle className="text-base flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-[#0A6ED1]" />
              <span>Final Mock &amp; Placement Transfer</span>
            </CardTitle>
            <p className="text-[11px] text-slate-500">
              Enrolled Students → Training Progress → Final Mock Interview → Placement Eligibility → Placement
            </p>
          </div>

          {canTransfer && eligibility && (
            <Button
              type="button"
              variant={eligibility.eligible ? 'sap' : 'outline'}
              size="sm"
              disabled={!eligibility.eligible || eligibility.alreadyTransferred || submitting}
              onClick={() => {
                setActionError(null);
                setConfirmOpen(true);
              }}
              className="text-xs flex items-center gap-1.5"
              title={eligibility.reason}
            >
              {eligibility.alreadyTransferred ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Moved to Placement</span>
                </>
              ) : (
                <>
                  <span>Move to Placement</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-3 text-xs">
          {loading ? (
            <div className="h-20 rounded-lg bg-slate-100 animate-pulse" />
          ) : loadError ? (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-between gap-2">
              <span>{loadError}</span>
              <Button variant="outline" size="sm" onClick={() => void fetchEligibility()} className="h-7 text-xs">
                Retry
              </Button>
            </div>
          ) : eligibility ? (
            <>
              {actionSuccess && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{actionSuccess}</span>
                </div>
              )}
              {actionError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-400">Final Mock Status</p>
                  <Badge
                    variant={
                      eligibility.finalMockStatus === 'Cleared'
                        ? 'success'
                        : eligibility.finalMockStatus === 'Not Cleared'
                          ? 'danger'
                          : eligibility.finalMockStatus === 'Scheduled' ||
                              eligibility.finalMockStatus === 'Reattempt'
                            ? 'info'
                            : 'secondary'
                    }
                    className="mt-1"
                  >
                    {eligibility.finalMockStatus}
                  </Badge>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-400">Final Mock Date</p>
                  <p className="font-semibold text-slate-800 mt-1">
                    {eligibility.finalMockDate ? formatDate(eligibility.finalMockDate) : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-400">Conducted By</p>
                  <p className="font-semibold text-slate-800 mt-1">
                    {eligibility.evaluatedByName || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-400">Transfer Status</p>
                  <Badge
                    variant={
                      eligibility.transferStatus === 'Transferred'
                        ? 'success'
                        : eligibility.transferStatus === 'Eligible'
                          ? 'info'
                          : 'outline'
                    }
                    className="mt-1"
                  >
                    {eligibility.transferStatus}
                  </Badge>
                </div>
              </div>

              <div
                className={`p-2.5 rounded-lg border flex items-start gap-2 ${
                  eligibility.alreadyTransferred
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                    : eligibility.eligible
                      ? 'bg-blue-50/70 border-blue-200 text-blue-800'
                      : 'bg-amber-50/70 border-amber-200 text-amber-800'
                }`}
              >
                {eligibility.alreadyTransferred ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : eligibility.eligible ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5">
                  <p className="font-medium">{eligibility.reason}</p>
                  {eligibility.finalMockRemarks && (
                    <p className="text-[11px] opacity-80">
                      Feedback: {eligibility.finalMockRemarks}
                    </p>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      <Modal
        isOpen={confirmOpen}
        onClose={() => !submitting && setConfirmOpen(false)}
        title="Confirm Move to Placement"
        description={`Transfer ${studentName} to Placement?`}
        maxWidth="md"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="sap"
              size="sm"
              disabled={submitting}
              onClick={() => void handleConfirmTransfer()}
            >
              {submitting ? 'Transferring...' : 'Confirm Transfer'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            This action will:
          </p>
          <ul className="list-disc pl-5 space-y-1">
            <li>Create a placement enrollment record marked eligible for review.</li>
            <li>Update the student&apos;s training status to <strong>Moved to Placements</strong>.</li>
            <li>Preserve all original enrolled student and mock interview history.</li>
            <li>Leave the placement status as <strong>Not Started</strong> (does not mark as Placed).</li>
          </ul>
          {actionError && (
            <p role="alert" className="text-rose-600 font-medium">
              {actionError}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
