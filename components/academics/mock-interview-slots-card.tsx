'use client';

import * as React from 'react';
import {
  Calendar,
  Clock,
  Plus,
  XCircle,
  BookOpen,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { formatDate } from '@/lib/utils/formatters';
import type { ConsultantShift, CourseModule, MockInterviewSlot } from '@/types';

const CONSULTANT_SHIFT_OPTIONS: Array<{
  value: ConsultantShift;
  label: string;
  timings: string[];
}> = [
  {
    value: '9_to_6',
    label: '9 AM – 6 PM (9–1 & 2–6)',
    timings: [
      '09:00 AM - 01:00 PM',
      '02:00 PM - 06:00 PM',
    ],
  },
  {
    value: '6_to_2',
    label: '6 AM – 2 PM (6–10 & 11–2)',
    timings: [
      '06:00 AM - 10:00 AM',
      '11:00 AM - 02:00 PM',
    ],
  },
  {
    value: '2_to_10',
    label: '2 PM – 10 PM (2–6 & 7–10)',
    timings: [
      '02:00 PM - 06:00 PM',
      '07:00 PM - 10:00 PM',
    ],
  },
];

interface MockInterviewSlotsCardProps {
  mode: 'student' | 'staff';
  studentId?: string;
  courseId?: string;
  modules?: CourseModule[];
  maxMocksReached?: boolean;
  onEvaluateSlot?: (slot: MockInterviewSlot) => void;
}

export function MockInterviewSlotsCard({
  mode,
  studentId,
  courseId,
  modules = [],
  maxMocksReached = false,
  onEvaluateSlot,
}: MockInterviewSlotsCardProps) {
  const [slots, setSlots] = React.useState<MockInterviewSlot[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [feedback, setFeedback] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Student Book Slot modal
  const [bookModalOpen, setBookModalOpen] = React.useState(false);
  const [selectedSlotId, setSelectedSlotId] = React.useState('');
  const [bookModuleId, setBookModuleId] = React.useState('');
  const [bookCustomTopic, setBookCustomTopic] = React.useState('');
  const [bookingBusy, setBookingBusy] = React.useState(false);
  const [bookError, setBookError] = React.useState<string | null>(null);
  const [studentClearedModuleIds, setStudentClearedModuleIds] = React.useState<Set<string>>(new Set());
  const [studentClearedTopics, setStudentClearedTopics] = React.useState<Set<string>>(new Set());

  // Consultant Shift & Publish Slot modal
  const [consultantShift, setConsultantShift] = React.useState<ConsultantShift>('9_to_6');
  const [savingShift, setSavingShift] = React.useState(false);
  const [createModalOpen, setCreateModalOpen] = React.useState(false);
  const [slotDate, setSlotDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [slotTimePreset, setSlotTimePreset] = React.useState(CONSULTANT_SHIFT_OPTIONS[0].timings[0]);
  const [createNotes, setCreateNotes] = React.useState('');
  const [creatingBusy, setCreatingBusy] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const activeShiftConfig = React.useMemo(
    () =>
      CONSULTANT_SHIFT_OPTIONS.find((opt) => opt.value === consultantShift) ||
      CONSULTANT_SHIFT_OPTIONS[0],
    [consultantShift]
  );

  React.useEffect(() => {
    if (mode !== 'staff') return;
    let active = true;
    fetch('/api/academics/consultant-shift', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((json) => {
        if (active && json?.success && json.shift) {
          setConsultantShift(json.shift as ConsultantShift);
          const cfg = CONSULTANT_SHIFT_OPTIONS.find((o) => o.value === json.shift);
          if (cfg?.timings[0]) {
            setSlotTimePreset(cfg.timings[0]);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode]);

  const handleChangeShift = async (nextShift: ConsultantShift) => {
    const prev = consultantShift;
    setConsultantShift(nextShift);
    const cfg = CONSULTANT_SHIFT_OPTIONS.find((o) => o.value === nextShift);
    if (cfg?.timings[0]) {
      setSlotTimePreset(cfg.timings[0]);
    }
    setSavingShift(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/academics/consultant-shift', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ shift: nextShift }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to update shift.');
      }
      setFeedback({
        type: 'success',
        text: `Shift updated to ${cfg?.label || nextShift}.`,
      });
    } catch (err: any) {
      setConsultantShift(prev);
      setFeedback({ type: 'error', text: err?.message || 'Unable to update shift.' });
    } finally {
      setSavingShift(false);
    }
  };

  const fetchSlotsPayload = React.useCallback(async () => {
    const params = new URLSearchParams();
    if (courseId) params.set('course_id', courseId);
    if (studentId && mode === 'student') params.set('student_id', studentId);
    const res = await fetch(`/api/academics/mock-interview-slots?${params.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    return res.json();
  }, [courseId, studentId, mode]);

  const loadSlots = React.useCallback(async () => {
    try {
      setLoading(true);
      const json = await fetchSlotsPayload();
      if (json?.success && Array.isArray(json.slots)) {
        setSlots(json.slots);
      }
    } catch {
      // keep existing slots
    } finally {
      setLoading(false);
    }
  }, [fetchSlotsPayload]);

  React.useEffect(() => {
    let active = true;
    fetchSlotsPayload()
      .then((json) => {
        if (active && json?.success && Array.isArray(json.slots)) {
          setSlots(json.slots);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSlotsPayload]);

  const availableSlots = React.useMemo(
    () => slots.filter((s) => s.status === 'Available'),
    [slots]
  );

  const myBookedSlots = React.useMemo(() => {
    if (mode === 'student') {
      return slots.filter(
        (s) => s.status !== 'Available' && (!studentId || s.booked_student_id === studentId)
      );
    }
    if (studentId) {
      return slots.filter(
        (s) => s.status === 'Available' || s.booked_student_id === studentId
      );
    }
    return slots;
  }, [slots, mode, studentId]);

  React.useEffect(() => {
    if (mode !== 'student') return;
    let active = true;
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    fetch(`/api/academics/mock-interviews${qs}`, { cache: 'no-store', credentials: 'same-origin' })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json?.success || !Array.isArray(json.interviews)) return;
        const clearedMods = new Set<string>();
        const clearedTops = new Set<string>();
        for (const item of json.interviews) {
          if (studentId && item.student_id !== studentId) continue;
          if (item.status === 'Cleared') {
            if (item.module_id) clearedMods.add(String(item.module_id));
            if (item.topics) clearedTops.add(String(item.topics).trim().toLowerCase());
          }
        }
        setStudentClearedModuleIds(clearedMods);
        setStudentClearedTopics(clearedTops);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode, studentId]);

  const orderedModules = React.useMemo(
    () => modules.slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
    [modules]
  );

  const firstUnclearedModuleIndex = React.useMemo(() => {
    if (orderedModules.length === 0) return -1;
    return orderedModules.findIndex((m) => !studentClearedModuleIds.has(m.id));
  }, [orderedModules, studentClearedModuleIds]);

  const openBookModal = () => {
    setFeedback(null);
    setBookError(null);
    const firstAvail = availableSlots[0];
    setSelectedSlotId(firstAvail?.id || '');
    const eligibleMod =
      firstUnclearedModuleIndex >= 0
        ? orderedModules[firstUnclearedModuleIndex]
        : undefined;
    setBookModuleId(eligibleMod?.id || firstAvail?.module_id || '');
    setBookCustomTopic(eligibleMod?.title || firstAvail?.mock_topic || '');
    setBookModalOpen(true);
  };

  const handleSelectSlotForBooking = (id: string) => {
    setSelectedSlotId(id);
    const found = availableSlots.find((s) => s.id === id);
    if (found) {
      setBookModuleId(found.module_id || '');
      setBookCustomTopic(found.mock_topic || '');
    }
  };

  const handleBookSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotId) return;

    const selectedMod = orderedModules.find((m) => m.id === bookModuleId);
    const resolvedTopic = bookCustomTopic.trim() || selectedMod?.title || '';
    if (!resolvedTopic) {
      setBookError('Please select a module or enter a Mock Topic.');
      return;
    }
    if (
      (bookModuleId && studentClearedModuleIds.has(bookModuleId)) ||
      studentClearedTopics.has(resolvedTopic.toLowerCase())
    ) {
      setBookError(`You have already cleared "${resolvedTopic}" and cannot book another slot for it.`);
      return;
    }
    if (orderedModules.length > 0 && bookModuleId && firstUnclearedModuleIndex >= 0) {
      const selectedIdx = orderedModules.findIndex((m) => m.id === bookModuleId);
      if (selectedIdx > firstUnclearedModuleIndex) {
        setBookError(
          `Please complete and clear "${orderedModules[firstUnclearedModuleIndex].title}" before booking "${orderedModules[selectedIdx].title}".`
        );
        return;
      }
    }

    setBookingBusy(true);
    setBookError(null);
    setFeedback(null);
    try {
      const res = await fetch(`/api/academics/mock-interview-slots/${encodeURIComponent(selectedSlotId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'book',
          module_id: bookModuleId || null,
          mock_topic: resolvedTopic,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to book mock slot.');
      }
      setBookModalOpen(false);
      setFeedback({ type: 'success', text: `Mock interview slot booked for "${resolvedTopic}".` });
      await loadSlots();
    } catch (err: any) {
      setBookError(err?.message || 'Unable to book slot.');
    } finally {
      setBookingBusy(false);
    }
  };

  const handleCancelBooking = async (slotId: string) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/academics/mock-interview-slots/${encodeURIComponent(slotId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'cancel_booking' }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to cancel booking.');
      }
      setFeedback({ type: 'success', text: 'Booking cancelled and slot released.' });
      await loadSlots();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to cancel booking.' });
    }
  };

  const handleCreateSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveTime = slotTimePreset;

    if (!slotDate || !effectiveTime) {
      setCreateError('Slot date and timing are required.');
      return;
    }

    setCreatingBusy(true);
    setCreateError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/academics/mock-interview-slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          slot_date: slotDate,
          slot_time: effectiveTime,
          course_id: courseId || null,
          notes: createNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to publish mock slot.');
      }
      setCreateModalOpen(false);
      setCreateNotes('');
      setFeedback({ type: 'success', text: `Published slot on ${formatDate(slotDate)} (${effectiveTime}).` });
      await loadSlots();
    } catch (err: any) {
      setCreateError(err?.message || 'Unable to publish slot.');
    } finally {
      setCreatingBusy(false);
    }
  };

  const handleUpdateSlotStatus = async (
    slotId: string,
    nextStatus: 'Completed' | 'Pending' | 'Absent'
  ) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/academics/mock-interview-slots/${encodeURIComponent(slotId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || 'Failed to update slot status.');
      setFeedback({ type: 'success', text: `Slot status updated to ${nextStatus}.` });
      await loadSlots();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to update slot status.' });
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3 border-b border-slate-100 flex flex-row items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-[#0A6ED1]" />
          <CardTitle className="text-sm font-bold text-slate-900">
            {mode === 'student' ? 'Mock Interview Slot Booking' : 'Mock overview'}
          </CardTitle>
          <Badge variant="outline" className="text-[10px] bg-blue-50 text-blue-700 border-blue-200">
            {availableSlots.length} Open Slots
          </Badge>
        </div>

        {mode === 'student' ? (
          <Button
            type="button"
            variant="sap"
            size="sm"
            disabled={maxMocksReached}
            onClick={openBookModal}
            className="text-xs flex items-center gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{maxMocksReached ? 'Max 10 Mocks Reached' : 'Book Slot'}</span>
          </Button>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600 uppercase">My Shift:</span>
              <select
                value={consultantShift}
                disabled={savingShift}
                onChange={(e) => void handleChangeShift(e.target.value as ConsultantShift)}
                aria-label="Consultant Shift"
                className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
              >
                {CONSULTANT_SHIFT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              variant="sap"
              size="sm"
              onClick={() => {
                setFeedback(null);
                setCreateError(null);
                if (!activeShiftConfig.timings.includes(slotTimePreset)) {
                  setSlotTimePreset(activeShiftConfig.timings[0]);
                }
                setCreateModalOpen(true);
              }}
              className="text-xs flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Publish Slot Timing</span>
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-4 space-y-3">
        {feedback && (
          <div
            className={`p-2.5 rounded-lg border text-xs font-medium ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <div className="space-y-2 animate-pulse">
            <div className="h-9 bg-slate-100 rounded-lg" />
            <div className="h-9 bg-slate-100 rounded-lg" />
          </div>
        ) : myBookedSlots.length === 0 ? (
          <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-2 flex-wrap">
            <span>
              {mode === 'student'
                ? availableSlots.length > 0
                  ? `${availableSlots.length} mock slot(s) available. Click "Book Slot" to reserve a timing and Mock Topic.`
                  : 'No mock slots booked yet. Your consultant will publish available slot timings soon.'
                : 'No mock interview slots published yet. Click "Publish Slot Timing" to add available timings and mock topics.'}
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-3 py-2">Slot Date &amp; Timing</th>
                  <th className="px-3 py-2">Mock Topic</th>
                  <th className="px-3 py-2">{mode === 'student' ? 'Consultant' : 'Student / Booking'}</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myBookedSlots.map((slot) => (
                  <tr key={slot.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{formatDate(slot.slot_date)}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        <span>{slot.slot_time}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">
                      <div className="flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 text-[#0A6ED1] shrink-0" />
                        <span>{slot.mock_topic}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {mode === 'student'
                        ? slot.consultant_name || 'Consultant'
                        : slot.booked_student_name
                        ? <span className="font-semibold text-slate-900">{slot.booked_student_name}</span>
                        : <span className="text-slate-400 italic">Open for booking</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge
                        variant={
                          slot.status === 'Completed'
                            ? 'success'
                            : slot.status === 'Booked' || slot.status === 'Pending'
                            ? 'info'
                            : slot.status === 'Absent' || slot.status === 'Cancelled'
                            ? 'danger'
                            : 'secondary'
                        }
                      >
                        {slot.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {mode === 'student' && slot.status === 'Booked' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCancelBooking(slot.id)}
                          className="h-7 px-2 text-[11px] text-rose-600 hover:bg-rose-50"
                        >
                          <XCircle className="h-3 w-3 mr-1" />
                          Cancel
                        </Button>
                      )}
                      {mode === 'staff' && (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {slot.booked_student_id ? (
                            <>
                              <select
                                aria-label="Update mock status"
                                value={
                                  slot.status === 'Completed' || slot.status === 'Absent'
                                    ? slot.status
                                    : 'Pending'
                                }
                                onChange={(e) =>
                                  void handleUpdateSlotStatus(
                                    slot.id,
                                    e.target.value as 'Completed' | 'Pending' | 'Absent'
                                  )
                                }
                                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800"
                              >
                                <option value="Pending">Pending</option>
                                <option value="Completed">Completed</option>
                                <option value="Absent">Absent</option>
                              </select>
                              {slot.status === 'Completed' && onEvaluateSlot && (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => onEvaluateSlot(slot)}
                                  className="h-7 px-2.5 text-[11px] bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
                                >
                                  <Plus className="h-3 w-3 mr-1" />
                                  Evaluate
                                </Button>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">Awaiting booking</span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {/* Student Book Slot Modal */}
      <Modal
        isOpen={bookModalOpen}
        onClose={() => setBookModalOpen(false)}
        title="Book Mock Interview Slot"
      >
        <form onSubmit={handleBookSlot} className="space-y-4 text-xs">
          {bookError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {bookError}
            </div>
          )}
          {availableSlots.length === 0 ? (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
              No available mock interview slots have been published by your consultant yet. Please check back shortly.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Select Available Slot Timing *
                </label>
                <select
                  value={selectedSlotId}
                  onChange={(e) => handleSelectSlotForBooking(e.target.value)}
                  required
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                >
                  {availableSlots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {formatDate(s.slot_date)} · {s.slot_time} · {s.mock_topic} ({s.consultant_name || 'Consultant'})
                    </option>
                  ))}
                </select>
              </div>

              {orderedModules.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Course Module (Mock Topic)
                  </label>
                  <select
                    value={bookModuleId}
                    onChange={(e) => {
                      setBookModuleId(e.target.value);
                      const mod = orderedModules.find((m) => m.id === e.target.value);
                      if (mod) setBookCustomTopic(mod.title);
                    }}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  >
                    <option value="">Use slot default / custom topic</option>
                    {orderedModules.map((m, idx) => {
                      const isCleared = studentClearedModuleIds.has(m.id);
                      const isLocked =
                        firstUnclearedModuleIndex >= 0 && idx > firstUnclearedModuleIndex;
                      return (
                        <option key={m.id} value={m.id} disabled={isCleared || isLocked}>
                          {m.title}
                          {isCleared
                            ? ' (Cleared ✓)'
                            : isLocked
                            ? ' (Locked — Clear previous module first)'
                            : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <Input
                label="Mock Topic *"
                placeholder="e.g. General Ledger (GL), Accounts Payable, Configuration..."
                value={bookCustomTopic}
                onChange={(e) => setBookCustomTopic(e.target.value)}
                required
              />

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={() => setBookModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="sap" size="sm" disabled={bookingBusy}>
                  {bookingBusy ? 'Booking...' : 'Confirm Booking'}
                </Button>
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* Consultant Publish Slot Modal */}
      <Modal
        isOpen={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Publish Mock Interview Slot"
      >
        <form onSubmit={handleCreateSlot} className="space-y-4 text-xs">
          {createError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {createError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Slot Date *"
              type="date"
              value={slotDate}
              onChange={(e) => setSlotDate(e.target.value)}
              required
            />
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Slot Timing *
              </label>
              <select
                value={slotTimePreset}
                onChange={(e) => setSlotTimePreset(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
              >
                {activeShiftConfig.timings.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-400 mt-1">
                Shift: {activeShiftConfig.label}
              </p>
            </div>
          </div>

          <Input
            label="Notes (Optional)"
            placeholder="Meeting link or preparation instructions"
            value={createNotes}
            onChange={(e) => setCreateNotes(e.target.value)}
          />

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm" disabled={creatingBusy}>
              {creatingBusy ? 'Publishing...' : 'Publish Slot'}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}

