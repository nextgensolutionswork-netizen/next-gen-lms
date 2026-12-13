'use client';

import * as React from 'react';
import { MessageSquare, Send, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/utils/formatters';
import { getRoleLabel } from '@/lib/utils/role-labels';
import { useToast } from '@/components/ui/toast';
import type { StudentConversationMessage } from '@/app/api/students/[id]/conversations/route';

interface StudentConversationCardProps {
  studentId: string;
  mode?: 'student' | 'staff';
}

export function StudentConversationCard({
  studentId,
  mode = 'staff',
}: StudentConversationCardProps) {
  const toast = useToast();
  const [messages, setMessages] = React.useState<StudentConversationMessage[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [sending, setSending] = React.useState(false);
  const [text, setText] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const listEndRef = React.useRef<HTMLDivElement | null>(null);

  const fetchMessages = React.useCallback(async (isInitial = false) => {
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
    }
  }, [studentId]);

  React.useEffect(() => {
    let active = true;
    void fetchMessages(true);

    const interval = setInterval(() => {
      if (active && typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void fetchMessages(false);
      }
    }, 4000);

    const handleFocus = () => {
      if (active) void fetchMessages(false);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
    }

    return () => {
      active = false;
      clearInterval(interval);
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus);
      }
    };
  }, [fetchMessages]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Please enter a message before submitting.');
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
      toast.success('Message sent');
      setTimeout(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (err: any) {
      const msg = err?.message || 'Unable to send message.';
      setError(msg);
      toast.error('Error sending message', msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#0A6ED1]" />
            <span>Student & Consultant Conversation</span>
          </CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchMessages(false)}
            className="text-xs h-7 px-2.5"
          >
            <RefreshCw className="h-3 w-3 mr-1" />
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="p-4 space-y-4">
          <div className="max-h-[380px] overflow-y-auto space-y-3 pr-1">
            {loading ? (
              <p className="text-xs text-slate-500 py-6 text-center">Loading conversation...</p>
            ) : messages.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                No messages yet. Start the conversation below.
              </p>
            ) : (
              messages.map((m) => {
                const isStudent = m.sender_role === 'student';
                return (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      isStudent
                        ? 'bg-blue-50/70 border-blue-200 ml-0 sm:mr-10'
                        : 'bg-slate-50 border-slate-200 ml-0 sm:ml-10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800">{m.sender_name}</span>
                        <Badge
                          variant={isStudent ? 'info' : 'secondary'}
                          className="text-[10px]"
                        >
                          {isStudent
                            ? 'Student'
                            : m.sender_role
                            ? getRoleLabel(m.sender_role as any)
                            : 'Consultant'}
                        </Badge>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {formatDateTime(m.created_at)}
                      </span>
                    </div>
                    <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                      {m.message}
                    </p>
                  </div>
                );
              })
            )}
            <div ref={listEndRef} />
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 pt-3 border-t border-slate-100 text-xs">
            {error && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                {mode === 'student' ? 'Message to Consultant *' : 'Message to Student *'}
              </label>
              <textarea
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={
                  mode === 'student'
                    ? 'Type your question, progress update, or message for your consultant...'
                    : 'Type your reply, guidance, or update for the student...'
                }
                required
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-3 text-slate-800 focus:ring-2 focus:ring-[#0A6ED1] focus:outline-none min-h-[100px]"
              />
            </div>
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                disabled={sending}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
              >
                <Send className="h-3.5 w-3.5 mr-1.5" />
                {sending ? 'Submitting...' : 'Submit'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
