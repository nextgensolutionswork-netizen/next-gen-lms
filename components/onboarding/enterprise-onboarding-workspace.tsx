'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { formatDate, formatINR } from '@/lib/utils/formatters';
import type {
  OnboardingAuditEvent,
  OnboardingCase,
  OnboardingNotificationRecord,
  SapRenewalRegisterRow,
} from '@/types';

type WorkspaceView = 'overview' | 'register' | 'activities' | 'renewals' | 'reconciliation';

interface EnterpriseDashboardPayload {
  kpis: {
    total: number;
    completed: number;
    pending: number;
    inProgress: number;
    blocked: number;
    thisMonthPending: number;
    overdue: number;
    totalServerRenewals: number;
    serverRenewalsThisMonth: number;
    pendingServerActivations: number;
    upcomingServerRenewals: number;
    expiredServerAccess: number;
  };
  completionPercentage: number;
  activityPendingCounts: Array<{ key: string; title: string; pending: number }>;
  institutePerformance: Array<{ name: string; total: number; completed: number; pending: number }>;
  coursePerformance: Array<{ name: string; total: number; completed: number; pending: number }>;
  employeePerformance: Array<{ staffId: string; staffName: string; pending: number; completed: number }>;
  recentActivities: OnboardingAuditEvent[];
  oldestPendingCases: OnboardingCase[];
  cases: OnboardingCase[];
  renewals: SapRenewalRegisterRow[];
  reconciliation: Array<{
    student_id: string;
    student_name: string;
    student_code: string;
    admission_number: string;
    course_name: string;
    proposed_activities: Record<string, string>;
  }>;
  notifications: OnboardingNotificationRecord[];
  filtersMeta?: {
    institutes: Array<{ id: string; name: string }>;
    courses: Array<{ id: string; name: string }>;
    batches: Array<{ id: string; name: string }>;
    consultants: Array<{ id: string; name: string }>;
    counsellors: Array<{ id: string; name: string }>;
    onboardingStaff: Array<{ id: string; name: string }>;
  };
}

