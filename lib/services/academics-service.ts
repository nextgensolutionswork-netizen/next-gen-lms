import { store } from './data-store';
import {
  Course,
  CourseModule,
  Lesson,
  LessonProgress,
  Batch,
  BatchTransferAudit,
  ClassSession,
  AttendanceRecord,
  Assignment,
  AssignmentSubmission,
  Quiz,
  QuizQuestion,
  QuizAttempt,
  Student,
} from '@/types';
import { recordAuditLog } from './audit-service';
import { createClient, isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { validateAssignmentDeadline, getInstituteTimezone } from '@/lib/utils/assignment-date';
import { emitSyncEvent } from './sync-events';
import { getCachedCourseRead, invalidateCourseReadCache } from './course-read-cache';

// --- Canonical Course UUID Mapping & Helper Functions ---
export const CANONICAL_COURSE_UUID_MAP: Record<string, string> = {
  // Legacy courses
  'crs-fico-01': 'c1000000-0000-0000-0000-000000000001',
  'c1000000-0000-0000-0000-000000000001': 'c1000000-0000-0000-0000-000000000001',
  'crs-mm-01': 'c1000000-0000-0000-0000-000000000002',
  'c1000000-0000-0000-0000-000000000002': 'c1000000-0000-0000-0000-000000000002',
  'crs-sd-01': 'c1000000-0000-0000-0000-000000000003',
  'c1000000-0000-0000-0000-000000000003': 'c1000000-0000-0000-0000-000000000003',
  'crs-abap-01': 'c1000000-0000-0000-0000-000000000004',
  'c1000000-0000-0000-0000-000000000004': 'c1000000-0000-0000-0000-000000000004',

  // Four Authoritative Configured Training Courses
  'c1000000-0000-4000-a000-000000000101': 'c1000000-0000-4000-a000-000000000101',
  'SAP FICO 101': 'c1000000-0000-4000-a000-000000000101',
  'c1000000-0000-4000-a000-000000000102': 'c1000000-0000-4000-a000-000000000102',
  'SAP FICO 102': 'c1000000-0000-4000-a000-000000000102',
  'c1000000-0000-4000-a000-000000000103': 'c1000000-0000-4000-a000-000000000103',
  'SAP MM 103': 'c1000000-0000-4000-a000-000000000103',
  'c1000000-0000-4000-a000-000000000104': 'c1000000-0000-4000-a000-000000000104',
  'SAP ABAP 104': 'c1000000-0000-4000-a000-000000000104',
};

export function resolveCanonicalCourseUuid(courseId: string | null | undefined): string | undefined {
  if (!courseId || typeof courseId !== 'string') return undefined;
  const trimmed = courseId.trim();
  if (CANONICAL_COURSE_UUID_MAP[trimmed]) {
    return CANONICAL_COURSE_UUID_MAP[trimmed];
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return trimmed;
  }
  const matching = store.courses.find(
    (c) =>
      c.id.toLowerCase() === trimmed.toLowerCase() ||
      c.course_code?.toLowerCase() === trimmed.toLowerCase()
  );
  if (matching && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(matching.id)) {
    return matching.id;
  }
  return undefined;
}

export function matchesCourseId(
  courseIdA: string | undefined | null,
  courseIdB: string | undefined | null
): boolean {
  if (!courseIdA || !courseIdB) return false;
  if (courseIdA === courseIdB) return true;
  const canonicalA = CANONICAL_COURSE_UUID_MAP[courseIdA] || resolveCanonicalCourseUuid(courseIdA) || courseIdA;
  const canonicalB = CANONICAL_COURSE_UUID_MAP[courseIdB] || resolveCanonicalCourseUuid(courseIdB) || courseIdB;
  return canonicalA === canonicalB;
}

// --- Courses, Modules & Lessons ---
export async function getCourses(): Promise<Course[]> {
  store.reconcileAuthoritativeCourses();

  // Browser context: fetch from authenticated server API route
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/academics/courses', { credentials: 'same-origin' });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.success && Array.isArray(json.courses)) {
          store.courses = json.courses;
          return json.courses;
        }
      }
    } catch {
      // Fallback to store
    }
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const supabase = createAdminClient();
      const { data, error } = await getCachedCourseRead('course-list:created-desc', () =>
        supabase.from('courses').select('*').order('created_at', { ascending: false })
      );

      if (error) {
        throw new Error(`Failed to load courses from Supabase: ${error.message}`);
      }

      if (data) {
        const remoteCourses = data as Course[];
        // Ensure all authoritative configured courses are present in the remote list
        for (const auth of (store.constructor as any).AUTHORITATIVE_TRAINING_COURSES || []) {
          const exists = remoteCourses.some(
            (c) =>
              c.course_code?.trim().toUpperCase() === auth.course_code.toUpperCase() ||
              c.id === auth.id
          );
          if (!exists) {
            remoteCourses.push(auth);
          }
        }
        store.courses = remoteCourses;
        return remoteCourses;
      }
    } catch (err: any) {
      console.error('Authoritative courses query failed:', err.message);
      throw new Error(`Authoritative course registry unavailable: ${err.message}`);
    }
  }
  return [...store.courses];
}

export async function getCourseById(id: string): Promise<Course | undefined> {
  store.reconcileAuthoritativeCourses();
  const canonicalId = resolveCanonicalCourseUuid(id) || id;

  // Browser context: fetch from authenticated server API route
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(`/api/academics/courses/${encodeURIComponent(canonicalId)}`, {
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.success && json.course) {
          return json.course as Course;
        }
      }
    } catch {
      // Fallback to store
    }
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const supabase = createAdminClient();
      const { data, error } = await getCachedCourseRead(`course-by-id:${canonicalId}`, () =>
        supabase.from('courses').select('*').eq('id', canonicalId).maybeSingle()
      );

      if (error) {
        throw new Error(`Database error fetching course "${id}": ${error.message}`);
      }
      if (data) return data as Course;
    } catch (err: any) {
      throw new Error(`Authoritative getCourseById failed: ${err.message}`);
    }
  }
  return store.courses.find((c) => c.id === id || matchesCourseId(c.id, id));
}

export async function createCourse(data: Omit<Course, 'id' | 'created_at' | 'updated_at'> & { id?: string }): Promise<Course> {
  if (!data.course_name?.trim()) throw new Error('Course name is required.');
  if (!data.course_code?.trim()) throw new Error('Course code is required.');

  // Browser context: delegate to authenticated Next.js API route with session cookies
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/academics/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      credentials: 'same-origin',
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success) {
      throw new Error(result?.error || `Failed to persist course to database (HTTP ${res.status}).`);
    }
    const createdCourse = result.course as Course;
    const existingIdx = store.courses.findIndex((c) => c.id === createdCourse.id);
    if (existingIdx >= 0) {
      store.courses[existingIdx] = createdCourse;
    } else {
      store.courses.unshift(createdCourse);
    }
    store.persist();
    invalidateCourseReadCache();
    return createdCourse;
  }

  // Server context (Node.js / Route Handler / Vitest)
  const codeNorm = data.course_code.trim().toLowerCase();
  const nameNorm = data.course_name.trim().toLowerCase();

  // Deduplication check: prevent creating duplicate courses
  const existing = store.courses.find(
    (c) => c.course_code.trim().toLowerCase() === codeNorm || c.course_name.trim().toLowerCase() === nameNorm
  );
  if (existing) {
    if (data.id && existing.id === data.id) {
      return existing;
    }
    throw new Error(`A course with code "${data.course_code}" or name "${data.course_name}" already exists.`);
  }

  // Generate valid RFC 4122 v4 UUID (reuse valid UUID if supplied)
  const courseId = data.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)
    ? data.id
    : globalThis.crypto.randomUUID();
  const now = new Date().toISOString();

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const supabase = createAdminClient();

      // Check whether a record with this course_code already exists before attempting insert (Requirement 6)
      const { data: existingDbCourse, error: checkError } = await supabase
        .from('courses')
        .select('*')
        .eq('course_code', data.course_code.trim())
        .maybeSingle();

      if (!checkError && existingDbCourse) {
        // If an earlier attempt already created the record with this ID, recover gracefully without duplicate insert
        if (existingDbCourse.id === courseId) {
          const recoveredCourse: Course = {
            ...existingDbCourse,
            modules_count: 0,
            lessons_count: 0,
          };
          if (!store.courses.some((c) => c.id === recoveredCourse.id)) {
            store.courses.unshift(recoveredCourse);
            store.persist();
          }
          return recoveredCourse;
        }
        throw new Error(`A course with code "${data.course_code}" already exists in the database.`);
      }

      // Verify that the insert payload contains exactly one course object (Requirement 4)
      const insertPayload = {
        id: courseId,
        course_name: data.course_name.trim(),
        course_code: data.course_code.trim(),
        description: data.description || '',
        duration_weeks: data.duration_weeks || 10,
        category: data.category || 'SAP Functional',
        trainer_id: data.trainer_id || null,
        thumbnail_url: data.thumbnail_url || null,
        syllabus_url: data.syllabus_url || null,
        price: data.price ?? 0,
        status: data.status || 'Published',
        created_at: now,
        updated_at: now,
      };

      const { data: inserted, error } = await supabase
        .from('courses')
        .insert(insertPayload)
        .select('*')
        .single();

      if (error) {
        throw new Error(`Failed to persist course to database: ${error.message}`);
      }
      if (!inserted) {
        throw new Error('Database failed to return created course record.');
      }
      invalidateCourseReadCache();
    } catch (err: any) {
      throw new Error(`Course creation aborted due to database persistence failure: ${err.message}`);
    }
  }

  const newCourse: Course = {
    ...data,
    id: courseId,
    course_name: data.course_name.trim(),
    course_code: data.course_code.trim(),
    price: data.price ?? 0,
    status: data.status || 'Published',
    modules_count: 0,
    lessons_count: 0,
    created_at: now,
    updated_at: now,
  };

  store.courses.unshift(newCourse);
  store.persist();
  invalidateCourseReadCache();

  return newCourse;
}

