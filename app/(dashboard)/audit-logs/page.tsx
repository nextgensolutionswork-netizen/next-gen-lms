'use client';

import * as React from 'react';
import {
  ShieldAlert,
  Search,
  Download,
  Code,
  Eye,
  Calendar,
  RotateCcw,
  AlertTriangle,
  ArrowUpDown,
  History,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { AuditLog } from '@/types';
import { formatDateTime } from '@/lib/utils/formatters';
import { useAuth } from '@/components/providers/auth-provider';
import { fetchAuditLogsPage } from '@/lib/services/audit-service';
import { computeAuditFieldDiffs } from '@/lib/services/audit-normalizer';
import type { AuditFacets } from '@/lib/services/audit-query-service';

type NormalizedAuditLog = AuditLog & {
  user_email?: string | null;
  institute_id?: string | null;
  institute_name?: string | null;
  source?: string;
};

function getIstDateOffset(daysAgo = 0): string {
  const target = new Date(Date.now() - daysAgo * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

export default function AuditLogsPage() {
  const [searchInput, setSearchInput] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [selectedModule, setSelectedModule] = React.useState('All');
  const [selectedAction, setSelectedAction] = React.useState('All');
  const [selectedRole, setSelectedRole] = React.useState('All');
  const [selectedInstitute, setSelectedInstitute] = React.useState('All');
  const [userFilter, setUserFilter] = React.useState('');
  const [recordIdFilter, setRecordIdFilter] = React.useState('');
  const [sortOrder, setSortOrder] = React.useState<'newest' | 'oldest'>('newest');
  const [startDate, setStartDate] = React.useState('');
  const [endDate, setEndDate] = React.useState('');
  const [datePreset, setDatePreset] = React.useState<'all' | 'today' | '7days' | '30days' | 'custom'>('all');

  const {
    page: currentPage,
    pageSize,
    setPage: setCurrentPage,
    setPageSize,
    resetPage,
  } = usePagination({ defaultPageSize: 25 });

  const [auditLogs, setAuditLogs] = React.useState<NormalizedAuditLog[]>([]);
  const [totalRecords, setTotalRecords] = React.useState(0);
  const [facets, setFacets] = React.useState<AuditFacets>({
    modules: [],
    actions: [],
    roles: [],
    institutes: [],
    users: [],
  });
  const [hasLoadedFacets, setHasLoadedFacets] = React.useState(false);

  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isLoading, setIsLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [exportingMode, setExportingMode] = React.useState<'filtered' | 'all' | null>(null);

  const [selectedLog, setSelectedLog] = React.useState<NormalizedAuditLog | null>(null);
  const [showRawJson, setShowRawJson] = React.useState(false);
  const [recordHistory, setRecordHistory] = React.useState<NormalizedAuditLog[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = React.useState(false);
  const [showRecordHistory, setShowRecordHistory] = React.useState(false);

  const { role: currentRole, hasPermission } = useAuth();
  const canAccessAudit =
    currentRole === 'admin' ||
    currentRole === 'super_admin' ||
    hasPermission('audit:read') ||
    hasPermission('all:manage');

  // Debounce keyword search
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Reset page when filters change
  const isFirstFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    resetPage();
  }, [
    selectedModule,
    selectedAction,
    selectedRole,
    selectedInstitute,
    userFilter,
    recordIdFilter,
    debouncedSearch,
    startDate,
    endDate,
    datePreset,
    sortOrder,
    resetPage,
  ]);

  const loadLogs = React.useCallback(async () => {
    if (!canAccessAudit) {
      setIsInitialLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchAuditLogsPage({
        page: currentPage,
        page_size: pageSize,
        sort: sortOrder,
        module: selectedModule,
        action: selectedAction,
        role: selectedRole,
        institute_id: selectedInstitute,
        user: userFilter.trim() || undefined,
        record_id: recordIdFilter.trim() || undefined,
        q: debouncedSearch || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        include_facets: !hasLoadedFacets ? 'true' : undefined,
      });
      setAuditLogs(res.logs || []);
      setTotalRecords(res.total || 0);
      if (res.facets) {
        setFacets(res.facets);
        setHasLoadedFacets(true);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load authoritative audit logs from database.');
      setAuditLogs([]);
      setTotalRecords(0);
    } finally {
      setIsInitialLoading(false);
      setIsLoading(false);
    }
  }, [
    canAccessAudit,
    currentPage,
    pageSize,
    sortOrder,
    selectedModule,
    selectedAction,
    selectedRole,
    selectedInstitute,
    userFilter,
    recordIdFilter,
    debouncedSearch,
    startDate,
    endDate,
    hasLoadedFacets,
  ]);

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return loadLogs();
    });
    return () => {
      active = false;
    };
  }, [loadLogs]);

  const modulesList = React.useMemo(() => {
    const present = new Set<string>(['All', ...facets.modules]);
    for (const l of auditLogs) {
      if (l.module) present.add(l.module);
    }
    return Array.from(present);
  }, [facets.modules, auditLogs]);

  const applyDatePreset = (preset: 'all' | 'today' | '7days' | '30days') => {
    setDatePreset(preset);
    setCurrentPage(1);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'today') {
      const today = getIstDateOffset(0);
      setStartDate(today);
      setEndDate(today);
    } else if (preset === '7days') {
      setStartDate(getIstDateOffset(7));
      setEndDate(getIstDateOffset(0));
    } else if (preset === '30days') {
      setStartDate(getIstDateOffset(30));
      setEndDate(getIstDateOffset(0));
    }
  };

  const handleCustomDateChange = (type: 'start' | 'end', value: string) => {
    setDatePreset('custom');
    setCurrentPage(1);
    if (type === 'start') setStartDate(value);
    else setEndDate(value);
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedModule('All');
    setSelectedAction('All');
    setSelectedRole('All');
    setSelectedInstitute('All');
    setUserFilter('');
    setRecordIdFilter('');
    setSortOrder('newest');
    applyDatePreset('all');
  };

  const handleExportCsv = async (mode: 'filtered' | 'all') => {
    setExportingMode(mode);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({ mode, sort: sortOrder });
      if (mode === 'filtered') {
        if (selectedModule !== 'All') qs.set('module', selectedModule);
        if (selectedAction !== 'All') qs.set('action', selectedAction);
        if (selectedRole !== 'All') qs.set('role', selectedRole);
        if (selectedInstitute !== 'All') qs.set('institute_id', selectedInstitute);
        if (userFilter.trim()) qs.set('user', userFilter.trim());
        if (recordIdFilter.trim()) qs.set('record_id', recordIdFilter.trim());
        if (debouncedSearch) qs.set('q', debouncedSearch);
        if (startDate) qs.set('start_date', startDate);
        if (endDate) qs.set('end_date', endDate);
      }

      const res = await fetch(`/api/audit-logs/export?${qs.toString()}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `Export failed (HTTP ${res.status})`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      link.href = url;
      link.download = match?.[1] || `audit_logs_${mode}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to export audit logs.');
    } finally {
      setExportingMode(null);
    }
  };

  const openDetailModal = (log: NormalizedAuditLog) => {
    setSelectedLog(log);
    setShowRawJson(false);
    setShowRecordHistory(false);
    setRecordHistory([]);
  };

  const loadUnifiedRecordHistory = async (recordId: string) => {
    if (!recordId) return;
    setShowRecordHistory(true);
    setIsLoadingHistory(true);
    try {
      const res = await fetchAuditLogsPage({
        record_id: recordId,
        include_unified: 'true',
        page: 1,
        page_size: 50,
        sort: 'newest',
      });
      setRecordHistory(res.logs || []);
    } catch {
      setRecordHistory([]);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const fieldDiffs = React.useMemo(() => {
    if (!selectedLog) return [];
    return computeAuditFieldDiffs(selectedLog.old_value, selectedLog.new_value);
  }, [selectedLog]);

  if (!canAccessAudit) {
    return (
      <div className="p-8 max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-slate-800">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          The forensic audit trail is strictly restricted to Super Administrators and Administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">System Security & Audit Trail</h1>
            <Badge variant="secondary" className="text-[10px] font-mono">
              {totalRecords} Matching Events
            </Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Live PostgreSQL forensic audit ledger · Displayed in Asia/Kolkata (IST)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="text-xs flex items-center space-x-1"
            title="Toggle chronological sort order"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>{sortOrder === 'newest' ? 'Newest First' : 'Oldest First'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setHasLoadedFacets(false);
              void loadLogs();
            }}
            disabled={isLoading}
            className="text-xs flex items-center space-x-1"
            title="Refresh latest audit trail events"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Refreshing…' : 'Refresh'}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={exportingMode !== null || totalRecords === 0}
            onClick={() => void handleExportCsv('filtered')}
            className="text-xs flex items-center space-x-1"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingMode === 'filtered' ? 'Exporting…' : `Export Filtered (${totalRecords})`}</span>
          </Button>
          <Button
            variant="sap"
            size="sm"
            disabled={exportingMode !== null}
            onClick={() => void handleExportCsv('all')}
            className="text-xs flex items-center space-x-1"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingMode === 'all' ? 'Exporting…' : 'Export All'}</span>
          </Button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs"
        >
          <div className="flex items-start space-x-2.5">
            <AlertTriangle className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Failed to retrieve authoritative audit logs</p>
              <p className="text-rose-700 mt-0.5">{loadError}</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadLogs()} className="text-xs border-rose-300 text-rose-800 hover:bg-rose-100 shrink-0">
            <RotateCcw className="h-3.5 w-3.5 mr-1" />
            Retry
          </Button>
        </div>
      )}

      {/* Filter Toolbar */}
      <Card className="p-4 space-y-3.5">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search action, user, student, module, or record ID..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center space-x-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
              <Calendar className="h-3.5 w-3.5 text-slate-500" />
              <span className="text-[11px] text-slate-500 font-medium">From:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => handleCustomDateChange('start', e.target.value)}
                className="bg-transparent text-xs text-slate-800 font-medium focus:outline-none"
              />
              <span className="text-[11px] text-slate-500 font-medium ml-1">To:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => handleCustomDateChange('end', e.target.value)}
                className="bg-transparent text-xs text-slate-800 font-medium focus:outline-none"
              />
              {(startDate || endDate) && (
                <button
                  onClick={() => applyDatePreset('all')}
                  className="text-slate-400 hover:text-rose-600 p-0.5 rounded transition-colors ml-1"
                  title="Clear Date Filters"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center space-x-1 bg-slate-100 p-0.5 rounded-lg text-[11px]">
              {(
                [
                  { id: 'all', label: 'All Dates' },
                  { id: 'today', label: 'Today' },
                  { id: '7days', label: '7 Days' },
                  { id: '30days', label: '30 Days' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => applyDatePreset(preset.id)}
                  className={`px-2 py-0.5 rounded font-medium transition-colors ${
                    datePreset === preset.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Advanced Facet Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 text-xs">
          <select
            aria-label="Filter by Action"
            value={selectedAction}
            onChange={(e) => setSelectedAction(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
          >
            <option value="All">All Actions</option>
            {facets.actions.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Role"
            value={selectedRole}
            onChange={(e) => setSelectedRole(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
          >
            <option value="All">All Roles</option>
            {facets.roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Institute"
            value={selectedInstitute}
            onChange={(e) => setSelectedInstitute(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
          >
            <option value="All">All Institutes</option>
            {facets.institutes.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            placeholder="Filter by User / Email..."
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
          />

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder="Filter by Record ID..."
              value={recordIdFilter}
              onChange={(e) => setRecordIdFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={resetAllFilters}
              className="text-xs text-slate-500 hover:text-slate-900 shrink-0"
              title="Reset all filters"
            >
              Reset
            </Button>
          </div>
        </div>

        {/* Module Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pb-1 pt-2 border-t border-slate-100">
          <span className="text-xs text-slate-500 font-medium whitespace-nowrap mr-0.5">Module:</span>
          {modulesList.map((m) => (
            <button
              key={m}
              onClick={() => {
                setSelectedModule(m);
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                selectedModule === m
                  ? 'bg-[#0A6ED1] text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </Card>

      {/* Main Table with Server-Side Pagination */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Timestamp (IST)</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Module</th>
                  <th className="px-4 py-3">User & Role</th>
                  <th className="px-4 py-3">Record ID</th>
                  <th className="px-4 py-3">Change Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isInitialLoading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td className="px-4 py-3"><div className="h-3.5 w-28 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-5 w-24 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-28 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-3.5 w-24 bg-slate-200 rounded" /></td>
                      <td className="px-4 py-3"><div className="h-7 w-24 bg-slate-200 rounded" /></td>
                    </tr>
                  ))
                ) : auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      {loadError
                        ? 'Audit trail unavailable until database connectivity is restored.'
                        : 'No security audit logs found matching criteria.'}
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => {
                    const summaryObj = (log.new_value ?? log.old_value ?? {}) as Record<string, any>;
                    const previewLabel =
                      summaryObj?.student_name ||
                      summaryObj?.full_name ||
                      summaryObj?.name ||
                      summaryObj?.status ||
                      null;

                    const humanRef =
                      summaryObj?.admission_number ||
                      summaryObj?.lead_code ||
                      summaryObj?.case_number ||
                      summaryObj?.receipt_number ||
                      summaryObj?.batch_code ||
                      summaryObj?.student_code ||
                      summaryObj?.student_name ||
                      summaryObj?.full_name ||
                      (log.record_id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(log.record_id)
                        ? log.record_id
                        : null) ||
                      '—';

                    return (
                      <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDateTime(log.created_at)}</td>
                        <td className="px-4 py-3">
                          <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-700">{log.module}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-800">{log.user_name}</p>
                          <p className="text-[10px] text-slate-400 capitalize">
                            {log.user_role}
                            {log.user_email ? ` · ${log.user_email}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500">{humanRef}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-between space-x-2">
                            <div className="max-w-xs truncate text-[11px] text-slate-600">
                              {previewLabel ? (
                                <span className="font-medium text-slate-800 mr-1.5">{String(previewLabel)}</span>
                              ) : null}
                              <span className="font-mono text-[10px] text-slate-500">
                                {JSON.stringify(summaryObj).slice(0, 80)}
                                {JSON.stringify(summaryObj).length > 80 ? '…' : ''}
                              </span>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openDetailModal(log)}
                              className="h-7 px-2 text-slate-600 hover:text-blue-600 shrink-0"
                              title="Inspect Field-Wise Diff & Payload"
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" />
                              <span className="text-[11px]">Inspect</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={currentPage}
            pageSize={pageSize}
            totalItems={totalRecords}
            pageSizeOptions={[25, 50, 100]}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel="events"
          />
        </CardContent>
      </Card>

      {/* Audit Log Field-Wise Before/After Detail Modal */}
      {selectedLog && (
        <Modal
          isOpen={Boolean(selectedLog)}
          onClose={() => setSelectedLog(null)}
          title={`Audit Event: ${selectedLog.action}`}
          description={`Logged on ${formatDateTime(selectedLog.created_at)} IST · Module: ${selectedLog.module}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500">Actor Identity</span>
                <p className="font-semibold text-slate-900">{selectedLog.user_name}</p>
                <p className="text-[11px] text-slate-500 capitalize">
                  {selectedLog.user_role}
                  {selectedLog.user_email ? ` · ${selectedLog.user_email}` : ''}
                </p>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500">Target Record & Scope</span>
                <p className="font-mono text-slate-800">
                  {(selectedLog.new_value as any)?.admission_number ||
                    (selectedLog.new_value as any)?.lead_code ||
                    (selectedLog.new_value as any)?.case_number ||
                    (selectedLog.new_value as any)?.receipt_number ||
                    (selectedLog.new_value as any)?.student_name ||
                    (selectedLog.record_id &&
                    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(selectedLog.record_id)
                      ? selectedLog.record_id
                      : '—')}
                </p>
                <p className="text-[10px] text-slate-500">
                  Organization: {selectedLog.institute_name || 'Default'} · IP: {selectedLog.ip_address || 'N/A'}
                </p>
              </div>
            </div>

            {/* Field-Wise Before / After Comparison */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <h4 className="font-bold text-slate-700">Field-Wise Change Comparison (Masked)</h4>
                {selectedLog.record_id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void loadUnifiedRecordHistory(selectedLog.record_id)}
                    className="h-6 text-[11px]"
                  >
                    <History className="h-3 w-3 mr-1" />
                    Record Timeline
                  </Button>
                )}
              </div>
              {fieldDiffs.length === 0 ? (
                <p className="text-slate-400 italic p-3 bg-slate-50 rounded border border-slate-100">
                  No payload fields recorded for this event.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Field</th>
                        <th className="px-3 py-2 font-semibold">Before</th>
                        <th className="px-3 py-2 font-semibold">After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fieldDiffs.map((d) => (
                        <tr key={d.field} className={d.changed ? 'bg-amber-50/50' : ''}>
                          <td className="px-3 py-1.5 font-medium text-slate-700 whitespace-nowrap">
                            {d.label}
                            {d.changed && (
                              <span className="ml-1.5 text-[9px] font-bold uppercase text-amber-700 bg-amber-100 px-1 py-0.5 rounded">
                                Changed
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-slate-500 break-all">{d.before}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-900 break-all">{d.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Unified Record Timeline */}
            {showRecordHistory && (
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2">
                <h4 className="font-bold text-slate-700 flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-blue-600" />
                  Unified Record Timeline ({selectedLog.record_id})
                </h4>
                {isLoadingHistory ? (
                  <div className="space-y-1.5 animate-pulse" aria-hidden="true">
                    <div className="h-6 w-full bg-white rounded border border-slate-200" />
                    <div className="h-6 w-full bg-white rounded border border-slate-200" />
                  </div>
                ) : recordHistory.length === 0 ? (
                  <p className="text-slate-400">No additional timeline events found.</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {recordHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded border border-slate-200 text-[11px]"
                      >
                        <div>
                          <span className="font-mono font-semibold text-blue-700 mr-2">{item.action}</span>
                          <span className="text-slate-600">by {item.user_name}</span>
                        </div>
                        <span className="text-slate-400 whitespace-nowrap">{formatDateTime(item.created_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Restricted Collapsible Raw JSON */}
            <div>
              <button
                type="button"
                onClick={() => setShowRawJson((prev) => !prev)}
                className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
              >
                <Code className="h-3.5 w-3.5" />
                <span>{showRawJson ? 'Hide Raw Masked JSON' : 'Show Raw Masked JSON'}</span>
                {showRawJson ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showRawJson && (
                <div className="mt-2 space-y-2">
                  {selectedLog.old_value && (
                    <pre className="bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto text-[11px] font-mono max-h-40">
                      {JSON.stringify(selectedLog.old_value, null, 2)}
                    </pre>
                  )}
                  <pre className="bg-slate-900 text-emerald-300 p-3 rounded-lg overflow-x-auto text-[11px] font-mono max-h-40">
                    {JSON.stringify(selectedLog.new_value ?? {}, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button type="button" variant="sap" size="sm" onClick={() => setSelectedLog(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
