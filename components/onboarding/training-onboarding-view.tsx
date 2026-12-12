'use client';

import React from 'react';
import Link from 'next/link';
import { Download, Search, ExternalLink, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { downloadSafeCsv } from '@/lib/utils/excel-export';
import type { OnboardingWorkspaceData, WorkspaceFilters, WorkspaceView } from './types';

interface TrainingOnboardingViewProps {
  view: Extract<WorkspaceView, 'register' | 'admissions' | 'activities' | 'reconciliation'>;
  data: OnboardingWorkspaceData;
  filters: WorkspaceFilters;
  onFiltersChange: (next: Partial<WorkspaceFilters>) => void;
  onPageChange: (page: number) => void;
  onRefresh: () => void;
}

const ACTIVITY_COLS = [
  { key: 'batch_assignment', short: 'Batch' },
  { key: 'welcome_notification', short: 'Welcome' },
  { key: 'drive_lms_access', short: 'Drive/LMS' },
  { key: 'sap_server_access', short: 'SAP' },
  { key: 'class_consultant_assignment', short: 'Consultant' },
  { key: 'whatsapp_community', short: 'WA Comm' },
  { key: 'whatsapp_batch_group', short: 'WA Batch' },
];

export function TrainingOnboardingView({
  view,
  data,
  filters,
  onFiltersChange,
  onPageChange,
  onRefresh,
}: TrainingOnboardingViewProps) {
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkStaffId, setBulkStaffId] = React.useState('');
  const [bulkReason, setBulkReason] = React.useState('');
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const { pageSize, setPageSize } = usePagination({ defaultPageSize: 25 });

  const registerItems = data.registerPagination?.items || data.cases || [];
  const regPage = data.registerPagination?.page || 1;
  const regTotalPages = data.registerPagination?.totalPages || 1;
  const regTotal = data.registerPagination?.total ?? registerItems.length;

  const admissionsItems = data.admissionsRegister || [];
  const admPage = data.admissionsPagination?.page || 1;
  const admTotalPages = data.admissionsPagination?.totalPages || 1;
  const admTotal = data.admissionsPagination?.total ?? admissionsItems.length;

  const reconItems = data.historicalReconciliation || [];
  const onboardingStaff = data.filtersMeta?.onboardingStaff || [];

  const handleBulkAssign = async () => {
    if (selectedIds.length === 0 || !bulkStaffId) return;
    setBulkBusy(true);
    try {
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'bulk_assign_historical',
          caseIds: selectedIds,
          assignedStaffId: bulkStaffId,
          reason: bulkReason || 'Batch assignment from reconciliation register',
        }),
      });
      if (res.ok) {
        setSelectedIds([]);
        setBulkReason('');
        onRefresh();
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (view === 'admissions') {
      downloadSafeCsv(
        'onboarding-admissions-register.csv',
        ['Admission Date', 'Student Name', 'LMS ID', 'Mobile', 'Email', 'Institute', 'Course', 'Training Type', 'Batch'],
        admissionsItems.map((a: any) => [
          a.admission_date || '',
          a.student_name || '',
          a.lms_id || '',
          a.mobile || '',
          a.email || '',
          a.institute_name || '',
          a.course_name || '',
          a.training_type || '',
          a.batch_name || '',
        ])
      );
      return;
    }
    downloadSafeCsv(
      `onboarding-${view}.csv`,
      ['Student Name', 'LMS ID', 'Admission ID', 'Course', 'Training Type', 'Batch', 'Owner', 'Progress %', 'Status'],
      registerItems.map((c: any) => [
        c.student_name || '',
        c.lms_id || c.student_id || '',
        c.admission_number || '',
        c.course_name || '',
        c.training_type || '',
        c.batch_name || '',
        c.assigned_staff_name || 'Unassigned',
        c.completion_percentage ?? 0,
        c.status || 'pending',
      ])
    );
  };

  const statusPill = (st: string) => {
    if (st === 'completed') return 'bg-emerald-100 text-emerald-800';
    if (st === 'in_progress') return 'bg-sky-100 text-sky-800';
    if (st === 'blocked') return 'bg-rose-100 text-rose-800';
    if (st === 'not_applicable') return 'bg-slate-100 text-slate-600';
    return 'bg-amber-100 text-amber-800';
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onFiltersChange({ search: e.target.value })}
              placeholder="Search student name, LMS ID, admission #, mobile..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          {view === 'register' && (
            <select
              value={filters.status}
              onChange={(e) => onFiltersChange({ status: e.target.value })}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="All">All Statuses</option>
              <option value="new">New Onboarding</option>
              <option value="incomplete">Pending Onboarding</option>
              <option value="in_progress">In Progress</option>
              <option value="blocked">On Hold</option>
              <option value="overdue">Overdue</option>
              <option value="completed">Completed</option>
            </select>
          )}
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <Download className="h-3.5 w-3.5" /> Export CSV
        </button>
      </div>

      {/* View: Admissions Register */}
      {view === 'admissions' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Admission Date</th>
                <th className="text-left px-3 py-2.5 font-semibold">Student</th>
                <th className="text-left px-3 py-2.5 font-semibold">Institute &amp; Course</th>
                <th className="text-left px-3 py-2.5 font-semibold">Batch</th>
                <th className="text-left px-3 py-2.5 font-semibold">SAP ECC / S/4HANA</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {admissionsItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No admissions found for the current filters.
                  </td>
                </tr>
              ) : (
                admissionsItems.map((a: any) => (
                  <tr key={a.admission_id || a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">{a.admission_date || '—'}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{a.student_name}</div>
                      <div className="text-[11px] text-slate-500">{a.lms_id || a.admission_number} · {a.mobile}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-800">{a.course_name}</div>
                      <div className="text-[11px] text-slate-500">{a.institute_name} · {a.training_type}</div>
                    </td>
                    <td className="px-3 py-2.5">{a.batch_name || 'Unassigned'}</td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <div>ECC: <span className="font-semibold">{a.sap_ecc_status || 'Pending'}</span></div>
                      <div>S/4: <span className="font-semibold">{a.sap_s4_status || 'N/A'}</span></div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {a.onboarding_case_id ? (
                        <Link
                          href={`/onboarding/${a.onboarding_case_id}`}
                          className="px-2.5 py-1 text-[11px] font-semibold text-[#0A6ED1] border border-[#0A6ED1]/30 rounded-md hover:bg-[#0A6ED1]/5 inline-flex items-center gap-1"
                        >
                          Checklist <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-[11px] text-slate-400">No Case</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            page={admPage}
            totalItems={admTotal}
            pageSize={pageSize}
            onPageChange={onPageChange}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      {/* View: Activity Tracker Matrix */}
      {view === 'activities' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Student</th>
                {ACTIVITY_COLS.map((col) => (
                  <th key={col.key} className="text-center px-2 py-2.5 font-semibold">
                    {col.short}
                  </th>
                ))}
                <th className="text-right px-4 py-2.5 font-semibold">Progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {registerItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    No student activity records found.
                  </td>
                </tr>
              ) : (
                registerItems.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <Link href={`/onboarding/${c.id}`} className="font-semibold text-[#0A6ED1] hover:underline">
                        {c.student_name}
                      </Link>
                      <div className="text-[11px] text-slate-500">{c.course_name}</div>
                    </td>
                    {ACTIVITY_COLS.map((col) => {
                      const act = (c.activities || []).find((a: any) => a.activity_key === col.key);
                      const st = act?.status || 'pending';
                      return (
                        <td key={col.key} className="px-2 py-2.5 text-center">
                          <Link
                            href={`/onboarding/${c.id}`}
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${statusPill(st)}`}
                          >
                            {st.replace('_', ' ')}
                          </Link>
                        </td>
                      );
                    })}
                    <td className="px-4 py-2.5 text-right font-semibold">{c.completion_percentage || 0}%</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            page={regPage}
            totalItems={regTotal}
            pageSize={pageSize}
            onPageChange={onPageChange}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}

      {/* View: Historical Reconciliation */}
      {view === 'reconciliation' && (
        <div className="space-y-3">
          {selectedIds.length > 0 && (
            <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-sky-900">{selectedIds.length} selected</span>
              <select
                value={bulkStaffId}
                onChange={(e) => setBulkStaffId(e.target.value)}
                className="px-2.5 py-1 border border-sky-300 rounded-lg bg-white"
              >
                <option value="">Assign Onboarding Owner...</option>
                {onboardingStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                placeholder="Reason for assignment / reassignment"
                className="flex-1 min-w-[180px] px-2.5 py-1 border border-sky-300 rounded-lg bg-white"
              />
              <button
                type="button"
                disabled={bulkBusy || !bulkStaffId}
                onClick={handleBulkAssign}
                className="px-3 py-1 font-semibold bg-[#0A6ED1] text-white rounded-lg disabled:opacity-50"
              >
                {bulkBusy ? 'Assigning...' : 'Apply Bulk Assign'}
              </button>
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 w-8"></th>
                  <th className="text-left px-3 py-2.5 font-semibold">Student</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Batch / Trainer</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Owner</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Verification</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reconItems.slice(0, 100).map((r: any) => (
                  <tr key={r.case_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(r.case_id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, r.case_id] : prev.filter((x) => x !== r.case_id)
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{r.student_name}</div>
                      <div className="text-[11px] text-slate-500">{r.lms_id || r.admission_number} · {r.course_name}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <div>Batch: {r.batch_name || 'Unassigned'}</div>
                      <div>Consultant: {r.consultant_name || 'Unassigned'}</div>
                    </td>
                    <td className="px-3 py-2.5">{r.onboarding_owner || 'Unassigned'}</td>
                    <td className="px-3 py-2.5">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px]">
                        {r.verification_status || 'Not Verified'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link href={`/onboarding/${r.case_id}`} className="text-[#0A6ED1] font-semibold hover:underline">
                        Verify
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View: Student Register */}
      {view === 'register' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Student</th>
                <th className="text-left px-3 py-2.5 font-semibold">Course &amp; Batch</th>
                <th className="text-left px-3 py-2.5 font-semibold">Owner &amp; Counsellor</th>
                <th className="text-left px-3 py-2.5 font-semibold">Progress</th>
                <th className="text-left px-3 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {registerItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No training students match the current filter.
                  </td>
                </tr>
              ) : (
                registerItems.map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{c.student_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.lms_id || c.admission_number} · {c.student_phone}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-800">{c.course_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.training_type || 'Normal Training'} · {c.batch_name || 'No Batch'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      <div>Owner: <span className="font-medium">{c.assigned_staff_name || 'Unassigned'}</span></div>
                      <div className="text-slate-500">Counsellor: {c.counsellor_name || '—'}</div>
                    </td>
                    <td className="px-3 py-2.5 w-32">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#0A6ED1]"
                            style={{ width: `${c.completion_percentage || 0}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-semibold">{c.completion_percentage || 0}%</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusPill(c.status)}`}>
                        {c.status === 'completed' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : c.status === 'blocked' ? (
                          <AlertTriangle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {String(c.status || 'pending').replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        href={`/onboarding/${c.id}`}
                        className="px-2.5 py-1 text-[11px] font-semibold text-[#0A6ED1] border border-[#0A6ED1]/30 rounded-md hover:bg-[#0A6ED1]/5 inline-flex items-center gap-1"
                      >
                        Manage <ExternalLink className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <Pagination
            page={regPage}
            totalItems={regTotal}
            pageSize={pageSize}
            onPageChange={onPageChange}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}
    </div>
  );
}