export async function updateCourse(
  courseId: string,
  data: Partial<Omit<Course, 'id' | 'created_at'>>
): Promise<Course> {
  const course = store.courses.find((c) => c.id === courseId || matchesCourseId(c.id, courseId));
  if (!course) throw new Error(`Course not found: ${courseId}`);

  // Resolve unique canonical course ID (Requirement 5)
  const canonicalId = resolveCanonicalCourseUuid(course.id) || course.id;

  // Browser context: delegate to authenticated Next.js API route
  if (typeof window !== 'undefined') {
    const res = await fetch(`/api/academics/courses/${encodeURIComponent(canonicalId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      credentials: 'same-origin',
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success) {
      throw new Error(result?.error || `Failed to update course in database (HTTP ${res.status}).`);
    }
    const updated = result.course as Course;
    Object.assign(course, updated);
    store.persist();
    invalidateCourseReadCache();
    return course;
  }

  // Server context
  // Validation: if course_name or course_code is updated, check duplicates
  if (data.course_code && data.course_code.trim().toLowerCase() !== course.course_code.trim().toLowerCase()) {
    const codeNorm = data.course_code.trim().toLowerCase();
    const existing = store.courses.find((c) => c.id !== course.id && c.course_code.trim().toLowerCase() === codeNorm);
    if (existing) {
      throw new Error(`A course with code "${data.course_code}" already exists.`);
    }
  }
  if (data.course_name && data.course_name.trim().toLowerCase() !== course.course_name.trim().toLowerCase()) {
    const nameNorm = data.course_name.trim().toLowerCase();
    const existing = store.courses.find((c) => c.id !== course.id && c.course_name.trim().toLowerCase() === nameNorm);
    if (existing) {
      throw new Error(`A course with name "${data.course_name}" already exists.`);
    }
  }

  const updatedPayload = {
    ...data,
    course_name: data.course_name !== undefined ? data.course_name.trim() : course.course_name,
    course_code: data.course_code !== undefined ? data.course_code.trim() : course.course_code,
    updated_at: new Date().toISOString(),
  };

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const supabase = createAdminClient();
      const { data: updatedRecord, error } = await supabase
        .from('courses')
        .update({
          course_name: updatedPayload.course_name,
          course_code: updatedPayload.course_code,
          description: updatedPayload.description ?? course.description,
          duration_weeks: updatedPayload.duration_weeks ?? course.duration_weeks,
          category: updatedPayload.category ?? course.category,
          trainer_id: updatedPayload.trainer_id ?? course.trainer_id,
          thumbnail_url: updatedPayload.thumbnail_url ?? course.thumbnail_url,
          syllabus_url: updatedPayload.syllabus_url ?? course.syllabus_url,
          price: updatedPayload.price ?? course.price,
          status: updatedPayload.status ?? course.status,
          updated_at: updatedPayload.updated_at,
        })
        .eq('id', canonicalId)
        .select('*')
        .single();

      if (error) {
        throw new Error(`Failed to update course in database: ${error.message}`);
      }
      if (!updatedRecord) {
        throw new Error('Database failed to return updated course record.');
      }
      invalidateCourseReadCache();
    } catch (err: any) {
      throw new Error(`Course update aborted due to database failure: ${err.message}`);
    }
  }

  Object.assign(course, updatedPayload);
  store.persist();
  invalidateCourseReadCache();

  return course;
}

export async function deleteCourse(courseId: string): Promise<boolean> {
  const index = store.courses.findIndex((c) => c.id === courseId || matchesCourseId(c.id, courseId));
  if (index === -1) return false;

  const targetCourse = store.courses[index];
  const canonicalId = resolveCanonicalCourseUuid(targetCourse.id) || targetCourse.id;

  // Browser context: delegate to authenticated Next.js API route
  if (typeof window !== 'undefined') {
    const res = await fetch(`/api/academics/courses/${encodeURIComponent(canonicalId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result?.success) {
      throw new Error(result?.error || `Failed to delete course from database (HTTP ${res.status}).`);
    }
    store.courses.splice(index, 1);
    store.modules = store.modules.filter((m) => !matchesCourseId(m.course_id, targetCourse.id));
    store.lessons = store.lessons.filter((l) => !matchesCourseId(l.course_id, targetCourse.id));
    store.persist();
    invalidateCourseReadCache();
    return true;
  }

  // Preserve production data and existing course relationships (Requirement 8):
  // Do not delete historical courses with student, admission, batch, or financial references
  const hasAdmissions = (store.admissions || []).some((a) => matchesCourseId(a.course_id, targetCourse.id));
  const hasStudents = (store.students || []).some((s) => matchesCourseId(s.course_id, targetCourse.id));
  const hasBatches = (store.batches || []).some((b) => matchesCourseId(b.course_id, targetCourse.id));
  const hasFeeAccounts = (store.feeAccounts || []).some((f) => matchesCourseId(f.course_id, targetCourse.id));

  if (hasAdmissions || hasStudents || hasBatches || hasFeeAccounts) {
    throw new Error(
      `Cannot delete course "${targetCourse.course_name}" because it has active student, admission, batch, or financial references. Please archive the course instead to preserve data integrity.`
    );
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const { createAdminClient } = await import('@/lib/supabase/admin');
      const supabase = createAdminClient();
      const { error } = await supabase.from('courses').delete().eq('id', targetCourse.id);
      if (error) {
        throw new Error(`Failed to delete course from database: ${error.message}`);
      }
      invalidateCourseReadCache();
    } catch (err: any) {
      throw new Error(`Course deletion aborted due to database failure: ${err.message}`);
    }
  }

  store.courses.splice(index, 1);
  store.modules = store.modules.filter((m) => !matchesCourseId(m.course_id, targetCourse.id));
  store.lessons = store.lessons.filter((l) => !matchesCourseId(l.course_id, targetCourse.id));
  store.persist();
  invalidateCourseReadCache();

  return true;
}

export async function getModulesForCourse(courseId: string): Promise<CourseModule[]> {
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(
        `/api/academics/modules?course_id=${encodeURIComponent(courseId)}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.success && Array.isArray(json.modules)) {
          store.modules = [
            ...store.modules.filter((m) => !matchesCourseId(m.course_id, courseId)),
            ...json.modules,
          ];
          return json.modules;
        }
      }
    } catch {
      // Fall back to store
    }
  }

  return store.modules
    .filter((m) => matchesCourseId(m.course_id, courseId))
    .sort((a, b) => a.order_index - b.order_index);
}

export async function createModule(courseId: string, title: string, description?: string): Promise<CourseModule> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/academics/modules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ course_id: courseId, title, description }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.module) {
      throw new Error(json?.error || `Failed to create module (HTTP ${res.status}).`);
    }
    const saved = json.module as CourseModule;
    store.modules = [...store.modules.filter((m) => m.id !== saved.id), saved];
    const course = store.courses.find((c) => matchesCourseId(c.id, courseId));
    if (course) {
      course.modules_count = (course.modules_count || 0) + 1;
    }
    store.persist();
    return saved;
  }

  const existing = store.modules.filter((m) => m.course_id === courseId);
  const newModule: CourseModule = {
    id: `mod-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    course_id: courseId,
    title,
    description,
    order_index: existing.length + 1,
    lessons_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.modules.push(newModule);

  const course = store.courses.find((c) => c.id === courseId);
  if (course) {
    course.modules_count = (course.modules_count || 0) + 1;
  }
  return newModule;
}

export async function updateModule(
  moduleId: string,
  data: { title?: string; description?: string }
): Promise<CourseModule> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/academics/modules', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ id: moduleId, ...data }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.module) {
      throw new Error(json?.error || `Failed to update module (HTTP ${res.status}).`);
    }
    const updated = json.module as CourseModule;
    store.modules = store.modules.map((m) => (m.id === moduleId ? updated : m));
    store.persist();
    return updated;
  }

  const mod = store.modules.find((m) => m.id === moduleId);
  if (!mod) throw new Error(`Module not found: ${moduleId}`);

  if (data.title !== undefined) mod.title = data.title;
  if (data.description !== undefined) mod.description = data.description;
  mod.updated_at = new Date().toISOString();
  store.persist();
  return mod;
}

