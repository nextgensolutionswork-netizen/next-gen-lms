import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { MOCK_INTERVIEW_SLOT_COLUMNS } from '@/lib/db/projections';
import { tenantId } from '@/lib/auth/tenant';
import { MAX_MOCK_INTERVIEWS_PER_STUDENT } from '@/lib/services/mock-interview-service';
import { isMockSlotExpired } from '@/lib/utils/mock-slot-expiry';
import type {
  MockInterviewSlot,
  MockInterviewSlotStatus,
  UserProfile,
} from '@/types';

export interface MockSlotFilters {
  student_id?: string;
  course_id?: string;
  consultant_id?: string;
  status?: MockInterviewSlotStatus;
}

export async function listMockInterviewSlots(
  filters: MockSlotFilters = {},
  actor?: UserProfile | null
): Promise<MockInterviewSlot[]> {
  const activeTenant = tenantId(actor ?? {});
  let rows: MockInterviewSlot[] = [];

  if (isLiveSupabaseEnabled()) {
    try {
      const admin = createAdminClient();
      let query = admin
        .from('mock_interview_slots')
        .select(MOCK_INTERVIEW_SLOT_COLUMNS)
        .eq('tenant_id', activeTenant)
        .order('slot_date', { ascending: true })
        .order('slot_time', { ascending: true });

      if (filters.course_id) {
        query = query.or(`course_id.eq.${filters.course_id},course_id.is.null`);
      }
      if (filters.consultant_id) query = query.eq('consultant_id', filters.consultant_id);
      if (filters.status) query = query.eq('status', filters.status);

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        rows = data as MockInterviewSlot[];
      }
    } catch (err) {
      console.warn('[mock-interview-slot-service] Supabase list fallback:', err);
    }
  }

  if (rows.length === 0 && (store.mockInterviewSlots || []).length > 0) {
    rows = (store.mockInterviewSlots || []).filter((s) => {
      if ((s.tenant_id || 'default') !== activeTenant) return false;
      if (filters.course_id && s.course_id && s.course_id !== filters.course_id) return false;
      if (filters.consultant_id && s.consultant_id !== filters.consultant_id) return false;
      if (filters.status && s.status !== filters.status) return false;
      return true;
    });
  }

  if (filters.student_id) {
    rows = rows.filter(
      (s) => s.status === 'Available' || s.booked_student_id === filters.student_id
    );
  }

  return rows
    .map((row) => {
      const match = typeof row.notes === 'string' ? row.notes.match(/\[STATUS:(Pending|Absent)\]/) : null;
      if (match) {
        return { ...row, status: match[1] as MockInterviewSlotStatus };
      }
      return row;
    })
    .filter((row) => !(row.status === 'Available' && isMockSlotExpired(row)));
}

export async function createMockInterviewSlot(
  input: {
    slot_date: string;
    slot_time: string;
    mock_topic?: string | null;
    course_id?: string | null;
    module_id?: string | null;
    notes?: string | null;
  },
  actor: UserProfile
): Promise<MockInterviewSlot> {
  if (!input.slot_date || !input.slot_time) {
    throw new Error('Slot date and slot timing are required.');
  }

  const resolvedTopic = input.mock_topic?.trim() || 'Mock Interview';
  const now = new Date().toISOString();
  const activeTenant = tenantId(actor ?? {});
  const newSlot: MockInterviewSlot = {
    id: globalThis.crypto.randomUUID(),
    tenant_id: activeTenant,
    consultant_id: actor.id,
    consultant_name: actor.full_name || actor.email || 'Consultant',
    course_id: input.course_id || null,
    module_id: input.module_id || null,
    mock_topic: resolvedTopic,
    slot_date: input.slot_date.slice(0, 10),
    slot_time: input.slot_time.trim(),
    status: 'Available',
    booked_student_id: null,
    booked_student_name: null,
    booked_at: null,
    notes: input.notes?.trim() || null,
    created_at: now,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('mock_interview_slots')
      .insert(newSlot)
      .select(MOCK_INTERVIEW_SLOT_COLUMNS)
      .single();
    if (error) {
      throw new Error(`Failed to create mock interview slot: ${error.message}`);
    }
    const saved = data as MockInterviewSlot;
    store.mockInterviewSlots = [...(store.mockInterviewSlots || []), saved];
    store.persistSync();
    return saved;
  }

  store.mockInterviewSlots = [...(store.mockInterviewSlots || []), newSlot];
  store.persistSync();
  return newSlot;
}

