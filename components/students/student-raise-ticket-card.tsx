'use client';

import * as React from 'react';
import {
  Ticket,
  Plus,
  Send,
  Clock,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Tag,
  Paperclip,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FileUpload } from '@/components/ui/file-upload';
import { useToast } from '@/components/ui/toast';
import { formatDateTime } from '@/lib/utils/formatters';
import { getRoleLabel } from '@/lib/utils/role-labels';
import { formatModuleTitle, isExcludedSupportTicketModule } from '@/lib/utils/module-labels';
import type { CourseModule, DoubtCategory, DoubtPriority, DoubtStatus, StudentDoubt } from '@/types';

interface StudentRaiseTicketCardProps {
  studentId: string;
  mode?: 'student' | 'staff';
  modules?: CourseModule[];
}

const FALLBACK_MODULES = [
  'General',
  'SAP FICO',
  'SAP MM',
  'SAP SD',
  'SAP PP',
  'SAP ABAP',
];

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

function formatPriorityLabel(priority: DoubtPriority): string {
  switch (priority) {
    case 'Urgent':
    case 'High':
      return 'P1 High';
    case 'Medium':
      return 'P2 Medium';
    case 'Low':
      return 'P3 Low';
    default:
      return priority;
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

export function StudentRaiseTicketCard({ studentId, modules = [] }: StudentRaiseTicketCardProps) {
  const toast = useToast();
  const [tickets, setTickets] = React.useState<StudentDoubt[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const moduleOptions = React.useMemo(() => {
    const titles = modules
      .map((m) => m.title?.trim())
      .filter((t): t is string => Boolean(t))
      .filter((t) => !isExcludedSupportTicketModule(t))
      .map((t) => formatModuleTitle(t));
    return titles.length > 0 ? titles : FALLBACK_MODULES;
  }, [modules]);

  // New ticket form state
  const [title, setTitle] = React.useState('');
  const [selectedModule, setSelectedModule] = React.useState('');
  const [priority, setPriority] = React.useState<'' | 'P1' | 'P2' | 'P3'>('');
  const [sapTcode, setSapTcode] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [attachmentUrl, setAttachmentUrl] = React.useState('');
  const [uploadingAttachment, setUploadingAttachment] = React.useState(false);

  // Expanded ticket + reply state
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [replyText, setReplyText] = React.useState<Record<string, string>>({});
  const [replyingId, setReplyingId] = React.useState<string | null>(null);
  const [closingId, setClosingId] = React.useState<string | null>(null);

  const fetchTickets = React.useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setRefreshing(true);
      try {
        const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const data = await res.json();
        if (res.ok && data?.success && Array.isArray(data.tickets)) {
          setTickets(data.tickets);
          setExpandedId((prev) => prev || data.tickets[0]?.id || null);
        }
      } catch {
        // Silent background error; user can retry via refresh
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [studentId]
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setLoading(true);
      fetchTickets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchTickets]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !selectedModule.trim() || !priority || !description.trim()) {
      setError('Please select an issue type, module, priority, and enter a description.');
      return;
    }

    const derivedCategory: DoubtCategory =
      title === 'Server related' ? 'Lab / Server Error' : 'Academic Concept';

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'create',
          title: title.trim(),
          category: derivedCategory,
          priority,
          module_name: selectedModule,
          sap_tcode: sapTcode.trim() || undefined,
          description: description.trim(),
          attachment_url: attachmentUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to raise support ticket.');
      }

      setTickets((prev) => [data.ticket, ...prev]);
      setExpandedId(data.ticket.id);
      setTitle('');
      setSelectedModule('');
      setPriority('');
      setSapTcode('');
      setDescription('');
      setAttachmentUrl('');
      toast.success('Support ticket raised', `Ticket ${data.ticket.ticket_number} submitted.`);
    } catch (err: any) {
      const msg = err?.message || 'Unable to raise support ticket.';
      setError(msg);
      toast.error('Error raising ticket', msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReply = async (ticketId: string) => {
    const msg = (replyText[ticketId] || '').trim();
    if (!msg) return;

    setReplyingId(ticketId);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'reply',
          doubt_id: ticketId,
          message: msg,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to send reply.');
      }

      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                status: t.status === 'Open' ? 'In Progress' : t.status,
                updated_at: data.message.created_at,
                messages: [...(t.messages || []), data.message],
              }
            : t
        )
      );
      setReplyText((prev) => ({ ...prev, [ticketId]: '' }));
      toast.success('Reply sent');
    } catch (err: any) {
      toast.error('Error sending reply', err?.message || 'Unable to send reply.');
    } finally {
      setReplyingId(null);
    }
  };

  const handleCloseTicket = async (ticketId: string) => {
    setClosingId(ticketId);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'close',
          doubt_id: ticketId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to close ticket.');
      }
      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                status: 'Closed',
                status_history: data.status_history || t.status_history,
                updated_at: new Date().toISOString(),
              }
            : t
        )
      );
      toast.success('Ticket closed', 'Your support ticket has been closed.');
    } catch (err: any) {
      toast.error('Unable to close ticket', err?.message || 'Please try again.');
    } finally {
      setClosingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Raise a Ticket Form */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-base flex items-center gap-2">
            <Ticket className="h-4 w-4 text-[#0A6ED1]" />
            <span>Raise a Support Ticket</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <form onSubmit={handleCreateTicket} className="space-y-3 text-xs">
            {error && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Issue Type <span className="text-rose-500">*</span>
                </label>
                <select
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  required
                >
                  <option value="" disabled>
                    Select Issue Type...
                  </option>
                  <option value="Subject related">Subject related</option>
                  <option value="Server related">Server related</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Module <span className="text-rose-500">*</span>
                </label>
                <select
                  value={selectedModule}
                  onChange={(e) => setSelectedModule(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  required
                >
                  <option value="" disabled>
                    Select Module...
                  </option>
                  {moduleOptions.map((mod) => (
                    <option key={mod} value={mod}>
                      {mod}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Priority <span className="text-rose-500">*</span>
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as '' | 'P1' | 'P2' | 'P3')}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  required
                >
                  <option value="" disabled>
                    Select Priority...
                  </option>
                  <option value="P1">P1 High</option>
                  <option value="P2">P2 Medium</option>
                  <option value="P3">P3 Low</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  SAP T-Code (Optional)
                </label>
                <Input
                  value={sapTcode}
                  onChange={(e) => setSapTcode(e.target.value)}
                  placeholder="e.g., FB50, MIRO, VA01"
                  className="text-xs uppercase"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Issue Description <span className="text-rose-500">*</span>
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="Describe your question, error message, or issue in detail..."
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-2.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
                required
              />
            </div>

            <FileUpload
              bucket="doubt-attachments"
              label="Attachment (Optional)"
              entityId={studentId}
              value={attachmentUrl}
              onChange={(url) => setAttachmentUrl(url)}
              onRemove={() => setAttachmentUrl('')}
              onUploadingChange={setUploadingAttachment}
              compact
            />

            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                disabled={submitting || uploadingAttachment}
                className="gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" />
                {uploadingAttachment ? 'Uploading...' : submitting ? 'Submitting...' : 'Raise Ticket'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Existing Tickets List */}
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" />
            <span>My Raised Tickets</span>
            <Badge variant="secondary" className="text-[10px]">
              {tickets.length}
            </Badge>
          </CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchTickets(true)}
            disabled={refreshing}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="p-4">
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500 animate-pulse">
              Loading tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No support tickets raised yet. Use the form above to submit a ticket.
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.map((ticket) => {
                const isExpanded = expandedId === ticket.id;
                const isClosed = ticket.status === 'Closed';
                const handleCloseTicket = async (ticketId: string) => {
    setClosingId(ticketId);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'close',
          doubt_id: ticketId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to close ticket.');
      }
      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                status: 'Closed',
                status_history: data.status_history || t.status_history,
                updated_at: new Date().toISOString(),
              }
            : t
        )
      );
      toast.success('Ticket closed', 'Your support ticket has been closed.');
    } catch (err: any) {
      toast.error('Unable to close ticket', err?.message || 'Please try again.');
    } finally {
      setClosingId(null);
    }
  };

  return (
                  <div
                    key={ticket.id}
                    className="border border-slate-200 rounded-xl bg-slate-50/50 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : ticket.id)}
                      className="w-full p-3.5 text-left flex items-start justify-between gap-3 hover:bg-slate-100/70 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-[#0A6ED1]">
                            {ticket.ticket_number}
                          </span>
                          <Badge variant={getStatusVariant(ticket.status)} className="text-[10px]">
                            {ticket.status}
                          </Badge>
                          <Badge variant={getPriorityVariant(ticket.priority)} className="text-[10px]">
                            {formatPriorityLabel(ticket.priority)}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {ticket.category}
                          </Badge>
                          {ticket.sap_tcode && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700 font-mono text-[10px]">
                              <Tag className="h-2.5 w-2.5" />
                              {ticket.sap_tcode}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {ticket.title}
                        </p>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span>Raised: {formatDateTime(ticket.created_at)}</span>
                          {ticket.assigned_to_name && (
                            <span>Assigned to: {ticket.assigned_to_name}</span>
                          )}
                        </div>
                      </div>
                      <div className="text-slate-400 shrink-0 mt-1">
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-200 bg-white p-3.5 space-y-3">
                        {ticket.resolution_notes && (
                          <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                            <div className="font-semibold flex items-center gap-1.5 mb-0.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Resolution Notes</span>
                            </div>
                            <p className="whitespace-pre-wrap">{ticket.resolution_notes}</p>
                          </div>
                        )}

                        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                          {(ticket.messages && ticket.messages.length > 0
                            ? ticket.messages
                            : [
                                {
                                  id: 'initial',
                                  doubt_id: ticket.id,
                                  sender_id: ticket.student_id,
                                  sender_name: ticket.student_name,
                                  sender_role: 'student' as const,
                                  message: ticket.description,
                                  created_at: ticket.created_at,
                                },
                              ]
                          ).map((msg) => {
                            const isStudentMsg = msg.sender_role === 'student';
                            const handleCloseTicket = async (ticketId: string) => {
    setClosingId(ticketId);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/tickets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'close',
          doubt_id: ticketId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to close ticket.');
      }
      setTickets((prev) =>
        prev.map((t) =>
          t.id === ticketId
            ? {
                ...t,
                status: 'Closed',
                status_history: data.status_history || t.status_history,
                updated_at: new Date().toISOString(),
              }
            : t
        )
      );
      toast.success('Ticket closed', 'Your support ticket has been closed.');
    } catch (err: any) {
      toast.error('Unable to close ticket', err?.message || 'Please try again.');
    } finally {
      setClosingId(null);
    }
  };

  return (
                              <div
                                key={msg.id}
                                className={`p-2.5 rounded-lg border text-xs ${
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
                                  <a
                                    href={msg.attachment_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-medium text-[#0A6ED1] hover:underline"
                                  >
                                    <Paperclip className="h-3 w-3" />
                                    <span>View Attachment</span>
                                  </a>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {!isClosed && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Input
                              value={replyText[ticket.id] || ''}
                              onChange={(e) =>
                                setReplyText((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  handleSendReply(ticket.id);
                                }
                              }}
                              placeholder="Write a follow-up reply..."
                              className="text-xs flex-1 min-w-[180px]"
                            />
                            <Button
                              type="button"
                              size="sm"
                              disabled={
                                replyingId === ticket.id || !(replyText[ticket.id] || '').trim()
                              }
                              onClick={() => handleSendReply(ticket.id)}
                              className="gap-1.5 shrink-0"
                            >
                              <Send className="h-3.5 w-3.5" />
                              {replyingId === ticket.id ? 'Sending...' : 'Reply'}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={closingId === ticket.id}
                              onClick={() => handleCloseTicket(ticket.id)}
                              className="gap-1.5 shrink-0 border-slate-300 text-slate-700 hover:bg-slate-100"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {closingId === ticket.id ? 'Closing...' : 'Close Ticket'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