export async function deleteModule(moduleId: string): Promise<boolean> {
  if (typeof window !== 'undefined') {
    const res = await fetch(`/api/academics/modules?id=${encodeURIComponent(moduleId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `Failed to delete module (HTTP ${res.status}).`);
    }
  }

  const index = store.modules.findIndex((m) => m.id === moduleId);
  if (index === -1) return false;

  const mod = store.modules[index];
  store.modules.splice(index, 1);
  const deletedLessonsCount = store.lessons.filter((l) => l.module_id === moduleId).length;
  store.lessons = store.lessons.filter((l) => l.module_id !== moduleId);

  const course = store.courses.find((c) => c.id === mod.course_id);
  if (course) {
    course.modules_count = Math.max(0, (course.modules_count || 1) - 1);
    course.lessons_count = Math.max(0, (course.lessons_count || deletedLessonsCount) - deletedLessonsCount);
  }
  store.persist();
  return true;
}

export async function reorderModules(courseId: string, moduleIds: string[]): Promise<CourseModule[]> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/academics/modules', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ course_id: courseId, module_ids: moduleIds }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `Failed to reorder modules (HTTP ${res.status}).`);
    }
  }

  moduleIds.forEach((id, index) => {
    const mod = store.modules.find((m) => m.id === id && m.course_id === courseId);
    if (mod) {
      mod.order_index = index + 1;
      mod.updated_at = new Date().toISOString();
    }
  });
  store.persist();
  return store.modules.filter((m) => m.course_id === courseId).sort((a, b) => a.order_index - b.order_index);
}

export async function getLessonsForModule(moduleId: string): Promise<Lesson[]> {
  return store.lessons
    .filter((l) => l.module_id === moduleId)
    .sort((a, b) => a.order_index - b.order_index);
}

export async function createLesson(data: Omit<Lesson, 'id' | 'created_at' | 'updated_at'>): Promise<Lesson> {
  const newLesson: Lesson = {
    ...data,
    id: `les-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  store.lessons.push(newLesson);

  const mod = store.modules.find((m) => m.id === data.module_id);
  if (mod) mod.lessons_count = (mod.lessons_count || 0) + 1;

  const course = store.courses.find((c) => c.id === data.course_id);
  if (course) course.lessons_count = (course.lessons_count || 0) + 1;

  return newLesson;
}

export async function updateLesson(
  lessonId: string,
  data: Partial<Omit<Lesson, 'id' | 'created_at'>>
): Promise<Lesson> {
  const les = store.lessons.find((l) => l.id === lessonId);
  if (!les) throw new Error(`Lesson not found: ${lessonId}`);

  Object.assign(les, data, { updated_at: new Date().toISOString() });
  store.persist();
  return les;
}

export async function deleteLesson(lessonId: string): Promise<boolean> {
  const index = store.lessons.findIndex((l) => l.id === lessonId);
  if (index === -1) return false;

  const les = store.lessons[index];
  store.lessons.splice(index, 1);

  const mod = store.modules.find((m) => m.id === les.module_id);
  if (mod) mod.lessons_count = Math.max(0, (mod.lessons_count || 1) - 1);

  const course = store.courses.find((c) => c.id === les.course_id);
  if (course) course.lessons_count = Math.max(0, (course.lessons_count || 1) - 1);

  store.persist();
  return true;
}

export async function reorderLessons(moduleId: string, lessonIds: string[]): Promise<Lesson[]> {
  lessonIds.forEach((id, index) => {
    const lesson = store.lessons.find((l) => l.id === id && l.module_id === moduleId);
    if (lesson) {
      lesson.order_index = index + 1;
      lesson.updated_at = new Date().toISOString();
    }
  });
  store.persist();
  return store.lessons.filter((l) => l.module_id === moduleId).sort((a, b) => a.order_index - b.order_index);
}

// --- Video LMS Progress Tracking ---
export async function getStudentCourseProgress(studentId: string, courseId: string) {
  const publishedLessons = store.lessons.filter(
    (l) => l.course_id === courseId && l.is_published
  );
  if (publishedLessons.length === 0) return { overallProgress: 0, completedLessons: 0, totalLessons: 0 };

  const progressRecords = store.lessonProgress.filter(
    (p) => p.student_id === studentId && p.course_id === courseId
  );

  const completedCount = progressRecords.filter((p) => p.is_completed).length;
  const overallPercentage = Math.round((completedCount / publishedLessons.length) * 100);

  // Update in student profile as well
  const student = store.students.find((s) => s.id === studentId);
  if (student && student.course_id === courseId) {
    student.course_progress = overallPercentage;
  }

  return {
    overallProgress: overallPercentage,
    completedLessons: completedCount,
    totalLessons: publishedLessons.length,
    records: progressRecords,
  };
}

export async function updateVideoProgress(
  studentId: string,
  lessonId: string,
  courseId: string,
  lastWatchedSeconds: number,
  videoTotalSeconds: number
): Promise<LessonProgress> {
  let record = store.lessonProgress.find(
    (p) => p.student_id === studentId && p.lesson_id === lessonId
  );

  const completed_percentage = Math.min(100, Math.round((lastWatchedSeconds / (videoTotalSeconds || 1)) * 100));
  const is_completed = completed_percentage >= 90;

  if (record) {
    record.last_watched_seconds = lastWatchedSeconds;
    record.video_total_seconds = videoTotalSeconds;
    record.completed_percentage = completed_percentage;
    if (is_completed && !record.is_completed) {
      record.is_completed = true;
      record.completion_date = new Date().toISOString();
    }
    record.updated_at = new Date().toISOString();
  } else {
    record = {
      id: `lp-${Date.now()}`,
      student_id: studentId,
      course_id: courseId,
      lesson_id: lessonId,
      last_watched_seconds: lastWatchedSeconds,
      video_total_seconds: videoTotalSeconds,
      completed_percentage,
      is_completed,
      completion_date: is_completed ? new Date().toISOString() : undefined,
      updated_at: new Date().toISOString(),
    };
    store.lessonProgress.push(record);
  }

  // Recalculate overall course progress
  await getStudentCourseProgress(studentId, courseId);

  return record;
}

// --- Batches & Student Transfer ---

const EXCLUDED_BATCH_STATUSES = new Set(['cancelled', 'dropped', 'inactive', 'suspended', 'completed']);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(val: string | null | undefined): boolean {
  if (!val || typeof val !== 'string') return false;
  return UUID_REGEX.test(val.trim());
}

export const CANONICAL_BATCH_UUID_MAP: Record<string, string> = {
  // FICO Cohort
  'b1000000-0000-0000-0000-000000000001': 'b1000000-0000-0000-0000-000000000001',
  'batch-fico-01': 'b1000000-0000-0000-0000-000000000001',
  'bch-fico-01': 'b1000000-0000-0000-0000-000000000001',
  'btc-fico-01': 'b1000000-0000-0000-0000-000000000001',
  'B-2026-FICO-01': 'b1000000-0000-0000-0000-000000000001',
  'b-2026-fico-01': 'b1000000-0000-0000-0000-000000000001',
  'B-FICO-2601': 'b1000000-0000-0000-0000-000000000001',
  'b-fico-2601': 'b1000000-0000-0000-0000-000000000001',

  // MM Cohort
  'b1000000-0000-0000-0000-000000000002': 'b1000000-0000-0000-0000-000000000002',
  'batch-mm-01': 'b1000000-0000-0000-0000-000000000002',
  'bch-mm-01': 'b1000000-0000-0000-0000-000000000002',
  'btc-mm-01': 'b1000000-0000-0000-0000-000000000002',
  'B-2026-MM-01': 'b1000000-0000-0000-0000-000000000002',
  'b-2026-mm-01': 'b1000000-0000-0000-0000-000000000002',
  'B-MM-2601': 'b1000000-0000-0000-0000-000000000002',
  'b-mm-2601': 'b1000000-0000-0000-0000-000000000002',
};

export function resolveCanonicalBatchUuid(batchId: string | null | undefined): string | undefined {
  if (!batchId || typeof batchId !== 'string') return undefined;
  const trimmed = batchId.trim();
  if (CANONICAL_BATCH_UUID_MAP[trimmed]) {
    return CANONICAL_BATCH_UUID_MAP[trimmed];
  }
  if (isUuid(trimmed)) {
    return trimmed;
  }
  const matching = store.batches.find(
    (b) =>
      b.id.toLowerCase() === trimmed.toLowerCase() ||
      b.batch_code?.toLowerCase() === trimmed.toLowerCase()
  );
  if (matching && isUuid(matching.id)) {
    return matching.id;
  }
  return undefined;
}

export const BATCH_ID_ALIASES: Record<string, string[]> = {
  'batch-fico-01': ['b1000000-0000-0000-0000-000000000001', 'B-2026-FICO-01', 'B-FICO-2601', 'bch-fico-01', 'btc-fico-01'],
  'b1000000-0000-0000-0000-000000000001': ['batch-fico-01', 'B-2026-FICO-01', 'B-FICO-2601', 'bch-fico-01', 'btc-fico-01'],
  'B-2026-FICO-01': ['b1000000-0000-0000-0000-000000000001', 'batch-fico-01', 'B-FICO-2601'],
  'B-FICO-2601': ['b1000000-0000-0000-0000-000000000001', 'batch-fico-01', 'B-2026-FICO-01'],

  'batch-mm-01': ['b1000000-0000-0000-0000-000000000002', 'B-2026-MM-01', 'B-MM-2601', 'bch-mm-01', 'btc-mm-01'],
  'b1000000-0000-0000-0000-000000000002': ['batch-mm-01', 'B-2026-MM-01', 'B-MM-2601', 'bch-mm-01', 'btc-mm-01'],
  'B-2026-MM-01': ['b1000000-0000-0000-0000-000000000002', 'batch-mm-01', 'B-MM-2601'],
  'B-MM-2601': ['b1000000-0000-0000-0000-000000000002', 'batch-mm-01', 'B-2026-MM-01'],
};

export const CANONICAL_TRAINER_MAP: Record<string, string> = {
  'usr-trainer-fico': '55555555-5555-5555-5555-555555555551',
  '55555555-5555-5555-5555-555555555551': '55555555-5555-5555-5555-555555555551',
  'usr-trainer-mm': '55555555-5555-5555-5555-555555555552',
  '55555555-5555-5555-5555-555555555552': '55555555-5555-5555-5555-555555555552',
};

export function matchesTrainerId(
  trainerA: string | undefined | null,
  trainerB: string | undefined | null
): boolean {
  if (!trainerA || !trainerB) return false;
  if (trainerA === trainerB) return true;
  const canonicalA = CANONICAL_TRAINER_MAP[trainerA] || trainerA;
  const canonicalB = CANONICAL_TRAINER_MAP[trainerB] || trainerB;
  return canonicalA === canonicalB;
}

export function matchesBatchId(studentBatchId: string | undefined, targetBatchId: string): boolean {
  if (!studentBatchId || !targetBatchId) return false;
  if (studentBatchId === targetBatchId) return true;

  const canonicalStudent = resolveCanonicalBatchUuid(studentBatchId);
  const canonicalTarget = resolveCanonicalBatchUuid(targetBatchId);
  if (canonicalStudent && canonicalTarget && canonicalStudent === canonicalTarget) {
    return true;
  }

  const aliases = BATCH_ID_ALIASES[targetBatchId];
  if (aliases && aliases.includes(studentBatchId)) return true;
  const reverseAliases = BATCH_ID_ALIASES[studentBatchId];
  if (reverseAliases && reverseAliases.includes(targetBatchId)) return true;

  return false;
}

/**
 * Filters and returns the authoritative active, qualifying students enrolled in a batch
 * from any student collection (remote or local).
 *
 * Rules:
 * 1. Filter students strictly matching batchId (including canonical alias linkage).
 * 2. Exclude cancelled, dropped, inactive, suspended, and completed students.
 * 3. Exclude students whose linked admission is cancelled.
 * 4. Deduplicate multiple records sharing canonical student identifiers (id, student_unique_id, admission_id, student_code).
 *    Do NOT merge distinct students solely because they share an email (e.g. corporate sponsors, family/sibling enrollments).
 * 5. Preserve legitimate enrollments in other batches/courses.
 */
export function filterActiveEnrolledStudents(
  candidates: Student[],
  batchId: string,
  admissionsList?: { id: string; status?: string }[]
): Student[] {
  if (!batchId || !candidates || candidates.length === 0) return [];

  const rawStudents = candidates.filter((s) => matchesBatchId(s.batch_id, batchId));
  const seen = new Set<string>();
  const activeStudents: Student[] = [];
  const admissions = admissionsList || store.admissions;

  for (const s of rawStudents) {
    const status = (s.status || 'Active').trim().toLowerCase();
    if (EXCLUDED_BATCH_STATUSES.has(status)) {
      continue;
    }

    if (s.admission_id && admissions) {
      const linkedAdmission = admissions.find((a) => a.id === s.admission_id);
      if (linkedAdmission && linkedAdmission.status?.trim().toLowerCase() === 'cancelled') {
        continue;
      }
    }

    const primaryId = s.id || s.student_unique_id || s.student_code;
    const admissionId = s.admission_id;
    const admissionNumber = s.admission_number;

    if (primaryId && seen.has(primaryId)) continue;
    if (admissionId && seen.has(`adm:${admissionId}`)) continue;
    if (admissionNumber && seen.has(`admnum:${admissionNumber}`)) continue;

    if (primaryId) seen.add(primaryId);
    if (admissionId) seen.add(`adm:${admissionId}`);
    if (admissionNumber) seen.add(`admnum:${admissionNumber}`);

    activeStudents.push(s);
  }

  return activeStudents;
}

export function getBatchActiveEnrolledStudents(batchId: string): Student[] {
  if (!batchId || !store.students) return [];
  return filterActiveEnrolledStudents(store.students, batchId, store.admissions);
}

export function getBatchActiveEnrolledCount(batchId: string): number {
  return getBatchActiveEnrolledStudents(batchId).length;
}

/**
 * Reconciles batch current_enrolled counts in store.batches with authoritative active students.
 */
export function reconcileBatchCounts(): void {
  if (!store.batches) return;
  for (const b of store.batches) {
    b.current_enrolled = getBatchActiveEnrolledCount(b.id);
  }
}

/**
 * Paginated fetch helper for remote students from Supabase PostgREST.
 * Handles large cohort sizes (> 1000 items) and strict batch ID / alias filtering.
 */
async function fetchAllRemoteStudents(
  supabase: any,
  batchId?: string,
  batchAliases?: string[]
): Promise<Student[]> {
  const pageSize = 1000;
  let allRows: Student[] = [];
  let from = 0;
  let hasMore = true;

  // Resolve ONLY valid UUIDs to filter on remote Supabase PostgreSQL
  let validUuids: string[] = [];
  if (batchId) {
    const candidates = [batchId, ...(batchAliases || [])];
    const resolvedSet = new Set<string>();
    for (const c of candidates) {
      if (isUuid(c)) {
        resolvedSet.add(c.toLowerCase());
      } else {
        const canonical = resolveCanonicalBatchUuid(c);
        if (canonical && isUuid(canonical)) {
          resolvedSet.add(canonical.toLowerCase());
        }
      }
    }
    validUuids = Array.from(resolvedSet);

    // If batchId was provided but cannot resolve to any valid UUID in the remote database,
    // do NOT query Postgres with an invalid string syntax. Return empty list safely.
    if (validUuids.length === 0) {
      return [];
    }
  }

  while (hasMore) {
    let query = supabase
      .from('students')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (validUuids.length === 1) {
      query = query.eq('batch_id', validUuids[0]);
    } else if (validUuids.length > 1) {
      query = query.in('batch_id', validUuids);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }

    if (!data || data.length === 0) {
      hasMore = false;
    } else {
      allRows.push(...(data as Student[]));
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        from += pageSize;
      }
    }
  }

  return allRows;
}

/**
 * Paginated fetch helper for remote batches from Supabase PostgREST.
 */
async function fetchAllRemoteBatches(supabase: any): Promise<Batch[]> {
  const pageSize = 1000;
  let allRows: Batch[] = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const { data, error } = await supabase
      .from('batches')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) {
      throw error;
    }

    if (!data || data.length === 0) {
      hasMore = false;
    } else {
      allRows.push(...(data as Batch[]));
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        from += pageSize;
      }
    }
  }

  return allRows;
}

