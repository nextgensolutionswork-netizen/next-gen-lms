'use client';

import * as React from 'react';
import {
  BarChart3,
  Download,
  ShieldAlert,
  CheckCircle2,
  Clock,
  XCircle,
  Ban,
  Timer,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  AppPageContainer,
  AppPageHeader,
  AppStatCard,
  AppFilterBar,
  AppSelect,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { LeaveStatusBadge } from '@/components/leaves/leave-details-modal';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { buildCsvString } from '@/lib/utils/timesheet-utils';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { HolidayRecord, InstituteBrand } from '@/types';

type ReportTab = 'register' | 'employee' | 'institute' | 'role' | 'period' | 'holidays';

export default function AdminLeaveReportsPage() {
  const { role } = useAuth();
  const toast = useToast();
  const isManager = role === 'admin' || role === 'super_admin';

  const currentYear = React.useMemo(() => Number(getKolkataTodayYmd().slice(0, 4)), []);
  const [tab, setTab] = React.useState<ReportTab>('register');
  const [instituteFilter, setInstituteFilter] = React.useState('ALL');
  const [roleFilter, setRoleFilter] = React.useState('ALL');
  const [leaveTypeFilter, setLeaveTypeFilter] = React.useState('ALL');
  const [statusFilter, setStatusFilter] = React.useState('ALL');
  const [yearFilter, setYearFilter] = React.useState(String(currentYear));
  const [monthFilter, setMonthFilter] = React.useState('ALL');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  const [report, setReport] = React.useState<any>(null);
  const [holidays, setHolidays] = React.useState<HolidayRecord[]>([]);
  const [institutes, setInstitutes] = React.useState<InstituteBrand[]>([]);
  const [loading, setLoading] = React.useState(true);

  const loadReports = React.useCallback(async () => {
    if (!isManager) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const sp = new URLSearchParams({ reports: 'true' });
      if (instituteFilter !== 'ALL') sp.set('institute_id', instituteFilter);
      if (roleFilter !== 'ALL') sp.set('role', roleFilter);
      if (leaveTypeFilter !== 'ALL') sp.set('leave_type', leaveTypeFilter);
      if (statusFilter !== 'ALL') sp.set('status', statusFilter);
      if (yearFilter !== 'ALL') sp.set('year', yearFilter);
      if (monthFilter !== 'ALL') sp.set('month', monthFilter);
      if (fromDate) sp.set('from_date', fromDate);
      if (toDate) sp.set('to_date', toDate);

      const hParams = new URLSearchParams();
      if (yearFilter !== 'ALL') hParams.set('year', yearFilter);
      if (instituteFilter !== 'ALL') hParams.set('institute_id', instituteFilter);

      const [rRes, hRes] = await Promise.all([
        fetch(`/api/admin/leaves/summary?${sp.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch(`/api/holidays?${hParams.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      const [rJson, hJson] = await Promise.all([rRes.json(), hRes.json()]);
      if (rRes.ok && rJson.success) setReport(rJson);
      if (hRes.ok && hJson.success) setHolidays(hJson.holidays || []);
    } catch {
      toast.error('Failed to load leave reports.');
    } finally {
      setLoading(false);
    }
  }, [
    isManager,
    instituteFilter,
    roleFilter,
    leaveTypeFilter,
    statusFilter,
    yearFilter,
    monthFilter,
    fromDate,
    toDate,
    toast,
  ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadReports();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadReports]);

  React.useEffect(() => {
    if (!isManager) return;
    fetch('/api/settings/institutes?active_only=true', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) setInstitutes(d.institutes || []);
      })
      .catch(() => {});
  }, [isManager]);

  if (!isManager) {
    return (
      <AppPageContainer>
        <AppEmptyState
          icon={ShieldAlert}
          title="Management Access Required"
          description="Only authorized Admin or Super Admin users can view Leave Reports."
        />
      </AppPageContainer>
    );
  }

  const instituteNameMap = new Map(institutes.map((i) => [i.id, i.name]));

  const handleExportCsv = () => {
    if (tab === 'holidays') {
      const csv = buildCsvString(
        ['Date', 'Holiday Name', 'Category', 'Institute', 'Description'],
        holidays.map((h) => [
          h.holiday_date,
          h.name,
          h.category || 'COMPANY',
          h.institute_name || 'All Institutes',
          h.description || '—',
        ])
      );
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Holiday_Calendar_${yearFilter === 'ALL' ? currentYear : yearFilter}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const rows = report?.rows || [];
    const csv = buildCsvString(
      [
        'Employee Name',
        'Employee Role',
        'Institute',
        'Leave Type',
        'Applied Date',
        'From Date',
        'To Date',
        'Total Leave Days',
        'Duration Type',
        'Half-Day Session',
        'Application Status',
        'Decision Maker',
        'Decision Date',
        'Approval Turnaround (hrs)',
      ],
      rows.map((r: any) => [
        r.employee_name,
        getRoleLabel(r.employee_role),
        instituteNameMap.get(r.institute_id) || r.institute_id,
        r.leave_type,
        r.applied_date,
        r.from_date,
        r.to_date,
        r.total_days,
        r.duration_type,
        r.half_day_session,
        r.status,
        r.decision_maker,
        r.decision_date,
        r.turnaround_hours ?? '—',
      ])
    );
    const yr = yearFilter === 'ALL' ? currentYear : yearFilter;
    const mm = monthFilter === 'ALL' ? 'ALL' : String(monthFilter).padStart(2, '0');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Staff_Leave_Report_${yr}_${mm}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sum = report?.summary || {};

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Leave Reports"
        description="Consolidated employee, institute, role, monthly/yearly, turnaround, and holiday reports."
        icon={BarChart3}
        actions={
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={loading}>
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export CSV
          </Button>
        }
      />

      {/* Filters */}
      <AppFilterBar>
        <AppSelect value={instituteFilter} onChange={(e) => setInstituteFilter(e.target.value)} aria-label="Institute">
          <option value="ALL">All Institutes</option>
          {institutes.map((i) => (
            <option key={i.id} value={i.id}>{i.name}</option>
          ))}
        </AppSelect>
        <AppSelect value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label="Role">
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
        <AppSelect value={leaveTypeFilter} onChange={(e) => setLeaveTypeFilter(e.target.value)} aria-label="Leave Type">
          <option value="ALL">All Types</option>
          <option value="CASUAL">Casual</option>
          <option value="SICK">Sick</option>
          <option value="EARNED">Earned</option>
          <option value="UNPAID">Unpaid</option>
          <option value="OTHER">Other</option>
        </AppSelect>
        <AppSelect value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status">
          <option value="ALL">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
        </AppSelect>
        <AppSelect value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} aria-label="Year">
          <option value="ALL">All Years</option>
          {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </AppSelect>
        <AppSelect value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} aria-label="Month">
          <option value="ALL">All Months</option>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <option key={m} value={m}>Month {m}</option>
          ))}
        </AppSelect>
        <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs" aria-label="From date" />
        <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs" aria-label="To date" />
      </AppFilterBar>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <AppStatCard label="Total Requests" value={sum.totalRequests ?? 0} accent="sap" icon={BarChart3} />
        <AppStatCard label="Pending" value={sum.pendingCount ?? 0} accent="amber" icon={Clock} />
        <AppStatCard label="Approved" value={sum.approvedCount ?? 0} sublabel={`${sum.totalApprovedDays ?? 0} days`} accent="emerald" icon={CheckCircle2} />
        <AppStatCard label="Rejected" value={sum.rejectedCount ?? 0} accent="rose" icon={XCircle} />
        <AppStatCard label="Cancelled" value={sum.cancelledCount ?? 0} accent="slate" icon={Ban} />
        <AppStatCard label="Avg Turnaround" value={`${sum.avgTurnaroundHours ?? 0}h`} accent="indigo" icon={Timer} />
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'register', label: 'Detailed Register' },
          { id: 'employee', label: 'Employee-wise' },
          { id: 'institute', label: 'Institute-wise' },
          { id: 'role', label: 'Role-wise' },
          { id: 'period', label: 'Monthly / Yearly / Type' },
          { id: 'holidays', label: 'Holiday Calendar Report' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as ReportTab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === t.id ? 'bg-[#0A6ED1] text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading leave reports...</div>
      ) : tab === 'register' ? (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Institute</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Dates</th>
                  <th className="px-4 py-3">Days</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Decision Maker</th>
                  <th className="px-4 py-3">Turnaround</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(report?.rows || []).length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-400">No leave records match filters.</td>
                  </tr>
                ) : (
                  (report?.rows || []).map((r: any) => (
                    <tr key={r.id} className={APP_UI_TOKENS.tableRow}>
                      <td className="px-4 py-3 font-semibold text-slate-900">{r.employee_name}</td>
                      <td className="px-4 py-3">{getRoleLabel(r.employee_role)}</td>
                      <td className="px-4 py-3">{instituteNameMap.get(r.institute_id) || r.institute_id}</td>
                      <td className="px-4 py-3">{r.leave_type}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{r.from_date} → {r.to_date}</td>
                      <td className="px-4 py-3 font-semibold">{r.total_days}</td>
                      <td className="px-4 py-3"><LeaveStatusBadge status={r.status} /></td>
                      <td className="px-4 py-3">{r.decision_maker}</td>
                      <td className="px-4 py-3">{r.turnaround_hours !== null ? `${r.turnaround_hours}h` : '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : tab === 'employee' ? (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Applications</th>
                  <th className="px-4 py-3">Pending</th>
                  <th className="px-4 py-3">Approved Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(report?.employeeSummary || []).map((e: any) => (
                  <tr key={e.employee_id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{e.employee_name}</td>
                    <td className="px-4 py-3">{getRoleLabel(e.employee_role)}</td>
                    <td className="px-4 py-3">{e.applications}</td>
                    <td className="px-4 py-3">{e.pendingCount}</td>
                    <td className="px-4 py-3 font-semibold">{e.approvedDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : tab === 'institute' ? (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-3">Institute</th>
                  <th className="px-4 py-3">Applications</th>
                  <th className="px-4 py-3">Approved Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(report?.instituteSummary || []).map((i: any) => (
                  <tr key={i.institute_id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {instituteNameMap.get(i.institute_id) || i.institute_id}
                    </td>
                    <td className="px-4 py-3">{i.applications}</td>
                    <td className="px-4 py-3 font-semibold">{i.approvedDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : tab === 'role' ? (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Applications</th>
                  <th className="px-4 py-3">Approved Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {(report?.roleSummary || []).map((r: any) => (
                  <tr key={r.role} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{getRoleLabel(r.role)}</td>
                    <td className="px-4 py-3">{r.applications}</td>
                    <td className="px-4 py-3 font-semibold">{r.approvedDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : tab === 'period' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="border-slate-200 bg-white overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-sm font-bold">Monthly Summary (Allocated by Leave Start Date)</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Month</th>
                    <th className="px-4 py-3">Applications</th>
                    <th className="px-4 py-3">Approved Days</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(report?.monthlySummary || []).map((m: any) => (
                    <tr key={m.month}><td className="px-4 py-3 font-semibold">{m.month}</td><td className="px-4 py-3">{m.applications}</td><td className="px-4 py-3 font-semibold">{m.approvedDays}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          <Card className="border-slate-200 bg-white overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-sm font-bold">Leave Type Summary</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Leave Type</th>
                    <th className="px-4 py-3">Applications</th>
                    <th className="px-4 py-3">Approved Days</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {(report?.leaveTypeSummary || []).map((t: any) => (
                    <tr key={t.leave_type}><td className="px-4 py-3 font-semibold">{t.leave_type}</td><td className="px-4 py-3">{t.applications}</td><td className="px-4 py-3 font-semibold">{t.approvedDays}</td></tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="border-slate-200 bg-white overflow-hidden">
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={APP_UI_TOKENS.tableHeaderRow}>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Holiday Name</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Institute</th>
                  <th className="px-4 py-3">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {holidays.map((h) => (
                  <tr key={h.id} className={APP_UI_TOKENS.tableRow}>
                    <td className="px-4 py-3 font-semibold">{h.holiday_date}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{h.name}</td>
                    <td className="px-4 py-3">{h.category || 'COMPANY'}</td>
                    <td className="px-4 py-3">{h.institute_name || 'All Institutes'}</td>
                    <td className="px-4 py-3">{h.description || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </AppPageContainer>
  );
}
