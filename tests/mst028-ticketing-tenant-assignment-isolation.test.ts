import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as listTicketsGet } from '@/app/api/ticketing/route';
import { GET as ticketDetailGet, PATCH as ticketDetailPatch } from '@/app/api/ticketing/[id]/route';
import { GET as studentTicketsGet, POST as studentTicketsPost } from '@/app/api/students/[id]/tickets/route';
import {
  canActorAccessTicket,
  getAuthorizedConsultantStudentIds,
} from '@/lib/services/ticketing-service';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { Admission, Student, StudentDoubt, UserProfile } from '@/types';

function makeRequest(
  url: string,
  method: 'GET' | 'POST' | 'PATCH',
  user?: UserProfile,
  body?: unknown
): NextRequest {
  const headers: Record<string, string> = {};
  if (user) {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = encodeURIComponent(
      JSON.stringify({
        id: user.id,
        email: user.email,
        role: user.role,
        tenant_id: user.tenant_id,
        is_active: user.is_active,
        iat: nowSec,
        exp: nowSec + 3600,
        jti: `mst028-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
      })
    );
    headers.cookie = `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
  }
  const init: any = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new NextRequest(url, init);
}

describe('MST-028 — Ticketing Tenant & Assignment Isolation (STU-004, TKT-001)', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedAdmissions: Admission[];
  let savedDoubts: StudentDoubt[];
  let savedDashProfiles: any[];

  const adminA: UserProfile = {
    id: 'mst028-admin-a',
    email: 'admin-a@mst028.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const adminB: UserProfile = {
    id: 'mst028-admin-b',
    email: 'admin-b@mst028.local',
    full_name: 'Admin B',
    role: 'admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const superAdminB: UserProfile = {
    id: 'mst028-super-b',
    email: 'super-b@mst028.local',
    full_name: 'Super B',
    role: 'super_admin',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedConsultantA: UserProfile = {
    id: 'mst028-cons-assigned',
    email: 'cons-a@mst028.local',
    full_name: 'Assigned Consultant',
    role: 'consultant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedConsultantA: UserProfile = {
    id: 'mst028-cons-unassigned',
    email: 'cons-u@mst028.local',
    full_name: 'Unassigned Consultant',
    role: 'consultant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const crossTenantConsultantB: UserProfile = {
    id: 'mst028-cons-b',
    email: 'cons-b@mst028.local',
    full_name: 'Consultant B',
    role: 'consultant',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const assignedCounsellorA: UserProfile = {
    id: 'mst028-couns-assigned',
    email: 'couns-a@mst028.local',
    full_name: 'Assigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const unassignedCounsellorA: UserProfile = {
    id: 'mst028-couns-unassigned',
    email: 'couns-u@mst028.local',
    full_name: 'Unassigned Counsellor',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentAUser: UserProfile = {
    id: 'mst028-stu-user-a',
    email: 'collision@mst028.local',
    full_name: 'Student A',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentImpostor: UserProfile = {
    id: 'mst028-stu-impostor',
    email: 'collision@mst028.local',
    full_name: 'Impostor',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentA: Student = {
    id: 'mst028-stu-a',
    tenant_id: 'tenant-alpha',
    user_id: studentAUser.id,
    email: studentAUser.email,
    full_name: 'Student A',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst028-course-a',
    admission_id: 'mst028-adm-a',
    created_at: now,
    updated_at: now,
  } as Student;

  const studentB: Student = {
    id: 'mst028-stu-b',
    tenant_id: 'tenant-beta',
    user_id: 'mst028-stu-user-b',
    email: 'stu-b@mst028.local',
    full_name: 'Student B',
    course_id: 'mst028-course-b',
    created_at: now,
    updated_at: now,
  } as Student;

  const admissionA: Admission = {
    id: 'mst028-adm-a',
    tenant_id: 'tenant-alpha',
    counsellor_id: assignedCounsellorA.id,
    course_id: 'mst028-course-a',
  } as Admission;

  const ticketA: StudentDoubt = {
    id: 'mst028-tkt-a',
    ticket_number: 'TIC-2001',
    student_id: studentA.id,
    student_name: studentA.full_name,
    admission_number: 'ADM-MST028-A',
    course_id: 'mst028-course-a',
    course_name: 'SAP FICO',
    assigned_to_id: assignedConsultantA.id,
    title: 'Alpha ticket',
    description: 'Alpha issue',
    category: 'General Query',
    priority: 'Medium',
    status: 'Open',
    messages: [],
    status_history: [],
    created_at: now,
    updated_at: now,
  } as StudentDoubt;

  const ticketB: StudentDoubt = {
    id: 'mst028-tkt-b',
    ticket_number: 'TIC-2002',
    student_id: studentB.id,
    student_name: studentB.full_name,
    admission_number: 'ADM-MST028-B',
    course_id: 'mst028-course-b',
    course_name: 'SAP MM',
    assigned_to_id: crossTenantConsultantB.id,
    title: 'Beta ticket',
    description: 'Beta issue',
    category: 'General Query',
    priority: 'High',
    status: 'Open',
    messages: [],
    status_history: [],
    created_at: now,
    updated_at: now,
  } as StudentDoubt;

  beforeEach(() => {
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedAdmissions = [...store.admissions];
    savedDoubts = [...store.doubts];
    savedDashProfiles = [...(store.studentDashboardProfiles || [])];

    store.users = [
      adminA,
      adminB,
      superAdminB,
      assignedConsultantA,
      unassignedConsultantA,
      crossTenantConsultantB,
      assignedCounsellorA,
      unassignedCounsellorA,
      studentAUser,
      studentImpostor,
    ];
    store.students = [studentA, studentB];
    store.admissions = [admissionA];
    store.doubts = [{ ...ticketA }, { ...ticketB }];
    store.studentDashboardProfiles = [
      {
        id: 'mst028-dash-a',
        student_id: studentA.id,
        tenant_id: 'tenant-alpha',
        consultant_id: assignedConsultantA.id,
        whatsapp_same_as_mobile: true,
        created_at: now,
        updated_at: now,
      },
      // Cross-tenant spoofed profile assignment referencing tenant-beta student
      {
        id: 'mst028-dash-b',
        student_id: studentB.id,
        tenant_id: 'tenant-beta',
        consultant_id: assignedConsultantA.id,
        whatsapp_same_as_mobile: true,
        created_at: now,
        updated_at: now,
      },
    ];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
    store.admissions = savedAdmissions;
    store.doubts = savedDoubts;
    store.studentDashboardProfiles = savedDashProfiles;
  });

  it('scopes getAuthorizedConsultantStudentIds strictly to actor tenant', async () => {
    const ids = await getAuthorizedConsultantStudentIds(assignedConsultantA);
    expect(ids.has(studentA.id)).toBe(true);
    expect(ids.has(studentB.id)).toBe(false);
  });

  it('denies cross-tenant access in canActorAccessTicket for admin, super_admin, and consultant', () => {
    const emptySet = new Set<string>();
    expect(canActorAccessTicket(adminB, ticketA, emptySet, 'tenant-alpha')).toBe(false);
    expect(canActorAccessTicket(superAdminB, ticketA, emptySet, 'tenant-alpha')).toBe(false);
    expect(
      canActorAccessTicket(crossTenantConsultantB, ticketA, new Set([studentA.id]), 'tenant-alpha')
    ).toBe(false);
    // Fail closed when tenant is explicitly null (unresolved)
    expect(canActorAccessTicket(adminA, ticketA, emptySet, null)).toBe(false);
    // Allow same-tenant admin and assigned consultant
    expect(canActorAccessTicket(adminA, ticketA, emptySet, 'tenant-alpha')).toBe(true);
    expect(
      canActorAccessTicket(assignedConsultantA, ticketA, new Set([studentA.id]), 'tenant-alpha')
    ).toBe(true);
  });

  it('isolates /api/ticketing list and summary counts by tenant and assignment', async () => {
    const resA = await listTicketsGet(makeRequest('http://localhost:3000/api/ticketing', 'GET', adminA));
    expect(resA.status).toBe(200);
    const bodyA = await resA.json();
    expect(bodyA.tickets.map((t: any) => t.id)).toEqual([ticketA.id]);
    expect(bodyA.summary.total).toBe(1);

    const resB = await listTicketsGet(
      makeRequest('http://localhost:3000/api/ticketing', 'GET', superAdminB)
    );
    expect(resB.status).toBe(200);
    const bodyB = await resB.json();
    expect(bodyB.tickets.map((t: any) => t.id)).toEqual([ticketB.id]);

    const resUnassigned = await listTicketsGet(
      makeRequest('http://localhost:3000/api/ticketing', 'GET', unassignedConsultantA)
    );
    expect(resUnassigned.status).toBe(200);
    const bodyUnassigned = await resUnassigned.json();
    expect(bodyUnassigned.tickets).toHaveLength(0);
    expect(bodyUnassigned.summary.total).toBe(0);
  });

  it('denies cross-tenant and unassigned access on /api/ticketing/[id] GET and PATCH', async () => {
    const pA = { params: Promise.resolve({ id: ticketA.id }) };
    expect(
      (await ticketDetailGet(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'GET', adminB), pA)).status
    ).toBe(403);
    expect(
      (await ticketDetailGet(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'GET', superAdminB), pA)).status
    ).toBe(403);
    expect(
      (await ticketDetailPatch(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'PATCH', unassignedConsultantA, { action: 'reply', message: 'nope' }), pA)).status
    ).toBe(403);

    // Malformed / array JSON body rejected with 400
    expect(
      (await ticketDetailPatch(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'PATCH', adminA, '{bad'), pA)).status
    ).toBe(400);
    expect(
      (await ticketDetailPatch(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'PATCH', adminA, ['arr']), pA)).status
    ).toBe(400);

    // Same-tenant assigned consultant allowed
    expect(
      (await ticketDetailGet(makeRequest(`http://localhost:3000/api/ticketing/${ticketA.id}`, 'GET', assignedConsultantA), pA)).status
    ).toBe(200);
  });

  it('enforces student ownership, email-collision protection, and staff scope on /api/students/[id]/tickets', async () => {
    const pA = { params: Promise.resolve({ id: studentA.id }) };

    // Anonymous denied
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET'), pA)).status
    ).toBe(401);

    // Student email-collision impostor denied; rightful student allowed
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', studentImpostor), pA)).status
    ).toBe(403);
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', studentAUser), pA)).status
    ).toBe(200);

    // Cross-tenant admin & super_admin denied
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', adminB), pA)).status
    ).toBe(403);
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', superAdminB), pA)).status
    ).toBe(403);

    // Unassigned counsellor denied; assigned counsellor allowed
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', unassignedCounsellorA), pA)).status
    ).toBe(403);
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', assignedCounsellorA), pA)).status
    ).toBe(200);

    // Unassigned consultant denied; assigned consultant allowed
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', unassignedConsultantA), pA)).status
    ).toBe(403);
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'GET', assignedConsultantA), pA)).status
    ).toBe(200);

    // Cross-tenant consultant denied on student B even if profile mistakenly referenced
    const pB = { params: Promise.resolve({ id: studentB.id }) };
    expect(
      (await studentTicketsGet(makeRequest(`http://localhost:3000/api/students/${studentB.id}/tickets`, 'GET', assignedConsultantA), pB)).status
    ).toBe(403);

    // Malformed / array JSON body rejected with 400 on POST
    expect(
      (await studentTicketsPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'POST', studentAUser, '{bad'), pA)).status
    ).toBe(400);
    expect(
      (await studentTicketsPost(makeRequest(`http://localhost:3000/api/students/${studentA.id}/tickets`, 'POST', studentAUser, ['arr']), pA)).status
    ).toBe(400);
  });
});