export async function getBatches(): Promise<Batch[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const [remoteBatches, remoteStudents] = await Promise.all([
        fetchAllRemoteBatches(supabase),
        fetchAllRemoteStudents(supabase),
      ]);

      if (Array.isArray(remoteBatches)) {
        // Reconcile counts for remote batches directly from the authoritative remote students dataset
        for (const b of remoteBatches) {
          const activeMembers = filterActiveEnrolledStudents(remoteStudents, b.id, store.admissions);
          b.current_enrolled = activeMembers.length;
        }
        store.batches = remoteBatches;
        return store.batches;
      }
    } catch (err: any) {
      console.error('Supabase batches query error:', err);
      // Re-throw so caller/UI detects query failure rather than silently masking with local demo data
      throw new Error(`Failed to retrieve authoritative remote batches: ${err?.message || err}`);
    }
  }

  if (isProductionEnvironment()) {
    return [];
  }

  reconcileBatchCounts();
  return [...store.batches];
}

export async function createBatch(data: Omit<Batch, 'id' | 'current_enrolled' | 'created_at' | 'updated_at'>): Promise<Batch> {
  if (!data.batch_code?.trim()) {
    throw new Error('Batch code is required.');
  }
  if (!data.batch_name?.trim()) {
    throw new Error('Batch name is required.');
  }
  if (!data.course_id) {
    throw new Error('Course is required to create a batch.');
  }
  const course = store.courses.find((c) => c.id === data.course_id);
  if (!course) {
    throw new Error(`Course not found: ${data.course_id}`);
  }
  if (store.batches.some((b) => b.batch_code.trim().toLowerCase() === data.batch_code.trim().toLowerCase())) {
    throw new Error(`Batch code "${data.batch_code.trim()}" already exists.`);
  }
  if (
    store.batches.some(
      (b) =>
        b.course_id === data.course_id &&
        b.batch_name.trim().toLowerCase() === data.batch_name.trim().toLowerCase()
    )
  ) {
    throw new Error(`Batch "${data.batch_name.trim()}" already exists for this course.`);
  }
  const trainer = store.users.find((u) => u.id === data.trainer_id);

  const newBatch: Batch = {
    ...data,
    batch_code: data.batch_code.trim(),
    batch_name: data.batch_name.trim(),
    id: `batch-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    course_name: course.course_name,
    trainer_name: trainer?.full_name,
    current_enrolled: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  store.batches.unshift(newBatch);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('batches').insert({
        id: newBatch.id,
        batch_code: newBatch.batch_code,
        batch_name: newBatch.batch_name,
        course_id: newBatch.course_id,
        trainer_id: newBatch.trainer_id,
        training_mode: newBatch.training_mode,
        start_date: newBatch.start_date,
        end_date: newBatch.end_date,
        start_time: newBatch.start_time,
        end_time: newBatch.end_time,
        days: newBatch.days,
        maximum_capacity: newBatch.maximum_capacity,
        status: newBatch.status,
        created_at: newBatch.created_at,
        updated_at: newBatch.updated_at,
      });
    } catch (err) {
      console.warn('Supabase createBatch direct query warning, preserved locally:', err);
    }
  }

  void recordAuditLog({
    user_id: data.trainer_id || 'system',
    user_name: trainer?.full_name || 'Authorized Administrator',
    user_role: 'admin',
    action: 'BATCH_CREATED',
    module: 'ACADEMICS',
    record_id: newBatch.id,
    tenant_id: (newBatch as any).tenant_id || 'default',
    new_value: {
      batch_code: newBatch.batch_code,
      batch_name: newBatch.batch_name,
      course_id: newBatch.course_id,
      start_time: newBatch.start_time,
      end_time: newBatch.end_time,
    },
  });

  emitSyncEvent('batches', 'created', {
    entity_id: newBatch.id,
  });

  return newBatch;
}

export async function updateBatch(
  batchId: string,
  data: Partial<Omit<Batch, 'id' | 'created_at'>>
): Promise<Batch> {
  const batch = store.batches.find((b) => b.id === batchId);
  if (!batch) throw new Error(`Batch not found: ${batchId}`);

  if (data.course_id && data.course_id !== batch.course_id) {
    const course = store.courses.find((c) => c.id === data.course_id);
    if (course) batch.course_name = course.course_name;
  }
  if (data.trainer_id && data.trainer_id !== batch.trainer_id && !data.trainer_name) {
    const trainer = store.users.find((u) => u.id === data.trainer_id);
    if (trainer) batch.trainer_name = trainer.full_name;
  }

  const prevBatchSnapshot = {
    batch_name: batch.batch_name,
    start_time: batch.start_time,
    end_time: batch.end_time,
    trainer_id: batch.trainer_id,
    status: batch.status,
    maximum_capacity: batch.maximum_capacity,
  };
  Object.assign(batch, data, { updated_at: new Date().toISOString() });
  store.persist();

  void recordAuditLog({
    user_id: batch.trainer_id || 'system',
    user_name: batch.trainer_name || 'Authorized Administrator',
    user_role: 'admin',
    action: 'BATCH_UPDATED',
    module: 'ACADEMICS',
    record_id: batchId,
    tenant_id: (batch as any).tenant_id || 'default',
    old_value: prevBatchSnapshot,
    new_value: {
      batch_name: batch.batch_name,
      start_time: batch.start_time,
      end_time: batch.end_time,
      trainer_id: batch.trainer_id,
      status: batch.status,
      maximum_capacity: batch.maximum_capacity,
    },
  });

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase
        .from('batches')
        .update({
          batch_name: batch.batch_name,
          training_mode: batch.training_mode,
          trainer_id: batch.trainer_id,
          start_date: batch.start_date,
          end_date: batch.end_date,
          start_time: batch.start_time,
          end_time: batch.end_time,
          days: batch.days,
          maximum_capacity: batch.maximum_capacity,
          status: batch.status,
          updated_at: batch.updated_at,
        })
        .eq('id', batchId);
    } catch (err) {
      console.warn('Supabase updateBatch direct query warning, preserved locally:', err);
    }
  }

  emitSyncEvent('batches', 'updated', {
    entity_id: batchId,
  });

  return batch;
}

export async function deleteBatch(batchId: string): Promise<boolean> {
  const index = store.batches.findIndex((b) => b.id === batchId);
  if (index === -1) return false;

  const enrolledCount = Math.max(
    store.students.filter((s) => s.batch_id === batchId).length,
    getBatchActiveEnrolledCount(batchId),
    store.batches[index].current_enrolled || 0
  );
  if (enrolledCount > 0) {
    throw new Error(`Cannot delete batch: ${enrolledCount} student(s) currently enrolled. Transfer students first.`);
  }

  store.batches.splice(index, 1);
  reconcileBatchCounts();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('batches').delete().eq('id', batchId);
    } catch (err) {
      console.warn('Supabase deleteBatch direct query warning, preserved locally:', err);
    }
  }
  return true;
}

export async function getStudentsForBatch(batchId: string): Promise<Student[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const canonicalUuid = resolveCanonicalBatchUuid(batchId);
      const alias = BATCH_ID_ALIASES[batchId]?.[0];
      const aliases = [
        ...(alias ? [alias] : []),
        ...(canonicalUuid ? [canonicalUuid] : []),
      ];
      const remoteStudents = await fetchAllRemoteStudents(supabase, batchId, aliases);
      // Authoritative remote dataset: filter qualifying active trainees directly from remote records
      return filterActiveEnrolledStudents(remoteStudents, batchId, store.admissions);
    } catch (err: any) {
      console.error('Supabase getStudentsForBatch query error:', err);
      // Re-throw so caller/UI detects query failure rather than masking with local demo data
      throw new Error(`Failed to retrieve authoritative remote roster: ${err?.message || err}`);
    }
  }
  return getBatchActiveEnrolledStudents(batchId);
}

export async function transferStudentBatch(
  studentId: string,
  toBatchId: string,
  reason: string,
  transferredByUserId: string
): Promise<BatchTransferAudit> {
  const student = store.students.find((s) => s.id === studentId);
  if (!student) throw new Error('Student not found');

  const fromBatch = store.batches.find((b) => b.id === student.batch_id);
  const toBatch = store.batches.find((b) => b.id === toBatchId);
  if (!toBatch) throw new Error('Target batch not found');

  if (student.batch_id === toBatchId) {
    throw new Error('Student is already enrolled in this batch.');
  }

  // Capacity Validation: Prevent batch over-subscription
  const maxCapacity =
    typeof toBatch.maximum_capacity === 'number' && toBatch.maximum_capacity > 0
      ? toBatch.maximum_capacity
      : 30;
  const targetCurrentEnrolled = Math.max(
    toBatch.current_enrolled || 0,
    getBatchActiveEnrolledCount(toBatch.id)
  );
  if (targetCurrentEnrolled >= maxCapacity) {
    throw new Error(
      `Target batch "${toBatch.batch_name}" is at maximum capacity (${targetCurrentEnrolled}/${maxCapacity} students). Cannot transfer student.`
    );
  }

  if (toBatch.status === 'Completed' || toBatch.status === 'Cancelled') {
    throw new Error(`Cannot transfer student to a ${toBatch.status.toLowerCase()} batch.`);
  }

  if (!reason || !reason.trim()) {
    throw new Error('Transfer reason is mandatory for audit trail compliance.');
  }

  if (!transferredByUserId) {
    throw new Error('Transferred by user ID is required.');
  }

  const actor = store.users.find((u) => u.id === transferredByUserId);
  if (!actor) {
    throw new Error('Transferring user profile not found.');
  }

  // RBAC Enforcement: Students cannot initiate transfers
  if (actor.role === 'student') {
    throw new Error('Unauthorized: Students cannot initiate batch transfers.');
  }

  // Trainers can only transfer students between batches assigned to their own profile.
  // Cross-trainer transfers require administrator authorization.
  if (actor.role === 'trainer') {
    const isTrainerSource = fromBatch ? matchesTrainerId(fromBatch.trainer_id, actor.id) : true;
    const isTrainerTarget = matchesTrainerId(toBatch.trainer_id, actor.id);

    if (!isTrainerSource || !isTrainerTarget) {
      throw new Error(
        'Unauthorized: Trainers can only transfer students between batches assigned to their own profile. Cross-trainer batch transfers require administrator authorization.'
      );
    }
  }

  const auditEntry: BatchTransferAudit = {
    id: `bta-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    student_id: student.id,
    student_name: student.full_name,
    from_batch_id: fromBatch?.id || 'none',
    from_batch_name: fromBatch?.batch_name || 'Unassigned',
    to_batch_id: toBatch.id,
    to_batch_name: toBatch.batch_name,
    reason: reason.trim(),
    transferred_by: actor.full_name || 'Staff',
    transferred_at: new Date().toISOString(),
  };

  store.batchTransferAudits.unshift(auditEntry);

  // Update student batch
  student.batch_id = toBatch.id;
  student.batch_name = toBatch.batch_name;
  student.updated_at = new Date().toISOString();

  // Reconcile batch student counts accurately across both source and destination
  reconcileBatchCounts();
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      const canonicalTo = resolveCanonicalBatchUuid(toBatch.id) || toBatch.id;
      const canonicalFrom = fromBatch?.id ? (resolveCanonicalBatchUuid(fromBatch.id) || fromBatch.id) : null;
      await supabase.from('batch_transfer_audits').insert({
        id: auditEntry.id,
        student_id: auditEntry.student_id,
        from_batch_id: isUuid(canonicalFrom) ? canonicalFrom : null,
        to_batch_id: isUuid(canonicalTo) ? canonicalTo : null,
        reason,
        transferred_by: transferredByUserId,
        transferred_at: auditEntry.transferred_at,
      });
      if (isUuid(canonicalTo)) {
        await supabase.from('students').update({
          batch_id: canonicalTo,
          updated_at: student.updated_at,
        }).eq('id', student.id);
      }
    } catch (err) {
      console.warn('Supabase batch transfer direct query warning, preserved locally:', err);
    }
  }

  await recordAuditLog({
    user_id: transferredByUserId,
    user_name: actor?.full_name || 'Admin',
    user_role: actor?.role || 'admin',
    action: 'STUDENT_BATCH_TRANSFERRED',
    module: 'BATCHES',
    record_id: student.id,
    old_value: { batch: fromBatch?.batch_name },
    new_value: { batch: toBatch.batch_name, reason },
  });

  return auditEntry;
}

