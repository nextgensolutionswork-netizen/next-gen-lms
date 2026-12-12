import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  getEligibleConsultants,
  isEligibleConsultant,
  fetchAuthoritativeConsultants,
} from '@/lib/services/consultant-service';
import {
  getStudentDashboardProfile,
  upsertStudentDashboardProfile,
} from '@/lib/services/student-dashboard-service';
import type { UserProfile } from '@/types';

const makeUser = (overrides: Partial<UserProfile> & Record<string, any> = {}): UserProfile => ({
  id: '00000000-0000-0000-0000-000000000101',
  email: 'consultant@institute.edu',
  full_name: 'Kiran Kumar',
  role: 'consultant',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-myerp-hub',
  allowed_institutes: [],
  tenant_wide_access: false,
  assigned_course_ids: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe('Assigned Consultant Dropdown & Persistence', () => {
  beforeEach(() => {
    store.hydrateFromDisk();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns active eligible consultants with real name, designation, and specialization', () => {
    const users: UserProfile[] = [
      makeUser({
        id: 'c-1',
        email: 'kiran@inst.edu',
        full_name: 'Kiran Kumar',
        role: 'consultant',
        assigned_course_ids: ['crs-fico-01'],
      }),
      makeUser({
        id: 'c-2',
        email: 'anita@inst.edu',
        full_name: 'Anita Rao',
        role: 'trainer',
        designation: 'Principal SAP Architect',
        specialization: 'SAP S/4HANA MM',
      } as any),
    ];

    const result = getEligibleConsultants(users, {
      tenant: 'default',
      instituteId: 'inst-myerp-hub',
      courseNamesById: { 'crs-fico-01': 'SAP S/4HANA FICO' },
    });

    expect(result).toHaveLength(2);
    expect(result[0].full_name).toBe('Anita Rao');
    expect(result[0].designation).toBe('Principal SAP Architect');
    expect(result[0].specialization).toBe('SAP S/4HANA MM');
    expect(result[0].display_label).toContain('Anita Rao');
    expect(result[0].display_label).toContain('Principal SAP Architect');
    expect(result[0].display_label).toContain('SAP S/4HANA MM');

    expect(result[1].full_name).toBe('Kiran Kumar');
    expect(result[1].designation).toBe('Consultant');
    expect(result[1].specialization).toBe('SAP S/4HANA FICO');
  });

  it('excludes deactivated, soft-deleted, unauthorized, and demo users', () => {
    const users: UserProfile[] = [
      makeUser({ id: 'active-1', email: 'active@inst.edu', full_name: 'Real Consultant' }),
      makeUser({
        id: 'inactive-1',
        email: 'inactive@inst.edu',
        full_name: 'Deactivated User',
        is_active: false,
      }),
      makeUser({
        id: 'inactive-status',
        email: 'inactivestatus@inst.edu',
        full_name: 'Status Deactivated',
        status: 'Deactivated',
      }),
      makeUser({
        id: 'deleted-1',
        email: 'deleted@inst.edu',
        full_name: 'Deleted User',
        deleted_at: '2026-12-01T00:00:00Z',
      } as any),
      makeUser({
        id: 'deleted-status',
        email: 'deletedstatus@inst.edu',
        full_name: 'Status Deleted',
        status: 'Deleted',
      }),
      makeUser({
        id: 'unauth-counsellor',
        email: 'sales@inst.edu',
        full_name: 'Sales Counsellor',
        role: 'counsellor',
      }),
      makeUser({
        id: 'unauth-student',
        email: 'student@inst.edu',
        full_name: 'Student User',
        role: 'student',
      }),
      makeUser({
        id: 'opted-out',
        email: 'optout@inst.edu',
        full_name: 'Opted Out Admin',
        role: 'admin',
        can_act_as_consultant: false,
      } as any),
      makeUser({
        id: 'usr-superadmin',
        email: 'rajesh.sharma@next-generpsolutions.com',
        full_name: 'Rajesh Sharma (Director)',
        role: 'super_admin',
      }),
      makeUser({
        id: 'usr-admin',
        email: 'priya.nair@next-generpsolutions.com',
        full_name: 'Priya Nair (Operations Head)',
        role: 'admin',
      }),
      makeUser({
        id: 'usr-trainer',
        email: 'vikram.rao@next-generpsolutions.com',
        full_name: 'Vikram Rao (SAP FICO Lead)',
        role: 'trainer',
      }),
      makeUser({
        id: 'usr-trainer-02',
        email: 'neha.patel@next-generpsolutions.com',
        full_name: 'Neha Patel (SAP MM Lead)',
        role: 'trainer',
      }),
    ];

    const result = getEligibleConsultants(users, {
      tenant: 'default',
      instituteId: 'inst-myerp-hub',
    });

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('active-1');
    expect(isEligibleConsultant(users[1])).toBe(false);
    expect(isEligibleConsultant(users[3])).toBe(false);
  });

  it('enforces tenant and institute isolation and course-based filtering', () => {
    const users: UserProfile[] = [
      makeUser({
        id: 'c-inst-a-fico',
        email: 'a-fico@inst.edu',
        full_name: 'FICO Consultant A',
        tenant_id: 'default',
        institute_id: 'inst-a',
        assigned_course_ids: ['crs-fico'],
      }),
      makeUser({
        id: 'c-inst-a-mm',
        email: 'a-mm@inst.edu',
        full_name: 'MM Consultant A',
        tenant_id: 'default',
        institute_id: 'inst-a',
        assigned_course_ids: ['crs-mm'],
      }),
      makeUser({
        id: 'c-inst-b',
        email: 'b@inst.edu',
        full_name: 'Institute B Consultant',
        tenant_id: 'default',
        institute_id: 'inst-b',
      }),
      makeUser({
        id: 'c-other-tenant',
        email: 'other@tenant.edu',
        full_name: 'Other Tenant Consultant',
        tenant_id: 'tenant-xyz',
        institute_id: 'inst-a',
      }),
      makeUser({
        id: 'c-unrestricted',
        email: 'unrestricted@inst.edu',
        full_name: 'Unrestricted Consultant',
        role: 'consultant',
        tenant_id: 'default',
        institute_id: undefined,
      }),
      makeUser({
        id: 'c-super',
        email: 'super@inst.edu',
        full_name: 'Tenant Super Admin',
        role: 'super_admin',
        tenant_id: 'default',
        institute_id: undefined,
      }),
    ];

    const result = getEligibleConsultants(users, {
      tenant: 'default',
      instituteId: 'inst-a',
      courseId: 'crs-fico',
    });

    const ids = result.map((r) => r.id);
    expect(ids).toContain('c-inst-a-fico');
    expect(ids).toContain('c-unrestricted');
    expect(ids).not.toContain('c-super');
    expect(ids).not.toContain('c-inst-a-mm');
    expect(ids).not.toContain('c-inst-b');
    expect(ids).not.toContain('c-other-tenant');
  });

  it('saves consultant assignment and persists across subsequent profile reads', async () => {
    const actor = makeUser({
      id: 'admin-actor',
      email: 'admin@inst.edu',
      full_name: 'Institute Admin',
      role: 'admin',
      institute_id: 'inst-myerp-hub',
    });
    const consultant = makeUser({
      id: 'real-consultant-uuid',
      email: 'real.consultant@inst.edu',
      full_name: 'Suresh Menon',
      role: 'consultant',
      institute_id: 'inst-myerp-hub',
      assigned_course_ids: ['crs-fico-01'],
    });
    const deactivated = makeUser({
      id: 'deactivated-consultant-uuid',
      email: 'old.consultant@inst.edu',
      full_name: 'Old Consultant',
      role: 'consultant',
      is_active: false,
      institute_id: 'inst-myerp-hub',
    });

    store.users = [actor, consultant, deactivated];
    store.students = [
      {
        id: 'stu-test-consultant-1',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        student_id: 'LMS-TEST-01',
        full_name: 'Test Student',
        email: 'student@test.edu',
        phone: '+91 90000 00001',
        course_id: 'crs-fico-01',
        status: 'Active',
        enrollment_date: '2026-10-01',
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z',
      } as any,
    ];

    const saved = await upsertStudentDashboardProfile(
      'stu-test-consultant-1',
      {
        consultant_id: consultant.id,
        consultant_name: 'Tampered Client Name',
      },
      actor
    );

    expect(saved.consultant_id).toBe(consultant.id);
    expect(saved.consultant_name).toBe('Suresh Menon');

    // Simulate page refresh by reading back from service
    const reloaded = await getStudentDashboardProfile('stu-test-consultant-1', 'default');
    expect(reloaded.consultant_id).toBe(consultant.id);
    expect(reloaded.consultant_name).toBe('Suresh Menon');

    // Reject deactivated consultant assignment
    await expect(
      upsertStudentDashboardProfile(
        'stu-test-consultant-1',
        { consultant_id: deactivated.id },
        actor
      )
    ).rejects.toThrow(/inactive|deleted|not authorized/i);
  });

  it('throws explicitly on API failure without returning demo/mock users', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ success: false, error: 'Database unavailable' }),
      })
    );

    await expect(
      fetchAuthoritativeConsultants({ studentId: 'stu-1' })
    ).rejects.toThrow('Database unavailable');
  });

  it('UI components do not import store.users and render empty state message', () => {
    const planCard = fs.readFileSync(
      path.join(process.cwd(), 'components/students/consultant-student-plan-card.tsx'),
      'utf8'
    );
    const hub = fs.readFileSync(
      path.join(process.cwd(), 'components/portal/student-dashboard-hub.tsx'),
      'utf8'
    );

    for (const source of [planCard, hub]) {
      expect(source).not.toContain('store.users');
      expect(source).not.toContain('Rajesh Sharma');
      expect(source).not.toContain('Priya Nair');
      expect(source).not.toContain('Vikram Rao');
      expect(source).not.toContain('Neha Patel');
      expect(source).toContain('No active consultants available.');
      expect(source).toContain('fetchAuthoritativeConsultants');
    }
  });
});
