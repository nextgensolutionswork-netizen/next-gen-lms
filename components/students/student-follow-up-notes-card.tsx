'use client';

import * as React from 'react';
import { MessageSquare, Plus, Calendar, Clock } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { StudentFollowUpNote } from '@/types';

interface StudentFollowUpNotesCardProps {
  studentId: string;
  mode?: 'student' | 'staff';
}

const CHANNELS: Array<NonNullable<StudentFollowUpNote['channel']>> = [
  'Call',
  'WhatsApp',
  'Email',
  'In-Person',
  'Other',
];

export function StudentFollowUpNotesCard({ studentId, mode = 'staff' }: StudentFollowUpNotesCardProps) {
  const toast = useToast();
  const [notes, setNotes] = React.useState<StudentFollowUpNote[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [channel, setChannel] = React.useState<NonNullable<StudentFollowUpNote['channel']>>('Call');
  const [nextDate, setNextDate] = React.useState('');
  const [noteText, setNoteText] = React.useState('');

  React.useEffect(() => {
    let active = true;
    const loadTimer = window.setTimeout(() => {
      if (active) setLoading(true);
    }, 0);
    fetch(`/api/students/${encodeURIComponent(studentId)}/follow-ups`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && Array.isArray(data.notes)) {
          setNotes(data.notes);
        }
      })
      .catch(() => {})
      .finally(() => {
        window.clearTimeout(loadTimer);
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(loadTimer);
    };
  }, [studentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) {
      setError('Please enter communication details before saving.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentId)}/follow-ups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          channel,
          next_follow_up_date: nextDate || null,
          note: noteText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to save follow-up note.');
      }
      setNotes((prev) => [data.note, ...prev]);
      setNoteText('');
      setNextDate('');
      toast.success('Follow-up note saved');
    } catch (err: any) {
      const msg = err?.message || 'Unable to save follow-up note.';
      setError(msg);
      toast.error('Error saving follow-up note', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-base flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-[#0A6ED1]" />
            <span>Record Follow-up Note</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            {error && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                {error}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Communication Channel
                </label>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as any)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                >
                  {CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Next Follow-up Date (Optional)"
                type="date"
                value={nextDate}
                onChange={(e) => setNextDate(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                {mode === 'student'
                  ? 'Message / Follow-up Update for Consultant *'
                  : 'Conversation Details & Follow-up Update *'}
              </label>
              <textarea
                rows={5}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder={
                  mode === 'student'
                    ? 'Write your update, questions, or follow-up message for your consultant...'
                    : 'Record to-and-fro conversation details, student progress updates, doubts discussed, or next steps...'
                }
                required
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-3 text-slate-800 focus:ring-2 focus:ring-[#0A6ED1] focus:outline-none min-h-[120px]"
              />
            </div>
            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                disabled={submitting}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white text-xs"
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                {submitting ? 'Saving...' : 'Add Follow-up Note'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between">
          <CardTitle className="text-base">Follow-up History ({notes.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          {loading ? (
            <p className="text-xs text-slate-500 py-4 text-center">Loading follow-up notes...</p>
          ) : notes.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              No follow-up notes recorded for this student yet.
            </p>
          ) : (
            <div className="space-y-3">
              {notes.map((item) => {
                const isStudentMsg = item.author_role === 'student';
                return (
                <div
                  key={item.id}
                  className={`p-3 rounded-lg border space-y-1.5 ${
                    isStudentMsg
                      ? 'border-blue-200 bg-blue-50/50'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px] bg-blue-50 text-blue-700 border-blue-200">
                        {item.channel || 'Call'}
                      </Badge>
                      <span className="text-xs font-semibold text-slate-800">{item.author_name}</span>
                      {item.author_role && (
                        <span className="text-[10px] text-slate-500">
                          ({getRoleLabel(item.author_role as any)})
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDateTime(item.created_at)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap">{item.note}</p>
                  {item.next_follow_up_date && (
                    <div className="text-[11px] text-amber-700 font-medium flex items-center gap-1 pt-0.5">
                      <Calendar className="h-3 w-3" />
                      <span>Next Follow-up: {formatDate(item.next_follow_up_date)}</span>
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
