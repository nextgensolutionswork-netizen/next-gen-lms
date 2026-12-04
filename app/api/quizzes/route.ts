import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessCourse } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  createQuiz,
  updateQuiz,
  deleteQuiz,
  createQuizQuestion,
  updateQuizQuestion,
  deleteQuizQuestion,
} from '@/lib/services/academics-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF_QUIZ_ROLES = ['super_admin', 'admin', 'trainer'] as const;

function sanitizeQuestionsForStudent(questions: any[]) {
  return questions.map((q) => ({
    ...q,
    correct_option: undefined,
    correct_option_index: undefined,
    explanation: undefined,
    options: Array.isArray(q.options)
      ? q.options.map((opt: any) =>
          typeof opt === 'string'
            ? opt
            : { id: opt.id, text: opt.text }
        )
      : [],
  }));
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: [
        'super_admin',
        'admin',
        'trainer',
        'counsellor_lead',
        'placement_coordinator',
        'student',
      ],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;
    const actorTenant = tenantId(actor);

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const [{ data: quizzesData, error: qErr }, { data: questionsData, error: qqErr }, { data: attemptsData, error: qaErr }] =
        await Promise.all([
          db.from('quizzes').select('*').eq('tenant_id', actorTenant).order('created_at', { ascending: false }),
          db.from('quiz_questions').select('*').eq('tenant_id', actorTenant).order('order_index', { ascending: true }),
          db.from('quiz_attempts').select('*').eq('tenant_id', actorTenant).order('completed_at', { ascending: false }),
        ]);

      if (qErr) throw new Error(`Failed to fetch quizzes: ${qErr.message}`);
      if (qqErr) throw new Error(`Failed to fetch quiz questions: ${qqErr.message}`);
      if (qaErr) throw new Error(`Failed to fetch quiz attempts: ${qaErr.message}`);

      store.quizzes = (quizzesData || []) as any[];
      store.quizQuestions = (questionsData || []).map((q: any) => ({
        ...q,
        points: q.points ?? q.marks ?? 1,
      })) as any[];
      store.quizAttempts = (attemptsData || []) as any[];
    } else {
      store.hydrateFromDisk();
    }

    const { searchParams } = new URL(request.url);
    const quizId = searchParams.get('quiz_id') || undefined;
    const courseId = searchParams.get('course_id') || undefined;

    let quizzes = [...(store.quizzes || [])].filter(
      (q) => actor.role === 'super_admin' || !q.tenant_id || tenantId(q) === actorTenant
    );
    if (courseId) quizzes = quizzes.filter((q) => q.course_id === courseId);
    if (quizId) quizzes = quizzes.filter((q) => q.id === quizId);

    let studentRecord: any = null;
    if (actor.role === 'student') {
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: stu } = await db
          .from('students')
          .select('*')
          .eq('tenant_id', actorTenant)
          .or(`user_id.eq.${actor.id},email.ilike.${actor.email}`)
          .limit(1)
          .maybeSingle();
        studentRecord = stu;
      } else {
        studentRecord = (store.students || []).find(
          (s) => s.user_id === actor.id || s.id === actor.id || s.email?.toLowerCase() === actor.email?.toLowerCase()
        );
      }

      if (!studentRecord) {
        return NextResponse.json(
          { success: true, quizzes: [], questions: [], attempts: [] },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      quizzes = quizzes.filter(
        (q) =>
          q.course_id === studentRecord.course_id &&
          (q.status === 'Published' || (q as any).is_published === true)
      );
    } else if (actor.role === 'trainer') {
      quizzes = quizzes.filter((q) => canAccessCourse(actor, q.course_id));
    }

    const visibleQuizIds = new Set(quizzes.map((q) => q.id));
    let questions = (store.quizQuestions || []).filter((q) => visibleQuizIds.has(q.quiz_id));
    let attempts = (store.quizAttempts || []).filter((a) => visibleQuizIds.has(a.quiz_id));

    if (actor.role === 'student' && studentRecord) {
      questions = sanitizeQuestionsForStudent(questions);
      attempts = attempts.filter((a) => a.student_id === studentRecord.id);
    }

    return NextResponse.json(
      { success: true, quizzes, questions, attempts },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load assessments' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin quiz mutation rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: [...STAFF_QUIZ_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const body = await request.json().catch(() => ({}));
    const action = body?.action || 'CREATE_QUIZ';

    if (action === 'CREATE_QUESTION') {
      const quiz = (store.quizzes || []).find((q) => q.id === body.quiz_id);
      if (actor.role === 'trainer' && quiz && !canAccessCourse(actor, quiz.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden: Course scope denied.' }, { status: 403 });
      }
      const question = await createQuizQuestion(
        body.quiz_id,
        body.question_text,
        body.options,
        Number(body.points || 1),
        body.explanation,
        actor
      );
      return NextResponse.json({ success: true, question }, { status: 201 });
    }

    if (actor.role === 'trainer' && body.course_id && !canAccessCourse(actor, body.course_id)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You may only create assessments for your assigned courses.' },
        { status: 403 }
      );
    }

    const quiz = await createQuiz(
      {
        course_id: body.course_id,
        title: body.title,
        description: body.description,
        duration_minutes: Number(body.duration_minutes || 45),
        pass_percentage: Number(body.pass_percentage || 70),
        attempts_allowed: Number(body.attempts_allowed || 1),
        randomize_questions: Boolean(body.randomize_questions),
        show_answers_after: body.show_answers_after ?? true,
        status: body.status || 'Draft',
      },
      actor
    );
    return NextResponse.json({ success: true, quiz }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save assessment' },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin quiz update rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: [...STAFF_QUIZ_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const body = await request.json().catch(() => ({}));
    const action = body?.action || 'UPDATE_QUIZ';

    if (action === 'UPDATE_QUESTION') {
      const existingQ = (store.quizQuestions || []).find((q) => q.id === body.question_id);
      const parentQuiz = existingQ ? (store.quizzes || []).find((qz) => qz.id === existingQ.quiz_id) : undefined;
      if (actor.role === 'trainer' && parentQuiz && !canAccessCourse(actor, parentQuiz.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden: Course scope denied.' }, { status: 403 });
      }
      const question = await updateQuizQuestion(body.question_id, body.updates || {}, actor);
      return NextResponse.json({ success: true, question });
    }

    const quiz = (store.quizzes || []).find((q) => q.id === body.quiz_id);
    if (actor.role === 'trainer' && quiz && !canAccessCourse(actor, quiz.course_id)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Course scope denied.' }, { status: 403 });
    }

    const updated = await updateQuiz(body.quiz_id, body.updates || {}, actor);
    return NextResponse.json({ success: true, quiz: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update assessment' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin quiz delete rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: [...STAFF_QUIZ_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const { searchParams } = new URL(request.url);
    const questionId = searchParams.get('question_id') || undefined;
    const quizId = searchParams.get('quiz_id') || undefined;

    if (questionId) {
      const existingQ = (store.quizQuestions || []).find((q) => q.id === questionId);
      const parentQuiz = existingQ ? (store.quizzes || []).find((qz) => qz.id === existingQ.quiz_id) : undefined;
      if (actor.role === 'trainer' && parentQuiz && !canAccessCourse(actor, parentQuiz.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden: Course scope denied.' }, { status: 403 });
      }
      await deleteQuizQuestion(questionId, actor);
      return NextResponse.json({ success: true });
    }

    if (!quizId) {
      return NextResponse.json({ success: false, error: 'quiz_id or question_id is required' }, { status: 400 });
    }

    const quiz = (store.quizzes || []).find((q) => q.id === quizId);
    if (actor.role === 'trainer' && quiz && !canAccessCourse(actor, quiz.course_id)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Course scope denied.' }, { status: 403 });
    }

    await deleteQuiz(quizId, actor);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete assessment item' },
      { status: 400 }
    );
  }
}
