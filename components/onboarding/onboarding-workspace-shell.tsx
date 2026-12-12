'use client';

import React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { RefreshCw, Server, UserCheck, LayoutDashboard, Bell, BarChart3 } from 'lucide-react';
import { OnboardingDashboardView } from './onboarding-dashboard-view';
import { TrainingOnboardingView } from './training-onboarding-view';
import { ServerManagementView } from './server-management-view';
import { OnboardingTasksView, OnboardingReportsView } from './onboarding-tasks-and-reports-views';
import type { OnboardingWorkspaceData, WorkspaceFilters, WorkspaceView } from './types';

function normalizeView(raw: string | null): WorkspaceView {
  if (!raw || raw === 'overview') return 'overview';
  if (raw === 'register' || raw === 'admissions' || raw === 'activities' || raw === 'reconciliation') {
    return raw;
  }
  if (raw === 'servers' || raw === 'renewals') return 'servers';
  if (raw === 'tasks') return 'tasks';
  if (raw === 'reports' || raw === 'performance') return 'reports';
  return 'overview';
}

export function OnboardingWorkspaceShell() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawView = searchParams.get('view');
  const activeView = normalizeView(rawView);
  const urlStatus = searchParams.get('status') || 'All';
  const urlFilter = searchParams.get('filter') || (rawView === 'renewals' ? 'expiring_30d' : 'overview');
  const urlActivityKey = searchParams.get('activityKey') || '';

  const [data, setData] = React.useState<OnboardingWorkspaceData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [page, setPage] = React.useState(1);
  const [newServerSignal, setNewServerSignal] = React.useState(0);

  const [filters, setFilters] = React.useState<WorkspaceFilters>({
    search: '',
    instituteId: 'All',
    courseId: 'All',
    trainingType: 'All',
    admissionMonth: '',
    employeeId: 'All',
    status: urlStatus,
  });

  const effectiveStatus = filters.status !== 'All' ? filters.status : urlStatus;

  const buildQueryString = React.useCallback(() => {
    const qs = new URLSearchParams();
    qs.set('view', activeView === 'servers' ? 'renewals' : activeView);
    if (filters.search.trim()) qs.set('search', filters.search.trim());
    if (filters.instituteId !== 'All') qs.set('instituteId', filters.instituteId);
    if (filters.courseId !== 'All') qs.set('courseId', filters.courseId);
    if (filters.trainingType !== 'All') qs.set('trainingType', filters.trainingType);
    if (filters.admissionMonth) qs.set('admissionMonth', filters.admissionMonth);
    if (filters.employeeId !== 'All') qs.set('employeeId', filters.employeeId);
    if (effectiveStatus && effectiveStatus !== 'All') qs.set('status', effectiveStatus);
    if (urlActivityKey) qs.set('activityKey', urlActivityKey);
    if (activeView === 'admissions') {
      qs.set('admissionsPage', String(page));
    } else {
      qs.set('registerPage', String(page));
    }
    return qs.toString();
  }, [activeView, effectiveStatus, filters, page, urlActivityKey]);

  const loadWorkspace = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/onboarding/enterprise?${buildQueryString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load onboarding workspace.');
      }
      setData(json);
    } catch (err: any) {
      setError(err?.message || 'Unable to load onboarding data.');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  React.useEffect(() => {
    let active = true;
    fetch(`/api/onboarding/enterprise?${buildQueryString()}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then((res) => res.json().then((json) => ({ ok: res.ok, json })))
      .then(({ ok, json }) => {
        if (!active) return;
        if (!ok || !json.success) {
          setError(json?.error || 'Failed to load onboarding workspace.');
        } else {
          setError(null);
          setData(json);
        }
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Unable to load onboarding data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buildQueryString]);

  const navigateView = (view: string, params: Record<string, string> = {}) => {
    const qs = new URLSearchParams();
    qs.set('view', view);
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    router.push(`/onboarding?${qs.toString()}`);
  };

  const handleRefresh = () => {
    window.dispatchEvent(new Event('lms:onboarding-updated'));
    void loadWorkspace();
  };

  const topTabs = [
    { key: 'overview', label: 'Dashboard', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
    { key: 'register', label: 'Student Onboarding', icon: <UserCheck className="h-3.5 w-3.5" /> },
    { key: 'servers', label: 'SAP Server Management', icon: <Server className="h-3.5 w-3.5" /> },
    { key: 'tasks', label: 'Tasks & Reminders', icon: <Bell className="h-3.5 w-3.5" /> },
    { key: 'reports', label: 'Reports', icon: <BarChart3 className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Top Workspace Header & Navigation Pills */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Onboarding &amp; SAP Server Operations Hub
          </h1>
          <p className="text-xs text-slate-500">
            Unified Training Student Onboarding &amp; Independent SAP Server Access Management
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {topTabs.map((t) => {
              const isCurrent =
                activeView === t.key ||
                (t.key === 'register' && ['admissions', 'activities', 'reconciliation'].includes(activeView));
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => navigateView(t.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    isCurrent
                      ? 'bg-white text-[#0A6ED1] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-xs font-medium">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          Loading authoritative onboarding and SAP server workspace...
        </div>
      ) : data ? (
        <>
          {activeView === 'overview' && (
            <OnboardingDashboardView
              data={data}
              filters={filters}
              onFiltersChange={(next) => setFilters((prev) => ({ ...prev, ...next }))}
              onResetFilters={() =>
                setFilters({
                  search: '',
                  instituteId: 'All',
                  courseId: 'All',
                  trainingType: 'All',
                  admissionMonth: '',
                  employeeId: 'All',
                  status: 'All',
                })
              }
              onNavigate={navigateView}
              onOpenNewServerModal={() => {
                setNewServerSignal((n) => n + 1);
                navigateView('servers', { filter: 'overview' });
              }}
            />
          )}

          {(activeView === 'register' ||
            activeView === 'admissions' ||
            activeView === 'activities' ||
            activeView === 'reconciliation') && (
            <TrainingOnboardingView
              view={activeView}
              data={data}
              filters={filters}
              onFiltersChange={(next) => {
                setFilters((prev) => ({ ...prev, ...next }));
                setPage(1);
              }}
              onPageChange={setPage}
              onRefresh={handleRefresh}
            />
          )}

          {(activeView === 'servers' || activeView === 'renewals') && (
            <ServerManagementView
              data={data}
              activeFilter={urlFilter}
              onFilterChange={(f) => navigateView('servers', { filter: f })}
              onRefresh={handleRefresh}
              openNewModalSignal={newServerSignal}
            />
          )}

          {activeView === 'tasks' && (
            <OnboardingTasksView data={data} onRefresh={handleRefresh} />
          )}

          {activeView === 'reports' && <OnboardingReportsView data={data} />}
        </>
      ) : null}
    </div>
  );
}
