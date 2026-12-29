import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { canAccessCourse } from '@/lib/auth/rbac';
import { store } from '@/lib/services/data-store';
import { matchesCourseId, resolveCanonicalCourseUuid } from '@/lib/services/academics-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { COURSE_MODULE_COLUMNS } from '@/lib/db/projections';
import type { CourseModule } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function canManageModules(role: string, user: any, courseId?: string): boolean {
  if (role === 'super_admin' || role === 'admin') return true;
  if (role === 'trainer' && courseId) return canAccessCourse(user, courseId);
  return false;
}

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const courseIdParam = request.nextUrl.searchParams.get('course_id') || undefined;
    const canonicalCourseId = courseIdParam
      ? resolveCanonicalCourseUuid(courseIdParam) || courseIdParam
      : undefined;

    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      let query = supabase
        .from('course_modules')
        .select(COURSE_MODULE_COLUMNS)
        .order('order_index', { ascending: true });

      if (canonicalCourseId) {
        query = query.eq('course_id', canonicalCourseId);
      }

      const { data, error } = await query;
      if (error) {
        return NextResponse.json(
          { success: false, error: `Failed to fetch modules: ${error.message}` },
          { status: 500 }
        );
      }

      const modules = (data || []).map((m: any) => ({
        ...m,
        lessons_count:
          store.lessons.filter((l) => l.module_id === m.id).length || m.lessons_count || 0,
      })) as CourseModule[];

      if (canonicalCourseId) {
        store.modules = [
          ...store.modules.filter((m) => !matchesCourseId(m.course_id, canonicalCourseId)),
          ...modules,
        ];
      } else {
        store.modules = modules;
      }

      return NextResponse.json({ success: true, modules });
    }

    const modules = canonicalCourseId
      ? store.modules
          .filter((m) => matchesCourseId(m.course_id, canonicalCourseId))
          .sort((a, b) => a.order_index - b.order_index)
      : [...store.modules].sort((a, b) => a.order_index - b.order_index);

    return NextResponse.json({ success: true, modules });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch course modules.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const rawCourseId = typeof body?.course_id === 'string' ? body.course_id.trim() : '';
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';

    if (!rawCourseId || !title) {
      return NextResponse.json(
        { success: false, error: 'Course ID and module title are required.' },
        { status: 400 }
      );
    }

    const courseId = resolveCanonicalCourseUuid(rawCourseId) || rawCourseId;

    if (!canManageModules(authUser.role, authUser, courseId)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You are not authorized to add modules to this course.' },
        { status: 403 }
      );
    }

    const now = new Date().toISOString();
    const moduleId = globalThis.crypto.randomUUID();

    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      const { data: existingMods } = await supabase
        .from('course_modules')
        .select('order_index')
        .eq('course_id', courseId);

      const nextOrder =
        (existingMods || []).reduce((max, m: any) => Math.max(max, Number(m.order_index || 0)), 0) + 1;

      const { data: inserted, error: insertError } = await supabase
        .from('course_modules')
        .insert({
          id: moduleId,
          course_id: courseId,
          title,
          description: description || null,
          order_index: nextOrder,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (insertError || !inserted) {
        return NextResponse.json(
          {
            success: false,
            error: `Failed to save module: ${insertError?.message || 'Database insert failed.'}`,
          },
          { status: 500 }
        );
      }

      const savedModule: CourseModule = {
        ...(inserted as any),
        lessons_count: 0,
      };
      store.modules = [...store.modules.filter((m) => m.id !== savedModule.id), savedModule];
      const course = store.courses.find((c) => matchesCourseId(c.id, courseId));
      if (course) course.modules_count = (course.modules_count || 0) + 1;
      store.persist();

      return NextResponse.json({ success: true, module: savedModule }, { status: 201 });
    }

    const existing = store.modules.filter((m) => matchesCourseId(m.course_id, courseId));
    const newModule: CourseModule = {
      id: moduleId,
      course_id: courseId,
      title,
      description,
      order_index: existing.length + 1,
      lessons_count: 0,
      created_at: now,
      updated_at: now,
    };
    store.modules.push(newModule);
    const course = store.courses.find((c) => matchesCourseId(c.id, courseId));
    if (course) course.modules_count = (course.modules_count || 0) + 1;
    store.persist();

    return NextResponse.json({ success: true, module: newModule }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create module.' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid payload.' }, { status: 400 });
    }

    // Reorder mode
    if (Array.isArray(body.module_ids) && typeof body.course_id === 'string') {
      const courseId = resolveCanonicalCourseUuid(body.course_id) || body.course_id;
      if (!canManageModules(authUser.role, authUser, courseId)) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
      const now = new Date().toISOString();
      if (isLiveSupabaseEnabled()) {
        const supabase = createAdminClient();
        for (let i = 0; i < body.module_ids.length; i++) {
          await supabase
            .from('course_modules')
            .update({ order_index: i + 1, updated_at: now })
            .eq('id', body.module_ids[i])
            .eq('course_id', courseId);
        }
      }
      body.module_ids.forEach((id: string, idx: number) => {
        const mod = store.modules.find((m) => m.id === id);
        if (mod) {
          mod.order_index = idx + 1;
          mod.updated_at = now;
        }
      });
      store.persist();
      const modules = store.modules
        .filter((m) => matchesCourseId(m.course_id, courseId))
        .sort((a, b) => a.order_index - b.order_index);
      return NextResponse.json({ success: true, modules });
    }

    // Single module update
    const moduleId = typeof body.id === 'string' ? body.id.trim() : '';
    if (!moduleId) {
      return NextResponse.json({ success: false, error: 'Module ID is required.' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const updates: Record<string, any> = { updated_at: now };
    if (typeof body.title === 'string') updates.title = body.title.trim();
    if (typeof body.description === 'string') updates.description = body.description.trim();

    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      const { data: existing } = await supabase
        .from('course_modules')
        .select('course_id')
        .eq('id', moduleId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ success: false, error: 'Module not found.' }, { status: 404 });
      }
      if (!canManageModules(authUser.role, authUser, existing.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }

      const { data: updated, error } = await supabase
        .from('course_modules')
        .update(updates)
        .eq('id', moduleId)
        .select('*')
        .single();

      if (error || !updated) {
        return NextResponse.json(
          { success: false, error: error?.message || 'Failed to update module.' },
          { status: 500 }
        );
      }
      const mod = store.modules.find((m) => m.id === moduleId);
      if (mod) Object.assign(mod, updated);
      store.persist();
      return NextResponse.json({ success: true, module: updated });
    }

    const mod = store.modules.find((m) => m.id === moduleId);
    if (!mod) {
      return NextResponse.json({ success: false, error: 'Module not found.' }, { status: 404 });
    }
    if (!canManageModules(authUser.role, authUser, mod.course_id)) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
    Object.assign(mod, updates);
    store.persist();
    return NextResponse.json({ success: true, module: mod });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update module.' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const authUser = await getAuthenticatedUserFromRequest(request);
    if (!authUser) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (authUser.role !== 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Admin can permanently delete course modules.' },
        { status: 403 }
      );
    }

    const moduleId = request.nextUrl.searchParams.get('id') || '';
    if (!moduleId) {
      return NextResponse.json({ success: false, error: 'Module ID is required.' }, { status: 400 });
    }

    if (isLiveSupabaseEnabled()) {
      const supabase = createAdminClient();
      const { data: existing } = await supabase
        .from('course_modules')
        .select('course_id')
        .eq('id', moduleId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ success: false, error: 'Module not found.' }, { status: 404 });
      }
      if (!canManageModules(authUser.role, authUser, existing.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }

      const { error } = await supabase.from('course_modules').delete().eq('id', moduleId);
      if (error) {
        return NextResponse.json(
          { success: false, error: `Failed to delete module: ${error.message}` },
          { status: 500 }
        );
      }
    } else {
      const mod = store.modules.find((m) => m.id === moduleId);
      if (mod && !canManageModules(authUser.role, authUser, mod.course_id)) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
    }

    store.modules = store.modules.filter((m) => m.id !== moduleId);
    store.lessons = store.lessons.filter((l) => l.module_id !== moduleId);
    store.persist();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete module.' },
      { status: 500 }
    );
  }
}

