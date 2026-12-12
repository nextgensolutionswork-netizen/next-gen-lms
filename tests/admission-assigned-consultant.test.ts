import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  generateAuthCookieSignatureSync,
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
} from '@/lib/security/auth-cookie';
import { GET as getConsultantsRoute } from '@/app/api/consultants/route';
import { POST as postAdmissionRoute } from '@/app/api/admissions/route';
import { getStudentDashboardProfile } from '@/lib/services/student-dashboard-service';
import type { UserProfile } from '@/types';

function createAuthRequest(
  url: string,
  user: UserProfile,
  options?: { method?: string; body?: any }
): NextRequest {
  const method = options?.method || 'GET';
  const urlObj = new URL(url);
  const headers = new Headers();
  headers.set('origin', urlObj.origin);
  if (options?.body) {
    headers.set('Content-Type', 'application/json');
  }

  const existing = store.users.find((u) => u.id === user.id);
  if (!existing) {
    store.users.push(user);
  } else {
    Object.assign(existing, user);
  }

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
  const signature = generateAuthCookieSignatureSync(cookiePayload);
  headers.set('cookie', `${AUTH_COOKIE_NAME}=${cookiePayload}; ${AUTH_SIG_COOKIE_NAME}=${signature}`);

  const req = new NextRequest(url, {
    method,
    headers,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });
  req.cookies.set(AUTH_COOKIE_NAME, cookiePayload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, signature);
  return req;
}

describe('Admission Modal Assigned Consultant Field & Persistence', () => {
  const counsellorUser: UserProfile = {
    id: 'usr-counsellor-adm-con-01',
    email: 'counsellor.con@example.com',
    full_name: 'Counsellor Tester',
    role: 'counsellor',
    is_active: true,
    tenant_id: 'default',
    institute_id: undefined,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const ficoConsultant: UserProfile = {
    id: 'usr-consultant-fico-01',
    email: 'greeshma.con@example.com',
    full_name: 'Greeshma Sai Jyesta',
    role: 'consultant',
    is_active: true,
    tenant_id: 'default',
    institute_id: undefined,
    assigned_course_ids: ['c1000000-0000-4000-a000-000000000101'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const abapConsultant: UserProfile = {
    id: 'usr-consultant-abap-01',
    email: 'abap.con@example.com',
    full_name: 'ABAP Consultant',
    role: 'consultant',
    is_active: true,
    tenant_id: 'default',
    institute_id: undefined,
    assigned_course_ids: ['c1000000-0000-4000-a000-000000000104'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    store.hydrateFromDisk();
    store.reconcileAuthoritativeCourses();
  });

  it('allows counsellors to fetch eligible consultants scoped by course_id', async () => {
    store.users.push(ficoConsultant, abapConsultant);

    const res = await getConsultantsRoute(
      createAuthRequest(
        'http://localhost:3000/api/consultants?course_id=c1000000-0000-4000-a000-000000000101',
        counsellorUser
      )
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    const ids = json.consultants.map((c: any) => c.id);
    expect(ids).toContain(ficoConsultant.id);
    expect(ids).not.toContain(abapConsultant.id);
  });

  it('persists assigned consultant onto admission, student, and student dashboard profile on POST /api/admissions', async () => {
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const res = await postAdmissionRoute(
      createAuthRequest('http://localhost:3000/api/admissions', counsellorUser, {
        method: 'POST',
        body: {
          student_name: `Consultant Test Student ${unique}`,
          phone: '9876543210',
          email: `stu.${unique}@example.com`,
          dob: '1999-05-15',
          gender: 'Male',
          address: '101 Jubilee Hills',
          city: 'Hyderabad',
          state: 'Telangana',
          state_code: '36',
          education: 'B.Tech',
          experience_years: 2,
          current_employment_status: 'Employed',
          course_id: 'c1000000-0000-4000-a000-000000000101',
          training_mode: 'Hybrid',
          admission_date: '2026-12-12',
          course_fee: 35000,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: counsellorUser.id,
          consultant_id: ficoConsultant.id,
          consultant_name: 'Client Override Name',
        },
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.result.admission.consultant_id).toBe(ficoConsultant.id);
    expect(json.result.admission.consultant_name).toBe('Greeshma Sai Jyesta');
    expect(json.result.student.consultant_id).toBe(ficoConsultant.id);

    const profile = await getStudentDashboardProfile(json.result.student.id, 'default');
    expect(profile.consultant_id).toBe(ficoConsultant.id);
    expect(profile.consultant_name).toBe('Greeshma Sai Jyesta');
  });

  it('rejects assigning a consultant who is not assigned to the selected course', async () => {
    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const res = await postAdmissionRoute(
      createAuthRequest('http://localhost:3000/api/admissions', counsellorUser, {
        method: 'POST',
        body: {
          student_name: `Mismatch Consultant Student ${unique}`,
          phone: '9876543211',
          email: `mismatch.${unique}@example.com`,
          dob: '1999-05-15',
          gender: 'Male',
          address: '101 Jubilee Hills',
          city: 'Hyderabad',
          state: 'Telangana',
          state_code: '36',
          education: 'B.Tech',
          experience_years: 1,
          current_employment_status: 'Employed',
          course_id: 'c1000000-0000-4000-a000-000000000101',
          training_mode: 'Hybrid',
          admission_date: '2026-12-12',
          course_fee: 35000,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: counsellorUser.id,
          consultant_id: abapConsultant.id,
        },
      })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/consultant/i);
  });

  it('renders Assigned Consultant dropdown in NewAdmissionModal using fetchAuthoritativeConsultants', () => {
    const modalSource = fs.readFileSync(
      path.join(process.cwd(), 'components/admissions/new-admission-modal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain('Assigned Consultant');
    expect(modalSource).toContain('fetchAuthoritativeConsultants');
    expect(modalSource).toContain('consultant_id');
  });
});
