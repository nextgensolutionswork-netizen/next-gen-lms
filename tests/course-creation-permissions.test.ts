import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as getCoursesRoute, POST as postCoursesRoute } from '@/app/api/academics/courses/route';
import {
  GET as getCourseDetailRoute,
  PATCH as patchCourseDetailRoute,
  DELETE as deleteCourseDetailRoute,
} from '@/app/api/academics/courses/[id]/route';
import {
  createCourse,
  updateCourse,
  deleteCourse,
  getCourses,
  getCourseById,
} from '@/lib/services/academics-service';

function createAuthRequest(
  url: string,
  user: {
    id: string;
    email: string;
    role: string;
    full_name?: string;
    is_active?: boolean;
    tenant_id?: string;
  } | null,
  options?: {
    method?: string;
    body?: any;
    headers?: Record<string, string>;
  }
): NextRequest {
  const method = options?.method || 'GET';
  const urlObj = new URL(url);
  const headers = new Headers(options?.headers || {});

  headers.set('origin', urlObj.origin);

  if (options?.body) {
    headers.set('Content-Type', 'application/json');
  }

  if (user) {
    // Ensure user exists in store.users for test execution in non-live mode
    const existingInStore = store.users.find(
      (u) => u.id === user.id || (u.email && u.email.toLowerCase() === user.email.toLowerCase())
    );
    if (!existingInStore) {
      store.users.push({
        id: user.id,
        email: user.email,
        full_name: user.full_name || 'Test User',
        role: user.role as any,
        phone: '+91 9999999999',
        is_active: user.is_active !== false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        tenant_id: user.tenant_id || 'default',
      });
    }

    const cookiePayload = encodeURIComponent(
      JSON.stringify({
        id: user.id,
        email: user.email,
        full_name: user.full_name || 'Test User',
        role: user.role,
        is_active: user.is_active !== false,
        tenant_id: user.tenant_id || 'default',
      })
    );
    const signature = generateAuthCookieSignatureSync(cookiePayload);

    headers.set('cookie', `${AUTH_COOKIE_NAME}=${cookiePayload}; ${AUTH_SIG_COOKIE_NAME}=${signature}`);
  }

  const req = new NextRequest(url, {
    method,
    headers,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });

  if (user) {
    const cookiePayload = encodeURIComponent(
      JSON.stringify({
        id: user.id,
        email: user.email,
        full_name: user.full_name || 'Test User',
        role: user.role,
        is_active: user.is_active !== false,
        tenant_id: user.tenant_id || 'default',
      })
    );
    const signature = generateAuthCookieSignatureSync(cookiePayload);

    req.cookies.set(AUTH_COOKIE_NAME, cookiePayload);
    req.cookies.set(AUTH_SIG_COOKIE_NAME, signature);
  }

  return req;
}

const superAdmin = {
  id: '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630',
  email: 'dilip.palukuri@gmail.com',
  full_name: 'Super Admin Dilip',
  role: 'super_admin',
  is_active: true,
};

const admin = {
  id: '00de0997-dd11-4f44-be7c-efe0cba84a96',
  email: 'niranjan.emparala@gmail.com',
  full_name: 'Admin Niranjan',
  role: 'admin',
  is_active: true,
};

const counsellor = {
  id: '894006a1-ae0a-462f-a760-5b2b9d1cfc17',
  email: 'sandhya.erphub@gmail.com',
  full_name: 'Counsellor Sandhya',
  role: 'counsellor',
  is_active: true,
};

const trainer = {
  id: 't1000000-0000-4000-a000-000000000001',
  email: 'trainer@erphub.com',
  full_name: 'Trainer Ravi',
  role: 'trainer',
  is_active: true,
};

const student = {
  id: 's1000000-0000-4000-a000-000000000001',
  email: 'student@erphub.com',
  full_name: 'Student Kiran',
  role: 'student',
  is_active: true,
};

