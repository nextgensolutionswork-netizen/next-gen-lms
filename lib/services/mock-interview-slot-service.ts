import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { tenantId } from '@/lib/auth/tenant';
import { MAX_MOCK_INTERVIEWS_PER_STUDENT } from '@/lib/services/mock-interview-service';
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
        .select('*')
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

  return rows;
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
      .select('*')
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

  // Enforce max 10 mocks per student
  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const { count } = await admin
      .from('module_mock_interviews')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', student.id);
    if ((count || 0) >= MAX_MOCK_INTERVIEWS_PER_STUDENT) {
      throw new Error(`Maximum limit of ${MAX_MOCK_INTERVIEWS_PER_STUDENT} mock interviews reached.`);
    }

    const { data: existing, error: fetchErr } = await admin
      .from('mock_interview_slots')
      .select('*')
      .eq('id', slotId)
      .eq('tenant_id', activeTenant)
      .maybeSingle();
    if (fetchErr || !existing) {
      throw new Error('Mock interview slot not found.');
    }
    if (existing.status !== 'Available') {
      throw new Error('This mock interview slot is no longer available.');
    }

    const now = new Date().toISOString();
    const updatePayload: Record<string, any> = {
      status: 'Booked',
      booked_student_id: student.id,
      booked_student_name: student.full_name,
      booked_at: now,
      updated_at: now,
    };
    if (overrides.mock_topic?.trim()) {
      updatePayload.mock_topic = overrides.mock_topic.trim();
    }
    if (overrides.module_id !== undefined) {
      updatePayload.module_id = overrides.module_id || null;
    }

    const { data: updated, error: updateErr } = await admin
      .from('mock_interview_slots')
      .update(updatePayload)
      .eq('id', slotId)
      .eq('status', 'Available')
      .select('*')
      .maybeSingle();

    if (updateErr || !updated) {
      throw new Error(updateErr?.message || 'Unable to book slot; it may have just been booked.');
    }
    return updated as MockInterviewSlot;
  }

  const localMocksCount = (store.moduleMockInterviews || []).filter(
    (m) => m.student_id === student.id
  ).length;
  if (localMocksCount >= MAX_MOCK_INTERVIEWS_PER_STUDENT) {
    throw new Error(`Maximum limit of ${MAX_MOCK_INTERVIEWS_PER_STUDENT} mock interviews reached.`);
  }

  const idx = (store.mockInterviewSlots || []).findIndex((s) => s.id === slotId);
  if (idx === -1) throw new Error('Mock interview slot not found.');
  const slot = store.mockInterviewSlots[idx];
  if (slot.status !== 'Available') {
    throw new Error('This mock interview slot is no longer available.');
  }

  const now = new Date().toISOString();
  const updated: MockInterviewSlot = {
    ...slot,
    status: 'Booked',
    booked_student_id: student.id,
    booked_student_name: student.full_name,
    booked_at: now,
    mock_topic: overrides.mock_topic?.trim() || slot.mock_topic,
    module_id: overrides.module_id !== undefined ? overrides.module_id || null : slot.module_id,
    updated_at: now,
  };
  store.mockInterviewSlots[idx] = updated;
  store.persistSync();
  return updated;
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
      .select('*')
      .maybeSingle();
    if (error || !data) {
      throw new Error(error?.message || 'Mock interview slot not found.');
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

