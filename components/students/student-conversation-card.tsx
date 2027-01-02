'use client';

import * as React from 'react';
import { MessageSquare, Send, RefreshCw } from 'lucide-react';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { getRoleLabel } from '@/lib/utils/role-labels';
import { useToast } from '@/components/ui/toast';
import type { StudentConversationMessage } from '@/app/api/students/[id]/conversations/route';

interface StudentConversationCardProps {
  studentId: string;
  mode?: 'student' | 'staff';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const todayKey = getDateKey(new Date().toISOString());
  const yesterdayKey = getDateKey(new Date(Date.now() - 86400000).toISOString());
  const key = getDateKey(iso);
  if (key === todayKey) return 'Today';
  if (key === yesterdayKey) return 'Yesterday';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function StudentConversationCard({
  studentId,
  mode = 'staff',
}: StudentConversationCardProps) {
  const toast = useToast();
  const [messages, setMessages] = React.useState<StudentConversationMessage[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [text, setText] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const listEndRef = React.useRef<HTMLDivElement | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const prevCountRef = React.useRef(0);

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = 'smooth') => {
    listEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, []);

  const fetchMessages = React.useCallback(
    async (isInitial = false, isManual = false) => {
      if (isManual) setRefreshing(true);
      try {
        const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/conversations`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const data = await res.json();
        if (data?.success && Array.isArray(data.messages)) {
          setMessages(data.messages);
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        if (isInitial) setLoading(false);
        if (isManual) setRefreshing(false);
      }
    },
    [studentId]
  );

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchMessages(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchMessages]);

  React.useEffect(() => {
    if (messages.length > prevCountRef.current) {
      const behavior: ScrollBehavior = prevCountRef.current === 0 ? 'auto' : 'smooth';
      setTimeout(() => scrollToBottom(behavior), 40);
    }
    prevCountRef.current = messages.length;
  }, [messages.length, scrollToBottom]);

  const sendMessage = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Please enter a message before sending.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ message: trimmed }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to send message.');
      }
      setMessages((prev) => [...prev, data.message]);
      setText('');
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      setTimeout(() => scrollToBottom('smooth'), 40);
    } catch (err: any) {
      const msg = err?.message || 'Unable to send message.';
      setError(msg);
      toast.error('Error sending message', msg);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendMessage();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && text.trim()) {
        void sendMessage();
      }
    }
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    if (error) setError(null);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  };

  return (
    <Card className="overflow-hidden border-slate-200 shadow-sm">
      {/* Chat Header */}
      <CardHeader className="py-3 px-4 border-b border-slate-200 bg-white flex flex-row items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center text-[#0A6ED1]">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <CardTitle className="text-sm font-bold text-slate-900 leading-tight">
              Student &amp; Consultant Conversation
            </CardTitle>
            <p className="text-[11px] text-slate-500">
              {messages.length === 0
                ? 'Start a direct thread'
                : `${messages.length} message${messages.length === 1 ? '' : 's'}`}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void fetchMessages(false, true)}
          disabled={refreshing}
          className="text-xs h-7 px-2.5 text-slate-600"
        >
          <RefreshCw className={`h-3 w-3 mr-1 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </CardHeader>

      {/* Chat Message Thread */}
      <div
        ref={scrollContainerRef}
        className="h-[400px] overflow-y-auto bg-slate-50/80 px-4 py-4 space-y-2.5"
      >
        {loading ? (
          <div className="h-full flex items-center justify-center">
            <p className="text-xs text-slate-500">Loading conversation...</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-2">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="text-xs font-medium text-slate-600">No messages yet</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Send a message below to start the conversation.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const isStudentMsg = m.sender_role === 'student';
            const isOutgoing = mode === 'student' ? isStudentMsg : !isStudentMsg;

            const prev = idx > 0 ? messages[idx - 1] : null;
            const showDateDivider =
              !prev || getDateKey(prev.created_at) !== getDateKey(m.created_at);

            const isSameSenderAsPrev =
              Boolean(prev) &&
              !showDateDivider &&
              prev!.sender_name === m.sender_name &&
              prev!.sender_role === m.sender_role;

            const roleLabel = isStudentMsg
              ? 'Student'
              : m.sender_role
              ? getRoleLabel(m.sender_role as any)
              : 'Consultant';

            return (
              <React.Fragment key={m.id}>
                {showDateDivider && (
                  <div className="flex justify-center my-3">
                    <span className="px-3 py-0.5 rounded-full bg-slate-200/70 text-[10px] font-semibold text-slate-600">
                      {formatDateDivider(m.created_at)}
                    </span>
                  </div>
                )}

                <div
                  className={`flex items-end gap-2 ${
                    isOutgoing ? 'justify-end' : 'justify-start'
                  } ${isSameSenderAsPrev ? 'mt-0.5' : 'mt-2'}`}
                >
                  {/* Incoming Avatar */}
                  {!isOutgoing && (
                    <div className="w-7 shrink-0">
                      {!isSameSenderAsPrev && (
                        <div
                          className="h-7 w-7 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold flex items-center justify-center"
                          title={`${m.sender_name} (${roleLabel})`}
                        >
                          {getInitials(m.sender_name)}
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`flex flex-col max-w-[78%] sm:max-w-[70%] ${
                      isOutgoing ? 'items-end' : 'items-start'
                    }`}
                  >
                    {!isSameSenderAsPrev && (
                      <div
                        className={`flex items-center gap-1.5 mb-1 px-1 ${
                          isOutgoing ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <span className="text-[11px] font-semibold text-slate-700">
                          {isOutgoing ? 'You' : m.sender_name}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-200/70 text-slate-600 font-medium">
                          {roleLabel}
                        </span>
                      </div>
                    )}

                    <div
                      className={`px-3.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                        isOutgoing
                          ? 'bg-[#0A6ED1] text-white rounded-2xl rounded-br-sm shadow-xs'
                          : 'bg-white text-slate-800 border border-slate-200 rounded-2xl rounded-bl-sm shadow-xs'
                      }`}
                    >
                      <span>{m.message}</span>
                      <span
                        className={`block text-[10px] mt-1 text-right ${
                          isOutgoing ? 'text-blue-100' : 'text-slate-400'
                        }`}
                      >
                        {formatTimeOnly(m.created_at)}
                      </span>
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Bottom-Docked Chat Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 bg-white border-t border-slate-200 space-y-2"
      >
        {error && (
          <div className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
            {error}
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={handleTextareaChange}
            onKeyDown={handleKeyDown}
            placeholder={
              mode === 'student'
                ? 'Type a message to your consultant...'
                : 'Type a reply to the student...'
            }
            className="flex-1 resize-none text-xs bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-slate-800 placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-[#0A6ED1] focus:border-[#0A6ED1] focus:outline-none min-h-[40px] max-h-[120px]"
          />
          <Button
            type="submit"
            size="sm"
            disabled={sending || !text.trim()}
            className="h-10 px-4 rounded-xl bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs shrink-0 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5 mr-1.5" />
            {sending ? 'Sending...' : 'Send'}
          </Button>
        </div>
        <p className="text-[10px] text-slate-400 px-1">
          Press <span className="font-semibold text-slate-500">Enter</span> to send,{' '}
          <span className="font-semibold text-slate-500">Shift + Enter</span> for a new line.
        </p>
      </form>
    </Card>
  );
}
