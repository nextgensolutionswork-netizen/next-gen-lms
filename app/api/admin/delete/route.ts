import { NextRequest, NextResponse } from 'next/server';
import {
  DELETABLE_MODULES,
  executeSuperAdminDeletion,
  previewSuperAdminDeletion,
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
  const rawIdsParam = request.nextUrl.searchParams.get('ids');
  const ids = rawIdsParam
    ? rawIdsParam.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const preview =
    ids.length > 0
      ? await previewSuperAdminDeletion({ actor: auth.user, moduleKey, ids })
      : null;

  return NextResponse.json({
    success: true,
    moduleKey: spec.moduleKey,
    moduleName: spec.moduleName,
    tableName: spec.tableName,
    label: spec.label,
    dependencyWarning: spec.dependencyWarning,
    preview,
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
    const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined;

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
      idempotencyKey,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    const message = err?.message || 'Permanent deletion failed.';
    const status = /forbidden/i.test(message)
      ? 403
      : /conflict|protected financial/i.test(message)
      ? 409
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