describe('Course Creation & Management API - Security & Permissions', () => {
  beforeEach(() => {
    store.reconcileAuthoritativeCourses();
    const adminInStore = store.users.find(
      (u) => u.id === admin.id || (u.email && u.email.toLowerCase() === admin.email.toLowerCase())
    );
    if (adminInStore) {
      adminInStore.is_active = true;
    }
  });

  it('Requirement 8: Rejects unauthenticated course creation with HTTP 401', async () => {
    const req = createAuthRequest('http://localhost/api/academics/courses', null, {
      method: 'POST',
      body: {
        course_name: 'SAP SuccessFactors',
        course_code: 'SAP-SF-001',
      },
    });

    const res = await postCoursesRoute(req);
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toContain('Unauthorized');
  });

  it('Requirement 8: Rejects unauthorized roles (counsellor, trainer, student) with HTTP 403', async () => {
    for (const actor of [counsellor, trainer, student]) {
      const req = createAuthRequest('http://localhost/api/academics/courses', actor, {
        method: 'POST',
        body: {
          course_name: `SAP Module by ${actor.role}`,
          course_code: `SAP-${actor.role.toUpperCase()}-001`,
        },
      });

      const res = await postCoursesRoute(req);
      expect(res.status).toBe(403);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain('Forbidden');
    }
  });

  it('Requirement 8: Rejects disabled/inactive administrator with HTTP 401/403', async () => {
    const inactiveAdmin = {
      id: 'inactive-admin-id-001',
      email: 'inactive.admin@erphub.com',
      full_name: 'Inactive Admin',
      role: 'admin',
      is_active: false,
    };
    const req = createAuthRequest('http://localhost/api/academics/courses', inactiveAdmin, {
      method: 'POST',
      body: {
        course_name: 'SAP Inactive Course',
        course_code: 'SAP-INACTIVE-01',
      },
    });

    const res = await postCoursesRoute(req);
    expect([401, 403]).toContain(res.status);
    const data = await res.json();
    expect(data.success).toBe(false);
  });

  it('Requirement 1 & 9: Super Admin creates a course successfully with HTTP 201 and single object', async () => {
    const req = createAuthRequest('http://localhost/api/academics/courses', superAdmin, {
      method: 'POST',
      body: {
        course_name: 'SAP SuccessFactors Employee Central',
        course_code: 'SAP-SF-EC-2026',
        description: 'Comprehensive SAP SuccessFactors EC certification course',
        duration_weeks: 12,
        category: 'SAP Cloud',
        price: 75000,
        status: 'Published',
        syllabus_url: 'https://storage.nextgen.com/syllabus/sap-sf-ec.pdf',
      },
    });

    const res = await postCoursesRoute(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.course).toBeDefined();
    expect(typeof data.course).toBe('object');
    expect(Array.isArray(data.course)).toBe(false);
    expect(data.course.course_code).toBe('SAP-SF-EC-2026');
    expect(data.course.course_name).toBe('SAP SuccessFactors Employee Central');
    expect(data.course.price).toBe(75000);
    expect(data.course.category).toBe('SAP Cloud');
    expect(data.course.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('Requirement 1 & 9: Admin creates a course successfully with HTTP 201', async () => {
    const req = createAuthRequest('http://localhost/api/academics/courses', admin, {
      method: 'POST',
      body: {
        course_name: 'SAP Ariba Procurement',
        course_code: 'SAP-ARIBA-2026',
        description: 'Hands-on SAP Ariba Sourcing and Procurement',
        duration_weeks: 8,
        category: 'SAP Cloud',
        price: 65000,
        status: 'Published',
      },
    });

    const res = await postCoursesRoute(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.course.course_code).toBe('SAP-ARIBA-2026');
  });

  it('Requirement 7: Prevents duplicate course code with HTTP 409', async () => {
    // Attempt to create course with duplicate code 'SAP FICO 101'
    const req = createAuthRequest('http://localhost/api/academics/courses', admin, {
      method: 'POST',
      body: {
        course_name: 'Another SAP FICO Course',
        course_code: 'SAP FICO 101',
      },
    });

    const res = await postCoursesRoute(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toContain('already exists');
  });

  it('Requirement 7: Prevents duplicate course name with HTTP 409', async () => {
    const req = createAuthRequest('http://localhost/api/academics/courses', admin, {
      method: 'POST',
      body: {
        course_name: 'SAP FICO PERSONAL TRAINING',
        course_code: 'SAP-FICO-UNIQUE-99',
      },
    });

    const res = await postCoursesRoute(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toContain('already exists');
  });

  it('Requirement 5: Updates course details via PATCH /api/academics/courses/[id]', async () => {
    const targetCourse = store.courses[0];
    const req = createAuthRequest(
      `http://localhost/api/academics/courses/${targetCourse.id}`,
      superAdmin,
      {
        method: 'PATCH',
        body: {
          description: 'Updated comprehensive training syllabus and mock labs.',
          price: 55000,
        },
      }
    );

    const res = await patchCourseDetailRoute(req, { params: Promise.resolve({ id: targetCourse.id }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.course.description).toBe('Updated comprehensive training syllabus and mock labs.');
    expect(data.course.price).toBe(55000);
  });

  it('Requirement 8 & 13: Prevents deleting course with active student or admission references', async () => {
    // Pick authoritative course with active admissions / students
    const courseWithAdmissions = store.courses.find((c) =>
      (store.admissions || []).some((a) => a.course_id === c.id || a.course_id === c.course_code)
    ) || store.courses[store.courses.length - 1];

    // Ensure it has at least one admission reference in store for this test
    if (!(store.admissions || []).some((a) => a.course_id === courseWithAdmissions.id)) {
      store.admissions.push({
        id: 'adm-test-ref-001',
        admission_number: 'ADM-2026-TEST',
        student_name: 'Test Student',
        course_id: courseWithAdmissions.id,
        course_fee: 50000,
        net_payable: 50000,
        paid_amount: 50000,
        payment_status: 'Paid',
        status: 'Confirmed',
        admission_date: new Date().toISOString().slice(0, 10),
      } as any);
    }

    const req = createAuthRequest(
      `http://localhost/api/academics/courses/${courseWithAdmissions.id}`,
      superAdmin,
      { method: 'DELETE' }
    );

    const res = await deleteCourseDetailRoute(req, {
      params: Promise.resolve({ id: courseWithAdmissions.id }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toContain('Cannot delete course');
    expect(data.error).toContain('active student, admission, batch, or financial references');
  });

  it('Requirement 13: Preserves all authoritative training courses on page refresh/reconcile', async () => {
    const courses = await getCourses();
    const codes = courses.map((c) => c.course_code);
    expect(codes).toContain('SAP FICO 101');
    expect(codes).toContain('SAP FICO 102');
    expect(codes).toContain('SAP MM 103');
    expect(codes).toContain('SAP ABAP 104');
  });
});
