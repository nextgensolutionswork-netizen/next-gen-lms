import { store } from './data-store';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { recordAuditLog } from './audit-service';
import type { UserProfile } from '@/types';

export interface PersonalTrainingPlan {
  id: string;
  tenant_id: string;
  institute_id?: string | null;
  student_id: string;
  student_name?: string;
  mentor_id?: string | null;
  mentor_name?: string | null;
  course_id?: string | null;
  course_name?: string;
  plan_title: string;
  study_goal?: string | null;
  target_completion_date?: string | null;
  status: 'Active' | 'Paused' | 'Completed' | 'Interview Ready';
  last_activity_at: string;
  last_followup_at?: string | null;
  inactive_followup_required: boolean;
  full_mock_score?: number | null;
  full_mock_feedback?: string | null;
  interview_readiness_status:
    | 'Not Ready'
    | 'In Preparation'
    | 'Mock Pending'
    | 'Ready for Placement'
    | 'Cleared';
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersonalTrainingTopic {
  id: string;
  tenant_id: string;
  plan_id: string;
  student_id: string;
  topic_order: number;
  topic_title: string;
  topic_notes?: string | null;
  progress_percentage: number;
  learning_status: 'Not Started' | 'In Progress' | 'Completed' | 'Approved';
  mock_status: 'Pending' | 'Scheduled' | 'Pass' | 'Fail';
  mock_score?: number | null;
  mentor_feedback?: string | null;
  next_topic_unlocked: boolean;
  approved_by?: string | null;
  approved_at?: string | null;
  updated_at: string;
  created_at: string;
}

export interface PersonalTrainingDailyUpdate {
  id: string;
  tenant_id: string;
  plan_id: string;
  student_id: string;
  author_id?: string | null;
  author_name: string;
  author_role: 'student' | 'consultant' | 'trainer' | 'admin' | 'super_admin';
  update_date: string;
  summary: string;
  blockers?: string | null;
  next_action?: string | null;
  created_at: string;
}

interface PtStoreArrays {
  personalTrainingPlans?: PersonalTrainingPlan[];
  personalTrainingTopics?: PersonalTrainingTopic[];
  personalTrainingDailyUpdates?: PersonalTrainingDailyUpdate[];
}

function getPtStore(): Required<PtStoreArrays> {
  const s = store as any as PtStoreArrays;
  if (!s.personalTrainingPlans) s.personalTrainingPlans = [];
  if (!s.personalTrainingTopics) s.personalTrainingTopics = [];
  if (!s.personalTrainingDailyUpdates) s.personalTrainingDailyUpdates = [];
  return s as Required<PtStoreArrays>;
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

export function isPlanInactiveOver3Days(plan: Pick<PersonalTrainingPlan, 'last_activity_at' | 'status'>, nowMs = Date.now()): {
  inactive: boolean;
  daysInactive: number;
} {
  if (plan.status === 'Completed' || plan.status === 'Paused') {
    return { inactive: false, daysInactive: 0 };
  }
  const lastMs = Date.parse(plan.last_activity_at || '');
  if (!Number.isFinite(lastMs)) {
    return { inactive: true, daysInactive: 999 };
  }
  const diff = Math.max(0, nowMs - lastMs);
  const daysInactive = Number((diff / (24 * 60 * 60 * 1000)).toFixed(1));
  return { inactive: diff > THREE_DAYS_MS, daysInactive };
}

/**
 * Evaluates whether a specific topic in a student's Personal Training plan is unlocked.
 * Topic 1 is always unlocked. Topic N (N > 1) requires ALL preceding topics to have
 * both passed the topic mock interview (`mock_status === 'Pass'`) AND received explicit
 * mentor approval (`approved_by` / `next_topic_unlocked === true`).
 */
export function isPersonalTrainingTopicUnlocked(
  topic: PersonalTrainingTopic,
  planTopics: PersonalTrainingTopic[]
): boolean {
  const sorted = [...planTopics].sort((a, b) => a.topic_order - b.topic_order);
  const idx = sorted.findIndex((t) => t.id === topic.id);
  if (idx <= 0) return true;
  for (let i = 0; i < idx; i++) {
    const prev = sorted[i];
    if (prev.mock_status !== 'Pass' || !prev.approved_by || !prev.next_topic_unlocked) {
      return false;
    }
  }
  return true;
}

export async function hydratePersonalTrainingFromDb(targetTenant: string): Promise<void> {
  const pt = getPtStore();
  if (!isLiveSupabaseEnabled()) {
    return;
  }
  const db = createAdminClient();
  const [plansRes, topicsRes, updatesRes] = await Promise.all([
    db.from('personal_training_plans').select('*').eq('tenant_id', targetTenant).order('created_at', { ascending: false }),
    db.from('personal_training_topics').select('*').eq('tenant_id', targetTenant).order('topic_order', { ascending: true }),
    db
      .from('personal_training_daily_updates')
      .select('*')
      .eq('tenant_id', targetTenant)
      .order('update_date', { ascending: false }),
  ]);

  if (plansRes.error) throw new Error(`Failed to load personal training plans: ${plansRes.error.message}`);
  if (topicsRes.error) throw new Error(`Failed to load personal training topics: ${topicsRes.error.message}`);
  if (updatesRes.error) throw new Error(`Failed to load personal training updates: ${updatesRes.error.message}`);

  pt.personalTrainingPlans = (plansRes.data || []) as PersonalTrainingPlan[];
  pt.personalTrainingTopics = (topicsRes.data || []) as PersonalTrainingTopic[];
  pt.personalTrainingDailyUpdates = (updatesRes.data || []) as PersonalTrainingDailyUpdate[];
}

export async function createOrUpdatePersonalTrainingPlan(
  input: {
    student_id: string;
    mentor_id?: string | null;
    course_id?: string | null;
    plan_title: string;
    study_goal?: string;
    target_completion_date?: string | null;
    status?: PersonalTrainingPlan['status'];
  },
  actor: UserProfile
): Promise<PersonalTrainingPlan> {
  const pt = getPtStore();
  const actorTenant = tenantId(actor);

  let student = (store.students || []).find((s) => s.id === input.student_id);
  if (!student && isLiveSupabaseEnabled()) {
    const { data } = await createAdminClient().from('students').select('*').eq('id', input.student_id).maybeSingle();
    if (data) student = data as any;
  }
  if (!student) {
    throw new Error(`Student not found: ${input.student_id}`);
  }
  if (actor.role !== 'super_admin' && tenantId(student as any) !== actorTenant) {
    throw new Error('Forbidden: Cross-tenant personal training plan mutation denied.');
  }
  if (!input.plan_title?.trim()) {
    throw new Error('Plan title is required.');
  }

  let mentorName: string | null = null;
  if (input.mentor_id) {
    const mentorUser = (store.users || []).find((u) => u.id === input.mentor_id);
    if (mentorUser) mentorName = mentorUser.full_name;
    else if (isLiveSupabaseEnabled()) {
      const { data: mRow } = await createAdminClient().from('profiles').select('full_name').eq('id', input.mentor_id).maybeSingle();
      mentorName = mRow?.full_name || null;
    }
  }

  const now = new Date().toISOString();
  const existing = pt.personalTrainingPlans.find((p) => p.student_id === input.student_id);
  const creatorUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actor.id) ? actor.id : null;
  const mentorUuid =
    input.mentor_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.mentor_id)
      ? input.mentor_id
      : input.mentor_id || null;

