import { describe, it, expect, beforeEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  createCourse,
  updateCourse,
  getCourseById,
  getCourses,
  CANONICAL_COURSE_UUID_MAP,
} from '@/lib/services/academics-service';
import { getDb } from '@/lib/supabase/db';

const adminAuth = {
  id: 'a0000000-0000-4000-a000-000000000001',
  role: 'admin',
  email: 'admin@nextgen.com',
  full_name: 'Admin User',
  is_active: true,
};

describe('PGRST116 Fix: Save Course & RlsQueryBuilder Mutation Integrity', () => {
  beforeEach(() => {
    store.reconcileAuthoritativeCourses();
  });

  it('Requirement 1 & 2: RlsQueryBuilder preserves action="insert" when .select().single() is chained', async () => {
    const db = getDb(adminAuth as any);
    const testId = 'f1000000-0000-4000-a000-000000000991';
    const coursePayload = {
      id: testId,
      course_name: 'SAP BTP Architecture',
      course_code: 'SAP-BTP-991',
      description: 'SAP Business Technology Platform Masterclass',
      duration_weeks: 8,
      category: 'SAP Cloud',
      price: 60000,
      status: 'Published',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Before fix: .insert(coursePayload).select('*').single() would overwrite action="select"
    // and run a table-wide SELECT on courses, returning 4 rows with PGRST116.
    const res = await db.from('courses').insert(coursePayload).select('*').single();

    expect(res.error).toBeNull();
    expect(res.data).toBeDefined();
    expect(res.data.id).toBe(testId);
    expect(res.data.course_code).toBe('SAP-BTP-991');
  });

  it('Requirement 9: .single() without filter on multi-row table correctly yields PGRST116 (not masked by limit(1))', async () => {
    const db = getDb(adminAuth as any);
    // When performing a real SELECT on courses (which has 4+ rows) with .single(),
    // PostgREST specification requires PGRST116 with details showing multiple rows.
    const res = await db.from('courses').select('*').single();

    expect(res.error).toBeDefined();
    expect(res.error.code).toBe('PGRST116');
    expect(res.error.details || res.error.message).toContain('rows');
    expect(res.data).toBeNull();
  });

  it('Requirement 4: createCourse validates that payload contains exactly one course and succeeds', async () => {
    const newCourse = await createCourse({
      course_name: 'SAP Ariba Procurement 2026',
      course_code: 'SAP-ARIBA-2026',
      description: 'Enterprise source-to-pay procurement workflows',
      duration_weeks: 6,
      category: 'SAP Functional',
      price: 55000,
      status: 'Published',
      syllabus_url: '/syllabi/ariba-2026.pdf',
    });

    expect(newCourse).toBeDefined();
    expect(newCourse.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(newCourse.course_name).toBe('SAP Ariba Procurement 2026');
    expect(newCourse.course_code).toBe('SAP-ARIBA-2026');
    expect(newCourse.syllabus_url).toBe('/syllabi/ariba-2026.pdf');
  });

  it('Requirement 5: updateCourse uses canonical course UUID and preserves chained .select().single()', async () => {
    const courseId = 'c1000000-0000-4000-a000-000000000101'; // SAP FICO 101
    const updated = await updateCourse(courseId, {
      course_name: 'SAP FICO Financial Accounting (Updated)',
      price: 52000,
      syllabus_url: '/syllabi/fico-updated.pdf',
    });

    expect(updated).toBeDefined();
    expect(updated.id).toBe(courseId);
    expect(updated.course_name).toBe('SAP FICO Financial Accounting (Updated)');
    expect(updated.price).toBe(52000);
    expect(updated.syllabus_url).toBe('/syllabi/fico-updated.pdf');
  });

  it('Requirement 7: Prevents duplicate course code and name creation', async () => {
    await expect(
      createCourse({
        course_name: 'Duplicate Course Code Test',
        course_code: 'SAP-ARIBA-2026', // already created
        description: 'Test duplicate code',
        duration_weeks: 4,
        category: 'SAP Cloud',
        price: 30000,
        status: 'Draft',
      })
    ).rejects.toThrow(/already exists/i);

    await expect(
      createCourse({
        course_name: 'SAP Ariba Procurement 2026', // already created
        course_code: 'SAP-UNIQUE-999',
        description: 'Test duplicate name',
        duration_weeks: 4,
        category: 'SAP Cloud',
        price: 30000,
        status: 'Draft',
      })
    ).rejects.toThrow(/already exists/i);
  });

  it('Requirement 8: Preserves all authoritative training courses and institute mappings', async () => {
    const allCourses = await getCourses();
    const authoritativeUuids = [
      'c1000000-0000-4000-a000-000000000101',
      'c1000000-0000-4000-a000-000000000102',
      'c1000000-0000-4000-a000-000000000103',
      'c1000000-0000-4000-a000-000000000104',
    ];

    for (const uuid of authoritativeUuids) {
      const found = allCourses.find((c) => c.id === uuid);
      expect(found).toBeDefined();
      expect(found?.course_code).toBeDefined();
    }
  });

  it('Requirement 6: Idempotent retry recovery when record was already created with matching ID', async () => {
    const preExistingId = 'f2000000-0000-4000-a000-000000000992';
    const db = getDb(adminAuth as any);
    const preExistingCourse = {
      id: preExistingId,
      course_name: 'SAP SuccessFactors HCM',
      course_code: 'SAP-SF-HCM-2026',
      description: 'Human Capital Management',
      duration_weeks: 12,
      category: 'SAP Cloud',
      price: 65000,
      status: 'Published',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await db.from('courses').insert(preExistingCourse);

    // Call createCourse passing the same ID (retry after network interruption)
    const recovered = await createCourse({
      id: preExistingId,
      course_name: 'SAP SuccessFactors HCM',
      course_code: 'SAP-SF-HCM-2026',
      description: 'Human Capital Management',
      duration_weeks: 12,
      category: 'SAP Cloud',
      price: 65000,
      status: 'Published',
    });

    expect(recovered).toBeDefined();
    expect(recovered.id).toBe(preExistingId);
    expect(recovered.course_code).toBe('SAP-SF-HCM-2026');
  });
});
