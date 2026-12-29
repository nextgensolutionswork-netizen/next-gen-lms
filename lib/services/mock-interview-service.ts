import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { MODULE_MOCK_INTERVIEW_COLUMNS } from '@/lib/db/projections';
import { recordAuditLog } from '@/lib/services/audit-service';
import { tenantId } from '@/lib/auth/tenant';
import type {
  MockInterviewRubricScores,
  MockInterviewStatus,
  ModuleMockInterview,
  UserProfile,
} from '@/types';

export const MAX_MOCK_INTERVIEWS_PER_STUDENT = 10;

export function computeRubricTotal(rubric?: Partial<MockInterviewRubricScores> | null): number | null {
  if (!rubric) return null;
  const rawValues: Array<[string, unknown]> = [
    ['communication', rubric.communication],
    ['business_process', rubric.business_process],
    ['configuration', rubric.configuration],
    ['master_data', rubric.master_data],
    ['transaction_data', rubric.transaction_data ?? rubric.transaction],
    ['t_codes', rubric.t_codes],
    ['entries', rubric.entries ?? rubric.accounting_entry],
    ['tables', rubric.tables],
  ];
  let sum = 0;
  for (const [k, raw] of rawValues) {
    const val = raw === '' || raw === undefined || raw === null ? 0 : Number(raw);
    if (Number.isNaN(val) || val < 0 || val > 5) {
      throw new Error(`Rubric parameter "${k}" must be between 0 and 5.`);
    }
    sum += val;
  }
  return sum;
}

export interface MockInterviewFilters {
  student_id?: string;
  course_id?: string;
  module_id?: string;
  batch_id?: string;
  status?: MockInterviewStatus;
  tenant_id?: string;
}

export interface CreateModuleMockInterviewInput {
  student_id: string;
  course_id: string;
  module_id: string;
  batch_id?: string | null;
  status: MockInterviewStatus;
  score?: number | null;
  topics?: string | null;
  rubric_scores?: MockInterviewRubricScores | null;
  total_score?: number | null;
  remarks: string;
  internal_notes?: string | null;
  interview_date?: string;
}

export interface UpdateModuleMockInterviewInput {
  status?: MockInterviewStatus;
  score?: number | null;
  topics?: string | null;
  rubric_scores?: MockInterviewRubricScores | null;
  total_score?: number | null;
  remarks?: string;
  internal_notes?: string | null;
  interview_date?: string;
}

const VALID_STATUSES: MockInterviewStatus[] = [
  'Pending',
  'Scheduled',
  'Cleared',
  'Not Cleared',
  'Absent',
];

function sortInterviews(items: ModuleMockInterview[]): ModuleMockInterview[] {
  return [...items].sort((a, b) => {
    const dateDiff = new Date(b.interview_date || b.created_at).getTime() - new Date(a.interview_date || a.created_at).getTime();
    if (dateDiff !== 0) return dateDiff;
    return (b.attempt_number || 1) - (a.attempt_number || 1);
  });
}