export async function bookMockInterviewSlot(
  slotId: string,
  student: { id: string; full_name: string },
  overrides: { mock_topic?: string; module_id?: string | null } = {},
  actor?: UserProfile | null
): Promise<MockInterviewSlot> {
  const activeTenant = tenantId(actor ?? {});
  const requestedTopic = overrides.mock_topic?.trim() || '';
  const requestedModuleId = overrides.module_id || null;

  // Enforce max 10 mocks per student, no rebooking cleared topics, sequential module progression,
  // and multi-student booking on published Available slot windows.
  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const [{ data: existingMocks }, { data: stuRow }] = await Promise.all([
      admin
        .from('module_mock_interviews')
        .select('id, module_id, topics, status')
        .eq('student_id', student.id),
      admin
        .from('students')
        .select('id, course_id')
        .eq('id', student.id)
        .maybeSingle(),
    ]);

    const mocksList = existingMocks || [];
    if (mocksList.length >= MAX_MOCK_INTERVIEWS_PER_STUDENT) {
      throw new Error(`Maximum limit of ${MAX_MOCK_INTERVIEWS_PER_STUDENT} mock interviews reached.`);
    }

    const clearedModuleIds = new Set(
      mocksList.filter((m: any) => m.status === 'Cleared' && m.module_id).map((m: any) => String(m.module_id))
    );
    const clearedTopics = new Set(
      mocksList
        .filter((m: any) => m.status === 'Cleared' && m.topics)
        .map((m: any) => String(m.topics).trim().toLowerCase())
    );

    if (stuRow?.course_id) {
      const { data: courseMods } = await admin
        .from('course_modules')
        .select('id, title, order_index')
        .eq('course_id', stuRow.course_id)
        .order('order_index', { ascending: true });
      const orderedModules = courseMods || [];

      for (const m of orderedModules) {
        if (clearedModuleIds.has(m.id) && m.title) {
          clearedTopics.add(m.title.trim().toLowerCase());
        }
      }

      if (requestedModuleId && clearedModuleIds.has(requestedModuleId)) {
        const modTitle = orderedModules.find((m: any) => m.id === requestedModuleId)?.title || 'this module';
        throw new Error(`You have already cleared "${modTitle}" mock interview and cannot book it again.`);
      }
      if (requestedTopic && clearedTopics.has(requestedTopic.toLowerCase())) {
        throw new Error(`You have already cleared "${requestedTopic}" mock interview and cannot book it again.`);
      }

      if (orderedModules.length > 0 && requestedModuleId) {
        const firstUnclearedIdx = orderedModules.findIndex((m: any) => !clearedModuleIds.has(m.id));
        const selectedIdx = orderedModules.findIndex((m: any) => m.id === requestedModuleId);
        if (firstUnclearedIdx !== -1 && selectedIdx > firstUnclearedIdx) {
          throw new Error(
            `Please complete and clear "${orderedModules[firstUnclearedIdx].title}" mock interview before booking "${orderedModules[selectedIdx].title}".`
          );
        }
      }
    } else if (
      (requestedModuleId && clearedModuleIds.has(requestedModuleId)) ||
      (requestedTopic && clearedTopics.has(requestedTopic.toLowerCase()))
    ) {
      throw new Error('You have already cleared this mock interview topic and cannot book it again.');
    }

    const { data: existing, error: fetchErr } = await admin
      .from('mock_interview_slots')
      .select(MOCK_INTERVIEW_SLOT_COLUMNS)
      .eq('id', slotId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();
    if (fetchErr || !existing) {
      throw new Error('Mock interview slot not found.');
    }
    if (existing.status !== 'Available') {
      throw new Error('This mock interview slot is no longer available.');
    }
    if (isMockSlotExpired(existing)) {
      throw new Error('This mock interview slot has already expired.');
    }

    // Prevent the same student from booking the exact same slot window twice
    const { data: duplicateBooking } = await admin
      .from('mock_interview_slots')
      .select('id')
      .eq('tenant_id', activeTenant)
      .eq('consultant_id', existing.consultant_id)
      .eq('slot_date', existing.slot_date)
      .eq('slot_time', existing.slot_time)
      .eq('booked_student_id', student.id)
      .eq('status', 'Booked')
      .maybeSingle();
    if (duplicateBooking) {
      throw new Error('You already have a booking for this date and time slot.');
    }

    const now = new Date().toISOString();
    const bookedRow = {
      id: crypto.randomUUID(),
      tenant_id: activeTenant,
      consultant_id: existing.consultant_id,
      consultant_name: existing.consultant_name || null,
      course_id: existing.course_id || stuRow?.course_id || null,
      module_id: requestedModuleId ?? existing.module_id ?? null,
      mock_topic: requestedTopic || existing.mock_topic,
      slot_date: existing.slot_date,
      slot_time: existing.slot_time,
      status: 'Booked' as const,
      booked_student_id: student.id,
      booked_student_name: student.full_name,
      booked_at: now,
      notes: existing.notes || null,
      created_at: now,
      updated_at: now,
    };

    const { data: inserted, error: insertErr } = await admin
      .from('mock_interview_slots')
      .insert(bookedRow)
      .select(MOCK_INTERVIEW_SLOT_COLUMNS)
      .single();

    if (insertErr || !inserted) {
      throw new Error(insertErr?.message || 'Unable to book slot.');
    }
    return inserted as MockInterviewSlot;
  }

  const localMocks = (store.moduleMockInterviews || []).filter((m) => m.student_id === student.id);
  if (localMocks.length >= MAX_MOCK_INTERVIEWS_PER_STUDENT) {
    throw new Error(`Maximum limit of ${MAX_MOCK_INTERVIEWS_PER_STUDENT} mock interviews reached.`);
  }
  const localClearedModuleIds = new Set(
    localMocks.filter((m) => m.status === 'Cleared' && m.module_id).map((m) => m.module_id)
  );
  const localClearedTopics = new Set(
    localMocks.filter((m) => m.status === 'Cleared' && m.topics).map((m) => String(m.topics).trim().toLowerCase())
  );
  const localStudent = (store.students || []).find((s) => s.id === student.id);
  const localCourseMods = (store.modules || [])
    .filter((m) => !localStudent?.course_id || m.course_id === localStudent.course_id)
    .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
  for (const m of localCourseMods) {
    if (localClearedModuleIds.has(m.id)) localClearedTopics.add(m.title.trim().toLowerCase());
  }
  if (requestedModuleId && localClearedModuleIds.has(requestedModuleId)) {
    throw new Error('You have already cleared this module mock interview and cannot book it again.');
  }
  if (requestedTopic && localClearedTopics.has(requestedTopic.toLowerCase())) {
    throw new Error(`You have already cleared "${requestedTopic}" mock interview and cannot book it again.`);
  }
  if (localCourseMods.length > 0 && requestedModuleId) {
    const firstUnclearedIdx = localCourseMods.findIndex((m) => !localClearedModuleIds.has(m.id));
    const selectedIdx = localCourseMods.findIndex((m) => m.id === requestedModuleId);
    if (firstUnclearedIdx !== -1 && selectedIdx > firstUnclearedIdx) {
      throw new Error(
        `Please complete and clear "${localCourseMods[firstUnclearedIdx].title}" mock interview before booking "${localCourseMods[selectedIdx].title}".`
      );
    }
  }

  const idx = (store.mockInterviewSlots || []).findIndex((s) => s.id === slotId);
  if (idx === -1) throw new Error('Mock interview slot not found.');
  const slot = store.mockInterviewSlots[idx];
  if (slot.status !== 'Available') {
    throw new Error('This mock interview slot is no longer available.');
  }
  if (isMockSlotExpired(slot)) {
    throw new Error('This mock interview slot has already expired.');
  }
  const hasDupLocal = (store.mockInterviewSlots || []).some(
    (s) =>
      s.status === 'Booked' &&
      s.booked_student_id === student.id &&
      s.consultant_id === slot.consultant_id &&
      s.slot_date === slot.slot_date &&
      s.slot_time === slot.slot_time
  );
  if (hasDupLocal) {
    throw new Error('You already have a booking for this date and time slot.');
  }

  const now = new Date().toISOString();
  const bookedSlot: MockInterviewSlot = {
    ...slot,
    id: crypto.randomUUID(),
    status: 'Booked',
    booked_student_id: student.id,
    booked_student_name: student.full_name,
    booked_at: now,
    mock_topic: requestedTopic || slot.mock_topic,
    module_id: requestedModuleId ?? slot.module_id,
    created_at: now,
    updated_at: now,
  };
  store.mockInterviewSlots = [bookedSlot, ...(store.mockInterviewSlots || [])];
  store.persistSync();
  return bookedSlot;
}