// --- Class Schedule & Attendance ---
export async function getClassSessions(batchId?: string): Promise<ClassSession[]> {
  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      let query = supabase.from('class_sessions').select('*').order('session_date', { ascending: true });
      if (batchId) {
        const canonicalUuid = resolveCanonicalBatchUuid(batchId);
        if (canonicalUuid) {
          query = query.eq('batch_id', canonicalUuid);
        } else if (isUuid(batchId)) {
          query = query.eq('batch_id', batchId);
        } else {
          return [];
        }
      }
      const { data, error } = await query;
      if (error) {
        if (
          error.code === 'PGRST205' ||
          error.code === '42P01' ||
          /could not find the table .*class_sessions|relation .*class_sessions.* does not exist/i.test(
            error.message || ''
          )
        ) {
          console.warn('[academics-service] class_sessions table is unavailable (removed in Phase 3 cleanup); returning empty list.');
          return [];
        }
        console.error('[academics-service] Supabase class_sessions query error:', error.message || error);
        throw new Error(`Failed to retrieve authoritative class sessions: ${error.message || error}`);
      }
      if (Array.isArray(data)) {
        return data as ClassSession[];
      }
    } catch (err: any) {
      if (isProductionEnvironment() || isLiveSupabaseEnabled()) {
        throw err;
      }
      console.warn('Supabase class_sessions query error, falling back to local persistent store:', err);
    }
  }

  if (isProductionEnvironment()) {
    return [];
  }

  let list = [...store.classSessions];
  if (batchId) {
    list = list.filter((s) => matchesBatchId(s.batch_id, batchId));
  }
  return list.sort((a, b) => new Date(a.session_date).getTime() - new Date(b.session_date).getTime());
}

function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const cleaned = timeStr.trim().toLowerCase();

  const isPm = cleaned.includes('pm');
  const isAm = cleaned.includes('am');
  const withoutMeridiem = cleaned.replace(/[ap]m/g, '').trim();

  const [hStr, mStr] = withoutMeridiem.split(':');
  let hours = parseInt(hStr || '0', 10);
  const minutes = parseInt(mStr || '0', 10);

  if (isPm && hours < 12) hours += 12;
  if (isAm && hours === 12) hours = 0;

  return hours * 60 + (isNaN(minutes) ? 0 : minutes);
}

function checkTimeOverlap(start1: string, end1: string, start2: string, end2: string): boolean {
  const s1 = parseTimeToMinutes(start1);
  const e1 = parseTimeToMinutes(end1);
  const s2 = parseTimeToMinutes(start2);
  const e2 = parseTimeToMinutes(end2);
  return s1 < e2 && s2 < e1;
}

