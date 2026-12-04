import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import {
  hydratePersonalTrainingFromDb,
  getPersonalTrainingDashboardSummary,
  createOrUpdatePersonalTrainingPlan,
  addPersonalTrainingTopic,
  updateTopicLearningProgress,
  evaluateTopicMockAndApproveNext,
  recordFullMockAndReadiness,
  addPersonalTrainingDailyUpdate,
  recordInactivityFollowup,
} from '@/lib/services/personal-training-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'trainer', 'placement_coordinator', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (isLiveSupabaseEnabled()) {
      await hydratePersonalTrainingFromDb(tenantId(actor));
    } else {
      store.hydrateFromDisk();
    }

    const summary = getPersonalTrainingDashboardSummary(actor);
    return NextResponse.json(
      { success: true, ...summary },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load Personal Training workspace' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  return handleMutation(request);
}

export async function PATCH(request: NextRequest) {
  return handleMutation(request);
}

async function handleMutation(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin Personal Training mutation rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'trainer', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (isLiveSupabaseEnabled()) {
      await hydratePersonalTrainingFromDb(tenantId(actor));
    } else {
      store.hydrateFromDisk();
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || '').trim().toUpperCase();

    // Student ownership resolution for student-permitted actions
    const ownStudent =
      actor.role === 'student'
        ? (store.students || []).find(
            (s) =>
              s.user_id === actor.id ||
              s.id === actor.id ||
              (actor.email && s.email?.toLowerCase() === actor.email.toLowerCase())
          )
        : null;

    if (actor.role === 'student' && !['UPDATE_TOPIC_PROGRESS', 'ADD_DAILY_UPDATE'].includes(action)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students may only update unlocked topic progress and post daily check-ins.' },
        { status: 403 }
      );
    }

    if (action === 'UPSERT_PLAN' || action === 'ASSIGN_MENTOR') {
      if (action === 'ASSIGN_MENTOR' && !['super_admin', 'admin'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators may assign mentors to students.' },
          { status: 403 }
        );
      }
      const plan = await createOrUpdatePersonalTrainingPlan(
        {
          student_id: body.student_id,
          mentor_id: body.mentor_id,
          course_id: body.course_id,
          plan_title: body.plan_title || '1-on-1 Personal SAP Mentorship Roadmap',
          study_goal: body.study_goal,
          target_completion_date: body.target_completion_date,
          status: body.status,
        },
        actor
      );
      return NextResponse.json({ success: true, plan }, { status: 201 });
    }

    if (action === 'ADD_TOPIC') {
      const topic = await addPersonalTrainingTopic(
        {
          plan_id: body.plan_id,
          topic_title: body.topic_title,
          topic_notes: body.topic_notes,
          topic_order: body.topic_order ? Number(body.topic_order) : undefined,
        },
        actor
      );
      return NextResponse.json({ success: true, topic }, { status: 201 });
    }

    if (action === 'UPDATE_TOPIC_PROGRESS') {
      if (actor.role === 'student') {
        const ptTopics = (store as any).personalTrainingTopics || [];
        const target = ptTopics.find((t: any) => t.id === body.topic_id);
        if (!target || !ownStudent || target.student_id !== ownStudent.id) {
          return NextResponse.json({ success: false, error: 'Forbidden: Topic does not belong to you.' }, { status: 403 });
        }
      }
      const topic = await updateTopicLearningProgress(
        body.topic_id,
        Number(body.progress_percentage),
        actor
      );
      return NextResponse.json({ success: true, topic });
    }

    if (action === 'RECORD_TOPIC_MOCK' || action === 'APPROVE_TOPIC') {
      const topic = await evaluateTopicMockAndApproveNext(
        body.topic_id,
        {
          mock_status: body.mock_status || 'Pass',
          mock_score: body.mock_score !== undefined ? Number(body.mock_score) : undefined,
          mentor_feedback: body.mentor_feedback,
          approve_next_topic: body.approve_next_topic,
        },
        actor
      );
      return NextResponse.json({ success: true, topic });
    }

    if (action === 'RECORD_FULL_MOCK') {
      const plan = await recordFullMockAndReadiness(
        body.plan_id,
        {
          full_mock_score: Number(body.full_mock_score),
          full_mock_feedback: body.full_mock_feedback,
          interview_readiness_status: body.interview_readiness_status || 'Ready for Placement',
          status: body.status,
        },
        actor
      );
      return NextResponse.json({ success: true, plan });
    }

    if (action === 'ADD_DAILY_UPDATE') {
      if (actor.role === 'student') {
        const ptPlans = (store as any).personalTrainingPlans || [];
        const target = ptPlans.find((p: any) => p.id === body.plan_id);
        if (!target || !ownStudent || target.student_id !== ownStudent.id) {
          return NextResponse.json({ success: false, error: 'Forbidden: Plan does not belong to you.' }, { status: 403 });
        }
      }
      const update = await addPersonalTrainingDailyUpdate(
        {
          plan_id: body.plan_id,
          summary: body.summary,
          blockers: body.blockers,
          next_action: body.next_action,
          update_date: body.update_date,
        },
        actor
      );
      return NextResponse.json({ success: true, update }, { status: 201 });
    }

    if (action === 'MARK_FOLLOWUP') {
      const plan = await recordInactivityFollowup(body.plan_id, body.notes || '', actor);
      return NextResponse.json({ success: true, plan });
    }

    return NextResponse.json({ success: false, error: `Unsupported action "${action}"` }, { status: 400 });
  } catch (err: any) {
    const msg = err?.message || 'Personal Training operation failed';
    const status = msg.startsWith('Forbidden')
      ? 403
      : msg.startsWith('Locked')
      ? 409
      : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
