import { NextRequest, NextResponse } from 'next/server';
import {
  DELETABLE_MODULES,
  executeSuperAdminDeletion,
  requireSuperAdminDeletion,
  type DeletableModuleKey,
} from '@/lib/auth/super-admin-delete';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const auth = await requireSuperAdminDeletion(request);
  if (auth.errorResponse) return auth.errorResponse;

  const moduleKey = request.nextUrl.searchParams.get('moduleKey') as DeletableModuleKey | null;
  if (!moduleKey || !DELETABLE_MODULES[moduleKey]) {
    return NextResponse.json(
      { success: false, error: 'Invalid or protected moduleKey.' },
      { status: 400 }
    );
  }

  const spec = DELETABLE_MODULES[moduleKey];
  return NextResponse.json({
    success: true,
    moduleKey: spec.moduleKey,
    moduleName: spec.moduleName,
    tableName: spec.tableName,
    label: spec.label,
    dependencyWarning: spec.dependencyWarning,
  });
}

async function handleDeletion(request: NextRequest) {
  const auth = await requireSuperAdminDeletion(request);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid or empty JSON request body.' },
        { status: 400 }
      );
    }
    const moduleKey = body?.moduleKey as DeletableModuleKey;
    const rawIds = Array.isArray(body?.ids)
      ? body.ids
      : body?.id
      ? [body.id]
      : [];
    const reason = typeof body?.reason === 'string' ? body.reason : '';

    if (!moduleKey || !DELETABLE_MODULES[moduleKey]) {
      return NextResponse.json(
        { success: false, error: 'Module is invalid or protected from deletion.' },
        { status: 400 }
      );
    }

    const result = await executeSuperAdminDeletion({
      actor: auth.user,
      moduleKey,
      ids: rawIds,
      reason,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    const message = err?.message || 'Permanent deletion failed.';
    const status = /forbidden/i.test(message)
      ? 403
      : /mandatory|required|invalid|own active account/i.test(message)
      ? 400
      : /not found/i.test(message)
      ? 404
      : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function POST(request: NextRequest) {
  return handleDeletion(request);
}

export async function DELETE(request: NextRequest) {
  return handleDeletion(request);
}