export async function createClassSession(
  data: Omit<ClassSession, 'id' | 'created_at' | 'course_id' | 'trainer_id'> & {
    course_id?: string;
    trainer_id?: string;
  }
): Promise<ClassSession> {
  if (!data.topic?.trim()) {
    throw new Error('Session topic is required.');
  }
  if (!data.session_date?.trim()) {
    throw new Error('Session date is required.');
  }
  if (!data.batch_id?.trim()) {
    throw new Error('Batch is required for class session.');
  }

  const batch = store.batches.find((b) => b.id === data.batch_id);
  const batchName = batch?.batch_name || data.batch_name || data.batch_id;
  const courseId = data.course_id || batch?.course_id || (store.courses[0]?.id || '');
  const course = store.courses.find((c) => c.id === courseId);
  const trainerId = data.trainer_id || batch?.trainer_id || '';
  const trainer = store.users.find((u) => u.id === trainerId);

  const startTime = (data.start_time || '09:00').trim();
  const endTime = (data.end_time || '11:00').trim();

  const startMins = parseTimeToMinutes(startTime);
  const endMins = parseTimeToMinutes(endTime);

  if (startMins >= endMins) {
    throw new Error(`Session start time (${startTime}) must be earlier than end time (${endTime}).`);
  }

  const targetDate = data.session_date.trim();
  const targetClassroom = data.classroom?.trim().toLowerCase();

  // Faculty, Classroom, and Batch conflict checking
  for (const existing of store.classSessions) {
    if (existing.session_date !== targetDate || existing.status === 'Cancelled') {
      continue;
    }

    if (checkTimeOverlap(startTime, endTime, existing.start_time, existing.end_time)) {
      const existingTrainerId =
        existing.trainer_id ||
        store.batches.find((b) => b.id === existing.batch_id)?.trainer_id;
      const isSameTrainer =
        (trainerId && existingTrainerId)
          ? existingTrainerId === trainerId
          : Boolean(
              trainer?.full_name &&
              existing.trainer_name &&
              trainer.full_name.trim().toLowerCase() === existing.trainer_name.trim().toLowerCase()
            );

      if (isSameTrainer) {
        throw new Error(
          `Faculty conflict: Trainer "${trainer?.full_name || trainerId}" is already scheduled for session "${existing.topic}" (${existing.start_time} - ${existing.end_time}) on ${targetDate}.`
        );
      }

      const existingClassroom = existing.classroom?.trim().toLowerCase();
      if (targetClassroom && existingClassroom && targetClassroom === existingClassroom) {
        throw new Error(
          `Classroom conflict: Location "${data.classroom}" is already booked for session "${existing.topic}" (${existing.start_time} - ${existing.end_time}) on ${targetDate}.`
        );
      }

      if (existing.batch_id === data.batch_id) {
        throw new Error(
          `Batch conflict: Batch "${batchName}" already has session "${existing.topic}" scheduled (${existing.start_time} - ${existing.end_time}) on ${targetDate}.`
        );
      }
    }
  }

  const session: ClassSession = {
    ...data,
    course_id: courseId,
    trainer_id: trainerId,
    start_time: startTime,
    end_time: endTime,
    id: `sess-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    course_name: course?.course_name,
    batch_name: batchName,
    trainer_name: trainer?.full_name,
    created_at: new Date().toISOString(),
  };

  store.classSessions.push(session);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('class_sessions').insert({
        id: session.id,
        course_id: session.course_id,
        batch_id: session.batch_id,
        trainer_id: session.trainer_id,
        topic: session.topic,
        session_date: session.session_date,
        start_time: session.start_time,
        end_time: session.end_time,
        mode: session.mode,
        meeting_link: session.meeting_link,
        classroom: session.classroom,
        notes: session.notes,
        status: session.status,
        created_at: session.created_at,
      });
    } catch (err) {
      console.warn('Supabase createClassSession direct query warning, preserved locally:', err);
    }
  }

  await recordAuditLog({
    user_id: trainerId || 'staff',
    user_name: trainer?.full_name || 'Faculty',
    user_role: 'trainer',
    action: 'CLASS_SESSION_CREATED',
    module: 'ACADEMICS',
    record_id: session.id,
    new_value: { topic: session.topic, batch: batchName, date: session.session_date },
  });

  return session;
}

export async function getOrCreateClassSessionForDate(
  batchId?: string,
  sessionDate?: string,
  trainerUserId?: string
): Promise<ClassSession> {
  const resolvedDate = sessionDate || new Date().toISOString().slice(0, 10);
  const resolvedBatchId = batchId?.trim() || store.batches[0]?.id || 'batch-fico-01';

  let session = store.classSessions.find(
    (cs) => cs.batch_id === resolvedBatchId && cs.session_date === resolvedDate
  );
  if (!session) {
    const batch = store.batches.find((b) => b.id === resolvedBatchId);
    const resolvedTrainerId =
      trainerUserId ||
      batch?.trainer_id ||
      store.users.find((u) => u.role === 'trainer')?.id ||
      store.users.find((u) => u.role === 'admin')?.id ||
      'usr-trainer';
    const fallbackCourseId =
      batch?.course_id ||
      (store.courses.length > 0 ? store.courses[0].id : '');

    session = await createClassSession({
      batch_id: resolvedBatchId,
      course_id: fallbackCourseId,
      trainer_id: resolvedTrainerId,
      topic: `${batch?.batch_name || 'SAP'} Regular Session`,
      session_date: resolvedDate,
      start_time: batch?.start_time || '09:00',
      end_time: batch?.end_time || '11:00',
      mode: batch?.training_mode || 'Hybrid',
      status: 'Scheduled',
    });
  }
  return session;
}

export async function updateClassSession(
  sessionId: string,
  data: Partial<Omit<ClassSession, 'id' | 'created_at'>>
): Promise<ClassSession> {
  const session = store.classSessions.find((s) => s.id === sessionId);
  if (!session) throw new Error(`Class session not found: ${sessionId}`);

  const updatedDate = data.session_date ? data.session_date.trim() : session.session_date;
  const updatedStart = data.start_time ? data.start_time.trim() : session.start_time;
  const updatedEnd = data.end_time ? data.end_time.trim() : session.end_time;
  const updatedTrainerId = data.trainer_id !== undefined ? data.trainer_id : session.trainer_id;
  const updatedClassroom = (data.classroom !== undefined ? data.classroom : session.classroom)?.trim().toLowerCase();
  const updatedBatchId = data.batch_id || session.batch_id;

  const startMins = parseTimeToMinutes(updatedStart);
  const endMins = parseTimeToMinutes(updatedEnd);

  if (startMins >= endMins) {
    throw new Error(`Session start time (${updatedStart}) must be earlier than end time (${updatedEnd}).`);
  }

  // Conflict checks against other active sessions
  for (const existing of store.classSessions) {
    if (existing.id === sessionId || existing.session_date !== updatedDate || existing.status === 'Cancelled') {
      continue;
    }

    if (checkTimeOverlap(updatedStart, updatedEnd, existing.start_time, existing.end_time)) {
      const existingTrainerId =
        existing.trainer_id ||
        store.batches.find((b) => b.id === existing.batch_id)?.trainer_id;
      const trainer = updatedTrainerId ? store.users.find((u) => u.id === updatedTrainerId) : undefined;
      const isSameTrainer =
        (updatedTrainerId && existingTrainerId)
          ? existingTrainerId === updatedTrainerId
          : Boolean(
              trainer?.full_name &&
              existing.trainer_name &&
              trainer.full_name.trim().toLowerCase() === existing.trainer_name.trim().toLowerCase()
            );

      if (isSameTrainer) {
        throw new Error(
          `Faculty conflict: Trainer "${trainer?.full_name || updatedTrainerId}" is already scheduled for session "${existing.topic}" (${existing.start_time} - ${existing.end_time}) on ${updatedDate}.`
        );
      }

      const existingClassroom = existing.classroom?.trim().toLowerCase();
      if (updatedClassroom && existingClassroom && updatedClassroom === existingClassroom) {
        throw new Error(
          `Classroom conflict: Location "${data.classroom || session.classroom}" is already booked for session "${existing.topic}" (${existing.start_time} - ${existing.end_time}) on ${updatedDate}.`
        );
      }

      if (existing.batch_id === updatedBatchId) {
        const batch = store.batches.find((b) => b.id === updatedBatchId);
        throw new Error(
          `Batch conflict: Batch "${batch?.batch_name || updatedBatchId}" already has session "${existing.topic}" scheduled (${existing.start_time} - ${existing.end_time}) on ${updatedDate}.`
        );
      }
    }
  }

  const oldVal = { ...session };
  Object.assign(session, data);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('class_sessions').update(data).eq('id', sessionId);
    } catch (err) {
      console.warn('Supabase updateClassSession warning:', err);
    }
  }

  await recordAuditLog({
    user_id: session.trainer_id || 'staff',
    user_name: session.trainer_name || 'Faculty',
    user_role: 'trainer',
    action: 'CLASS_SESSION_UPDATED',
    module: 'ACADEMICS',
    record_id: session.id,
    old_value: oldVal,
    new_value: session,
  });

  return session;
}

export async function deleteClassSession(sessionId: string): Promise<boolean> {
  const index = store.classSessions.findIndex((s) => s.id === sessionId);
  if (index === -1) return false;

  const [removed] = store.classSessions.splice(index, 1);
  store.attendanceRecords = store.attendanceRecords.filter((a) => a.session_id !== sessionId);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('class_sessions').delete().eq('id', sessionId);
    } catch (err) {
      console.warn('Supabase deleteClassSession warning:', err);
    }
  }

  await recordAuditLog({
    user_id: removed.trainer_id || 'staff',
    user_name: removed.trainer_name || 'Faculty',
    user_role: 'trainer',
    action: 'CLASS_SESSION_DELETED',
    module: 'ACADEMICS',
    record_id: sessionId,
    old_value: removed,
  });

  return true;
}

export async function markAttendance(
  sessionId: string,
  records: { student_id: string; status: 'Present' | 'Absent' | 'Late' | 'Excused'; notes?: string }[],
  markedByUserId: string,
  sessionDateOverride?: string
): Promise<AttendanceRecord[]> {
  let session = store.classSessions.find((s) => s.id === sessionId);
  if (!session) {
    // Defensive session resolution: check if session exists by student batch or create fallback session
    const firstStudentId = records[0]?.student_id;
    const student = store.students.find((s) => s.id === firstStudentId);
    const targetBatchId = student?.batch_id || store.batches[0]?.id;

    if (targetBatchId) {
      const fallbackBatch = store.batches.find((b) => b.id === targetBatchId);
      const effectiveDate = sessionDateOverride || new Date().toISOString().slice(0, 10);
      session = await createClassSession({
        batch_id: targetBatchId,
        course_id: fallbackBatch?.course_id || (store.courses.length > 0 ? store.courses[0].id : ''),
        trainer_id:
          markedByUserId ||
          fallbackBatch?.trainer_id ||
          store.users.find((u) => u.role === 'trainer')?.id ||
          store.users.find((u) => u.role === 'admin')?.id ||
          '',
        topic: `${fallbackBatch?.batch_name || 'SAP'} Regular Session`,
        session_date: effectiveDate,
        start_time: fallbackBatch?.start_time || '09:00',
        end_time: fallbackBatch?.end_time || '11:00',
        mode: fallbackBatch?.training_mode || 'Hybrid',
        status: 'Scheduled',
      });
      if (sessionId && sessionId !== session.id) {
        session.id = sessionId;
      }
    }
  }

  if (!session) throw new Error(`Session not found: ${sessionId}`);

  const marker = store.users.find((u) => u.id === markedByUserId);
  const updatedRecords: AttendanceRecord[] = [];
  const effectiveDate = sessionDateOverride || session.session_date;

  for (const r of records) {
    const student = store.students.find((s) => s.id === r.student_id);
    let existing = store.attendanceRecords.find(
      (a) => a.student_id === r.student_id && a.attendance_date === effectiveDate && a.batch_id === session.batch_id
    );

    if (existing) {
      existing.session_id = sessionId;
      existing.status = r.status;
      existing.notes = r.notes;
      existing.marked_by = markedByUserId;
      existing.marked_by_name = marker?.full_name;
      existing.marked_at = new Date().toISOString();
      updatedRecords.push(existing);
    } else {
      const newRecord: AttendanceRecord = {
        id: `att-${Date.now()}-${r.student_id}`,
        student_id: r.student_id,
        student_name: student?.full_name,
        batch_id: session.batch_id,
        session_id: session.id,
        attendance_date: effectiveDate,
        status: r.status,
        notes: r.notes,
        marked_by: markedByUserId,
        marked_by_name: marker?.full_name,
        marked_at: new Date().toISOString(),
      };
      store.attendanceRecords.push(newRecord);
      updatedRecords.push(newRecord);
    }

    // Recalculate student attendance percentage
    const studentAttendance = store.attendanceRecords.filter((a) => a.student_id === r.student_id);
    const presentCount = studentAttendance.filter((a) => a.status === 'Present' || a.status === 'Late').length;
    if (student) {
      student.attendance_percentage = Math.round((presentCount / studentAttendance.length) * 100);
    }
  }

  session.status = 'Completed';
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('attendance_records').upsert(
        updatedRecords.map((r) => ({
          id: r.id,
          student_id: r.student_id,
          batch_id: r.batch_id,
          session_id: r.session_id,
          attendance_date: r.attendance_date,
          status: r.status,
          notes: r.notes,
          marked_by: r.marked_by,
          marked_at: r.marked_at,
        }))
      );
    } catch (err) {
      console.warn('Supabase markAttendance direct query warning, preserved locally:', err);
    }
  }

  return updatedRecords;
}

// --- Assignments ---
export async function getAssignments(batchId?: string): Promise<Assignment[]> {
  if (batchId) {
    return store.assignments.filter((a) => a.batch_id === batchId);
  }
  return [...store.assignments];
}

export async function createAssignment(
  data: Omit<Assignment, 'id' | 'submissions_count' | 'created_at'>,
  options?: {
    allowPastDeadline?: boolean;
    referenceDate?: Date;
    timeZone?: string;
  }
): Promise<Assignment> {
  if (!data.title?.trim()) {
    throw new Error('Assignment title is required.');
  }
  if (!data.course_id) {
    throw new Error('Course is required to create an assignment.');
  }
  if (!data.batch_id) {
    throw new Error('Batch is required to create an assignment.');
  }
  const course = store.courses.find((c) => c.id === data.course_id);
  if (!course) {
    throw new Error(`Course not found: ${data.course_id}`);
  }
  const batch = store.batches.find((b) => b.id === data.batch_id);
  if (!batch) {
    throw new Error(`Batch not found: ${data.batch_id}`);
  }

  // Validate deadline according to authoritative institute timezone and publication policy
  const timeZone = options?.timeZone || getInstituteTimezone();
  const deadlineValidation = validateAssignmentDeadline(data.due_date, {
    allowPastDeadline: options?.allowPastDeadline,
    referenceDate: options?.referenceDate,
    timeZone,
  });
  if (!deadlineValidation.isValid) {
    throw new Error(deadlineValidation.error || 'A valid submission deadline is required.');
  }

  const maxMarks = typeof data.maximum_marks === 'number' && data.maximum_marks > 0 ? data.maximum_marks : 100;

  const asg: Assignment = {
    ...data,
    maximum_marks: maxMarks,
    id: `asg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    course_name: course.course_name,
    batch_name: batch.batch_name,
    submissions_count: 0,
    created_at: new Date().toISOString(),
  };

  store.assignments.unshift(asg);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('assignments').insert({
        id: asg.id,
        course_id: asg.course_id,
        batch_id: asg.batch_id,
        title: asg.title,
        description: asg.description,
        due_date: asg.due_date,
        maximum_marks: asg.maximum_marks,
        attachment_url: asg.attachment_url,
        created_by: asg.created_by,
        created_at: asg.created_at,
      });
    } catch (err) {
      console.warn('Supabase createAssignment warning:', err);
    }
  }

  return asg;
}