  const plan: PersonalTrainingPlan = existing
    ? {
        ...existing,
        plan_title: input.plan_title.trim(),
        study_goal: input.study_goal ?? existing.study_goal,
        target_completion_date: input.target_completion_date ?? existing.target_completion_date,
        course_id: input.course_id || existing.course_id || student.course_id,
        mentor_id: input.mentor_id !== undefined ? mentorUuid : existing.mentor_id,
        mentor_name: input.mentor_id !== undefined ? mentorName : existing.mentor_name,
        status: input.status || existing.status,
        updated_at: now,
      }
    : {
        id: crypto.randomUUID(),
        tenant_id: actorTenant,
        institute_id: (student as any).institute_id || null,
        student_id: student.id,
        student_name: student.full_name,
        mentor_id: mentorUuid,
        mentor_name: mentorName,
        course_id: input.course_id || student.course_id || null,
        course_name: student.course_name,
        plan_title: input.plan_title.trim(),
        study_goal: input.study_goal?.trim() || null,
        target_completion_date: input.target_completion_date || null,
        status: input.status || 'Active',
        last_activity_at: now,
        last_followup_at: null,
        inactive_followup_required: false,
        full_mock_score: null,
        full_mock_feedback: null,
        interview_readiness_status: 'In Preparation',
        created_by: creatorUuid,
        created_at: now,
        updated_at: now,
      };