export async function listModuleMockInterviews(
  filters: MockInterviewFilters = {}
): Promise<ModuleMockInterview[]> {
  const tenant = filters.tenant_id || 'default';

  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      let query = db
        .from('module_mock_interviews')
        .select(MODULE_MOCK_INTERVIEW_COLUMNS)
        .eq('tenant_id', tenant)
        .order('interview_date', { ascending: false })
        .order('attempt_number', { ascending: false });

      if (filters.student_id) query = query.eq('student_id', filters.student_id);
      if (filters.course_id) query = query.eq('course_id', filters.course_id);
      if (filters.module_id) query = query.eq('module_id', filters.module_id);
      if (filters.batch_id) query = query.eq('batch_id', filters.batch_id);
      if (filters.status) query = query.eq('status', filters.status);

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        const mapped = data as ModuleMockInterview[];
        if (!filters.student_id && !filters.course_id && !filters.module_id && !filters.batch_id && !filters.status) {
          store.moduleMockInterviews = mapped;
        }
        return mapped;
      }
      if (error) {
        console.warn('[MockInterviewService] Supabase list warning, falling back to store:', error.message);
      }
    } catch (err: any) {
      console.warn('[MockInterviewService] Supabase list error, falling back to store:', err?.message);
    }
  }

  let items = (store.moduleMockInterviews || []).filter((item) => tenantId(item) === tenant);
  if (filters.student_id) items = items.filter((i) => i.student_id === filters.student_id);
  if (filters.course_id) items = items.filter((i) => i.course_id === filters.course_id);
  if (filters.module_id) items = items.filter((i) => i.module_id === filters.module_id);
  if (filters.batch_id) items = items.filter((i) => i.batch_id === filters.batch_id);
  if (filters.status) items = items.filter((i) => i.status === filters.status);

  return sortInterviews(items);
}