export async function updateAssignment(
  assignmentId: string,
  data: Partial<Omit<Assignment, 'id' | 'created_at'>>,
  options?: {
    allowPastDeadline?: boolean;
    referenceDate?: Date;
    timeZone?: string;
  }
): Promise<Assignment> {
  const asg = store.assignments.find((a) => a.id === assignmentId);
  if (!asg) throw new Error(`Assignment not found: ${assignmentId}`);

  // Only validate deadline if it is being modified to a new value
  if (data.due_date !== undefined && data.due_date !== asg.due_date) {
    const timeZone = options?.timeZone || getInstituteTimezone();
    const deadlineValidation = validateAssignmentDeadline(data.due_date, {
      allowPastDeadline: options?.allowPastDeadline,
      referenceDate: options?.referenceDate,
      timeZone,
    });
    if (!deadlineValidation.isValid) {
      throw new Error(deadlineValidation.error || 'A valid submission deadline is required.');
    }
  }

  Object.assign(asg, data);
  store.persist();
  return asg;
}

export async function deleteAssignment(assignmentId: string): Promise<boolean> {
  const index = store.assignments.findIndex((a) => a.id === assignmentId);
  if (index === -1) return false;

  store.assignments.splice(index, 1);
  store.submissions = store.submissions.filter((s) => s.assignment_id !== assignmentId);
  store.persist();
  return true;
}

export async function submitAssignment(
  assignmentId: string,
  studentId: string,
  submissionText: string,
  attachmentUrl?: string
): Promise<AssignmentSubmission> {
  const student = store.students.find((s) => s.id === studentId);
  const asg = store.assignments.find((a) => a.id === assignmentId);
  if (!asg) throw new Error('Assignment not found');

  let sub = store.submissions.find(
    (s) => s.assignment_id === assignmentId && s.student_id === studentId
  );

  if (sub) {
    sub.submission_text = submissionText;
    sub.attachment_url = attachmentUrl;
    sub.submitted_at = new Date().toISOString();
    sub.status = 'Submitted';
  } else {
    sub = {
      id: `sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      assignment_id: assignmentId,
      student_id: studentId,
      student_name: student?.full_name,
      submission_text: submissionText,
      attachment_url: attachmentUrl,
      submitted_at: new Date().toISOString(),
      status: 'Submitted',
    };
    store.submissions.push(sub);
    asg.submissions_count = (asg.submissions_count || 0) + 1;
  }

  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('assignment_submissions').upsert({
        id: sub.id,
        assignment_id: sub.assignment_id,
        student_id: sub.student_id,
        submission_text: sub.submission_text,
        attachment_url: sub.attachment_url,
        submitted_at: sub.submitted_at,
        status: sub.status,
      });
    } catch (err) {
      console.warn('Supabase submitAssignment warning:', err);
    }
  }

  return sub;
}

export async function gradeAssignmentSubmission(
  submissionId: string,
  marks: number,
  feedback: string,
  gradedByUserId: string
): Promise<AssignmentSubmission> {
  const sub = store.submissions.find((s) => s.id === submissionId);
  if (!sub) throw new Error('Submission not found');

  const asg = store.assignments.find((a) => a.id === sub.assignment_id);
  const maxAllowed = asg?.maximum_marks ?? 100;
  if (marks < 0 || marks > maxAllowed) {
    throw new Error(`Marks obtained (${marks}) must be between 0 and maximum marks (${maxAllowed}).`);
  }

  const grader = store.users.find((u) => u.id === gradedByUserId);

  sub.marks_obtained = marks;
  sub.feedback = feedback;
  sub.graded_by = grader?.full_name || 'Faculty Evaluator';
  sub.graded_at = new Date().toISOString();
  sub.status = 'Graded';
  store.persist();

  return sub;
}

// --- Lesson Prerequisite Locking Validation ---
/**
 * Determines whether a lesson at `lessonIndex` in the syllabus is unlocked for a student.
 * Sequential Prerequisite Rules:
 * - Lesson 1 (index 0) is always unlocked.
 * - For Lesson i (i > 0), it is unlocked if Lesson i - 1 is completed
 *   (store.lessonProgress has is_completed === true or completed_percentage >= 90).
 * - Otherwise locked.
 */
export function isLessonUnlocked(
  lessonIndex: number,
  lessonsList: { id: string }[],
  studentId: string,
  progressList: LessonProgress[] = store.lessonProgress
): boolean {
  if (lessonIndex <= 0) return true;
  const prevLesson = lessonsList[lessonIndex - 1];
  if (!prevLesson) return false;

  const prevProgress = progressList.find(
    (lp) => lp.student_id === studentId && lp.lesson_id === prevLesson.id
  );
  if (!prevProgress) return false;

  return Boolean(
    prevProgress.is_completed === true ||
    (typeof prevProgress.completed_percentage === 'number' && prevProgress.completed_percentage >= 90)
  );
}

// --- Quizzes & Automatic Objective Grading ---
export async function getQuizzes(courseId?: string): Promise<Quiz[]> {
  if (courseId) return store.quizzes.filter((q) => q.course_id === courseId);
  return [...store.quizzes];
}

export async function getQuizQuestions(quizId: string): Promise<QuizQuestion[]> {
  return store.quizQuestions.filter((q) => q.quiz_id === quizId);
}

export async function createQuiz(data: Omit<Quiz, 'id' | 'questions_count' | 'created_at'>): Promise<Quiz> {
  if (!data.title?.trim()) {
    throw new Error('Quiz title is required.');
  }
  if (!data.course_id) {
    throw new Error('Course is required to create an assessment.');
  }
  const course = store.courses.find((c) => c.id === data.course_id);
  if (!course) {
    throw new Error(`Course not found: ${data.course_id}`);
  }
  const duration = typeof data.duration_minutes === 'number' && data.duration_minutes > 0 ? data.duration_minutes : 45;
  const passPct = typeof data.pass_percentage === 'number' && data.pass_percentage > 0 && data.pass_percentage <= 100 ? data.pass_percentage : 70;

  const newQuiz: Quiz = {
    description: data.description || '',
    attempts_allowed: data.attempts_allowed || 1,
    randomize_questions: data.randomize_questions ?? false,
    show_answers_after: data.show_answers_after ?? true,
    status: data.status || 'Draft',
    ...data,
    duration_minutes: duration,
    pass_percentage: passPct,
    id: `quiz-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    course_name: course.course_name,
    questions_count: 0,
    created_at: new Date().toISOString(),
  };
  store.quizzes.unshift(newQuiz);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quizzes').insert({
        id: newQuiz.id,
        course_id: newQuiz.course_id,
        title: newQuiz.title,
        description: newQuiz.description,
        duration_minutes: newQuiz.duration_minutes,
        pass_percentage: newQuiz.pass_percentage,
        attempts_allowed: newQuiz.attempts_allowed,
        randomize_questions: newQuiz.randomize_questions,
        show_answers_after: newQuiz.show_answers_after,
        status: newQuiz.status,
        created_at: newQuiz.created_at,
      });
    } catch (err) {
      console.warn('Supabase createQuiz warning:', err);
    }
  }

  return newQuiz;
}