  if (isLiveSupabaseEnabled()) {
    const dbRow = {
      id: plan.id,
      tenant_id: plan.tenant_id,
      institute_id: plan.institute_id || null,
      student_id: plan.student_id,
      mentor_id: plan.mentor_id && /^[0-9a-f-]{36}$/i.test(plan.mentor_id) ? plan.mentor_id : null,
      mentor_name: plan.mentor_name || null,
      course_id: plan.course_id || null,
      plan_title: plan.plan_title,
      study_goal: plan.study_goal || null,
      target_completion_date: plan.target_completion_date || null,
      status: plan.status,
      last_activity_at: plan.last_activity_at,
      inactive_followup_required: plan.inactive_followup_required,
      interview_readiness_status: plan.interview_readiness_status,
      created_by: creatorUuid,
      updated_at: now,
    };
    const { data, error } = await createAdminClient()
      .from('personal_training_plans')
      .upsert(dbRow, { onConflict: 'student_id' })
      .select('*')
      .single();
    if (error) {
      throw new Error(`Failed to persist personal training plan: ${error.message}`);
    }
    if (data) Object.assign(plan, data);
  } else {
    if (!existing) pt.personalTrainingPlans.unshift(plan);
    else {
      const idx = pt.personalTrainingPlans.findIndex((p) => p.id === plan.id);
      if (idx >= 0) pt.personalTrainingPlans[idx] = plan;
    }
    store.persistSync();
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'PERSONAL_TRAINING_PLAN_SAVED',
    module: 'ACADEMICS',
    record_id: plan.id,
    new_value: { student_id: plan.student_id, mentor_id: plan.mentor_id, plan_title: plan.plan_title },
  });

  return plan;
}

export async function addPersonalTrainingTopic(
  input: {
    plan_id: string;
    topic_title: string;
    topic_notes?: string;
    topic_order?: number;
  },
  actor: UserProfile
): Promise<PersonalTrainingTopic> {
  const pt = getPtStore();
  const plan = pt.personalTrainingPlans.find((p) => p.id === input.plan_id);
  if (!plan) throw new Error('Personal training plan not found.');
  if (!input.topic_title?.trim()) throw new Error('Topic title is required.');

  const existingTopics = pt.personalTrainingTopics.filter((t) => t.plan_id === plan.id);
  const nextOrder =
    input.topic_order ||
    existingTopics.reduce((max, t) => Math.max(max, t.topic_order), 0) + 1;

  const now = new Date().toISOString();
  const topic: PersonalTrainingTopic = {
    id: crypto.randomUUID(),
    tenant_id: plan.tenant_id,
    plan_id: plan.id,
    student_id: plan.student_id,
    topic_order: nextOrder,
    topic_title: input.topic_title.trim(),
    topic_notes: input.topic_notes?.trim() || null,
    progress_percentage: 0,
    learning_status: 'Not Started',
    mock_status: 'Pending',
    mock_score: null,
    mentor_feedback: null,
    next_topic_unlocked: false,
    approved_by: null,
    approved_at: null,
    created_at: now,
    updated_at: now,
  };

  if (isLiveSupabaseEnabled()) {
    const { data, error } = await createAdminClient()
      .from('personal_training_topics')
      .insert(topic)
      .select('*')
      .single();
    if (error) {
      throw new Error(`Failed to add personal training topic: ${error.message}`);
    }
    if (data) Object.assign(topic, data);
  } else {
    pt.personalTrainingTopics.push(topic);
    store.persistSync();
  }

  return topic;
}

