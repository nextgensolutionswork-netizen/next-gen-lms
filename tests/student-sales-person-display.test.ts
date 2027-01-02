import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as listStudentsRoute } from '@/app/api/students/route';
import { GET as getStudentDetailRoute } from '@/app/api/students/[id]/route';
import { formatStudentSalesPerson } from '@/lib/utils/student-export';
import type { Admission, Student, UserProfile } from '@/types';

function createAuthRequest(url: string, user: UserProfile): NextRequest {
  const headers = new Headers();
  const existing = store.users.find((u) => u.id === user.id);
  if (!existing) store.users.push(user);
  else Object.assign(existing, user);

  const cookiePayload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      is_active: user.is_active !== false,
      tenant_id: user.tenant_id || 'default',
      institute_id: user.institute_id ?? null,
    })
  );
  const sig = generateAuthCookieSignatureSync(cookiePayload);
  headers.set('cookie', `${AUTH_COOKIE_NAME}=${cookiePayload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`);
  const req = new NextRequest(url, { method: 'GET', headers });
  req.cookies.set(AUTH_COOKIE_NAME, cookiePayload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

const adminUser: UserProfile = {
  id: 'sp-admin-1',
  tenant_id: 'default',
  email: 'sp.admin@next-generpsolutions.com',
  full_name: 'Admin User',
  role: 'admin',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const otherTenantAdmin: UserProfile = {
  id: 'sp-admin-t2',
  tenant_id: 'tenant-other',
  email: 'sp.admin.t2@next-generpsolutions.com',
  full_name: 'Other Tenant Admin',
  role: 'admin',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const radhikaProfile: UserProfile = {
  id: 'sp-counsellor-radhika',
  tenant_id: 'default',
  email: 'radhika.sp@next-generpsolutions.com',
  full_name: 'Radhika Jadhav',
  role: 'counsellor',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Student Directory Sales Person Resolution', () => {
  beforeEach(() => {
    store.users = [adminUser, otherTenantAdmin, radhikaProfile];
    store.admissions = [
      {
        id: 'adm-sp-1',
        tenant_id: 'default',
        admission_number: 'ADM-SP-001',
        student_name: 'Rahul Bagudam',
        counsellor_id: radhikaProfile.id,
        counsellor_name: undefined, // Simulates NULL counsellor_name in DB
        course_id: 'crs-fico-01',
        status: 'Confirmed',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as unknown as Admission,
      {
        id: 'adm-sp-2',
        tenant_id: 'default',
        admission_number: 'ADM-SP-002',
        student_name: 'Stored Name Student',
        counsellor_id: 'non-existent-id',
        counsellor_name: 'Stored Fallback Sales',
        course_id: 'crs-fico-01',
        status: 'Confirmed',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as unknown as Admission,
      {
        id: 'adm-sp-3',
        tenant_id: 'default',
        admission_number: 'ADM-SP-003',
        student_name: 'Unassigned Student',
        counsellor_id: undefined,
        counsellor_name: undefined,
        course_id: 'crs-fico-01',
        status: 'Confirmed',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as unknown as Admission,
    ];

    store.students = [
      {
        id: 'stu-sp-1',
        tenant_id: 'default',
        admission_id: 'adm-sp-1',
        admission_number: 'ADM-SP-001',
        student_code: 'STU-SP-001',
        full_name: 'Rahul Bagudam',
        email: 'rahul.b@example.com',
        phone: '+91 9000000011',
        course_id: 'crs-fico-01',
        status: 'Active',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as Student,
      {
        id: 'stu-sp-2',
        tenant_id: 'default',
        admission_id: 'adm-sp-2',
        admission_number: 'ADM-SP-002',
        student_code: 'STU-SP-002',
        full_name: 'Stored Name Student',
        email: 'stored@example.com',
        phone: '+91 9000000012',
        course_id: 'crs-fico-01',
        status: 'Active',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as Student,
      {
        id: 'stu-sp-3',
        tenant_id: 'default',
        admission_id: 'adm-sp-3',
        admission_number: 'ADM-SP-003',
        student_code: 'STU-SP-003',
        full_name: 'Unassigned Student',
        email: 'unassigned@example.com',
        phone: '+91 9000000013',
        course_id: 'crs-fico-01',
        status: 'Active',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as Student,
    ];
  });

  it('resolves profiles.full_name when counsellor_id is valid and counsellor_name is NULL', async () => {
    const listRes = await listStudentsRoute(
      createAuthRequest('http://localhost/api/students?page=1&page_size=25', adminUser)
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    const rahul = listJson.students.find((s: Student) => s.id === 'stu-sp-1');
    expect(rahul.counsellor_name).toBe('Radhika Jadhav');
    expect(formatStudentSalesPerson(rahul.counsellor_name)).toBe('Radhika Jadhav');

    const detailRes = await getStudentDetailRoute(
      createAuthRequest('http://localhost/api/students/stu-sp-1', adminUser),
      { params: Promise.resolve({ id: 'stu-sp-1' }) }
    );
    expect(detailRes.status).toBe(200);
    const detailJson = await detailRes.json();
    expect(detailJson.student.counsellor_name).toBe('Radhika Jadhav');
  });

  it('falls back to admissions.counsellor_name and displays — when missing', async () => {
    const listRes = await listStudentsRoute(
      createAuthRequest('http://localhost/api/students?page=1&page_size=25', adminUser)
    );
    const listJson = await listRes.json();

    const stored = listJson.students.find((s: Student) => s.id === 'stu-sp-2');
    expect(stored.counsellor_name).toBe('Stored Fallback Sales');
    expect(formatStudentSalesPerson(stored.counsellor_name)).toBe('Stored Fallback Sales');

    const unassigned = listJson.students.find((s: Student) => s.id === 'stu-sp-3');
    expect(unassigned.counsellor_name).toBeUndefined();
    expect(formatStudentSalesPerson(unassigned.counsellor_name)).toBe('—');
  });

  it('enforces role and tenant isolation', async () => {
    const counsellorRes = await listStudentsRoute(
      createAuthRequest('http://localhost/api/students?page=1&page_size=25', radhikaProfile)
    );
    expect(counsellorRes.status).toBe(200);
    const counsellorJson = await counsellorRes.json();
    expect(counsellorJson.students.map((s: Student) => s.id)).toEqual(['stu-sp-1']);

    const crossTenantRes = await listStudentsRoute(
      createAuthRequest('http://localhost/api/students?page=1&page_size=25', otherTenantAdmin)
    );
    expect(crossTenantRes.status).toBe(200);
    const crossTenantJson = await crossTenantRes.json();
    expect(crossTenantJson.students).toHaveLength(0);
  });
});
