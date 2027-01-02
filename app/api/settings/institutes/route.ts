import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { canActorAccessInstitute } from '@/lib/auth/rbac';
import { store } from '@/lib/services/data-store';
import {
  createInstituteBrand,
  getInstitutes,
  updateInstituteBrand,
} from '@/lib/services/institute-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  const authUser = await getAuthenticatedUserFromRequest(request);
  if (!authUser) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Authentication is required.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }
  store.hydrateFromDisk();
  const activeOnly = request.nextUrl.searchParams.get('active_only') === 'true';
  const institutes = getInstitutes({ activeOnly }).filter((inst) =>
    authUser.role === 'super_admin' || canActorAccessInstitute(authUser, inst.id)
  );
  return NextResponse.json({ success: true, institutes }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Administrative authentication is required.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }
    if (!['super_admin', 'admin'].includes(authUser.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Admin or Admin can manage Institute Master.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request payload.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    store.hydrateFromDisk();

    if (body.action === 'create') {
      const institute = await createInstituteBrand(authUser, {
        name: body.name,
        code: body.code,
        tagline: body.tagline,
        email: body.email,
        phone: body.phone,
        address: body.address,
      });
      const visible = getInstitutes().filter((inst) =>
        authUser.role === 'super_admin' || canActorAccessInstitute(authUser, inst.id)
      );
      return NextResponse.json(
        { success: true, institute, institutes: visible },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (body.action === 'update' || body.action === 'toggle_status') {
      if (!body.id) {
        return NextResponse.json(
          { success: false, error: 'Institute id is required.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
      const institute = await updateInstituteBrand(authUser, body.id, {
        name: body.name,
        code: body.code,
        is_active: body.is_active,
        tagline: body.tagline,
        email: body.email,
        phone: body.phone,
        address: body.address,
      });
      const visible = getInstitutes().filter((inst) =>
        authUser.role === 'super_admin' || canActorAccessInstitute(authUser, inst.id)
      );
      return NextResponse.json(
        { success: true, institute, institutes: visible },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: false, error: 'Unsupported action.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  } catch (error: any) {
    const message = error?.message || 'Institute Master operation failed.';
    const status = message.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ success: false, error: message }, { status, headers: NO_STORE_HEADERS });
  }
}