export async function updateTopicLearningProgress(
  topicId: string,
  progressPercentage: number,
  actor: UserProfile
): Promise<PersonalTrainingTopic> {
  const pt = getPtStore();
  const topic = pt.personalTrainingTopics.find((t) => t.id === topicId);
  if (!topic) throw new Error('Personal training topic not found.');

  const planTopics = pt.personalTrainingTopics.filter((t) => t.plan_id === topic.plan_id);
  if (!isPersonalTrainingTopicUnlocked(topic, planTopics)) {
    throw new Error(
      'Locked: Previous topic mock interview must be passed and approved by your mentor before progressing to this topic.'
    );
  }

  const pct = Math.max(0, Math.min(100, Math.round(Number(progressPercentage) || 0)));
  const now = new Date().toISOString();
  topic.progress_percentage = pct;
  topic.learning_status = pct >= 100 ? 'Completed' : pct > 0 ? 'In Progress' : 'Not Started';
  topic.updated_at = now;

  const plan = pt.personalTrainingPlans.find((p) => p.id === topic.plan_id);
  if (plan) {
    plan.last_activity_at = now;
    plan.inactive_followup_required = false;
    plan.updated_at = now;
  }

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { error: tErr } = await db
      .from('personal_training_topics')
      .update({
        progress_percentage: topic.progress_percentage,
        learning_status: topic.learning_status,
        updated_at: now,
      })
      .eq('id', topic.id);
    if (tErr) throw new Error(`Failed to update topic progress: ${tErr.message}`);
    if (plan) {
      await db
        .from('personal_training_plans')
        .update({ last_activity_at: now, inactive_followup_required: false, updated_at: now })
        .eq('id', plan.id);
    }
  } else {
    store.persistSync();
  }

  return topic;
}

export async function evaluateTopicMockAndApproveNext(
  topicId: string,
  input: {
    mock_status: 'Pass' | 'Fail' | 'Scheduled';
    mock_score?: number;
    mentor_feedback?: string;
    approve_next_topic?: boolean;
  },
  actor: UserProfile
): Promise<PersonalTrainingTopic> {
  if (!['super_admin', 'admin', 'trainer'].includes(actor.role)) {
    throw new Error('Forbidden: Only a mentor/trainer or administrator can evaluate topic mock interviews.');
  }
  const pt = getPtStore();
  const topic = pt.personalTrainingTopics.find((t) => t.id === topicId);
  if (!topic) throw new Error('Personal training topic not found.');

  if (input.mock_score !== undefined && (input.mock_score < 0 || input.mock_score > 100)) {
    throw new Error('Mock interview score must be between 0 and 100.');
  }

  const now = new Date().toISOString();
  topic.mock_status = input.mock_status;
  if (input.mock_score !== undefined) topic.mock_score = input.mock_score;
  if (input.mentor_feedback !== undefined) topic.mentor_feedback = input.mentor_feedback.trim();

  const shouldApprove = Boolean(input.approve_next_topic ?? (input.mock_status === 'Pass'));
  if (shouldApprove && input.mock_status !== 'Pass') {
    throw new Error('Cannot approve progression to next topic unless mock interview status is Pass.');
  }

  if (shouldApprove && input.mock_status === 'Pass') {
    topic.learning_status = 'Approved';
    topic.next_topic_unlocked = true;
    topic.approved_by = actor.id;
    topic.approved_at = now;
  } else if (input.mock_status === 'Fail') {
    topic.next_topic_unlocked = false;
    topic.approved_by = null;
    topic.approved_at = null;
  }
  topic.updated_at = now;

  const plan = pt.personalTrainingPlans.find((p) => p.id === topic.plan_id);
  if (plan) {
    plan.last_activity_at = now;
    plan.inactive_followup_required = false;
    plan.updated_at = now;
  }

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const approverUuid =
      topic.approved_by && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(topic.approved_by)
        ? topic.approved_by
        : null;
    const { error } = await db
      .from('personal_training_topics')
      .update({
        mock_status: topic.mock_status,
        mock_score: topic.mock_score ?? null,
        mentor_feedback: topic.mentor_feedback ?? null,
        learning_status: topic.learning_status,
        next_topic_unlocked: topic.next_topic_unlocked,
        approved_by: approverUuid,
        approved_at: topic.approved_at,
        updated_at: now,
      })
      .eq('id', topic.id);
    if (error) throw new Error(`Failed to persist topic mock interview evaluation: ${error.message}`);
    if (plan) {
      await db
        .from('personal_training_plans')
        .update({ last_activity_at: now, inactive_followup_required: false, updated_at: now })
        .eq('id', plan.id);
    }
  } else {
    store.persistSync();
  }

  await recordAuditLog({
    user_id: actor.id,
    user_name: actor.full_name,
    user_role: actor.role,
    action: 'PERSONAL_TRAINING_TOPIC_MOCK_EVALUATED',
    module: 'ACADEMICS',
    record_id: topic.id,
    new_value: {
      topic_title: topic.topic_title,
      mock_status: topic.mock_status,
      mock_score: topic.mock_score,
      next_topic_unlocked: topic.next_topic_unlocked,
    },
  });

  return topic;
}

