'use client';

import React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Users,
  Server,
  RefreshCw,
  ArrowRight,
  UserPlus,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import type { OnboardingWorkspaceData, WorkspaceFilters } from './types';

interface OnboardingDashboardViewProps {
  data: OnboardingWorkspaceData;
  filters: WorkspaceFilters;
  onFiltersChange: (next: Partial<WorkspaceFilters>) => void;
  onResetFilters: () => void;
  onNavigate: (view: string, params?: Record<string, string>) => void;
  onOpenNewServerModal: () => void;
}

export function OnboardingDashboardView({
  data,
  filters,
  onFiltersChange,
  onResetFilters,
  onNavigate,
  onOpenNewServerModal,
}: OnboardingDashboardViewProps) {
  const { kpis, activityPendingCounts = [], cases = [], sapAllocations = [], filtersMeta } = data;
  const institutes = filtersMeta?.institutes || [];
  const courses = filtersMeta?.courses || [];
  const staff = filtersMeta?.onboardingStaff || [];

  const trainingQueue = React.useMemo(
    () =>
      cases
        .filter((c) => c.status !== 'completed')
        .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
        .slice(0, 6),
    [cases]
  );

  const serverQueue = React.useMemo(
    () =>
      sapAllocations
        .filter((a) => a.status === 'Pending Allocation' || a.status === 'Expired')
        .slice(0, 6),
    [sapAllocations]
  );

  return (
    <div className="space-y-6">
      {/* Global Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
          <input
            type="text"
            value={filters.search}
            onChange={(e) => onFiltersChange({ search: e.target.value })}
            placeholder="Search name, LMS ID, mobile..."
            className="lg:col-span-2 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/30"
          />
          <select
            value={filters.instituteId}
            onChange={(e) => onFiltersChange({ instituteId: e.target.value })}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="All">All Institutes</option>
            {institutes.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
          <select
            value={filters.courseId}
            onChange={(e) => onFiltersChange({ courseId: e.target.value })}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="All">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={filters.trainingType}
            onChange={(e) => onFiltersChange({ trainingType: e.target.value })}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="All">All Training Types</option>
            <option value="Personal Training">Personal Training</option>
            <option value="Normal Training">Normal Training</option>
          </select>
          <select
            value={filters.employeeId}
            onChange={(e) => onFiltersChange({ employeeId: e.target.value })}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            <option value="All">All Employees</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onResetFilters}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            Reset Filters
          </button>
        </div>
      </div>

      {/* Section A: Student Onboarding Summary (Training Workflow) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 uppercase tracking-wide">
              Section A — Training Student Onboarding Summary
            </h2>
            <p className="text-xs text-slate-500">
              Authoritative counts across eligible training enrollments ({data.completionPercentage || 0}% avg checklist progress)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('register', { status: 'All' })}
            className="text-xs font-medium text-[#0A6ED1] hover:underline inline-flex items-center gap-1"
          >
            Open Student Register <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiCard
            title="Total Students"
            value={kpis.total}
            subtitle="All eligible cases"
            icon={<Users className="h-4 w-4 text-slate-600" />}
            tone="slate"
            onClick={() => onNavigate('register', { status: 'All' })}
          />
          <KpiCard
            title="Completed"
            value={kpis.completed}
            subtitle="7/7 verified"
            icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
            tone="emerald"
            onClick={() => onNavigate('register', { status: 'completed' })}
          />
          <KpiCard
            title="Pending Onboarding"
            value={kpis.pending}
            subtitle={`${kpis.inProgress || 0} in progress`}
            icon={<Clock className="h-4 w-4 text-amber-600" />}
            tone="amber"
            onClick={() => onNavigate('register', { status: 'incomplete' })}
          />
          <KpiCard
            title="This Month Pending"
            value={kpis.thisMonthPending}
            subtitle="Current month intake"
            icon={<UserPlus className="h-4 w-4 text-sky-600" />}
            tone="sky"
            onClick={() => onNavigate('register', { status: 'incomplete' })}
          />
          <KpiCard
            title="Overdue"
            value={kpis.overdue}
            subtitle="Past SLA due date"
            icon={<AlertTriangle className="h-4 w-4 text-rose-600" />}
            tone="rose"
            onClick={() => onNavigate('register', { status: 'overdue' })}
          />
          <KpiCard
            title="Unassigned Queue"
            value={kpis.unassigned ?? 0}
            subtitle="Needs owner"
            icon={<Layers className="h-4 w-4 text-indigo-600" />}
            tone="indigo"
            onClick={() => onNavigate('register', { status: 'incomplete' })}
          />
        </div>
      </section>

      {/* Section B: SAP Server Management Summary (Independent Workflow) */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 uppercase tracking-wide">
              Section B — SAP Server Management Summary
            </h2>
            <p className="text-xs text-slate-500">
              Distinguishes unique customers from server subscriptions; never-activated servers are excluded from renewals/expired
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenNewServerModal}
              className="px-3 py-1.5 text-xs font-semibold bg-[#0A6ED1] text-white rounded-lg hover:bg-[#085bb0] transition-colors"
            >
              + New Server Customer / Allocation
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiCard
            title="Unique Customers"
            value={kpis.uniqueServerCustomers ?? 0}
            subtitle={`${kpis.serverOnlyCustomers ?? 0} server-only`}
            icon={<Users className="h-4 w-4 text-slate-700" />}
            tone="slate"
            onClick={() => onNavigate('servers', { filter: 'customers' })}
          />
          <KpiCard
            title="Server Subscriptions"
            value={kpis.totalServerSubscriptions ?? sapAllocations.length}
            subtitle={`${kpis.totalServerRenewals || 0} renewals`}
            icon={<Server className="h-4 w-4 text-indigo-600" />}
            tone="indigo"
            onClick={() => onNavigate('servers', { filter: 'overview' })}
          />
          <KpiCard
            title="Pending Activation"
            value={kpis.pendingServerActivations}
            subtitle="Awaiting provisioning"
            icon={<Clock className="h-4 w-4 text-amber-600" />}
            tone="amber"
            onClick={() => onNavigate('servers', { filter: 'pending' })}
          />
          <KpiCard
            title="Active Servers"
            value={kpis.activeServers}
            subtitle="Provisioned & live"
            icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
            tone="emerald"
            onClick={() => onNavigate('servers', { filter: 'active' })}
          />
          <KpiCard
            title="Upcoming Renewals"
            value={kpis.upcomingServerRenewals}
            subtitle={`Today: ${kpis.expiringToday ?? 0} · 3d: ${kpis.expiringIn3Days ?? 0} · 7d: ${kpis.expiringIn7Days ?? 0}`}
            icon={<RefreshCw className="h-4 w-4 text-sky-600" />}
            tone="sky"
            onClick={() => onNavigate('servers', { filter: 'expiring_30d' })}
          />
          <KpiCard
            title="Expired Servers"
            value={kpis.expiredServerAccess}
            subtitle="Needs renewal"
            icon={<ShieldAlert className="h-4 w-4 text-rose-600" />}
            tone="rose"
            onClick={() => onNavigate('servers', { filter: 'expired' })}
          />
        </div>
      </section>

      {/* Section C & D: 7 Mandatory Activities + Today's Work Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Section C: 7 Mandatory Activities Table */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Section C — Seven Mandatory Onboarding Activities
              </h3>
              <p className="text-xs text-slate-500">Click any activity to filter the register or tracker</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('activities')}
              className="text-xs font-medium text-[#0A6ED1] hover:underline"
            >
              Open Matrix
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-2.5 font-semibold">Activity</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Completed</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Pending</th>
                  <th className="px-4 py-2.5 font-semibold w-36">Progress</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activityPendingCounts.map((act) => {
                  const total = act.applicable || act.completed + act.pending || 0;
                  const pct = total === 0 ? 0 : Math.round((act.completed / total) * 100);
                  return (
                    <tr
                      key={act.key}
                      onClick={() => onNavigate('register', { activityKey: act.key })}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5 font-medium text-slate-800">{act.title}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{act.completed}</td>
                      <td className="px-3 py-2.5 text-right text-amber-700 font-semibold">{act.pending}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#0A6ED1] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-medium text-slate-600 w-8 text-right">{pct}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section D: Today's Work Queue */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Section D — Today&apos;s Work Queue</h3>
              <p className="text-xs text-slate-500">Oldest pending onboarding &amp; server provisioning</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-medium text-[#0A6ED1] hover:underline"
            >
              View All Tasks
            </button>
          </div>
          <div className="p-3 space-y-3 flex-1">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Training Students Pending
              </p>
              {trainingQueue.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">No pending training students.</p>
              ) : (
                <div className="space-y-1.5">
                  {trainingQueue.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between p-2 rounded-lg border border-slate-100 hover:border-slate-200 bg-slate-50/60"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{c.student_name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {c.course_name} · {c.completion_percentage || 0}%
                        </p>
                      </div>
                      <Link
                        href={`/onboarding/${c.id}`}
                        className="px-2.5 py-1 text-[11px] font-semibold text-[#0A6ED1] bg-white border border-slate-200 rounded-md hover:bg-slate-50 shrink-0"
                      >
                        Open
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Servers Pending Activation / Expired
              </p>
              {serverQueue.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">No pending server activations.</p>
              ) : (
                <div className="space-y-1.5">
                  {serverQueue.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between p-2 rounded-lg border border-slate-100 hover:border-slate-200 bg-slate-50/60"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{a.student_name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {a.server_type || 'SAP ECC'} · {a.system_name}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('servers', { filter: 'pending' })}
                        className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 shrink-0"
                      >
                        Activate
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  title,
  value,
  subtitle,
  icon,
  tone,
  onClick,
}: {
  title: string;
  value: number;
  subtitle: string;
  icon: React.ReactNode;
  tone: 'slate' | 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo';
  onClick: () => void;
}) {
  const ringMap: Record<string, string> = {
    slate: 'hover:border-slate-400',
    emerald: 'hover:border-emerald-400',
    amber: 'hover:border-amber-400',
    rose: 'hover:border-rose-400',
    sky: 'hover:border-sky-400',
    indigo: 'hover:border-indigo-400',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left bg-white border border-slate-200 ${ringMap[tone]} rounded-xl p-3.5 shadow-sm transition-all cursor-pointer`}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">{title}</span>
        {icon}
      </div>
      <div className="text-2xl font-bold text-slate-900 leading-tight">{value}</div>
      <div className="text-[11px] text-slate-500 mt-1 truncate">{subtitle}</div>
    </button>
  );
}
