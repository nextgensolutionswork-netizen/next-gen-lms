'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  MessageSquarePlus,
  RotateCcw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { formatDate } from '@/lib/utils/formatters';
import type { RejoinFollowupStatus, StudentAccessRejoinCase } from '@/types';

interface WantsToRejoinModalProps {
  open: boolean;
  onClose: () => void;
  instituteId?: string;
  onChanged?: () => void;
}

const FOLLOWUP_STATUSES: RejoinFollowupStatus[] = [
  'Pending Follow-up',
  'Contacted',
  'Rejoin Scheduled',
  'Rejoining Confirmed',
];

function getFollowupBadgeVariant(status: string): 'warning' | 'info' | 'success' | 'secondary' {
  switch (status) {
    case 'Rejoining Confirmed':
      return 'success';
    case 'Rejoin Scheduled':
    case 'Contacted':
      return 'info';
    case 'Pending Follow-up':
    default:
      return 'warning';
  }
}

export function WantsToRejoinModal({
  open,
  onClose,
  instituteId,
  onChanged,
}: WantsToRejoinModalProps) {
  const toast = useToast();
  const [tab, setTab] = React.useState<'active' | 'history'>('active');
  const [cases, setCases] = React.useState<StudentAccessRejoinCase[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Filters
  const [search, setSearch] = React.useState('');
  const [instFilter, setInstFilter] = React.useState(instituteId && instituteId !== 'All' ? instituteId : 'All');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [salesFilter, setSalesFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [plannedDateFilter, setPlannedDateFilter] = React.useState('');

  // Follow-up modal state
  const [followupCase, setFollowupCase] = React.useState<StudentAccessRejoinCase | null>(null);
  const [fStatus, setFStatus] = React.useState<RejoinFollowupStatus>('Contacted');
  const [fPlannedDate, setFPlannedDate] = React.useState('');
  const [fNextDate, setFNextDate] = React.useState('');
  const [fNotes, setFNotes] = React.useState('');
  const [savingFollowup, setSavingFollowup] = React.useState(false);

  // Rejoin confirmation modal state
  const [rejoinCase, setRejoinCase] = React.useState<StudentAccessRejoinCase | null>(null);
  const [actualRejoinDate, setActualRejoinDate] = React.useState('');
  const [rejoinNote, setRejoinNote] = React.useState('');
  const [confirmingRejoin, setConfirmingRejoin] = React.useState(false);

  React.useEffect(() => {
    if (!instituteId || instituteId === 'All') return;
    const timer = window.setTimeout(() => setInstFilter(instituteId), 0);
    return () => window.clearTimeout(timer);
  }, [instituteId]);

  const loadCases = React.useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        view: tab === 'active' ? 'wants_to_rejoin' : 'history',
      });
      if (search.trim()) params.set('search', search.trim());
      if (instFilter !== 'All') params.set('institute_id', instFilter);
      if (courseFilter !== 'All') params.set('course_id', courseFilter);
      if (salesFilter !== 'All') params.set('sales_person_id', salesFilter);
      if (statusFilter !== 'All') params.set('followup_status', statusFilter);
      if (plannedDateFilter) params.set('planned_rejoin_date', plannedDateFilter);

      const res = await fetch(`/api/rejoin-cases?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to load Wants to Rejoin cases.');
      }
      setCases(Array.isArray(data.cases) ? data.cases : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Wants to Rejoin list.');
    } finally {
      setLoading(false);
    }
  }, [open, tab, search, instFilter, courseFilter, salesFilter, statusFilter, plannedDateFilter]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCases();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCases]);

  const instituteOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cases) {
      if (c.institute_id || c.institute_name) {
        map.set(c.institute_id || c.institute_name!, c.institute_name || c.institute_id!);
      }
    }
    return Array.from(map.entries());
  }, [cases]);

  const courseOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cases) {
      if (c.course_id || c.course_name) {
        map.set(c.course_id || c.course_name!, c.course_name || c.course_id!);
      }
    }
    return Array.from(map.entries());
  }, [cases]);

  const salesOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cases) {
      if (c.revoked_by) {
        map.set(c.revoked_by, c.revoked_by_name || c.revoked_by);
      }
    }
    return Array.from(map.entries());
  }, [cases]);

  const handleOpenFollowup = (c: StudentAccessRejoinCase) => {
    setFollowupCase(c);
    setFStatus(c.followup_status || 'Contacted');
    setFPlannedDate(c.planned_rejoin_date || '');
    setFNextDate(c.next_followup_date || '');
    setFNotes('');
  };

  const handleSaveFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followupCase) return;
    setSavingFollowup(true);
    try {
      const res = await fetch(`/api/rejoin-cases/${encodeURIComponent(followupCase.id)}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          followup_status: fStatus,
          planned_rejoin_date: fPlannedDate || null,
          next_followup_date: fNextDate || null,
          notes: fNotes.trim() || null,
          idempotency_key: `${followupCase.id}-${Date.now()}`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save follow-up.');
      }
      toast.success('Follow-up saved', `Updated rejoin follow-up for ${followupCase.student_name}.`);
      setFollowupCase(null);
      await loadCases();
      onChanged?.();
    } catch (err: any) {
      toast.error('Error saving follow-up', err?.message || 'Unable to save follow-up.');
    } finally {
      setSavingFollowup(false);
    }
  };

  const handleOpenRejoin = (c: StudentAccessRejoinCase) => {
    setRejoinCase(c);
    setActualRejoinDate(new Date().toISOString().slice(0, 10));
    setRejoinNote('');
  };

  const handleConfirmRejoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejoinCase) return;
    setConfirmingRejoin(true);
    try {
      const res = await fetch(`/api/rejoin-cases/${encodeURIComponent(rejoinCase.id)}/rejoin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          actual_rejoin_date: actualRejoinDate || null,
          note: rejoinNote.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to confirm rejoining.');
      }
      toast.success('Rejoining confirmed', `${rejoinCase.student_name} portal access restored.`);
      setRejoinCase(null);
      await loadCases();
      onChanged?.();
    } catch (err: any) {
      toast.error('Rejoining failed', err?.message || 'Unable to confirm student rejoining.');
    } finally {
      setConfirmingRejoin(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Clock className="h-4 w-4 text-indigo-600" />
              <span>Wants to Rejoin — Scheduled Rejoining Students</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Students appear here only after Onboarding completes active checklist removal.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('active')}
                className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                  tab === 'active' ? 'bg-[#0A6ED1] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active Queue
              </button>
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`px-3 py-1 rounded-md font-semibold transition-colors flex items-center gap-1 ${
                  tab === 'history' ? 'bg-[#0A6ED1] text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>Rejoined History</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="p-4 border-b border-slate-100 bg-white grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="relative lg:col-span-2">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student name or mobile..."
              className="pl-8 h-8 text-xs"
            />
          </div>
          <select
            value={instFilter}
            onChange={(e) => setInstFilter(e.target.value)}
            className="h-8 text-xs bg-white border border-slate-300 rounded-md px-2 text-slate-700"
          >
            <option value="All">All Institutes</option>
            {instituteOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={courseFilter}
            onChange={(e) => setCourseFilter(e.target.value)}
            className="h-8 text-xs bg-white border border-slate-300 rounded-md px-2 text-slate-700"
          >
            <option value="All">All Courses</option>
            {courseOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={salesFilter}
            onChange={(e) => setSalesFilter(e.target.value)}
            className="h-8 text-xs bg-white border border-slate-300 rounded-md px-2 text-slate-700"
          >
            <option value="All">All Sales Persons</option>
            {salesOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 text-xs bg-white border border-slate-300 rounded-md px-2 text-slate-700"
          >
            <option value="All">All Follow-up Statuses</option>
            {FOLLOWUP_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5 lg:col-span-2">
            <span className="text-[11px] text-slate-500 whitespace-nowrap">Planned Rejoin:</span>
            <input
              type="date"
              value={plannedDateFilter}
              onChange={(e) => setPlannedDateFilter(e.target.value)}
              className="h-8 text-xs bg-white border border-slate-300 rounded-md px-2 text-slate-700 flex-1"
            />
            {(search || instFilter !== 'All' || courseFilter !== 'All' || salesFilter !== 'All' || statusFilter !== 'All' || plannedDateFilter) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                onClick={() => {
                  setSearch('');
                  setInstFilter('All');
                  setCourseFilter('All');
                  setSalesFilter('All');
                  setStatusFilter('All');
                  setPlannedDateFilter('');
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto p-4">
          {error ? (
            <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          ) : loading ? (
            <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
              Loading Wants to Rejoin cases...
            </div>
          ) : cases.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-xs">
              {tab === 'active'
                ? 'No active students in Wants to Rejoin.'
                : 'No completed rejoining history found.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-200 font-semibold">
                  <tr>
                    <th className="px-3 py-2.5">Student Name</th>
                    <th className="px-3 py-2.5">Mobile Number</th>
                    <th className="px-3 py-2.5">Institute</th>
                    <th className="px-3 py-2.5">Course</th>
                    <th className="px-3 py-2.5">Sales Person</th>
                    <th className="px-3 py-2.5">Revoked Date</th>
                    <th className="px-3 py-2.5">Rejoin Date</th>
                    <th className="px-3 py-2.5">Note</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cases.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        {c.student_name}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {c.mobile_number || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {c.institute_name || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {c.course_name || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {c.revoked_by_name || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatDate(c.revoked_at)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {c.rejoin_case_status === 'Rejoined'
                          ? c.actual_rejoin_date
                            ? formatDate(c.actual_rejoin_date)
                            : '—'
                          : c.planned_rejoin_date
                            ? formatDate(c.planned_rejoin_date)
                            : 'Not set'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 max-w-[180px] truncate" title={c.revoke_note || ''}>
                        {c.revoke_note || '—'}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {c.rejoin_case_status === 'Rejoined' ? (
                          <Badge variant="success" className="text-[11px]">
                            Rejoined
                          </Badge>
                        ) : (
                          <Badge variant={getFollowupBadgeVariant(c.followup_status)} className="text-[11px]">
                            {c.followup_status}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/students/${c.student_id}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                          >
                            <span>View</span>
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                          {c.rejoin_case_status === 'Wants to Rejoin' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => handleOpenFollowup(c)}
                              >
                                <MessageSquarePlus className="h-3 w-3 mr-1" />
                                Follow-up
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="sap"
                                className="h-7 px-2.5 text-xs"
                                onClick={() => handleOpenRejoin(c)}
                              >
                                <UserCheck className="h-3 w-3 mr-1" />
                                Rejoin Student
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Follow-up Modal */}
      {followupCase && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900">
                Rejoin Follow-up — {followupCase.student_name}
              </h3>
              <button
                type="button"
                onClick={() => setFollowupCase(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveFollowup} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Follow-up Status</label>
                  <select
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value as RejoinFollowupStatus)}
                    className="w-full h-9 border border-slate-300 rounded-md px-2.5 bg-white text-slate-800"
                  >
                    {FOLLOWUP_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Planned Rejoin Date</label>
                  <input
                    type="date"
                    value={fPlannedDate}
                    onChange={(e) => setFPlannedDate(e.target.value)}
                    className="w-full h-9 border border-slate-300 rounded-md px-2.5 bg-white text-slate-800"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Next Follow-up Date</label>
                <input
                  type="date"
                  value={fNextDate}
                  onChange={(e) => setFNextDate(e.target.value)}
                  className="w-full h-9 border border-slate-300 rounded-md px-2.5 bg-white text-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Follow-up Notes</label>
                <textarea
                  rows={3}
                  value={fNotes}
                  onChange={(e) => setFNotes(e.target.value)}
                  placeholder="Add call summary or rejoining discussion notes..."
                  className="w-full border border-slate-300 rounded-md p-2 text-slate-800"
                />
              </div>

              {(followupCase.followups || []).length > 0 && (
                <div className="border-t border-slate-100 pt-3">
                  <p className="font-semibold text-slate-700 mb-1.5">Previous Follow-up History</p>
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {(followupCase.followups || []).map((f) => (
                      <div key={f.id} className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px]">
                        <div className="flex items-center justify-between font-semibold text-slate-800">
                          <span>{f.followup_status}</span>
                          <span className="text-slate-500">{formatDate(f.followup_date)}</span>
                        </div>
                        {f.notes && <p className="text-slate-600 mt-0.5">{f.notes}</p>}
                        <p className="text-slate-400 mt-0.5">By {f.sales_user_name || 'Sales'}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={() => setFollowupCase(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="sap" size="sm" disabled={savingFollowup}>
                  {savingFollowup ? 'Saving...' : 'Save Follow-up'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rejoin Confirmation Modal */}
      {rejoinCase && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>Confirm Student Rejoining</span>
              </h3>
              <button
                type="button"
                onClick={() => setRejoinCase(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmRejoin} className="p-4 space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <p>
                  <span className="text-slate-500">Student Name:</span>{' '}
                  <strong className="text-slate-900">{rejoinCase.student_name}</strong>
                </p>
                <p>
                  <span className="text-slate-500">Course:</span>{' '}
                  <strong className="text-slate-800">{rejoinCase.course_name || '—'}</strong>
                </p>
                <p>
                  <span className="text-slate-500">Institute:</span>{' '}
                  <strong className="text-slate-800">{rejoinCase.institute_name || '—'}</strong>
                </p>
                <p>
                  <span className="text-slate-500">Existing Access Status:</span>{' '}
                  <Badge variant="danger" className="text-[10px]">
                    {rejoinCase.access_status}
                  </Badge>
                </p>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Rejoin Date (Optional)</label>
                <input
                  type="date"
                  value={actualRejoinDate}
                  onChange={(e) => setActualRejoinDate(e.target.value)}
                  className="w-full h-9 border border-slate-300 rounded-md px-2.5 bg-white text-slate-800"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Note (Optional)</label>
                <textarea
                  rows={2}
                  value={rejoinNote}
                  onChange={(e) => setRejoinNote(e.target.value)}
                  placeholder="Optional rejoining remarks..."
                  className="w-full border border-slate-300 rounded-md p-2 text-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={() => setRejoinCase(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="sap" size="sm" disabled={confirmingRejoin}>
                  {confirmingRejoin ? 'Restoring Access...' : 'Confirm Rejoining'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
