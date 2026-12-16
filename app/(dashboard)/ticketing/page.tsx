'use client';

import * as React from 'react';
import {
  Ticket,
  Search,
  RefreshCw,
  MessageSquare,
  Send,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Paperclip,
  Tag,
  History,
  Trash2,
  ExternalLink,
  Filter,
  X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { FileUpload } from '@/components/ui/file-upload';
import { useToast } from '@/components/ui/toast';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDateTime } from '@/lib/utils/formatters';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { DoubtCategory, DoubtPriority, DoubtStatus, StudentDoubt } from '@/types';

const STATUS_OPTIONS: DoubtStatus[] = [
  'Open',
  'In Progress',
  'Waiting for Student',
  'Resolved',
  'Closed',
  'Reopened',
];

const CATEGORY_OPTIONS: DoubtCategory[] = [
  'Academic Concept',
  'SAP Configuration',
  'Lab / Server Error',
  'Assignment Doubt',
  'General Query',
];

const PRIORITY_OPTIONS: DoubtPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

interface SummaryCounts {
  total: number;
  open: number;
  in_progress: number;
  waiting_for_student: number;
  resolved: number;
  closed: number;
  urgent: number;
  unread: number;
}

const EMPTY_SUMMARY: SummaryCounts = {
  total: 0,
  open: 0,
  in_progress: 0,
  waiting_for_student: 0,
  resolved: 0,
  closed: 0,
  urgent: 0,
  unread: 0,
};

function getStatusVariant(status: DoubtStatus): 'success' | 'info' | 'warning' | 'danger' | 'secondary' {
  switch (status) {
    case 'Resolved':
    case 'Closed':
      return 'success';
    case 'In Progress':
      return 'info';
    case 'Waiting for Student':
    case 'Assigned':
      return 'warning';
    case 'Reopened':
    case 'Open':
    default:
      return 'danger';
  }
}

function getPriorityVariant(priority: DoubtPriority): 'success' | 'info' | 'warning' | 'danger' | 'secondary' {
  switch (priority) {
    case 'Urgent':
    case 'High':
      return 'danger';
    case 'Medium':
      return 'warning';
    case 'Low':
    default:
      return 'secondary';
  }
}

function isImageAttachment(url?: string): boolean {
  if (!url) return false;
  return /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(url);
}