export async function recordFullMockAndReadiness(
  planId: string,
  input: {
    full_mock_score: number;
    full_mock_feedback?: string;
    interview_readiness_status: PersonalTrainingPlan['interview_readiness_status'];
    status?: PersonalTrainingPlan['status'];
  },
  actor: UserProfile
): Promise<PersonalTrainingPlan> {
  if (!['super_admin', 'admin', 'trainer'].includes(actor.role)) {
    throw new Error('Forbidden: Only mentor/trainer or admin can record full mock interview readiness.');
  }
  const pt = getPtStore();
  const plan = pt.personalTrainingPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Personal training plan not found.');
  if (input.full_mock_score < 0 || input.full_mock_score > 100) {
    throw new Error('Full mock interview score must be between 0 and 100.');
  }

  const now = new Date().toISOString();
  plan.full_mock_score = input.full_mock_score;
  plan.full_mock_feedback = input.full_mock_feedback?.trim() || null;
  plan.interview_readiness_status = input.interview_readiness_status;
  if (input.status) {
    plan.status = input.status;
  } else if (input.interview_readiness_status === 'Ready for Placement' || input.interview_readiness_status === 'Cleared') {
    plan.status = 'Interview Ready';
  }
  plan.last_activity_at = now;
  plan.inactive_followup_required = false;
  plan.updated_at = now;

  if (isLiveSupabaseEnabled()) {
    const { error } = await createAdminClient()
      .from('personal_training_plans')
      .update({
        full_mock_score: plan.full_mock_score,
        full_mock_feedback: plan.full_mock_feedback,
        interview_readiness_status: plan.interview_readiness_status,
        status: plan.status,
        last_activity_at: now,
        inactive_followup_required: false,
        updated_at: now,
      })
      .eq('id', plan.id);
    if (error) throw new Error(`Failed to persist full mock readiness evaluation: ${error.message}`);
  } else {
    store.persistSync();
  }

  return plan;
}

export async function addPersonalTrainingDailyUpdate(
  input: {
    plan_id: string;
    summary: string;
    blockers?: string;
    next_action?: string;
    update_date?: string;
  },
  actor: UserProfile
): Promise<PersonalTrainingDailyUpdate> {
  const pt = getPtStore();
  const plan = pt.personalTrainingPlans.find((p) => p.id === input.plan_id);
  if (!plan) throw new Error('Personal training plan not found.');
  if (!input.summary?.trim()) throw new Error('Daily status summary is required.');

  const now = new Date().toISOString();
  const authorRole: PersonalTrainingDailyUpdate['author_role'] =
    actor.role === 'student'
      ? 'student'
      : actor.role === 'trainer'
      ? 'consultant'
      : actor.role === 'super_admin'
      ? 'super_admin'
      : 'admin';

  const entry: PersonalTrainingDailyUpdate = {
    id: crypto.randomUUID(),
    tenant_id: plan.tenant_id,
    plan_id: plan.id,
    student_id: plan.student_id,
    author_id: /^[0-9a-f-]{36}$/i.test(actor.id) ? actor.id : null,
    author_name: actor.full_name || 'User',
    author_role: authorRole,
    update_date: input.update_date || now.slice(0, 10),
    summary: input.summary.trim(),
    blockers: input.blockers?.trim() || null,
    next_action: input.next_action?.trim() || null,
    created_at: now,
  };

  plan.last_activity_at = now;
  plan.inactive_followup_required = false;
  plan.updated_at = now;

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db.from('personal_training_daily_updates').insert(entry).select('*').single();
    if (error) throw new Error(`Failed to save daily status update: ${error.message}`);
    if (data) Object.assign(entry, data);
    await db
      .from('personal_training_plans')
      .update({ last_activity_at: now, inactive_followup_required: false, updated_at: now })
      .eq('id', plan.id);
  } else {
    pt.personalTrainingDailyUpdates.unshift(entry);
    store.persistSync();
  }

  return entry;
}

