'use client';

import * as React from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Users,
  CalendarCheck,
  CalendarClock,
  Eye,
  ShieldAlert,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import {
  AppPageContainer,
  AppPageHeader,
  AppStatCard,
  AppFilterBar,
  AppSearchInput,
  AppSelect,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { LeaveDetailsModal, LeaveStatusBadge } from '@/components/leaves/leave-details-modal';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { InstituteBrand, StaffLeaveRequest } from '@/types';

export default function AdminLeaveApprovalsPage() {
  const { user, role } = useAuth();
  const toast = useToast();
  const isManager = role === 'admin' || role === 'super_admin';

  const [leaves, setLeaves] = React.useState<StaffLeaveRequest[]>([]);
  const [summary, setSummary] = React.useState<any>(null);
  const [institutes, setInstitutes] = React.useState<InstituteBrand[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [totalItems, setTotalItems] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);

  // Filters
  const [instituteFilter, setInstituteFilter] = React.useState('ALL');
  const [employeeSearch, setEmployeeSearch] = React.useState('');
  const [roleFilter, setRoleFilter] = React.useState('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = React.useState('ALL');
  const [statusFilter, setStatusFilter] = React.useState('PENDING');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  // Dialogs
  const [detailLeave, setDetailLeave] = React.useState<StaffLeaveRequest | null>(null);
  const [approveTarget, setApproveTarget] = React.useState<StaffLeaveRequest | null>(null);
  const [approveRemarks, setApproveRemarks] = React.useState('');
  const [rejectTarget, setRejectTarget] = React.useState<StaffLeaveRequest | null>(null);
  const [rejectRemarks, setRejectRemarks] = React.useState('');
  const [actionBusy, setActionBusy] = React.useState(false);

  const loadData = React.useCallback(async () => {
    if (!isManager) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const sp = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (instituteFilter !== 'ALL') sp.set('institute_id', instituteFilter);
      if (leaveTypeFilter !== 'ALL') sp.set('leave_type', leaveTypeFilter);
      if (statusFilter !== 'ALL') sp.set('status', statusFilter);
      if (fromDate) sp.set('from_date', fromDate);
      if (toDate) sp.set('to_date', toDate);

      const [listRes, sumRes] = await Promise.all([
        fetch(`/api/admin/leaves?${sp.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch('/api/admin/leaves/summary', { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      const [listJson, sumJson] = await Promise.all([
        listRes.json(),
        sumRes.json(),
      ]);

      if (listRes.ok && listJson.success) {
        setLeaves(listJson.leaves || []);
        setTotalItems(listJson.pagination?.totalItems || 0);
        setTotalPages(listJson.pagination?.totalPages || 1);
      }
      if (sumRes.ok && sumJson.success) {
        setSummary(sumJson.summary);
      }
    } catch {
      toast.error('Failed to load leave approvals.');
    } finally {
      setLoading(false);
    }
  }, [
    isManager,
    page,
    pageSize,
    instituteFilter,
    leaveTypeFilter,
    statusFilter,
    fromDate,
    toDate,
    toast,
  ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  React.useEffect(() => {
    if (!isManager) return;
    fetch('/api/settings/institutes?active_only=true', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setInstitutes(d.institutes || []);
      })
      .catch(() => {});
  }, [isManager]);

  const instituteNameMap = React.useMemo(
    () => new Map(institutes.map((i) => [i.id, i.name])),
    [institutes]
  );

  const visibleLeaves = React.useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    return leaves.filter((l) => {
      if (roleFilter !== 'ALL' && l.employee_role !== roleFilter) return false;
      if (q && !`${l.employee_name} ${l.reason} ${l.id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [leaves, employeeSearch, roleFilter]);

  if (!isManager) {
    return (
      <AppPageContainer>
        <AppEmptyState
          icon={ShieldAlert}
          title="Management Access Required"
          description="Only authorized Admin or Super Admin users can access Leave Approvals."
        />
      </AppPageContainer>
    );
  }

  const handleConfirmApprove = async () => {
    if (!approveTarget || actionBusy) return;
    setActionBusy(true);
    try {
      const res = await fetch(`/api/admin/leaves/${approveTarget.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ remarks: approveRemarks || null }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Approval failed.');
      }
      toast.success('Leave application approved.');
      setApproveTarget(null);
      setApproveRemarks('');
      loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to approve leave.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget || actionBusy || !rejectRemarks.trim()) return;
    setActionBusy(true);
    try {
      const res = await fetch(`/api/admin/leaves/${rejectTarget.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ remarks: rejectRemarks }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Rejection failed.');
      }
      toast.success('Leave application rejected.');
      setRejectTarget(null);
      setRejectRemarks('');
      loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to reject leave.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Leave Approvals"
        description="Review, approve, or reject staff leave applications within your authorized scope."
        icon={CheckCircle2}
      />

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <AppStatCard label="Pending Approvals" value={summary?.pendingCount ?? 0} accent="amber" icon={Clock} />
        <AppStatCard label="Staff on Leave Today" value={summary?.staffOnLeaveToday ?? 0} accent="blue" icon={Users} />
        <AppStatCard label="Approved This Month" value={summary?.approvedThisMonth ?? 0} accent="emerald" icon={CheckCircle2} />
        <AppStatCard label="Rejected This Month" value={summary?.rejectedThisMonth ?? 0} accent="rose" icon={XCircle} />
        <AppStatCard label="Upcoming Approved" value={summary?.upcomingApprovedCount ?? 0} accent="indigo" icon={CalendarClock} />
        <AppStatCard label="Approved Leave Days" value={summary?.totalApprovedDays ?? 0} accent="sap" icon={CalendarCheck} />
      </div>

      <AppFilterBar>
        <AppSearchInput
          value={employeeSearch}
          onChange={setEmployeeSearch}
          placeholder="Search employee name or reason..."
          className="flex-1 min-w-[200px]"
        />
        <AppSelect
          value={instituteFilter}
          onChange={(e) => {
            setInstituteFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by institute"
        >
          <option value="ALL">All Institutes</option>
          {institutes.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          aria-label="Filter by role"
        >
          <option value="ALL">All Roles</option>
          <option value="trainer">Trainer</option>
          <option value="consultant">Consultant</option>
          <option value="counsellor">Counsellor</option>
          <option value="accountant">Accountant</option>
          <option value="support">Support</option>
          <option value="onboarding_team">Onboarding Team</option>
          <option value="placement_coordinator">Placement</option>
          <option value="admin">Admin</option>
        </AppSelect>
        <AppSelect
          value={leaveTypeFilter}
          onChange={(e) => {
            setLeaveTypeFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by leave type"
        >
          <option value="ALL">All Leave Types</option>
          <option value="CASUAL">Casual</option>
          <option value="SICK">Sick</option>
          <option value="EARNED">Earned</option>
          <option value="UNPAID">Unpaid</option>
          <option value="OTHER">Other</option>
        </AppSelect>
        <AppSelect
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by status"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
        </AppSelect>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs"
          aria-label="From date"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs"
          aria-label="To date"
        />
      </AppFilterBar>

      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading staff leave applications...</div>
          ) : visibleLeaves.length === 0 ? (
            <AppEmptyState
              title="No leave applications found"
              description="Matching staff leave requests will appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Employee Name</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Institute</th>
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3">From Date</th>
                    <th className="px-4 py-3">To Date</th>
                    <th className="px-4 py-3">Total Days</th>
                    <th className="px-4 py-3">Applied Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {visibleLeaves.map((leave) => {
                    const isOwn = leave.employee_id === user?.id;
                    const canReview = leave.status === 'PENDING' && !isOwn;
                    return (
                      <tr key={leave.id} className={APP_UI_TOKENS.tableRow}>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {leave.employee_name}
                        </td>
                        <td className="px-4 py-3">{getRoleLabel(leave.employee_role)}</td>
                        <td className="px-4 py-3">
                          {leave.institute_id
                            ? instituteNameMap.get(leave.institute_id) || leave.institute_id
                            : 'All Institutes'}
                        </td>
                        <td className="px-4 py-3 font-medium">{leave.leave_type}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{leave.from_date}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{leave.to_date}</td>
                        <td className="px-4 py-3 font-semibold">{leave.total_days}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {leave.created_at.slice(0, 10)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <LeaveStatusBadge status={leave.status} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailLeave(leave)}
                              title="View Details"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canReview && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-2.5 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white"
                                  onClick={() => setApproveTarget(leave)}
                                >
                                  Approve
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2.5 text-[11px] border-rose-300 text-rose-700 hover:bg-rose-50"
                                  onClick={() => setRejectTarget(leave)}
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalItems > pageSize && (
            <div className="p-4 border-t border-slate-100">
              <Pagination
                page={page}
                totalItems={totalItems}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(ps) => {
                  setPageSize(ps);
                  setPage(1);
                }}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Approve Leave Dialog */}
      {approveTarget && (
        <Modal
          isOpen={Boolean(approveTarget)}
          onClose={() => {
            setApproveTarget(null);
            setApproveRemarks('');
          }}
          title="Approve Leave Request"
        >
          <div className="space-y-4 text-sm text-slate-700">
            <div className="rounded-lg bg-slate-50 p-3 border border-slate-200 text-xs space-y-1">
              <p>
                <strong>Employee:</strong> {approveTarget.employee_name} (
                {getRoleLabel(approveTarget.employee_role)})
              </p>
              <p>
                <strong>Dates:</strong> {approveTarget.from_date} to {approveTarget.to_date} (
                {approveTarget.total_days} days)
              </p>
              <p>
                <strong>Type:</strong> {approveTarget.leave_type}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Approval Remarks (Optional)
              </label>
              <textarea
                rows={2}
                value={approveRemarks}
                onChange={(e) => setApproveRemarks(e.target.value)}
                placeholder="Optional approval note..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setApproveTarget(null)}
                disabled={actionBusy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleConfirmApprove}
                disabled={actionBusy}
              >
                {actionBusy ? 'Approving...' : 'Confirm Approve'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Reject Leave Dialog */}
      {rejectTarget && (
        <Modal
          isOpen={Boolean(rejectTarget)}
          onClose={() => {
            setRejectTarget(null);
            setRejectRemarks('');
          }}
          title="Reject Leave Request"
        >
          <div className="space-y-4 text-sm text-slate-700">
            <div className="rounded-lg bg-slate-50 p-3 border border-slate-200 text-xs space-y-1">
              <p>
                <strong>Employee:</strong> {rejectTarget.employee_name} (
                {getRoleLabel(rejectTarget.employee_role)})
              </p>
              <p>
                <strong>Dates:</strong> {rejectTarget.from_date} to {rejectTarget.to_date} (
                {rejectTarget.total_days} days)
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Rejection Remarks <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={rejectRemarks}
                onChange={(e) => setRejectRemarks(e.target.value)}
                placeholder="Provide mandatory reason for rejecting this leave..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRejectTarget(null)}
                disabled={actionBusy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-rose-600 hover:bg-rose-700 text-white"
                onClick={handleConfirmReject}
                disabled={actionBusy || !rejectRemarks.trim()}
              >
                {actionBusy ? 'Rejecting...' : 'Confirm Reject'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      <LeaveDetailsModal
        leave={detailLeave}
        instituteName={detailLeave?.institute_id ? instituteNameMap.get(detailLeave.institute_id) : undefined}
        onClose={() => setDetailLeave(null)}
      />
    </AppPageContainer>
  );
}