export async function updateQuiz(
  quizId: string,
  data: Partial<Omit<Quiz, 'id' | 'created_at'>>
): Promise<Quiz> {
  const quiz = store.quizzes.find((q) => q.id === quizId);
  if (!quiz) throw new Error(`Quiz not found: ${quizId}`);
  Object.assign(quiz, data);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quizzes').update(data).eq('id', quizId);
    } catch (err) {
      console.warn('Supabase updateQuiz warning:', err);
    }
  }

  return quiz;
}

export async function deleteQuiz(quizId: string): Promise<boolean> {
  const index = store.quizzes.findIndex((q) => q.id === quizId);
  if (index === -1) return false;
  store.quizzes.splice(index, 1);
  store.quizQuestions = store.quizQuestions.filter((q) => q.quiz_id !== quizId);
  store.quizAttempts = store.quizAttempts.filter((a) => a.quiz_id !== quizId);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quizzes').delete().eq('id', quizId);
      await supabase.from('quiz_questions').delete().eq('quiz_id', quizId);
    } catch (err) {
      console.warn('Supabase deleteQuiz warning:', err);
    }
  }

  return true;
}

export async function createQuizQuestion(
  quizId: string,
  questionText: string,
  options: { id: string; text: string; is_correct: boolean }[],
  points: number = 1,
  explanation?: string
): Promise<QuizQuestion> {
  const quiz = store.quizzes.find((q) => q.id === quizId);
  if (!quiz) throw new Error(`Quiz not found: ${quizId}`);
  if (!questionText?.trim()) {
    throw new Error('Question text is required.');
  }
  if (!options || options.length === 0) {
    throw new Error('At least one option is required for an assessment question.');
  }
  const hasCorrect = options.some((opt) => Boolean(opt.is_correct));
  if (!hasCorrect) {
    throw new Error('At least one option must be marked as correct.');
  }

  const newQuestion: QuizQuestion = {
    id: `qq-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    quiz_id: quizId,
    question_text: questionText.trim(),
    question_type: 'MCQ',
    points: typeof points === 'number' && points > 0 ? points : 1,
    order_index: (quiz.questions_count || 0) + 1,
    options,
    explanation: explanation?.trim() || undefined,
    created_at: new Date().toISOString(),
  };

  store.quizQuestions.push(newQuestion);
  quiz.questions_count = (quiz.questions_count || 0) + 1;
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quiz_questions').insert({
        id: newQuestion.id,
        quiz_id: newQuestion.quiz_id,
        question_text: newQuestion.question_text,
        question_type: newQuestion.question_type,
        points: newQuestion.points,
        options: newQuestion.options,
        explanation: newQuestion.explanation,
        created_at: newQuestion.created_at,
      });
    } catch (err) {
      console.warn('Supabase createQuizQuestion warning:', err);
    }
  }

  return newQuestion;
}

export async function updateQuizQuestion(
  questionId: string,
  data: Partial<Omit<QuizQuestion, 'id' | 'quiz_id' | 'created_at'>>
): Promise<QuizQuestion> {
  const question = store.quizQuestions.find((q) => q.id === questionId);
  if (!question) throw new Error(`Quiz question not found: ${questionId}`);

  Object.assign(question, data);
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quiz_questions').update(data).eq('id', questionId);
    } catch (err) {
      console.warn('Supabase updateQuizQuestion warning:', err);
    }
  }

  return question;
}

export async function deleteQuizQuestion(questionId: string): Promise<boolean> {
  const index = store.quizQuestions.findIndex((q) => q.id === questionId);
  if (index === -1) return false;

  const [removed] = store.quizQuestions.splice(index, 1);
  const quiz = store.quizzes.find((qz) => qz.id === removed.quiz_id);
  if (quiz && quiz.questions_count) {
    quiz.questions_count = Math.max(0, quiz.questions_count - 1);
  }
  store.persist();

  if (isLiveSupabaseEnabled()) {
    try {
      const supabase = createClient();
      await supabase.from('quiz_questions').delete().eq('id', questionId);
    } catch (err) {
      console.warn('Supabase deleteQuizQuestion warning:', err);
    }
  }

  return true;
}

export interface QuizQuestionResult {
  questionId: string;
  questionText: string;
  selectedOptionId?: string;
  correctOptionId?: string;
  correctOptionText?: string;
  isCorrect: boolean;
  pointsEarned: number;
  pointsPossible: number;
  explanation?: string;
}

export interface QuizEvaluationResult {
  score: number;
  total_points: number;
  percentage: number;
  passed: boolean;
  passing_percentage: number;
  questionResults: QuizQuestionResult[];
}

/**
 * Pure evaluation function for Quiz submissions.
 * Supports comparing answers against:
 * - `q.correct_option` (option ID, option letter 'A'/'B'..., or option text)
 * - `opt.is_correct` in the options array
 * Supports both `quiz.passing_percentage` and `quiz.pass_percentage`.
 */
export function evaluateQuizSubmission(
  quiz: Quiz,
  questions: QuizQuestion[],
  answers: Record<string, string> // questionId -> selectedOptionId / letter / value
): QuizEvaluationResult {
  let earnedPoints = 0;
  let totalPoints = 0;

  const questionResults: QuizQuestionResult[] = questions.map((q) => {
    const qPoints = q.points !== undefined && q.points !== null ? q.points : 1;
    totalPoints += qPoints;
    const selected = answers[q.id];

    const options = Array.isArray(q.options) ? q.options : [];

    let correctId: string | undefined = undefined;
    let correctText: string | undefined = undefined;

    // 1. Check explicit `q.correct_option`
    if ((q as any).correct_option !== undefined && (q as any).correct_option !== null) {
      const explicit = String((q as any).correct_option).trim();
      correctId = explicit;

      // Find match in options
      const match = options.find((opt: any, optIdx: number) => {
        const oId = typeof opt === 'string' ? opt : opt?.id;
        const oLetter = String.fromCharCode(65 + optIdx);
        const oText = typeof opt === 'string' ? opt : opt?.text;
        return (
          oId === explicit ||
          oLetter.toUpperCase() === explicit.toUpperCase() ||
          (oText && oText.trim().toLowerCase() === explicit.trim().toLowerCase())
        );
      });

      if (match) {
        correctId = typeof match === 'string' ? match : match.id;
        correctText = typeof match === 'string' ? match : match.text;
      }
    }

    // 2. Check options with is_correct
    if (!correctId) {
      const match = options.find((opt: any) => typeof opt === 'object' && Boolean(opt?.is_correct));
      if (match) {
        correctId = match.id;
        correctText = match.text;
      }
    }

    // Check correctness
    let isCorrect = false;
    if (selected !== undefined && selected !== null && selected !== '') {
      const selStr = String(selected).trim();

      if (correctId && (selStr === correctId || selStr.toLowerCase() === String(correctId).toLowerCase())) {
        isCorrect = true;
      } else {
        const selectedOpt = options.find((opt: any, optIdx: number) => {
          const oId = typeof opt === 'string' ? opt : opt?.id;
          const oLetter = String.fromCharCode(65 + optIdx);
          return oId === selStr || oLetter.toUpperCase() === selStr.toUpperCase();
        });

        if (selectedOpt) {
          if (typeof selectedOpt === 'object' && selectedOpt?.is_correct) {
            isCorrect = true;
          } else if ((q as any).correct_option) {
            const exp = String((q as any).correct_option).trim().toLowerCase();
            const oId = typeof selectedOpt === 'string' ? selectedOpt : selectedOpt?.id;
            const oText = typeof selectedOpt === 'string' ? selectedOpt : selectedOpt?.text;
            const oIdx = options.indexOf(selectedOpt);
            const oLetter = String.fromCharCode(65 + oIdx).toLowerCase();

            if (
              (oId && String(oId).toLowerCase() === exp) ||
              (oText && String(oText).toLowerCase() === exp) ||
              oLetter === exp
            ) {
              isCorrect = true;
            }
          }
        }
      }
    }

    const pointsEarned = isCorrect ? qPoints : 0;
    earnedPoints += pointsEarned;

    return {
      questionId: q.id,
      questionText: q.question_text,
      selectedOptionId: selected,
      correctOptionId: correctId,
      correctOptionText: correctText,
      isCorrect,
      pointsEarned,
      pointsPossible: qPoints,
      explanation: q.explanation,
    };
  });

  const percentage = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
  const passingPercentage = (quiz as any).passing_percentage ?? quiz.pass_percentage ?? 70;
  const passed = percentage >= passingPercentage;

  return {
    score: earnedPoints,
    total_points: totalPoints,
    percentage,
    passed,
    passing_percentage: passingPercentage,
    questionResults,
  };
}

/**
 * Records a completed QuizAttempt into `store.quizAttempts` and triggers persistence.
 */
export function recordQuizAttempt(
  quiz: Quiz,
  studentId: string,
  evaluation: QuizEvaluationResult,
  startedAt?: string
): QuizAttempt {
  const student = store.students.find((s) => s.id === studentId);
  const attempt: QuizAttempt = {
    id: `qa-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    quiz_id: quiz.id,
    quiz_title: quiz.title,
    student_id: studentId,
    student_name: student?.full_name || 'Student',
    score: evaluation.score,
    total_points: evaluation.total_points,
    percentage: evaluation.percentage,
    passed: evaluation.passed,
    started_at: startedAt || new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    completed_at: new Date().toISOString(),
    status: 'Completed',
    question_results: evaluation.questionResults,
  };

  if (evaluation.passed && student) {
    if ((student.course_progress || 0) < 100) {
      student.course_progress = Math.min(100, Math.round((student.course_progress || 0) + 15));
      student.updated_at = new Date().toISOString();
    }
  }

  store.quizAttempts.unshift(attempt);
  try {
    store.persist();
  } catch (err) {
    // persistent storage catch
  }

  return attempt;
}

export async function submitQuizAnswers(
  quizId: string,
  studentId: string,
  userAnswers: Record<string, string> // questionId -> optionId
): Promise<QuizAttempt> {
  const quiz = store.quizzes.find((q) => q.id === quizId);
  if (!quiz) throw new Error('Quiz not found');

  const questions = store.quizQuestions.filter((q) => q.quiz_id === quizId);
  const evaluation = evaluateQuizSubmission(quiz, questions, userAnswers);
  const attempt = recordQuizAttempt(quiz, studentId, evaluation);

  return attempt;
}
