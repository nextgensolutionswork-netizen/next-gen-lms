import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { canAccessCourse } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import {
  evaluateQuizSubmission,
  recordQuizAttempt,
} from '@/lib/services/academics-service';
import { recordAuditLog } from '@/lib/services/audit-service';
import type { UserRole } from '@/types';

export const dynamic = 'force-dynamic';

const PREVIEW_ALLOWED_ROLES: UserRole[] = ['super_admin', 'admin', 'trainer'];

function getOptionalTenantId(record: object): string | undefined {
  if ('tenant_id' in record && typeof record.tenant_id === 'string' && record.tenant_id.trim()) {
    return record.tenant_id.trim();
  }
  return undefined;
}

export async function POST(req: NextRequest) {
  try {
    store.hydrateFromDisk();

    // 1. Session authentication (enforces valid signature, expiry, persistent revocation, and active status)
    const auth = await authenticateApiRequest(req);
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const user = auth.user;

    const body = await req.json().catch(() => ({}));
    const { quiz_id, answers, started_at, student_id, preview } = body ?? {};

    if (!quiz_id || typeof quiz_id !== 'string' || !quiz_id.trim()) {
      return NextResponse.json(
        { success: false, error: 'Valid quiz_id is required' },
        { status: 400 }
      );
    }

    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      return NextResponse.json(
        { success: false, error: 'Answers object is required' },
        { status: 400 }
      );
    }

    const userTenant = tenantId(user);
    const isPreview = preview === true;

    // 2. Explicit Preview Mode (read-only evaluation; never records an attempt or mutates student progress)
    if (isPreview) {
      if (!PREVIEW_ALLOWED_ROLES.includes(user.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only authorized staff may preview assessments.' },
          { status: 403 }
        );
      }

      const quiz = store.quizzes.find((q) => q.id === quiz_id);
      if (!quiz) {
        return NextResponse.json(
          { success: false, error: 'Quiz not found' },
          { status: 404 }
        );
      }

      const quizTenant = getOptionalTenantId(quiz);
      const course = store.courses.find((c) => c.id === quiz.course_id);
      const courseTenant = course ? getOptionalTenantId(course) : undefined;
      if (
        (quizTenant && quizTenant !== userTenant) ||
        (courseTenant && courseTenant !== userTenant)
      ) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Quiz belongs to another tenant.' },
          { status: 403 }
        );
      }

      if (user.role === 'trainer' && !canAccessCourse(user, quiz.course_id)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You are not assigned to this quiz course.' },
          { status: 403 }
        );
      }

      const questions = store.quizQuestions.filter((q) => q.quiz_id === quiz_id);
      if (questions.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Quiz has no configured questions' },
          { status: 400 }
        );
      }

      const evaluation = evaluateQuizSubmission(quiz, questions, answers);
      return NextResponse.json({
        success: true,
        preview: true,
        attempt: null,
        evaluation,
      });
    }

    // 3. Resolve Authenticated User's Own Student Record (no staff fallback to body.student_id or students[0])
    const normalizedEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    const student = store.students.find((s) => {
      if (tenantId(s) !== userTenant) return false;
      if (s.user_id === user.id || s.id === user.id) return true;
      if (
        normalizedEmail &&
        typeof s.email === 'string' &&
        s.email.trim().toLowerCase() === normalizedEmail &&
        (!s.user_id || s.user_id === user.id)
      ) {
        return true;
      }
      return false;
    });

    if (!student) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Forbidden: No active student record found for this user. Staff preview cannot record student attempts.',
        },
        { status: 403 }
      );
    }

    // Reject attempts to impersonate another student via client-supplied student_id
    if (
      student_id !== undefined &&
      student_id !== null &&
      String(student_id).trim() !== '' &&
      String(student_id).trim() !== student.id
    ) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cannot submit a quiz attempt for another student.' },
        { status: 403 }
      );
    }

    // 4. Locate Quiz and Questions on Server
    const quiz = store.quizzes.find((q) => q.id === quiz_id);
    if (!quiz) {
      return NextResponse.json(
        { success: false, error: 'Quiz not found' },
        { status: 404 }
      );
    }

    const quizTenant = getOptionalTenantId(quiz);
    const course = store.courses.find((c) => c.id === quiz.course_id);
    const courseTenant = course ? getOptionalTenantId(course) : undefined;
    if (
      (quizTenant && quizTenant !== userTenant) ||
      (courseTenant && courseTenant !== userTenant)
    ) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Quiz belongs to another tenant.' },
        { status: 403 }
      );
    }

    const questions = store.quizQuestions.filter((q) => q.quiz_id === quiz_id);
    if (questions.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Quiz has no configured questions' },
        { status: 400 }
      );
    }

    // 5. Server-Authoritative Grading
    const evaluation = evaluateQuizSubmission(quiz, questions, answers);
    const attempt = recordQuizAttempt(
      quiz,
      student.id,
      evaluation,
      typeof started_at === 'string' && started_at ? started_at : new Date().toISOString()
    );

    store.persistSync();

    // 6. Forensic Audit Trail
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
