'use client';

import * as React from 'react';
import {
  CalendarPlus,
  CalendarDays,
  CheckCircle2,
  Clock,
  XCircle,
  Ban,
  Eye,
  ShieldAlert,
  CalendarCheck,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { getKolkataTodayYmd, isValidYmd } from '@/lib/utils/kolkata-date';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type {
  HalfDaySession,
  HolidayRecord,
  InstituteBrand,
  LeaveType,
  StaffLeaveRequest,
} from '@/types';

const LEAVE_TYPES: Array<{ value: LeaveType; label: string }> = [
  { value: 'CASUAL', label: 'Casual Leave' },
  { value: 'SICK', label: 'Sick Leave' },
  { value: 'EARNED', label: 'Earned Leave' },
  { value: 'UNPAID', label: 'Unpaid Leave' },
  { value: 'OTHER', label: 'Other' },
];

export default function MyLeavesPage() {
  const { user, role } = useAuth();
  const toast = useToast();
  const isStudent = role === 'student';

  const [leaves, setLeaves] = React.useState<StaffLeaveRequest[]>([]);
  const [allOwnLeaves, setAllOwnLeaves] = React.useState<StaffLeaveRequest[]>([]);
  const [holidays, setHolidays] = React.useState<HolidayRecord[]>([]);
  const [institutes, setInstitutes] = React.useState<InstituteBrand[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [totalItems, setTotalItems] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);

  const [statusFilter, setStatusFilter] = React.useState('ALL');
  const [search, setSearch] = React.useState('');

  // Apply Leave Modal
  const [applyOpen, setApplyOpen] = React.useState(false);
  const [leaveType, setLeaveType] = React.useState<LeaveType>('CASUAL');
  const [fromDate, setFromDate] = React.useState(() => getKolkataTodayYmd());
  const [toDate, setToDate] = React.useState(() => getKolkataTodayYmd());
  const [isHalfDay, setIsHalfDay] = React.useState(false);
  const [halfDaySession, setHalfDaySession] = React.useState<HalfDaySession>('FIRST_HALF');
  const [reason, setReason] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  // Details & Cancel Modals
  const [detailLeave, setDetailLeave] = React.useState<StaffLeaveRequest | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<StaffLeaveRequest | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [cancelling, setCancelling] = React.useState(false);

  const loadLeaves = React.useCallback(async () => {
    if (isStudent) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const sp = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (statusFilter !== 'ALL') sp.set('status', statusFilter);

      const [listRes, summaryRes] = await Promise.all([
        fetch(`/api/staff/leaves?${sp.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch(`/api/staff/leaves?page=1&page_size=100`, { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      const listJson = await listRes.json();
      const summaryJson = await summaryRes.json();

      if (listRes.ok && listJson.success) {
        setLeaves(listJson.leaves || []);
        setTotalItems(listJson.pagination?.totalItems || 0);
        setTotalPages(listJson.pagination?.totalPages || 1);
      }
      if (summaryRes.ok && summaryJson.success) {
        setAllOwnLeaves(summaryJson.leaves || []);
      }
    } catch {
      toast.error('Failed to load your leave applications.');
    } finally {
      setLoading(false);
    }
  }, [isStudent, page, pageSize, statusFilter, toast]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLeaves();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLeaves]);

  React.useEffect(() => {
    if (isStudent) return;
    Promise.all([
      fetch('/api/holidays', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()),
      fetch('/api/settings/institutes?active_only=true', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json()),
    ])
      .then(([hJson, iJson]) => {
        if (hJson?.success) setHolidays(hJson.holidays || []);
        if (iJson?.success) setInstitutes(iJson.institutes || []);
      })
      .catch(() => {});
  }, [isStudent]);

  const instituteNameMap = React.useMemo(
    () => new Map(institutes.map((i) => [i.id, i.name])),
    [institutes]
  );

  // Preview calculated leave days excluding holidays and automatic Sunday Weekly Offs
  const durationPreview = React.useMemo(() => {
    if (!isValidYmd(fromDate) || !isValidYmd(toDate) || fromDate > toDate) {
      return { days: 0, excludedHolidays: [] as HolidayRecord[], excludedSundays: 0 };
    }
    const holidayMap = new Map(
      holidays.filter((h) => h.category !== 'WEEKLY_OFF').map((h) => [h.holiday_date, h])
    );
    if (isHalfDay) {
      const [y, m, d] = fromDate.split('-').map(Number);
      const isSun = new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
      if (fromDate !== toDate || holidayMap.has(fromDate) || isSun) {
        return {
          days: 0,
          excludedHolidays: holidayMap.has(fromDate) ? [holidayMap.get(fromDate)!] : [],
          excludedSundays: isSun ? 1 : 0,
        };
      }
      return { days: 0.5, excludedHolidays: [] as HolidayRecord[], excludedSundays: 0 };
    }

    const [sy, sm, sd] = fromDate.split('-').map(Number);
    const [ey, em, ed] = toDate.split('-').map(Number);
    const startUtc = Date.UTC(sy, sm - 1, sd);
    const endUtc = Date.UTC(ey, em - 1, ed);
    let count = 0;
    let excludedSundays = 0;
    const excluded: HolidayRecord[] = [];
    for (let t = startUtc; t <= endUtc; t += 86400000) {
      const dt = new Date(t);
      const ymd = dt.toISOString().slice(0, 10);
      const isSun = dt.getUTCDay() === 0;
      const hol = holidayMap.get(ymd);
      if (hol) {
        excluded.push(hol);
        continue;
      }
      if (isSun) {
        excludedSundays += 1;
        continue;
      }
      count += 1;
    }
    return { days: count, excludedHolidays: excluded, excludedSundays };
  }, [fromDate, toDate, isHalfDay, holidays]);

  const kpis = React.useMemo(() => {
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let cancelled = 0;
    let approvedDays = 0;
    for (const l of allOwnLeaves) {
      if (l.status === 'APPROVED') {
        approved += 1;
        approvedDays += l.total_days;
      } else if (l.status === 'PENDING') pending += 1;
      else if (l.status === 'REJECTED') rejected += 1;
      else if (l.status === 'CANCELLED') cancelled += 1;
    }
    return {
      total: allOwnLeaves.length,
      approved,
      pending,
      rejected,
      cancelled,
      approvedDays,
    };
  }, [allOwnLeaves]);

  const filteredLeaves = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leaves;
    return leaves.filter((l) =>
      `${l.id} ${l.leave_type} ${l.reason} ${l.from_date} ${l.to_date} ${l.status}`
        .toLowerCase()
        .includes(q)
    );
  }, [leaves, search]);

  if (isStudent) {
    return (
      <AppPageContainer>
        <AppEmptyState
          icon={ShieldAlert}
          title="Access Denied"
          description="Students do not have access to Staff Leave Management."
        />
      </AppPageContainer>
    );
  }

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/staff/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          leave_type: leaveType,
          from_date: fromDate,
          to_date: isHalfDay ? fromDate : toDate,
          is_half_day: isHalfDay,
          half_day_session: isHalfDay ? halfDaySession : null,
          reason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to submit leave application.');
      }
      toast.success('Leave application submitted successfully.');
      setApplyOpen(false);
      setReason('');
      setIsHalfDay(false);
      loadLeaves();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to submit leave application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/staff/leaves/${cancelTarget.id}/cancel`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ cancellation_reason: cancelReason || null }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to cancel leave.');
      }
      toast.success('Pending leave application cancelled.');
      setCancelTarget(null);
      setCancelReason('');
      loadLeaves();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to cancel leave.');
    } finally {
      setCancelling(false);
    }
  };

  const userInstituteLabel = user?.institute_id
    ? instituteNameMap.get(user.institute_id) || user.institute_id
    : 'All Institutes';

  return (
    <AppPageContainer>
      <AppPageHeader
        title="My Leaves"
        description="Apply for leave, track approval status, and review your leave history."
        icon={CalendarDays}
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => setApplyOpen(true)}
            className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
          >
            <CalendarPlus className="h-4 w-4 mr-1.5" />
            Apply Leave
          </Button>
        }
      />

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <AppStatCard label="Total Applications" value={kpis.total} accent="sap" icon={CalendarDays} />
        <AppStatCard label="Approved Leaves" value={kpis.approved} accent="emerald" icon={CheckCircle2} />
        <AppStatCard label="Pending Approvals" value={kpis.pending} accent="amber" icon={Clock} />
        <AppStatCard label="Rejected Leaves" value={kpis.rejected} accent="rose" icon={XCircle} />
        <AppStatCard label="Cancelled Leaves" value={kpis.cancelled} accent="slate" icon={Ban} />
        <AppStatCard label="Approved Leave Days" value={kpis.approvedDays} accent="indigo" icon={CalendarCheck} />
      </div>

      <AppFilterBar>
        <AppSearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search leave type, reason, dates..."
          className="flex-1 min-w-[220px]"
        />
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
      </AppFilterBar>

      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading leave applications...</div>
          ) : filteredLeaves.length === 0 ? (
            <AppEmptyState
              title="No leave applications found"
              description="Click Apply Leave to submit a new leave request."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Application ID</th>
                    <th className="px-4 py-3">Applied Date</th>
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3">From Date</th>
                    <th className="px-4 py-3">To Date</th>
                    <th className="px-4 py-3">Total Days</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Approved / Rejected By</th>
                    <th className="px-4 py-3">Decision Date</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {filteredLeaves.map((leave) => (
                    <tr key={leave.id} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-3 font-mono font-semibold text-slate-700">
                        {leave.id.slice(0, 8).toUpperCase()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{leave.created_at.slice(0, 10)}</td>
                      <td className="px-4 py-3 font-medium">{leave.leave_type}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{leave.from_date}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{leave.to_date}</td>
                      <td className="px-4 py-3 font-semibold">{leave.total_days}</td>
                      <td className="px-4 py-3 max-w-[200px] truncate">{leave.reason}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <LeaveStatusBadge status={leave.status} />
                      </td>
                      <td className="px-4 py-3">{leave.reviewed_by_name || '—'}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {leave.reviewed_at ? leave.reviewed_at.slice(0, 10) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailLeave(leave)}
                            title="View Details"
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          {leave.status === 'PENDING' && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setCancelTarget(leave)}
                              className="h-7 px-2 text-[11px] border-rose-200 text-rose-700 hover:bg-rose-50"
                            >
                              Cancel
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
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

      {/* Apply Leave Modal */}
      {applyOpen && (
        <Modal
          isOpen={applyOpen}
          onClose={() => setApplyOpen(false)}
          title="Apply for Leave"
          className="max-w-2xl"
        >
          <form onSubmit={handleApplySubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Employee Name
                </label>
                <Input value={user?.full_name || ''} readOnly disabled className="bg-slate-50" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Employee Role
                </label>
                <Input value={getRoleLabel(role)} readOnly disabled className="bg-slate-50" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Institute
                </label>
                <Input value={userInstituteLabel} readOnly disabled className="bg-slate-50" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Leave Type <span className="text-rose-500">*</span>
                </label>
                <select
                  value={leaveType}
                  onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
                >
                  {LEAVE_TYPES.map((lt) => (
                    <option key={lt.value} value={lt.value}>
                      {lt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  From Date <span className="text-rose-500">*</span>
                </label>
                <Input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                    if (isHalfDay || e.target.value > toDate) setToDate(e.target.value);
                  }}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  To Date <span className="text-rose-500">*</span>
                </label>
                <Input
                  type="date"
                  value={isHalfDay ? fromDate : toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  disabled={isHalfDay}
                  min={fromDate}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Day Mode
                </label>
                <select
                  value={isHalfDay ? 'HALF' : 'FULL'}
                  onChange={(e) => {
                    const half = e.target.value === 'HALF';
                    setIsHalfDay(half);
                    if (half) setToDate(fromDate);
                  }}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
                >
                  <option value="FULL">Full Day(s)</option>
                  <option value="HALF">Half Day</option>
                </select>
              </div>
              {isHalfDay && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Half-Day Session
                  </label>
                  <select
                    value={halfDaySession}
                    onChange={(e) => setHalfDaySession(e.target.value as HalfDaySession)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
                  >
                    <option value="FIRST_HALF">First Half</option>
                    <option value="SECOND_HALF">Second Half</option>
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Total Leave Days
                </label>
                <div className="h-10 px-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center text-sm font-bold text-slate-900">
                  {durationPreview.days} {durationPreview.days === 1 ? 'day' : 'days'}
                </div>
              </div>
            </div>

            {(durationPreview.excludedHolidays.length > 0 || durationPreview.excludedSundays > 0) && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 space-y-0.5">
                {durationPreview.excludedHolidays.length > 0 && (
                  <p>
                    Excluded Holiday(s):{' '}
                    {durationPreview.excludedHolidays
                      .map((h) => `${h.name} (${h.holiday_date})`)
                      .join(', ')}
                  </p>
                )}
                {durationPreview.excludedSundays > 0 && (
                  <p>
                    Excluded Sunday Weekly Off(s): {durationPreview.excludedSundays} day(s)
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Leave Reason <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Provide a clear reason for your leave..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setApplyOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submitting || durationPreview.days <= 0}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
              >
                {submitting ? 'Submitting...' : 'Submit Application'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Cancel Pending Leave Modal */}
      {cancelTarget && (
        <Modal
          isOpen={Boolean(cancelTarget)}
          onClose={() => {
            setCancelTarget(null);
            setCancelReason('');
          }}
          title="Cancel Pending Leave Application"
        >
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              Cancel your <strong>{cancelTarget.leave_type}</strong> leave from{' '}
              <strong>{cancelTarget.from_date}</strong> to <strong>{cancelTarget.to_date}</strong>?
            </p>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional cancellation reason..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Keep Leave
              </Button>
              <Button
                type="button"
                className="bg-rose-600 hover:bg-rose-700 text-white"
                onClick={handleConfirmCancel}
                disabled={cancelling}
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Leave Application Details Modal */}
      <LeaveDetailsModal
        leave={detailLeave}
        instituteName={detailLeave?.institute_id ? instituteNameMap.get(detailLeave.institute_id) : undefined}
        onClose={() => setDetailLeave(null)}
      />
    </AppPageContainer>
  );
}
