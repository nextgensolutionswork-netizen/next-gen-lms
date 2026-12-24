'use client';

import * as React from 'react';
import { Clock, CheckCircle2, XCircle, Ban, User } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Badge } from '@/components/ui/badge';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { LeaveStatus, StaffLeaveRequest } from '@/types';

const STATUS_STYLES: Record<LeaveStatus, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function LeaveStatusBadge({ status }: { status: LeaveStatus | string }) {
  const cls = STATUS_STYLES[status as LeaveStatus] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <Badge variant="outline" className={`text-[11px] font-semibold ${cls}`}>
      {status}
    </Badge>
  );
}

export function LeaveDetailsModal({
  leave,
  instituteName,
  onClose,
}: {
  leave: StaffLeaveRequest | null;
  instituteName?: string;
  onClose: () => void;
}) {
  if (!leave) return null;

  return (
    <Modal
      isOpen={Boolean(leave)}
      onClose={onClose}
      title={`Leave Application Details — ${leave.id.slice(0, 8).toUpperCase()}`}
      className="max-w-2xl"
    >
      <div className="space-y-4 text-sm text-slate-700">
        {/* Employee & Status Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 border border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-blue-100 text-[#0A6ED1] flex items-center justify-center shrink-0">
              <User className="h-4 w-4" />
            </div>
            <div>
              <p className="font-bold text-slate-900">{leave.employee_name}</p>
              <p className="text-xs text-slate-500">
                {getRoleLabel(leave.employee_role)} • {instituteName || leave.institute_id || 'All Institutes'}
              </p>
            </div>
          </div>
          <LeaveStatusBadge status={leave.status} />
        </div>

        {/* Leave Information */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-white border border-slate-200 rounded-lg p-3.5">
          <div>
            <span className="text-slate-500 block">Leave Type</span>
            <strong className="text-slate-900">{leave.leave_type}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">From Date</span>
            <strong className="text-slate-900">{leave.from_date}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">To Date</span>
            <strong className="text-slate-900">{leave.to_date}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">Duration</span>
            <strong className="text-slate-900">
              {leave.total_days} {leave.total_days === 1 ? 'day' : 'days'}
              {leave.is_half_day && leave.half_day_session
                ? ` (${leave.half_day_session === 'FIRST_HALF' ? 'First Half' : 'Second Half'})`
                : ''}
            </strong>
          </div>
          <div>
            <span className="text-slate-500 block">Applied Date</span>
            <strong className="text-slate-900">{leave.created_at.slice(0, 10)}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">Application ID</span>
            <strong className="text-slate-900 font-mono">{leave.id.slice(0, 8)}</strong>
          </div>
        </div>

        {/* Reason */}
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-1">Leave Reason</p>
          <p className="text-sm text-slate-800 bg-slate-50 rounded-lg p-3 border border-slate-200 whitespace-pre-wrap">
            {leave.reason}
          </p>
        </div>

        {/* Decision / Cancellation Details */}
        {(leave.status === 'APPROVED' || leave.status === 'REJECTED') && (
          <div
            className={`rounded-lg p-3 border text-xs space-y-1 ${
              leave.status === 'APPROVED'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : 'bg-rose-50/70 border-rose-200 text-rose-900'
            }`}
          >
            <p className="font-bold">
              {leave.status === 'APPROVED' ? 'Approved' : 'Rejected'} by{' '}
              {leave.reviewed_by_name || 'Management'} on{' '}
              {leave.reviewed_at ? leave.reviewed_at.slice(0, 10) : '—'}
            </p>
            {leave.review_remarks && <p>Remarks: {leave.review_remarks}</p>}
          </div>
        )}

        {leave.status === 'CANCELLED' && (
          <div className="rounded-lg p-3 border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-1">
            <p className="font-bold">
              Cancelled on {leave.cancelled_at ? leave.cancelled_at.slice(0, 10) : '—'}
            </p>
            {leave.cancellation_reason && <p>Reason: {leave.cancellation_reason}</p>}
          </div>
        )}

        {/* Audit Timeline */}
        <div className="pt-2 border-t border-slate-100">
          <p className="text-xs font-semibold text-slate-500 mb-2">Activity Timeline</p>
          <div className="space-y-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <Clock className="h-3.5 w-3.5 text-[#0A6ED1] shrink-0" />
              <span>
                <strong>Applied</strong> by {leave.employee_name} on {leave.created_at.slice(0, 10)}
              </span>
            </div>
            {leave.status === 'APPROVED' && (
              <div className="flex items-center gap-2 text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Approved</strong> by {leave.reviewed_by_name || 'Management'} on{' '}
                  {leave.reviewed_at?.slice(0, 10)}
                </span>
              </div>
            )}
            {leave.status === 'REJECTED' && (
              <div className="flex items-center gap-2 text-rose-700">
                <XCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Rejected</strong> by {leave.reviewed_by_name || 'Management'} on{' '}
                  {leave.reviewed_at?.slice(0, 10)}
                </span>
              </div>
            )}
            {leave.status === 'CANCELLED' && (
              <div className="flex items-center gap-2 text-slate-600">
                <Ban className="h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Cancelled</strong> by applicant on {leave.cancelled_at?.slice(0, 10)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
