'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Eye,
  Edit3,
  Trash2,
  Download,
  ExternalLink,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import {
  AppFilterBar,
  AppSearchInput,
  AppSelect,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { TimesheetStatusBadge } from '@/components/timesheets/timesheet-status-badge';
import { ActivityForm } from '@/components/timesheets/activity-form';
import { useToast } from '@/components/ui/toast';
import {
  TIMESHEET_ACTIVITY_CATEGORIES,
  buildCsvString,
  formatDurationCompact,
  formatDurationHoursMinutes,
  formatIstTimeDisplay,
  getActivityTypeLabel,
} from '@/lib/utils/timesheet-utils';
import type { ConsultantTimesheetEntry } from '@/types';

export function ActivityHistoryTable({
  showConsultantColumn = true,
  initialDate = '',
  onChanged,
}: {
  showConsultantColumn?: boolean;
  initialDate?: string;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [entries, setEntries] = React.useState<ConsultantTimesheetEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [totalItems, setTotalItems] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);

  // Filters
  const [dateFilter, setDateFilter] = React.useState(initialDate);
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [courses, setCourses] = React.useState<Array<{ id: string; course_name: string }>>([]);
  const [activityFilter, setActivityFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    fetch('/api/consultant/timesheets/lookups', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.courses)) setCourses(d.courses);
      })
      .catch(() => {});
  }, []);

  // Modals
  const [viewEntry, setViewEntry] = React.useState<ConsultantTimesheetEntry | null>(null);
  const [editEntry, setEditEntry] = React.useState<ConsultantTimesheetEntry | null>(null);

  const loadEntries = React.useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (dateFilter) sp.set('date', dateFilter);
      if (fromDate) sp.set('from', fromDate);
      if (toDate) sp.set('to', toDate);
      if (courseFilter !== 'All') sp.set('course_id', courseFilter);
      if (activityFilter !== 'All') sp.set('activity_type', activityFilter);
      if (statusFilter !== 'All') sp.set('status', statusFilter);
      if (search.trim()) sp.set('search', search.trim());

      const res = await fetch(`/api/consultant/timesheets?${sp.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setEntries(json.entries || []);
        setTotalItems(json.pagination?.totalItems || 0);
        setTotalPages(json.pagination?.totalPages || 1);
      }
    } catch {
      toast.error('Failed to load activity history.');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, dateFilter, fromDate, toDate, courseFilter, activityFilter, statusFilter, search, toast]);

  React.useEffect(() => {
    const t = setTimeout(() => {
      loadEntries();
    }, 150);
    return () => clearTimeout(t);
  }, [loadEntries]);

  const handleDeleteDraft = async (entry: ConsultantTimesheetEntry) => {
    if (!confirm('Delete this draft activity? This cannot be undone.')) return;
    try {
      const res = await fetch(`/api/consultant/timesheets/${entry.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Delete failed');
      toast.success('Draft deleted.');
      loadEntries();
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete draft.');
    }
  };

  const handlePromoteDraftToSaved = async (entry: ConsultantTimesheetEntry) => {
    try {
      const res = await fetch(`/api/consultant/timesheets/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ intent: 'SAVED' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Complete required fields before saving.');
      }
      toast.success('Draft promoted to Saved.');
      loadEntries();
      onChanged?.();
    } catch (err: any) {
      toast.error(err.message || 'Unable to save draft.');
      setEditEntry(entry);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'Consultant',
      'Student',
      'Course',
      'Activity Type',
      'Sub Activity',
      'Ticket Reference',
      'Start Time (IST)',
      'End Time (IST)',
      'Duration',
      'Status',
      'Description',
    ];
    const rows = entries.map((e) => [
      e.activity_date,
      e.consultant_name,
      e.student_name || 'Internal / N/A',
      e.course_name || '—',
      getActivityTypeLabel(e.activity_type),
      e.sub_activity || '—',
      e.ticket_number || (e.is_ticket_linked ? 'Linked' : 'Independent'),
      formatIstTimeDisplay(e.start_time_ist),
      formatIstTimeDisplay(e.end_time_ist),
      formatDurationHoursMinutes(e.duration_minutes),
      e.status,
      e.description || '',
    ]);
    const csv = buildCsvString(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `consultant-timesheet-history-${dateFilter || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <AppFilterBar>
        <AppSearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search student, ticket, course, description..."
          className="flex-1 min-w-[220px]"
        />
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => {
            setDateFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
          aria-label="Filter by exact date"
          title="Exact date"
        />
        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
          aria-label="From date"
          title="From date"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700"
          aria-label="To date"
          title="To date"
        />
        <AppSelect
          value={courseFilter}
          onChange={(e) => {
            setCourseFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by course"
        >
          <option value="All">All Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.course_name}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={activityFilter}
          onChange={(e) => {
            setActivityFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by activity type"
        >
          <option value="All">All Activities</option>
          {TIMESHEET_ACTIVITY_CATEGORIES.map((c) => (
            <option key={c.type} value={c.type}>
              {c.label}
            </option>
          ))}
        </AppSelect>
        <AppSelect
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by status"
        >
          <option value="All">All Statuses</option>
          <option value="DRAFT">Draft</option>
          <option value="SAVED">Saved</option>
          <option value="SUBMITTED">Submitted</option>
          <option value="APPROVED">Approved</option>
          <option value="RETURNED">Returned</option>
        </AppSelect>
        <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
          <Download className="h-3.5 w-3.5 mr-1.5" />
          Export CSV
        </Button>
      </AppFilterBar>

      <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading timesheet activities...</div>
          ) : entries.length === 0 ? (
            <AppEmptyState
              title="No timesheet activities found"
              description="Try adjusting your filters or log a new activity."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className={APP_UI_TOKENS.tableHeaderRow}>
                    <th className="px-4 py-3">Date</th>
                    {showConsultantColumn && <th className="px-4 py-3">Consultant</th>}
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-4 py-3">Activity Type</th>
                    <th className="px-4 py-3">Ticket Ref</th>
                    <th className="px-4 py-3">Start</th>
                    <th className="px-4 py-3">End</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {entries.map((entry) => {
                    const editable =
                      entry.status === 'DRAFT' ||
                      entry.status === 'SAVED' ||
                      entry.status === 'RETURNED';
                    return (
                      <tr key={entry.id} className={APP_UI_TOKENS.tableRow}>
                        <td className="px-4 py-3 font-medium whitespace-nowrap">
                          {entry.activity_date}
                        </td>
                        {showConsultantColumn && (
                          <td className="px-4 py-3 whitespace-nowrap">{entry.consultant_name}</td>
                        )}
                        <td className="px-4 py-3">
                          {entry.student_name || <span className="text-slate-400">Internal</span>}
                        </td>
                        <td className="px-4 py-3">{entry.course_name || '—'}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {getActivityTypeLabel(entry.activity_type)}
                          </div>
                          {entry.sub_activity && (
                            <div className="text-[11px] text-slate-500">{entry.sub_activity}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {entry.ticket_number ? (
                            <span className="inline-flex items-center gap-1 text-[#0A6ED1] font-medium">
                              {entry.ticket_number}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {formatIstTimeDisplay(entry.start_time_ist)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {formatIstTimeDisplay(entry.end_time_ist)}
                        </td>
                        <td className="px-4 py-3 font-semibold whitespace-nowrap">
                          {formatDurationCompact(entry.duration_minutes)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <TimesheetStatusBadge status={entry.status} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewEntry(entry)}
                              title="View"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {editable && (
                              <button
                                type="button"
                                onClick={() => setEditEntry(entry)}
                                title="Edit"
                                className="p-1.5 rounded hover:bg-blue-50 text-[#0A6ED1]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {entry.student_id && (
                              <Link
                                href={`/students/${entry.student_id}`}
                                title="Open Student"
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            )}
                            {entry.ticket_id && (
                              <Link
                                href={`/ticketing?ticket=${entry.ticket_id}`}
                                title="Open Ticket"
                                className="p-1.5 rounded hover:bg-amber-50 text-amber-600"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              </Link>
                            )}
                            {entry.status === 'DRAFT' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handlePromoteDraftToSaved(entry)}
                                  title="Save Draft"
                                  className="p-1.5 rounded hover:bg-emerald-50 text-emerald-600"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDraft(entry)}
                                  title="Delete Draft"
                                  className="p-1.5 rounded hover:bg-rose-50 text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            {entry.ticket_id && (
                              <Link
                                href={`/ticketing?ticket=${entry.ticket_id}`}
                                title="View Linked Ticket"
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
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
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <Pagination
          page={page}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
        />
      )}

      {/* View Modal */}
      {viewEntry && (
        <Modal
          isOpen={Boolean(viewEntry)}
          onClose={() => setViewEntry(null)}
          title="Activity Details"
        >
          <div className="space-y-3 text-sm text-slate-700">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{getActivityTypeLabel(viewEntry.activity_type)}</span>
              <TimesheetStatusBadge status={viewEntry.status} />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg">
              <div><span className="text-slate-500">Date:</span> {viewEntry.activity_date}</div>
              <div><span className="text-slate-500">Duration:</span> {formatDurationHoursMinutes(viewEntry.duration_minutes)}</div>
              <div><span className="text-slate-500">Start:</span> {formatIstTimeDisplay(viewEntry.start_time_ist)}</div>
              <div><span className="text-slate-500">End:</span> {formatIstTimeDisplay(viewEntry.end_time_ist)}</div>
              <div><span className="text-slate-500">Student:</span> {viewEntry.student_name || 'Internal'}</div>
              <div><span className="text-slate-500">Course:</span> {viewEntry.course_name || '—'}</div>
              <div><span className="text-slate-500">Ticket:</span> {viewEntry.ticket_number || '—'}</div>
              <div><span className="text-slate-500">Method:</span> {viewEntry.entry_method}</div>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-1">Work Description</p>
              <p className="text-sm text-slate-800 whitespace-pre-wrap">{viewEntry.description || '—'}</p>
            </div>
            {viewEntry.return_reason && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                <span className="font-semibold">Return Reason:</span> {viewEntry.return_reason}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Edit Modal */}
      {editEntry && (
        <Modal
          isOpen={Boolean(editEntry)}
          onClose={() => setEditEntry(null)}
          title="Edit Timesheet Activity"
          className="max-w-4xl"
        >
          <ActivityForm
            initialEntry={editEntry}
            onSaved={() => {
              setEditEntry(null);
              loadEntries();
              onChanged?.();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
