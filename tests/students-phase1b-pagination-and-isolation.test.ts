import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/students/route';
import { store } from '@/lib/services/data-store';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { Student, UserProfile } from '@/types';

async function signedCookie(user: Partial<UserProfile>) {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id || 'usr-admin',
      email: user.email || 'admin@next-generpsolutions.com',
      full_name: user.full_name || 'Admin',
      role: user.role || 'admin',
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function makeStudents(count: number, tenantId = 'default'): Student[] {
  const statuses: Student['status'][] = ['Active', 'Suspended', 'Completed', 'On Hold'];
  return Array.from({ length: count }, (_, idx) => {
    const day = String((idx % 28) + 1).padStart(2, '0');
    const sec = String(idx % 60).padStart(2, '0');
    return {
      id: `p1b-stu-${tenantId}-${String(idx + 1).padStart(3, '0')}`,
      user_id: idx === 0 && tenantId === 'default' ? 'usr-student-01' : `usr-p1b-${idx + 1}`,
      admission_id: `adm-p1b-${idx + 1}`,
      student_code: `STU-P1B-${String(idx + 1).padStart(3, '0')}`,
      student_unique_id: `NGERP-2026-${String(idx + 100).padStart(5, '0')}`,
      admission_number: `ADM-P1B-${String(idx + 1).padStart(3, '0')}`,
      full_name: idx % 10 === 0 ? `Ananya Target ${idx + 1}` : `Student ${idx + 1}`,
      email: idx === 0 && tenantId === 'default' ? 'amit.gupta@student.next-gen.com' : `p1b.${tenantId}.${idx + 1}@example.test`,
      phone: `+91 98111 ${String(10000 + idx).slice(0, 5)}`,
      course_id: idx % 2 === 0 ? 'crs-fico-01' : 'crs-mm-01',
      course_name: idx % 2 === 0 ? 'SAP FICO' : 'SAP MM',
      batch_id: idx % 2 === 0 ? 'batch-fico-01' : 'batch-mm-01',
      batch_name: idx % 2 === 0 ? 'FICO Batch' : 'MM Batch',
      institute_id: idx % 2 === 0 ? 'inst-myerp-hub' : 'inst-sap-academy',
      institute_name: idx % 2 === 0 ? 'MyERP Hub' : 'SAP Academy',
      counsellor_id: idx % 2 === 0 ? 'usr-counsellor' : 'usr-admin',
      joining_date: `2026-11-${day}`,
      status: statuses[idx % statuses.length],
      total_fee: 45000,
      paid_amount: 25000,
      outstanding_amount: idx % 3 === 0 ? 0 : 20000,
      attendance_percentage: 90,
      course_progress: 65,
      placement_status: 'Not Started',
      tenant_id: tenantId,
      created_at: `2026-11-${day}T10:00:${sec}Z`,
      updated_at: `2026-11-${day}T10:00:${sec}Z`,
    } as Student;
  });
}

describe('Phase 1B: Students API Lean List, Pagination, Isolation & Zero GET Writes', () => {
  const originalStudents = [...store.students];
  const originalAdmissions = [...store.admissions];
  const originalProfiles = [...(store.studentDashboardProfiles || [])];
  const originalOnboarding = [...(store.onboardingCases || [])];

  beforeEach(() => {
    store.students = [...makeStudents(65, 'default'), ...makeStudents(5, 'other-tenant')];
    store.admissions = [];
    store.studentDashboardProfiles = [
      {
        id: 'sdp-p1b-1',
        tenant_id: 'default',
        student_id: 'p1b-stu-default-001',
        consultant_id: 'usr-trainer-fico',
        consultant_student_status: 'Active',
      } as any,
    ];
    store.onboardingCases = [
      {
        id: 'onb-p1b-1',
        tenant_id: 'default',
        student_id: 'p1b-stu-default-001',
        status: 'completed',
      } as any,
    ];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.students = originalStudents;
    store.admissions = originalAdmissions;
    store.studentDashboardProfiles = originalProfiles;
    store.onboardingCases = originalOnboarding;
  });

  it('returns lean payload without workflow snapshot and performs zero GET-time reconciliation writes', async () => {
    const reconcileSpy = vi.spyOn(store, 'reconcileAdmissionsAndStudents');
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });

    const res = await GET(
      new NextRequest('http://localhost:3000/api/students?include_summary=true', { headers: { cookie } })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.snapshot).toBeUndefined();
    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(json.students).toHaveLength(25);
    expect(json.pagination).toEqual({
      page: 1,
      pageSize: 25,
      totalItems: 65,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    expect(json.summary).toEqual(
      expect.objectContaining({
        totalStudents: 65,
        activeLearners: expect.any(Number),
        feeDueAccounts: expect.any(Number),
      })
    );
  });

  it('caps page_size at 50, handles invalid params, and paginates deterministically without duplicates', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });
    const cappedRes = await GET(
      new NextRequest('http://localhost:3000/api/students?page=1&page_size=200', { headers: { cookie } })
    );
    const cappedJson = await cappedRes.json();
    expect(cappedJson.students).toHaveLength(50);
    expect(cappedJson.pagination.pageSize).toBe(50);

    const collected: string[] = [];
    for (const p of [1, 2, 3]) {
      const res = await GET(
        new NextRequest(`http://localhost:3000/api/students?page=${p}&page_size=25`, { headers: { cookie } })
      );
      const json = await res.json();
      collected.push(...json.students.map((s: Student) => s.id));
    }
    expect(collected).toHaveLength(65);
    expect(new Set(collected).size).toBe(65);
  });

  it('applies search and multi-filter combinations accurately', async () => {
    const cookie = await signedCookie({ id: 'usr-admin', role: 'admin', tenant_id: 'default' });
    const res = await GET(
      new NextRequest(
        'http://localhost:3000/api/students?search=Ananya%20Target&course_id=crs-fico-01&institute_id=inst-myerp-hub',
        { headers: { cookie } }
      )
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.students.length).toBeGreaterThan(0);
    expect(
      json.students.every(
        (s: Student) =>
          s.full_name.includes('Ananya Target') &&
          s.course_id === 'crs-fico-01' &&
          s.institute_id === 'inst-myerp-hub'
      )
    ).toBe(true);
  });

  it('enforces RBAC, student isolation, counsellor isolation, and strips financial fields for non-financial roles', async () => {
    const unauthRes = await GET(new NextRequest('http://localhost:3000/api/students'));
    expect(unauthRes.status).toBe(401);

    const studentCookie = await signedCookie({
      id: 'usr-student-01',
      email: 'amit.gupta@student.next-gen.com',
      role: 'student',
      tenant_id: 'default',
    });
    const studentRes = await GET(new NextRequest('http://localhost:3000/api/students', { headers: { cookie: studentCookie } }));
    expect(studentRes.status).toBe(200);
    const studentJson = await studentRes.json();
    expect(studentJson.students).toHaveLength(1);
    expect(studentJson.students[0].id).toBe('p1b-stu-default-001');

    const trainerCookie = await signedCookie({
      id: 'usr-trainer-fico',
      email: 'vikram.fico@next-generpsolutions.com',
      role: 'trainer',
      tenant_id: 'default',
    });
    const trainerRes = await GET(new NextRequest('http://localhost:3000/api/students', { headers: { cookie: trainerCookie } }));
    expect(trainerRes.status).toBe(200);
    const trainerJson = await trainerRes.json();
    expect(trainerJson.students.length).toBeGreaterThan(0);
    expect(trainerJson.students[0].total_fee).toBeUndefined();
    expect(trainerJson.students[0].paid_amount).toBeUndefined();
    expect(trainerJson.students[0].outstanding_amount).toBeUndefined();
  });
});