export default function ConsultantTicketingPage() {
  const { role } = useAuth();
  const toast = useToast();
  const isSuperAdmin = role === 'super_admin';

  const [tickets, setTickets] = React.useState<StudentDoubt[]>([]);
  const [summary, setSummary] = React.useState<SummaryCounts>(EMPTY_SUMMARY);
  const [courses, setCourses] = React.useState<Array<{ id: string; name: string }>>([]);
  const [modules, setModules] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  // Filters
  const [search, setSearch] = React.useState('');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [moduleFilter, setModuleFilter] = React.useState('All');
  const [categoryFilter, setCategoryFilter] = React.useState('All');
  const [priorityFilter, setPriorityFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');

  // Selected Ticket Modal State
  const [selectedTicket, setSelectedTicket] = React.useState<StudentDoubt | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [replyMessage, setReplyMessage] = React.useState('');
  const [replyAttachmentUrl, setReplyAttachmentUrl] = React.useState('');
  const [replyStatusOverride, setReplyStatusOverride] = React.useState<string>('');
  const [submittingReply, setSubmittingReply] = React.useState(false);

  // Status & Resolution update state
  const [editStatus, setEditStatus] = React.useState<DoubtStatus>('Open');
  const [resolutionRemarks, setResolutionRemarks] = React.useState('');
  const [updatingStatus, setUpdatingStatus] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const fetchTickets = React.useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('search', search.trim());
        if (courseFilter !== 'All') qs.set('course_id', courseFilter);
        if (moduleFilter !== 'All') qs.set('module', moduleFilter);
        if (categoryFilter !== 'All') qs.set('category', categoryFilter);
        if (priorityFilter !== 'All') qs.set('priority', priorityFilter);
        if (statusFilter !== 'All') qs.set('status', statusFilter);

        const res = await fetch(`/api/ticketing?${qs.toString()}`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.error || 'Failed to load tickets.');
        }
        setTickets(Array.isArray(data.tickets) ? data.tickets : []);
        setSummary(data.summary || EMPTY_SUMMARY);
        if (data.facets) {
          setCourses(Array.isArray(data.facets.courses) ? data.facets.courses : []);
          setModules(Array.isArray(data.facets.modules) ? data.facets.modules : []);
        }
      } catch (err: any) {
        toast.error('Error loading tickets', err?.message || 'Unable to fetch ticketing data.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [search, courseFilter, moduleFilter, categoryFilter, priorityFilter, statusFilter, toast]
  );

  React.useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  const openTicketDetail = React.useCallback(
    async (ticket: StudentDoubt) => {
      setSelectedTicket(ticket);
      setEditStatus(ticket.status);
      setResolutionRemarks(ticket.resolution_notes || '');
      setReplyMessage('');
      setReplyAttachmentUrl('');
      setReplyStatusOverride('');
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/ticketing/${encodeURIComponent(ticket.id)}?mark_read=true`, {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const data = await res.json();
        if (res.ok && data?.success && data.ticket) {
          setSelectedTicket(data.ticket);
          setEditStatus(data.ticket.status);
          setResolutionRemarks(data.ticket.resolution_notes || '');
          setTickets((prev) =>
            prev.map((t) => (t.id === data.ticket.id ? { ...data.ticket, unread_for_consultant: false } : t))
          );
          window.dispatchEvent(new Event('ticketing:updated'));
        }
      } catch {
        // Keep optimistic ticket view
      } finally {
        setDetailLoading(false);
      }
    },
    []
  );

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !replyMessage.trim()) return;
    setSubmittingReply(true);
    try {
      const res = await fetch(`/api/ticketing/${encodeURIComponent(selectedTicket.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'reply',
          message: replyMessage.trim(),
          attachment_url: replyAttachmentUrl || undefined,
          status: replyStatusOverride || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to send reply.');
      }
      setSelectedTicket(data.ticket);
      setEditStatus(data.ticket.status);
      setReplyMessage('');
      setReplyAttachmentUrl('');
      setReplyStatusOverride('');
      toast.success('Reply sent', `Response added to ${selectedTicket.ticket_number}.`);
      window.dispatchEvent(new Event('ticketing:updated'));
      fetchTickets(true);
    } catch (err: any) {
      toast.error('Reply failed', err?.message || 'Unable to send reply.');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!selectedTicket) return;
    setUpdatingStatus(true);
    try {
      const res = await fetch(`/api/ticketing/${encodeURIComponent(selectedTicket.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'update_status',
          status: editStatus,
          resolution_notes: resolutionRemarks,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to update ticket status.');
      }
      setSelectedTicket(data.ticket);
      setEditStatus(data.ticket.status);
      setResolutionRemarks(data.ticket.resolution_notes || '');
      toast.success('Ticket updated', `${selectedTicket.ticket_number} is now ${data.ticket.status}.`);
      window.dispatchEvent(new Event('ticketing:updated'));
      fetchTickets(true);
    } catch (err: any) {
      toast.error('Update failed', err?.message || 'Unable to update ticket status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDeleteTicket = async (ticket: StudentDoubt) => {
    if (!isSuperAdmin) return;
    if (!window.confirm(`Permanently delete ticket ${ticket.ticket_number}? This action cannot be undone.`)) {
      return;
    }
    setDeletingId(ticket.id);
    try {
      const res = await fetch(`/api/ticketing/${encodeURIComponent(ticket.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to delete ticket.');
      }
      if (selectedTicket?.id === ticket.id) {
        setSelectedTicket(null);
      }
      toast.success('Ticket deleted', `${ticket.ticket_number} was permanently deleted.`);
      window.dispatchEvent(new Event('ticketing:updated'));
      fetchTickets(true);
    } catch (err: any) {
      toast.error('Delete failed', err?.message || 'Unable to delete ticket.');
    } finally {
      setDeletingId(null);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setCourseFilter('All');
    setModuleFilter('All');
    setCategoryFilter('All');
    setPriorityFilter('All');
    setStatusFilter('All');
  };

  const summaryCards = [
    {
      label: 'Total Tickets',
      value: summary.total,
      icon: Ticket,
      tone: 'text-[#0A6ED1] bg-blue-50 border-blue-200',
      onClick: () => {
        setStatusFilter('All');
        setPriorityFilter('All');
      },
    },
    {
      label: 'Open Tickets',
      value: summary.open,
      icon: AlertTriangle,
      tone: 'text-rose-700 bg-rose-50 border-rose-200',
      onClick: () => setStatusFilter('Open'),
    },
    {
      label: 'In Progress',
      value: summary.in_progress,
      icon: Clock,
      tone: 'text-sky-700 bg-sky-50 border-sky-200',
      onClick: () => setStatusFilter('In Progress'),
    },
    {
      label: 'Resolved',
      value: summary.resolved,
      icon: CheckCircle2,
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
      onClick: () => setStatusFilter('Resolved'),
    },
  ];

  const hasActiveFilters =
    Boolean(search) ||
    courseFilter !== 'All' ||
    moduleFilter !== 'All' ||
    categoryFilter !== 'All' ||
    priorityFilter !== 'All' ||
    statusFilter !== 'All';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Ticket className="h-6 w-6 text-[#0A6ED1]" />
            <span>Consultant Ticketing Desk</span>
            {summary.unread > 0 && (
              <Badge variant="danger" className="text-xs">
                {summary.unread} Unread
              </Badge>
            )}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Manage and resolve support tickets raised by your assigned students.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fetchTickets(true)}
          disabled={refreshing}
          className="gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* 4 Dynamic Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              className={`text-left p-3.5 rounded-xl border transition-all hover:shadow-sm ${card.tone}`}
            >
              <div className="flex items-center justify-between gap-1 mb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider opacity-85 truncate">
                  {card.label}
                </span>
                <Icon className="h-4 w-4 shrink-0 opacity-80" />
              </div>
              <div className="text-2xl font-bold tabular-nums">{card.value}</div>
            </button>
          );
        })}
      </div>

      {/* Search & Filters */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold flex items-center gap-2 text-slate-800">
            <Filter className="h-4 w-4 text-[#0A6ED1]" />
            <span>Search &amp; Filters</span>
          </CardTitle>
          {hasActiveFilters && (
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters} className="text-xs gap-1 h-7">
              <X className="h-3.5 w-3.5" />
              Clear Filters
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Student Name, Student ID, Ticket #..."
                className="pl-8 text-xs"
              />
            </div>

            <select
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              aria-label="Filter by Course"
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="All">All Courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              aria-label="Filter by Module"
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="All">All Modules</option>
              {modules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by Category"
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="All">All Categories</option>
              {CATEGORY_OPTIONS.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              aria-label="Filter by Priority"
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="All">All Priorities</option>
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by Status"
              className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
            >
              <option value="All">All Statuses</option>
              {STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
        </CardContent>
      </Card>

      {/* Ticket Register Table */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-base font-semibold text-slate-900">
            Ticket Register ({tickets.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500 animate-pulse">
              Loading tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No tickets match your current criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-3 px-3 whitespace-nowrap">Student Name</th>
                    <th className="py-3 px-3 whitespace-nowrap">Course</th>
                    <th className="py-3 px-3 whitespace-nowrap">Module / Topic</th>
                    <th className="py-3 px-3 whitespace-nowrap">Subject</th>
                    <th className="py-3 px-3 whitespace-nowrap">Status</th>
                    <th className="py-3 px-3 whitespace-nowrap text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tickets.map((ticket) => (
                    <tr
                      key={ticket.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        ticket.unread_for_consultant ? 'bg-blue-50/30' : ''
                      }`}
                    >
                      <td className="py-3 px-3 whitespace-nowrap font-medium text-slate-900">
                        <div className="flex items-center gap-1.5">
                          {ticket.unread_for_consultant && (
                            <span
                              title="Unread ticket update"
                              className="h-2 w-2 rounded-full bg-rose-500 shrink-0"
                            />
                          )}
                          <span>{ticket.student_name}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-700 max-w-[180px] truncate">
                        {ticket.course_name}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-slate-700">
                        {ticket.sap_tcode || ticket.module_name || 'General'}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-900 max-w-[240px] truncate">
                        {ticket.title}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <Badge variant={getStatusVariant(ticket.status)} className="text-[10px]">
                          {ticket.status}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openTicketDetail(ticket)}
                            className="h-7 px-2.5 text-xs gap-1"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            View / Reply
                          </Button>
                          {isSuperAdmin && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={deletingId === ticket.id}
                              onClick={() => handleDeleteTicket(ticket)}
                              title="Delete Ticket (Super Admin only)"
                              className="h-7 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
        </CardContent>
      </Card>

      {/* Ticket Detail & Conversation Modal */}
      <Modal
        isOpen={Boolean(selectedTicket)}
        onClose={() => setSelectedTicket(null)}
        title={
          selectedTicket
            ? `${selectedTicket.ticket_number} — ${selectedTicket.title}`
            : 'Ticket Details'
        }
        maxWidth="2xl"
      >
        {selectedTicket && (
          <div className="space-y-5 text-xs max-h-[75vh] overflow-y-auto pr-1">
            {/* Metadata Header */}
            <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200">
              <Badge variant={getStatusVariant(selectedTicket.status)}>{selectedTicket.status}</Badge>
              <Badge variant={getPriorityVariant(selectedTicket.priority)}>{selectedTicket.priority}</Badge>
              <Badge variant="outline">{selectedTicket.category}</Badge>
              {selectedTicket.sap_tcode && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[11px]">
                  <Tag className="h-3 w-3" />
                  {selectedTicket.sap_tcode}
                </span>
              )}
              {detailLoading && <span className="text-slate-400 italic">Syncing...</span>}
            </div>

            {/* Student & Ticket Context */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-500">Student:</span>{' '}
                <span className="font-semibold text-slate-900">
                  {selectedTicket.student_name} ({selectedTicket.admission_number})
                </span>
              </div>
              <div>
                <span className="text-slate-500">Course:</span>{' '}
                <span className="font-semibold text-slate-900">{selectedTicket.course_name}</span>
              </div>
              <div>
                <span className="text-slate-500">Module / Topic:</span>{' '}
                <span className="font-medium text-slate-800">
                  {selectedTicket.module_name || selectedTicket.sap_tcode || 'General'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Raised:</span>{' '}
                <span className="font-medium text-slate-800">
                  {formatDateTime(selectedTicket.created_at)}
                </span>
              </div>
            </div>

            {/* Student Initial Description */}
            <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Issue Description
              </div>
              <p className="text-slate-800 whitespace-pre-wrap">{selectedTicket.description}</p>
            </div>

            {/* Status Update & Resolution Remarks */}
            <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Status &amp; Resolution Remarks
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Update Status
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as DoubtStatus)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
                  >
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Resolution Remarks
                  </label>
                  <textarea
                    value={resolutionRemarks}
                    onChange={(e) => setResolutionRemarks(e.target.value)}
                    rows={2}
                    placeholder="Add resolution notes or status change remarks..."
                    className="w-full bg-white border border-slate-300 rounded-lg p-2 text-xs text-slate-800"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleUpdateStatus}
                  disabled={updatingStatus}
                  className="gap-1.5"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {updatingStatus ? 'Saving...' : 'Update Status & Remarks'}
                </Button>
              </div>
            </div>

            {/* Conversation History */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-[#0A6ED1]" />
                <span>Conversation History ({selectedTicket.messages?.length || 0})</span>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(selectedTicket.messages && selectedTicket.messages.length > 0
                  ? selectedTicket.messages
                  : [
                      {
                        id: 'initial',
                        doubt_id: selectedTicket.id,
                        sender_id: selectedTicket.student_id,
                        sender_name: selectedTicket.student_name,
                        sender_role: 'student' as const,
                        message: selectedTicket.description,
                        created_at: selectedTicket.created_at,
                      },
                    ]
                ).map((msg) => {
                  const isStudentMsg = msg.sender_role === 'student';
                  return (
                    <div
                      key={msg.id}
                      className={`p-3 rounded-lg border ${
                        isStudentMsg
                          ? 'bg-blue-50/70 border-blue-200/80'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-semibold text-slate-900">
                          {msg.sender_name}{' '}
                          <span className="text-[10px] font-normal text-slate-500">
                            ({getRoleLabel(msg.sender_role)})
                          </span>
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {formatDateTime(msg.created_at)}
                        </span>
                      </div>
                      <p className="text-slate-700 whitespace-pre-wrap">{msg.message}</p>
                      {msg.attachment_url && (
                        <div className="mt-2 space-y-1.5">
                          {isImageAttachment(msg.attachment_url) && (
                            <a
                              href={msg.attachment_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block max-w-xs"
                            >
                              <img
                                src={msg.attachment_url}
                                alt="Ticket attachment"
                                className="rounded-lg border border-slate-200 max-h-40 object-contain bg-white"
                              />
                            </a>
                          )}
                          <a
                            href={msg.attachment_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0A6ED1] hover:underline"
                          >
                            <Paperclip className="h-3 w-3" />
                            <span>Open Attachment</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Reply Form */}
            <form onSubmit={handleSendReply} className="space-y-3 pt-2 border-t border-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Reply to Student
              </div>
              <textarea
                value={replyMessage}
                onChange={(e) => setReplyMessage(e.target.value)}
                rows={3}
                placeholder="Write a clear response for the student..."
                className="w-full bg-white border border-slate-300 rounded-lg p-2.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
                required
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Set Status After Reply (Optional)
                  </label>
                  <select
                    value={replyStatusOverride}
                    onChange={(e) => setReplyStatusOverride(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs text-slate-800"
                  >
                    <option value="">Auto (In Progress)</option>
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <FileUpload
                  bucket="doubt-attachments"
                  label="Attachment (Optional)"
                  entityId={selectedTicket.student_id}
                  value={replyAttachmentUrl}
                  onChange={setReplyAttachmentUrl}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setSelectedTicket(null)}>
                  Close
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submittingReply || !replyMessage.trim()}
                  className="gap-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  {submittingReply ? 'Sending...' : 'Send Reply'}
                </Button>
              </div>
            </form>

            {/* Status Change History */}
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-slate-500" />
                <span>Status Change History</span>
              </div>
              {(!selectedTicket.status_history || selectedTicket.status_history.length === 0) ? (
                <p className="text-[11px] text-slate-400">No status transitions recorded yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedTicket.status_history.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-800">{entry.changed_by_name}</span>
                        <span className="text-slate-400">({getRoleLabel(entry.changed_by_role)})</span>
                        <span className="text-slate-600">
                          {entry.from_status ? `${entry.from_status} → ` : 'Created as '}
                          <strong className="text-slate-900">{entry.to_status}</strong>
                        </span>
                        {entry.remarks && (
                          <span className="text-slate-500 italic">— {entry.remarks}</span>
                        )}
                      </div>
                      <span className="text-slate-400">{formatDateTime(entry.changed_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