export async function updateMockInterviewSlot(
  slotId: string,
  updates: Partial<{
    slot_date: string;
    slot_time: string;
    mock_topic: string;
    module_id: string | null;
    status: MockInterviewSlotStatus;
    notes: string | null;
    booked_student_id: string | null;
    booked_student_name: string | null;
    booked_at: string | null;
  }>,
  actor?: UserProfile | null
): Promise<MockInterviewSlot> {
  const activeTenant = tenantId(actor ?? {});
  const now = new Date().toISOString();
  const payload: Record<string, any> = { updated_at: now };

  if (updates.slot_date !== undefined) payload.slot_date = updates.slot_date.slice(0, 10);
  if (updates.slot_time !== undefined) payload.slot_time = updates.slot_time.trim();
  if (updates.mock_topic !== undefined) payload.mock_topic = updates.mock_topic.trim();
  if (updates.module_id !== undefined) payload.module_id = updates.module_id || null;
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.notes !== undefined) payload.notes = updates.notes;
  if (updates.booked_student_id !== undefined) payload.booked_student_id = updates.booked_student_id;
  if (updates.booked_student_name !== undefined) payload.booked_student_name = updates.booked_student_name;
  if (updates.booked_at !== undefined) payload.booked_at = updates.booked_at;

  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from('mock_interview_slots')
      .update(payload)
      .eq('id', slotId)
      .eq('tenant_id', activeTenant)
      .select(MOCK_INTERVIEW_SLOT_COLUMNS)
      .maybeSingle();

    if (error && (updates.status === 'Pending' || updates.status === 'Absent')) {
      // Fallback if DB check constraint hasn't been widened yet: store Pending/Absent marker in notes
      const fallbackPayload = {
        ...payload,
        status: 'Booked',
        notes: `[STATUS:${updates.status}]`,
      };
      const retry = await admin
        .from('mock_interview_slots')
        .update(fallbackPayload)
        .eq('id', slotId)
        .eq('tenant_id', activeTenant)
        .select(MOCK_INTERVIEW_SLOT_COLUMNS)
        .maybeSingle();
      if (!retry.error && retry.data) {
        return { ...(retry.data as MockInterviewSlot), status: updates.status };
      }
    }

    if (error || !data) {
      throw new Error(error?.message || 'Mock interview slot not found.');
    }
    if (updates.status === 'Completed' && typeof (data as any).notes === 'string' && (data as any).notes.startsWith('[STATUS:')) {
      await admin
        .from('mock_interview_slots')
        .update({ notes: null })
        .eq('id', slotId)
        .eq('tenant_id', activeTenant);
    }
    return data as MockInterviewSlot;
  }

  const idx = (store.mockInterviewSlots || []).findIndex((s) => s.id === slotId);
  if (idx === -1) throw new Error('Mock interview slot not found.');
  const updated = { ...store.mockInterviewSlots[idx], ...payload } as MockInterviewSlot;
  store.mockInterviewSlots[idx] = updated;
  store.persistSync();
  return updated;
}

export async function deleteMockInterviewSlot(
  slotId: string,
  actor?: UserProfile | null
): Promise<void> {
  const activeTenant = tenantId(actor ?? {});
  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const { error } = await admin
      .from('mock_interview_slots')
      .delete()
      .eq('id', slotId)
      .eq('tenant_id', activeTenant);
    if (error) throw new Error(`Failed to delete slot: ${error.message}`);
  }
  store.mockInterviewSlots = (store.mockInterviewSlots || []).filter((s) => s.id !== slotId);
  store.persistSync();
}