export async function recordModuleMockInterview(
  input: CreateModuleMockInterviewInput,
  actor: UserProfile
): Promise<ModuleMockInterview> {
  if (!input.student_id || !input.course_id || !input.module_id) {
    throw new Error('student_id, course_id, and module_id are required.');
  }
  if (!VALID_STATUSES.includes(input.status)) {
    throw new Error(`Invalid status "${input.status}".`);
  }
  if (input.score !== undefined && input.score !== null) {
    const num = Number(input.score);
    if (Number.isNaN(num) || num < 0 || num > 100) {
      throw new Error('Score must be between 0 and 100.');
    }
  }

  const tenant = tenantId(actor);
  const now = new Date().toISOString();
  const allForStudent = await listModuleMockInterviews({
    student_id: input.student_id,
    tenant_id: tenant,
  });
  if (allForStudent.length >= MAX_MOCK_INTERVIEWS_PER_STUDENT) {
    throw new Error(
      `Maximum limit of ${MAX_MOCK_INTERVIEWS_PER_STUDENT} mock interviews reached for this student.`
    );
  }
  const existingForModule = allForStudent.filter((item) => item.module_id === input.module_id);
  const nextAttempt =
    existingForModule.reduce((max, item) => Math.max(max, item.attempt_number || 0), 0) + 1;

  const computedTotal = computeRubricTotal(input.rubric_scores);
  const totalScore =
    computedTotal !== null
      ? computedTotal
      : input.total_score !== undefined && input.total_score !== null
      ? Number(input.total_score)
      : null;
  const derivedScorePct =
    input.score !== undefined && input.score !== null
      ? Number(input.score)
      : totalScore !== null
      ? Math.round((totalScore / 40) * 100)
      : null;

  const newRecord: ModuleMockInterview = {
    id: crypto.randomUUID(),
    tenant_id: tenant,
    student_id: input.student_id,
    course_id: input.course_id,
    module_id: input.module_id,
    batch_id: input.batch_id || null,
    attempt_number: nextAttempt,
    status: input.status,
    score: derivedScorePct,
    topics: input.topics?.trim() || null,
    rubric_scores: input.rubric_scores || null,
    total_score: totalScore,
    remarks: (input.remarks || '').trim(),
    internal_notes: input.internal_notes?.trim() || null,
    interview_date: input.interview_date || now,
    evaluated_by: actor.id,
    evaluated_by_name: actor.full_name,
    created_at: now,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('module_mock_interviews')
      .insert(newRecord)
      .select(MODULE_MOCK_INTERVIEW_COLUMNS)
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to save module mock interview.');
    }
    const saved = data as ModuleMockInterview;
    store.moduleMockInterviews = [saved, ...(store.moduleMockInterviews || []).filter((i) => i.id !== saved.id)];
    store.persist();
  } else {
    store.moduleMockInterviews = [newRecord, ...(store.moduleMockInterviews || [])];
    store.persist();
  }

  // Notify student when evaluated as Cleared or Not Cleared
  const student = (store.students || []).find((s) => s.id === input.student_id);
  const mod = (store.modules || []).find((m) => m.id === input.module_id);
  if (student?.user_id && (input.status === 'Cleared' || input.status === 'Not Cleared')) {
    const modTitle = mod?.title || 'Course Module';
    const notifTitle =
      input.status === 'Cleared'
        ? `Mock Interview Cleared: ${modTitle}`
        : `Mock Interview Update: ${modTitle}`;
    const notifMessage =
      input.status === 'Cleared'
        ? `You cleared the mock interview for "${modTitle}" (Attempt #${nextAttempt}).${newRecord.remarks ? ` Remarks: ${newRecord.remarks}` : ''}`
        : `Your mock interview for "${modTitle}" (Attempt #${nextAttempt}) was marked Not Cleared.${newRecord.remarks ? ` Remarks: ${newRecord.remarks}` : ''}`;

    store.notifications.unshift({
      id: `notif-mmi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      user_id: student.user_id,
      title: notifTitle,
      message: notifMessage,
      type: input.status === 'Cleared' ? 'success' : 'warning',
      category: 'exam',
      is_read: false,
      action_url: '/portal',
      created_at: now,
    });
    store.persist();
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'RECORD_MODULE_MOCK_INTERVIEW',
    module: 'Academics',
    record_id: newRecord.id,
    new_value: {
      student_id: input.student_id,
      module_id: input.module_id,
      attempt_number: nextAttempt,
      status: input.status,
      score: newRecord.score,
    },
  });

  return newRecord;
}

export async function updateModuleMockInterview(
  id: string,
  patch: UpdateModuleMockInterviewInput,
  actor: UserProfile
): Promise<ModuleMockInterview> {
  if (patch.status && !VALID_STATUSES.includes(patch.status)) {
    throw new Error(`Invalid status "${patch.status}".`);
  }
  if (patch.score !== undefined && patch.score !== null) {
    const num = Number(patch.score);
    if (Number.isNaN(num) || num < 0 || num > 100) {
      throw new Error('Score must be between 0 and 100.');
    }
  }

  const now = new Date().toISOString();
  const updatePayload: Record<string, any> = {
    updated_at: now,
    evaluated_by: actor.id,
    evaluated_by_name: actor.full_name,
  };
  if (patch.status !== undefined) updatePayload.status = patch.status;
  if (patch.score !== undefined) updatePayload.score = patch.score === null ? null : Number(patch.score);
  if (patch.remarks !== undefined) updatePayload.remarks = patch.remarks.trim();
  if (patch.internal_notes !== undefined) updatePayload.internal_notes = patch.internal_notes?.trim() || null;
  if (patch.interview_date !== undefined) updatePayload.interview_date = patch.interview_date;

  let updated: ModuleMockInterview | null = null;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('module_mock_interviews')
      .update(updatePayload)
      .eq('id', id)
      .select(MODULE_MOCK_INTERVIEW_COLUMNS)
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Mock interview record not found.');
    }
    updated = data as ModuleMockInterview;
    store.moduleMockInterviews = (store.moduleMockInterviews || []).map((i) =>
      i.id === id ? updated! : i
    );
    store.persist();
  } else {
    const idx = (store.moduleMockInterviews || []).findIndex((i) => i.id === id);
    if (idx === -1) {
      throw new Error('Mock interview record not found.');
    }
    updated = {
      ...store.moduleMockInterviews[idx],
      ...updatePayload,
    };
    store.moduleMockInterviews[idx] = updated;
    store.persist();
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'UPDATE_MODULE_MOCK_INTERVIEW',
    module: 'Academics',
    record_id: id,
    new_value: updatePayload,
  });

  return updated;
}

export function stripInternalNotesForStudent(items: ModuleMockInterview[]): ModuleMockInterview[] {
  return items.map(({ internal_notes: _omit, ...rest }) => rest);
}