export async function recordInactivityFollowup(
  planId: string,
  notes: string,
  actor: UserProfile
): Promise<PersonalTrainingPlan> {
  if (!['super_admin', 'admin', 'trainer'].includes(actor.role)) {
    throw new Error('Forbidden: Staff authorization required to log follow-up.');
  }
  const pt = getPtStore();
  const plan = pt.personalTrainingPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Personal training plan not found.');

  const now = new Date().toISOString();
  plan.last_followup_at = now;
  plan.last_activity_at = now;
  plan.inactive_followup_required = false;
  plan.updated_at = now;

  await addPersonalTrainingDailyUpdate(
    {
      plan_id: planId,
      summary: notes?.trim() || 'Consultant logged 3-day inactivity follow-up.',
      next_action: 'Resume scheduled 1-on-1 study topic',
    },
    actor
  );

  return plan;
}

export function getPersonalTrainingDashboardSummary(actor: UserProfile, nowMs = Date.now()) {
  const pt = getPtStore();
  const actorTenant = tenantId(actor);

  let plans = pt.personalTrainingPlans.filter(
    (p) => actor.role === 'super_admin' || p.tenant_id === actorTenant
  );

  if (actor.role === 'student') {
    const stu = (store.students || []).find(
      (s) => s.user_id === actor.id || s.id === actor.id || s.email?.toLowerCase() === actor.email?.toLowerCase()
    );
    plans = stu ? plans.filter((p) => p.student_id === stu.id) : [];
  } else if (actor.role === 'trainer') {
    plans = plans.filter((p) => !p.mentor_id || p.mentor_id === actor.id);
  }

  const enrichedPlans = plans.map((plan) => {
    const student = (store.students || []).find((s) => s.id === plan.student_id);
    const topics = pt.personalTrainingTopics
      .filter((t) => t.plan_id === plan.id)
      .sort((a, b) => a.topic_order - b.topic_order)
      .map((topic, _idx, arr) => ({
        ...topic,
        is_unlocked: isPersonalTrainingTopicUnlocked(topic, arr),
      }));
    const updates = pt.personalTrainingDailyUpdates
      .filter((u) => u.plan_id === plan.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const inactivity = isPlanInactiveOver3Days(plan, nowMs);
    const avgTopicProgress =
      topics.length > 0
        ? Math.round(topics.reduce((sum, t) => sum + t.progress_percentage, 0) / topics.length)
        : 0;

    return {
      ...plan,
      student_name: plan.student_name || student?.full_name || 'Student',
      student_code: student?.student_code,
      course_name: plan.course_name || student?.course_name,
      topics,
      daily_updates: updates,
      avg_topic_progress: avgTopicProgress,
      is_inactive_over_3_days: inactivity.inactive,
      days_inactive: inactivity.daysInactive,
    };
  });

  const inactiveCount = enrichedPlans.filter((p) => p.is_inactive_over_3_days).length;
  const readyCount = enrichedPlans.filter(
    (p) => p.interview_readiness_status === 'Ready for Placement' || p.interview_readiness_status === 'Cleared'
  ).length;

  return {
    plans: enrichedPlans,
    metrics: {
      totalPlans: enrichedPlans.length,
      activePlans: enrichedPlans.filter((p) => p.status === 'Active').length,
      inactiveOver3Days: inactiveCount,
      interviewReady: readyCount,
      unassignedMentors: enrichedPlans.filter((p) => !p.mentor_id).length,
    },
  };
}
