import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  evaluateQuizSubmission,
  recordQuizAttempt,
} from '@/lib/services/academics-service';
import { recordAuditLog } from '@/lib/services/audit-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin assessment submission rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    // 1. Session authentication
    const auth = await authenticateApiRequest(req);
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const user = auth.user;
    const actorTenant = tenantId(user);

    const body = await req.json().catch(() => ({}));
    const { quiz_id, answers, started_at } = body;

    if (!quiz_id || typeof quiz_id !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Valid quiz_id is required' },
        { status: 400 }
      );
    }

    if (!answers || typeof answers !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Answers object is required' },
        { status: 400 }
      );
    }

    const adminDb = isLiveSupabaseEnabled() ? createAdminClient() : null;

    // 2. Resolve Student Record strictly without unsafe store.students[0] fallback
    let student = store.students.find(
      (s) =>
        (s.user_id === user.id || s.id === user.id || (user.email && s.email?.toLowerCase() === user.email.toLowerCase())) &&
        (user.role === 'super_admin' || tenantId(s) === actorTenant)
    );
    if (!student && adminDb) {
      const { data: stuRow } = await adminDb
        .from('students')
        .select('*')
        .eq('tenant_id', actorTenant)
        .or(`user_id.eq.${user.id},email.ilike.${user.email}`)
        .limit(1)
        .maybeSingle();
      if (stuRow) {
        student = stuRow as any;
        store.students.push(student!);
      }
    }

    if (user.role === 'student' && body.student_id && student && body.student_id !== student.id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students may only submit assessments for their own account.' },
        { status: 403 }
      );
    }

    if (!student && ['super_admin', 'admin', 'trainer'].includes(user.role) && typeof body.student_id === 'string' && body.student_id.trim()) {
      const targetId = body.student_id.trim();
      let target = store.students.find((s) => s.id === targetId);
      if (!target && adminDb) {
        const { data: targetRow } = await adminDb
          .from('students')
          .select('*')
          .eq('tenant_id', actorTenant)
          .eq('id', targetId)
          .maybeSingle();
        if (targetRow) {
          target = targetRow as any;
          store.students.push(target!);
        }
      }
      if (target && (target.tenant_id || 'default') === actorTenant) {
        student = target;
      }
    }

    if (!student) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: No authorized student record found for quiz submission.' },
        { status: 403 }
      );
    }

    // 3. Locate Quiz and Questions on Server
    let quiz = store.quizzes.find((q) => q.id === quiz_id);
    if (adminDb) {
      const { data: dbQuiz, error: qErr } = await adminDb.from('quizzes').select('*').eq('id', quiz_id).maybeSingle();
      if (qErr) throw new Error(`Failed to load quiz: ${qErr.message}`);
      if (dbQuiz) {
        quiz = dbQuiz as any;
        const idx = store.quizzes.findIndex((q) => q.id === quiz!.id);
        if (idx >= 0) store.quizzes[idx] = quiz!;
        else store.quizzes.unshift(quiz!);
      }
    }
    if (!quiz) {
      return NextResponse.json(
        { success: false, error: 'Quiz not found' },
        { status: 404 }
      );
    }

    if (user.role === 'student' && quiz.course_id !== student.course_id) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Quiz does not belong to your enrolled course.' },
        { status: 403 }
      );
    }

    let questions = store.quizQuestions.filter((q) => q.quiz_id === quiz_id);
    if (adminDb) {
      const { data: dbQuestions, error: qqErr } = await adminDb
        .from('quiz_questions')
        .select('*')
        .eq('quiz_id', quiz_id)
        .order('order_index', { ascending: true });
      if (qqErr) throw new Error(`Failed to load quiz questions: ${qqErr.message}`);
      if (Array.isArray(dbQuestions)) {
        questions = dbQuestions.map((q: any) => ({ ...q, points: q.points ?? q.marks ?? 1 })) as any[];
      }
    }
    if (questions.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Quiz has no configured questions' },
        { status: 400 }
      );
    }

    // Enforce attempts_allowed strictly on server
    let priorAttempts = store.quizAttempts.filter((a) => a.quiz_id === quiz_id && a.student_id === student!.id);
    if (adminDb) {
      const { data: dbAttempts } = await adminDb
        .from('quiz_attempts')
        .select('id, passed')
        .eq('quiz_id', quiz_id)
        .eq('student_id', student.id);
      if (Array.isArray(dbAttempts)) {
        priorAttempts = dbAttempts as any[];
      }
    }
    const maxAllowed = quiz.attempts_allowed || 2;
    if (user.role === 'student' && priorAttempts.length >= maxAllowed && !priorAttempts.some((a) => a.passed)) {
      return NextResponse.json(
        { success: false, error: `Maximum allowed attempts (${maxAllowed}) already exhausted for this assessment.` },
        { status: 409 }
      );
    }

    // 4. Server-Authoritative Grading & Persistence
    const evaluation = evaluateQuizSubmission(quiz, questions, answers);
    const attempt = recordQuizAttempt(
      quiz,
      student.id,
      evaluation,
      started_at || new Date().toISOString(),
      answers
    );

    if (adminDb) {
      const { error: insErr } = await adminDb.from('quiz_attempts').insert({
        id: attempt.id,
        tenant_id: (quiz as any).tenant_id || actorTenant,
        quiz_id: attempt.quiz_id,
        quiz_title: attempt.quiz_title,
        student_id: attempt.student_id,
        student_name: attempt.student_name,
        score: attempt.score,
        total_points: attempt.total_points,
        percentage: attempt.percentage,
        passed: attempt.passed,
        answers,
        status: attempt.status,
        question_results: attempt.question_results,
        started_at: attempt.started_at,
        completed_at: attempt.completed_at,
      });
      if (insErr) {
        throw new Error(`Failed to persist quiz attempt in database: ${insErr.message}`);
      }
      if (evaluation.passed) {
        await adminDb
          .from('students')
          .update({ course_progress: student.course_progress, updated_at: new Date().toISOString() })
          .eq('id', student.id);
      }
    } else {
      store.persistSync();
    }

    // 5. Forensic Audit Trail
    await recordAuditLog({
      user_id: user.id,
      user_name: user.full_name,
      user_role: user.role,
      action: 'ASSESSMENT_QUIZ_SUBMITTED',
      module: 'ACADEMICS',
      record_id: attempt.id,
      new_value: {
        quiz_id,
        score: evaluation.score,
        total_points: evaluation.total_points,
        percentage: evaluation.percentage,
        passed: evaluation.passed,
      },
    });

    return NextResponse.json({
      success: true,
      attempt,
      evaluation,
    });
  } catch (err: any) {
    console.error('[Quiz Submit API] Grading error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Server-authoritative quiz grading failed' },
      { status: 500 }
    );
  }
}