export function EnterpriseOnboardingWorkspace() {
  const [view, setView] = React.useState<WorkspaceView>('overview');
  const [data, setData] = React.useState<EnterpriseDashboardPayload | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Register filters
  const [search, setSearch] = React.useState('');
  const [instituteFilter, setInstituteFilter] = React.useState('All');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [trainingTypeFilter, setTrainingTypeFilter] = React.useState('All');
  const [admissionMonthFilter, setAdmissionMonthFilter] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [counsellorFilter, setCounsellorFilter] = React.useState('All');
  const [staffFilter, setStaffFilter] = React.useState('All');
  const [batchFilter, setBatchFilter] = React.useState('All');
  const [consultantFilter, setConsultantFilter] = React.useState('All');
  const [activityStatusFilter, setActivityStatusFilter] = React.useState('All');
  const [overallStatusFilter, setOverallStatusFilter] = React.useState('All');
  const [serverStatusFilter, setServerStatusFilter] = React.useState('All');

  // Renewal filter
  const [renewalFilter, setRenewalFilter] = React.useState('all');
  const [dispatchingReminders, setDispatchingReminders] = React.useState(false);

  const registerPagination = usePagination();
  const renewalPagination = usePagination();

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const params = new URLSearchParams(window.location.search);
      const v = params.get('view') as WorkspaceView | null;
      const st = params.get('status');
      const flt = params.get('filter');
      if (v && ['overview', 'register', 'activities', 'renewals', 'reconciliation'].includes(v)) {
        setView(v);
      }
      if (st) setOverallStatusFilter(st);
      if (flt) setRenewalFilter(flt);
    });
    return () => {
      active = false;
    };
  }, []);

  const loadEnterpriseData = React.useCallback(async (activeRenewalFilter = renewalFilter) => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/onboarding/enterprise?renewalFilter=${encodeURIComponent(activeRenewalFilter)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load onboarding workspace.');
      }
      setData(json);
    } catch (err: any) {
      setError(err?.message || 'Unable to load enterprise onboarding workspace.');
    } finally {
      setIsLoading(false);
    }
  }, [renewalFilter]);

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadEnterpriseData(renewalFilter);
    });
    return () => {
      active = false;
    };
  }, [loadEnterpriseData, renewalFilter]);

  const resetFilters = () => {
    setSearch('');
    setInstituteFilter('All');
    setCourseFilter('All');
    setTrainingTypeFilter('All');
    setAdmissionMonthFilter('');
    setDateFrom('');
    setDateTo('');
    setCounsellorFilter('All');
    setStaffFilter('All');
    setBatchFilter('All');
    setConsultantFilter('All');
    setActivityStatusFilter('All');
    setOverallStatusFilter('All');
    setServerStatusFilter('All');
    registerPagination.resetPage();
  };

  const filteredCases = React.useMemo(() => {
    const list = data?.cases || [];
    const q = search.trim().toLowerCase();
    return list.filter((c) => {
      if (q) {
        const match =
          c.student_name.toLowerCase().includes(q) ||
          (c.lms_id || '').toLowerCase().includes(q) ||
          c.admission_number.toLowerCase().includes(q) ||
          c.student_phone.toLowerCase().includes(q) ||
          c.course_name.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (instituteFilter !== 'All' && c.institute_id !== instituteFilter) return false;
      if (courseFilter !== 'All' && c.course_id !== courseFilter) return false;
      if (trainingTypeFilter !== 'All' && c.training_type !== trainingTypeFilter) return false;
      if (admissionMonthFilter && !String(c.admission_date || c.created_at).startsWith(admissionMonthFilter)) {
        return false;
      }
      if (dateFrom && String(c.admission_date || c.created_at).slice(0, 10) < dateFrom) return false;
      if (dateTo && String(c.admission_date || c.created_at).slice(0, 10) > dateTo) return false;
      if (counsellorFilter !== 'All' && c.counsellor_id !== counsellorFilter) return false;
      if (staffFilter !== 'All' && c.assigned_staff_id !== staffFilter) return false;
      if (batchFilter !== 'All' && c.batch_id !== batchFilter) return false;
      if (consultantFilter !== 'All' && c.consultant_id !== consultantFilter) return false;
      if (overallStatusFilter !== 'All') {
        if (overallStatusFilter === 'incomplete') {
          if (c.status === 'completed') return false;
        } else if (overallStatusFilter === 'overdue') {
          const today = new Date().toISOString().slice(0, 10);
          if (c.status === 'completed' || !c.due_date || c.due_date >= today) return false;
        } else if (c.status !== overallStatusFilter) {
          return false;
        }
      }
      if (activityStatusFilter !== 'All') {
        if (!c.activities?.some((a) => a.status === activityStatusFilter)) return false;
      }
      if (serverStatusFilter !== 'All') {
        const sapAct = c.activities?.find((a) => a.activity_key === 'sap_server_access');
        if (sapAct?.status !== serverStatusFilter) return false;
      }
      return true;
    });
  }, [
    data?.cases,
    search,
    instituteFilter,
    courseFilter,
    trainingTypeFilter,
    admissionMonthFilter,
    dateFrom,
    dateTo,
    counsellorFilter,
    staffFilter,
    batchFilter,
    consultantFilter,
    activityStatusFilter,
    overallStatusFilter,
    serverStatusFilter,
  ]);

  const pagedCases = paginateItems(filteredCases, registerPagination.page, registerPagination.pageSize);
  const pagedRenewals = paginateItems(
    data?.renewals || [],
    renewalPagination.page,
    renewalPagination.pageSize
  );

  const exportRegisterCsv = () => {
    const headers = [
      'Student Name',
      'LMS ID',
      'Admission Date',
      'Mobile Number',
      'Institute',
      'Course',
      'Assigned Counsellor',
      'Assigned Onboarding Employee',
      'Batch Assignment',
      'Welcome Notification',
      'Drive / LMS Access',
      'SAP Server Access',
      'Class & Consultant Assignment',
      'WhatsApp Community',
      'WhatsApp Group',
      'Completion %',
      'Overall Status',
      'Last Updated',
    ];
    const actStatus = (c: OnboardingCase, key: string) =>
      c.activities?.find((a) => a.activity_key === key)?.status || 'pending';
    const rows = filteredCases.map((c) => [
      c.student_name,
      c.lms_id || '',
      c.admission_date || '',
      c.student_phone,
      c.institute_name || '',
      c.course_name,
      c.counsellor_name || '',
      c.assigned_staff_name || '',
      actStatus(c, 'batch_assignment'),
      actStatus(c, 'welcome_notification'),
      actStatus(c, 'drive_lms_access'),
      actStatus(c, 'sap_server_access'),
      actStatus(c, 'class_consultant_assignment'),
      actStatus(c, 'whatsapp_community'),
      actStatus(c, 'whatsapp_batch_group'),
      String(c.completion_percentage ?? 0),
      c.status,
      c.updated_at,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `student-onboarding-register-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDispatchReminders = async () => {
    setDispatchingReminders(true);
    try {
      await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dispatch_reminders', dryRun: false }),
      });
      await loadEnterpriseData(renewalFilter);
    } finally {
      setDispatchingReminders(false);
    }
  };

  if (isLoading && !data) {
    return (
      <Card className="mb-6">
        <CardContent className="p-6 space-y-3 animate-pulse">
          <div className="h-5 w-72 bg-slate-200 rounded" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 bg-slate-100 rounded-lg" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  const kpis = data?.kpis;

  return (
    <div className="space-y-4 mb-6">
      {/* View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['overview', 'Onboarding Overview'],
              ['register', 'Student Register'],
              ['activities', 'Activity Tracker'],
              ['renewals', 'Server Renewals'],
              ['reconciliation', 'Historical Sync Report'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                view === id
                  ? 'bg-[#0A6ED1] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={dispatchingReminders}
            onClick={() => void handleDispatchReminders()}
          >
            <Bell className="h-3.5 w-3.5 mr-1" />
            {dispatchingReminders ? 'Checking Reminders...' : 'Check Reminders'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadEnterpriseData(renewalFilter)}>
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

      {/* 11 Clickable KPI Cards */}
      {view === 'overview' && kpis && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {[
              { label: 'Total Onboardings', val: kpis.total, onClick: () => { setOverallStatusFilter('All'); setView('register'); } },
              { label: 'Completed Onboardings', val: kpis.completed, onClick: () => { setOverallStatusFilter('completed'); setView('register'); } },
              { label: 'Pending Onboardings', val: kpis.pending, onClick: () => { setOverallStatusFilter('incomplete'); setView('register'); } },
              { label: 'In Progress Onboardings', val: kpis.inProgress, onClick: () => { setOverallStatusFilter('in_progress'); setView('register'); } },
              { label: 'This Month Pending', val: kpis.thisMonthPending, onClick: () => { setAdmissionMonthFilter(new Date().toISOString().slice(0, 7)); setOverallStatusFilter('incomplete'); setView('register'); } },
              { label: 'Overdue Onboardings', val: kpis.overdue, onClick: () => { setOverallStatusFilter('overdue'); setView('register'); } },
              { label: 'Total Server Renewals', val: kpis.totalServerRenewals, onClick: () => { setRenewalFilter('all'); setView('renewals'); } },
              { label: 'Server Renewals This Month', val: kpis.serverRenewalsThisMonth, onClick: () => { setRenewalFilter('renewed_this_month'); setView('renewals'); } },
              { label: 'Pending Server Activations', val: kpis.pendingServerActivations, href: '/academics/sap-servers?status=Pending%20Allocation' },
              { label: 'Upcoming Server Renewals', val: kpis.upcomingServerRenewals, onClick: () => { setRenewalFilter('expiring_30d'); setView('renewals'); } },
              { label: 'Expired Server Access', val: kpis.expiredServerAccess, onClick: () => { setRenewalFilter('expired'); setView('renewals'); } },
            ].map((card) =>
              card.href ? (
                <Link key={card.label} href={card.href} className="block">
                  <Card className="hover:border-[#0A6ED1] transition-colors cursor-pointer h-full">
                    <CardContent className="p-3">
                      <p className="text-[11px] font-semibold text-slate-500">{card.label}</p>
                      <p className="text-xl font-bold text-slate-900 mt-1">{card.val}</p>
                    </CardContent>
                  </Card>
                </Link>
              ) : (
                <button key={card.label} type="button" onClick={card.onClick} className="text-left">
                  <Card className="hover:border-[#0A6ED1] transition-colors cursor-pointer h-full">
                    <CardContent className="p-3">
                      <p className="text-[11px] font-semibold text-slate-500">{card.label}</p>
                      <p className="text-xl font-bold text-slate-900 mt-1">{card.val}</p>
                    </CardContent>
                  </Card>
                </button>
              )
            )}
            <Card>
              <CardContent className="p-3">
                <p className="text-[11px] font-semibold text-slate-500">Avg Completion %</p>
                <p className="text-xl font-bold text-[#0A6ED1] mt-1">{data?.completionPercentage ?? 0}%</p>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Activity-wise Pending Counts */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-[#0A6ED1]" /> Activity-Wise Pending Counts
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs space-y-1.5">
                {data?.activityPendingCounts.map((a) => (
                  <div key={a.key} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                    <span className="text-slate-700">{a.title}</span>
                    <Badge variant="outline">{a.pending}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Institute & Course Performance */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-teal-600" /> Institute &amp; Course Performance
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs space-y-2 max-h-64 overflow-y-auto">
                {data?.institutePerformance.map((inst) => (
                  <div key={inst.name} className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="font-medium text-slate-800">{inst.name}</span>
                    <span className="text-slate-600">
                      {inst.completed}/{inst.total} done ({inst.pending} pending)
                    </span>
                  </div>
                ))}
                {data?.coursePerformance.slice(0, 5).map((crs) => (
                  <div key={crs.name} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                    <span className="text-slate-700 truncate max-w-[180px]">{crs.name}</span>
                    <span className="text-slate-500">{crs.completed}/{crs.total}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Oldest Pending & Notification Center */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-amber-600" /> Oldest Pending &amp; Notifications
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs space-y-2 max-h-64 overflow-y-auto">
                {(data?.oldestPendingCases || []).slice(0, 5).map((c) => (
                  <Link
                    key={c.id}
                    href={`/onboarding/${c.id}`}
                    className="flex items-center justify-between p-1.5 rounded hover:bg-slate-50 border border-slate-100"
                  >
                    <span className="font-medium text-slate-800">{c.student_name}</span>
                    <span className="text-[11px] text-amber-700">{c.completion_percentage ?? 0}%</span>
                  </Link>
                ))}
                {(data?.notifications || []).slice(0, 4).map((n) => (
                  <div key={n.id} className="p-1.5 rounded bg-slate-50 text-[11px] text-slate-600">
                    {n.subject || n.notification_type} ({n.status})
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Student Onboarding Register */}
      {(view === 'register' || view === 'activities') && (
        <Card>
          <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold text-slate-900">
              {view === 'activities' ? 'Seven-Activity Tracker' : 'Student Onboarding Register'} ({filteredCases.length})
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset Filters
              </Button>
              <Button type="button" variant="sap" size="sm" onClick={exportRegisterCsv}>
                <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Dynamic Filter Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
              <Input
                placeholder="Search student, LMS ID, mobile..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 text-xs col-span-2"
              />
              <select value={instituteFilter} onChange={(e) => setInstituteFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                <option value="All">All Institutes</option>
                {data?.filtersMeta?.institutes.map((i) => (
                  <option key={i.id} value={i.id}>{i.name}</option>
                ))}
              </select>
              <select value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                <option value="All">All Courses</option>
                {data?.filtersMeta?.courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <select value={trainingTypeFilter} onChange={(e) => setTrainingTypeFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                <option value="All">All Training Types</option>
                <option value="Personal Training">Personal Training</option>
                <option value="Normal Training">Normal Training</option>
              </select>
              <select value={overallStatusFilter} onChange={(e) => setOverallStatusFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                <option value="All">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="in_progress">In Progress</option>
                <option value="blocked">Blocked</option>
                <option value="completed">Completed</option>
                <option value="incomplete">All Incomplete</option>
              </select>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Student</th>
                    <th className="p-2.5">LMS ID</th>
                    <th className="p-2.5">Admission Date</th>
                    <th className="p-2.5">Course</th>
                    <th className="p-2.5">Batch</th>
                    <th className="p-2.5">Welcome</th>
                    <th className="p-2.5">Drive/LMS</th>
                    <th className="p-2.5">SAP</th>
                    <th className="p-2.5">Consultant</th>
                    <th className="p-2.5">WA Comm</th>
                    <th className="p-2.5">WA Group</th>
                    <th className="p-2.5">Progress</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedCases.items.map((c) => {
                    const actBadge = (key: string) =>
                      c.activities?.find((a) => a.activity_key === key)?.status || 'pending';
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="p-2.5 font-semibold text-slate-900">
                          <div>{c.student_name}</div>
                          <div className="text-[10px] text-slate-500 font-normal">{c.student_phone}</div>
                        </td>
                        <td className="p-2.5 font-mono text-[11px]">{c.lms_id || '—'}</td>
                        <td className="p-2.5">{c.admission_date ? formatDate(c.admission_date) : '—'}</td>
                        <td className="p-2.5">{c.course_name}</td>
                        <td className="p-2.5 capitalize">{actBadge('batch_assignment')}</td>
                        <td className="p-2.5 capitalize">{actBadge('welcome_notification')}</td>
                        <td className="p-2.5 capitalize">{actBadge('drive_lms_access')}</td>
                        <td className="p-2.5 capitalize">{actBadge('sap_server_access')}</td>
                        <td className="p-2.5 capitalize">{actBadge('class_consultant_assignment')}</td>
                        <td className="p-2.5 capitalize">{actBadge('whatsapp_community')}</td>
                        <td className="p-2.5 capitalize">{actBadge('whatsapp_batch_group')}</td>
                        <td className="p-2.5 font-bold text-[#0A6ED1]">{c.completion_percentage ?? 0}%</td>
                        <td className="p-2.5 capitalize">{c.status.replace('_', ' ')}</td>
                        <td className="p-2.5 text-right">
                          <Link href={`/onboarding/${c.id}`}>
                            <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]">
                              Detail <ExternalLink className="h-3 w-3 ml-1" />
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagedCases.page}
              pageSize={pagedCases.pageSize}
              totalItems={pagedCases.totalItems}
              onPageChange={registerPagination.setPage}
              onPageSizeChange={registerPagination.setPageSize}
              itemLabel="onboarding cases"
            />
          </CardContent>
        </Card>
      )}

      {/* Server Renewal Register */}
      {view === 'renewals' && (
        <Card>
          <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <Server className="h-4 w-4 text-[#0A6ED1]" /> SAP Server Renewal Register ({data?.renewals.length || 0})
            </CardTitle>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['expiring_today', 'Expiring Today'],
                  ['expiring_7d', 'Within 7 Days'],
                  ['expiring_15d', 'Within 15 Days'],
                  ['expiring_30d', 'Within 30 Days'],
                  ['expired', 'Expired'],
                  ['renewed_this_month', 'Renewed This Month'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRenewalFilter(key)}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${
                    renewalFilter === key
                      ? 'bg-[#0A6ED1] text-white border-[#0A6ED1]'
                      : 'bg-white text-slate-600 border-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Student</th>
                    <th className="p-2.5">Course</th>
                    <th className="p-2.5">SAP System</th>
                    <th className="p-2.5">SAP User ID</th>
                    <th className="p-2.5">Expiry</th>
                    <th className="p-2.5">Remaining</th>
                    <th className="p-2.5">Package</th>
                    <th className="p-2.5">Amount</th>
                    <th className="p-2.5">Payment Status</th>
                    <th className="p-2.5">Renewal Status</th>
                    <th className="p-2.5">Count</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRenewals.items.map((r) => (
                    <tr key={r.allocation_id}>
                      <td className="p-2.5 font-semibold text-slate-900">
                        <div>{r.student_name}</div>
                        <div className="text-[10px] text-slate-500 font-normal">{r.student_code}</div>
                      </td>
                      <td className="p-2.5">{r.course_name}</td>
                      <td className="p-2.5">{r.sap_system}</td>
                      <td className="p-2.5 font-mono text-[11px]">{r.sap_user_id}</td>
                      <td className="p-2.5">{r.current_expiry_date || '—'}</td>
                      <td className="p-2.5">{r.remaining_days}d</td>
                      <td className="p-2.5">{r.renewal_package}</td>
                      <td className="p-2.5">{r.renewal_amount > 0 ? formatINR(r.renewal_amount) : '—'}</td>
                      <td className="p-2.5">{r.payment_verification_status}</td>
                      <td className="p-2.5">
                        <Badge variant="outline">{r.renewal_status}</Badge>
                      </td>
                      <td className="p-2.5 font-semibold">{r.renewal_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagedRenewals.page}
              pageSize={pagedRenewals.pageSize}
              totalItems={pagedRenewals.totalItems}
              onPageChange={renewalPagination.setPage}
              onPageSizeChange={renewalPagination.setPageSize}
              itemLabel="server allocations"
            />
          </CardContent>
        </Card>
      )}

      {/* Historical Student Reconciliation Report (Read-only) */}
      {view === 'reconciliation' && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-amber-600" /> Historical Student Reconciliation (Read-Only)
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs space-y-2">
            {data?.reconciliation.length === 0 ? (
              <p className="text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> All visible enrolled students have onboarding cases.
              </p>
            ) : (
              data?.reconciliation.map((item) => (
                <div key={item.student_id} className="p-3 border border-slate-200 rounded-lg space-y-1">
                  <div className="font-semibold text-slate-900">
                    {item.student_name} ({item.student_code}) · {item.course_name}
                  </div>
                  <div className="text-slate-600">
                    Batch: {item.proposed_activities.batch_assignment} · SAP:{' '}
                    {item.proposed_activities.sap_server_access} · Consultant:{' '}
                    {item.proposed_activities.class_consultant_assignment}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
