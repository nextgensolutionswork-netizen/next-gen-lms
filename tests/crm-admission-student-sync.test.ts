import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { syncLinkedStudentContact, StudentSyncError } from '@/lib/services/student-sync-service';
import {
  getCanonicalPhoneDigits,
  resolvePhoneWithCountry,
} from '@/lib/utils/phone-validation';
import type { Course, Lead, UserProfile } from '@/types';

function makeAdmin(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'user-admin-sync-1',
    full_name: 'Sync Admin',
    email: 'sync.admin@test.local',
    role: 'super_admin',
    tenant_id: 'default',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('CRM -> Admission -> Student Synchronization Remediation', () => {
  beforeEach(() => {
    store.leads.length = 0;
    store.admissions.length = 0;
    store.students.length = 0;
    store.studentFees.length = 0;
    store.auditLogs.length = 0;

    const admin = makeAdmin();
    if (!store.users.some((u) => u.id === admin.id)) {
      store.users.push(admin);
    }

    const personalCourse: Course = {
      id: 'c1000000-0000-4000-a000-000000000103',
      course_name: 'SAP MM PERSONAL TRAINING',
      course_code: 'SAP MM 103',
      description: 'SAP MM 1:1 Personal Training',
      duration_weeks: 12,
      category: 'SAP Functional',
      price: 35000,
      status: 'Published',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (!store.courses.some((c) => c.id === personalCourse.id)) {
      store.courses.push(personalCourse);
    }
  });

  it('1. Validates and preserves international dialing codes (+91, +61, +1, +44, +971) without forcing +91', () => {
    const cases = [
      { country: '+91', phone: '+91 98765 43210', expectedDigits: '919876543210' },
      { country: '+61', phone: '+61 401 916 990', expectedDigits: '61401916990' },
      { country: '+1', phone: '+1 415 890 1234', expectedDigits: '14158901234' },
      { country: '+44', phone: '+44 7911 123456', expectedDigits: '447911123456' },
      { country: '+971', phone: '+971 50 123 4567', expectedDigits: '971501234567' },
    ];

    for (const c of cases) {
      const res = resolvePhoneWithCountry(c.country, c.phone, 'Phone number', true);
      expect(res.isValid).toBe(true);
      expect(res.canonicalDigits).toBe(c.expectedDigits);
      // Even if a caller passes '+91' default to getCanonicalPhoneDigits, explicit '+' prefix wins
      expect(getCanonicalPhoneDigits('+91', c.phone)).toBe(c.expectedDigits);
    }
  });

  it('2. Lead conversion preserves +61 mobile, separate WhatsApp, Personal Training, Offline->Classroom mode, and prevents duplicate conversion', async () => {
    const admin = makeAdmin();
    const counsellor = makeAdmin({
      id: 'user-counsellor-sync-1',
      full_name: 'Vineethaa Counsellor',
      email: 'vineethaa.sync@test.local',
      role: 'counsellor',
    });
    if (!store.users.some((u) => u.id === counsellor.id)) {
      store.users.push(counsellor);
    }
    const lead: Lead = {
      id: '97640b05-2a70-432b-8db0-aa4d6f065fa6',
      lead_code: 'LD-2026-MUKESH',
      full_name: 'Mukesh Reddy',
      country_code: '+61',
      phone: '+61 401 916 990',
      whatsapp_country_code: '+91',
      whatsapp_number: '+91 95501 91219',
      email: 'mukesh.reddy@test.local',
      interested_course_id: 'c1000000-0000-4000-a000-000000000103',
      training_preference: 'Offline',
      lead_source: 'Google Ads',
      counsellor_id: counsellor.id,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      stage: 'Demo Scheduled',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      tenant_id: 'default',
    };
    store.leads.push(lead);

    const result = await createAdmissionWorkflow(
      {
        student_name: lead.full_name,
        country_code: lead.country_code,
        phone: lead.phone,
        email: lead.email!,
        dob: '1998-06-15',
        gender: 'Male',
        address: 'Sydney / Hyderabad',
        city: 'Hyderabad',
        education: 'B.Tech',
        experience_years: 2,
        current_employment_status: 'Employed',
        course_id: 'c1000000-0000-4000-a000-000000000103',
        training_mode: 'Offline',
        admission_date: '2026-12-07',
        course_fee: 35000,
        discount: 0,
        payment_plan: 'Full Payment',
        counsellor_id: counsellor.id,
        lead_id: lead.id,
      },
      admin.id
    );

    expect(result.admission.phone).toBe('+61 401 916 990');
    expect(result.student.phone).toBe('+61 401 916 990');
    expect(result.admission.alternate_phone).toBe('+91 95501 91219');
    expect(result.student.alternate_phone).toBe('+91 95501 91219');
    expect(result.admission.training_category).toBe('Personal Training');
    expect(result.admission.training_mode).toBe('Classroom');
    expect(result.admission.institute_id).toBe('inst-myerp-hub');
    expect(lead.stage).toBe('Converted');

    // Duplicate conversion must not create a second admission or student
    const duplicateAttempt = await createAdmissionWorkflow(
      {
        student_name: lead.full_name,
        country_code: lead.country_code,
        phone: lead.phone,
        email: lead.email!,
        dob: '1998-06-15',
        gender: 'Male',
        address: 'Sydney',
        city: 'Hyderabad',
        education: 'B.Tech',
        experience_years: 2,
        current_employment_status: 'Employed',
        course_id: 'c1000000-0000-4000-a000-000000000103',
        training_mode: 'Offline',
        admission_date: '2026-12-07',
        course_fee: 35000,
        discount: 0,
        payment_plan: 'Full Payment',
        counsellor_id: counsellor.id,
        lead_id: lead.id,
      },
      admin.id
    );
    expect(duplicateAttempt.admission.id).toBe(result.admission.id);
    expect(store.admissions.length).toBe(1);
  });

  it('3. Controlled synchronization updates linked Student, Admission, Lead, and Portal profile while isolating unrelated students and writing audit trail', async () => {
    const admin = makeAdmin();
    const portalUser: UserProfile = {
      id: 'portal-user-1',
      full_name: 'Mukesh Reddy',
      email: 'mukesh.old@test.local',
      phone: '+91 95501 91219',
      role: 'student',
      tenant_id: 'default',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const unrelatedStudentUser: UserProfile = {
      id: 'portal-user-unrelated',
      full_name: 'Unrelated Student',
      email: 'unrelated@test.local',
      phone: '+91 98888 77777',
      role: 'student',
      tenant_id: 'default',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.users.push(portalUser, unrelatedStudentUser);

    const lead: Lead = {
      id: 'lead-sync-1',
      lead_code: 'LD-SYNC-1',
      full_name: 'Mukesh Reddy',
      country_code: '+61',
      phone: '+61 401 916 990',
      email: 'mukesh.old@test.local',
      training_preference: 'Offline',
      lead_source: 'Google Ads',
      stage: 'Converted',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      tenant_id: 'default',
    };
    store.leads.push(lead);

    store.admissions.push({
      id: 'adm-sync-1',
      admission_number: 'ADM-2026-0093',
      lead_id: 'lead-sync-1',
      student_name: 'Mukesh Reddy',
      phone: '+91 95501 91219',
      email: 'mukesh.old@test.local',
      dob: '1998-06-15',
      gender: 'Male',
      address: 'Hyd',
      city: 'Hyderabad',
      education: 'B.Tech',
      experience_years: 2,
      current_employment_status: 'Employed',
      course_id: 'c1000000-0000-4000-a000-000000000103',
      training_mode: 'Classroom',
      training_category: 'Normal Training',
      admission_date: '2026-12-05',
      course_fee: 35000,
      discount: 0,
      net_payable: 35000,
      payment_plan: 'Full Payment',
      counsellor_id: admin.id,
      status: 'Confirmed',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      tenant_id: 'default',
    });

    store.students.push(
      {
        id: 'stu-sync-1',
        user_id: 'portal-user-1',
        admission_id: 'adm-sync-1',
        student_code: 'STU-MM-051',
        admission_number: 'ADM-2026-0093',
        full_name: 'Mukesh Reddy',
        email: 'mukesh.old@test.local',
        phone: '+91 95501 91219',
        address: 'Hyd',
        course_id: 'c1000000-0000-4000-a000-000000000103',
        joining_date: '2026-12-05',
        status: 'Active',
        total_fee: 35000,
        paid_amount: 15000,
        outstanding_amount: 20000,
        attendance_percentage: 0,
        course_progress: 0,
        placement_status: 'Not Started',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        tenant_id: 'default',
      },
      {
        id: 'stu-unrelated',
        user_id: 'portal-user-unrelated',
        admission_id: 'adm-unrelated',
        student_code: 'STU-OTHER',
        admission_number: 'ADM-2026-9999',
        full_name: 'Mukesh Reddy', // Same name, must NOT be touched!
        email: 'unrelated@test.local',
        phone: '+91 98888 77777',
        address: 'Hyd',
        course_id: 'c1000000-0000-4000-a000-000000000103',
        joining_date: '2026-12-05',
        status: 'Active',
        total_fee: 35000,
        paid_amount: 0,
        outstanding_amount: 35000,
        attendance_percentage: 0,
        course_progress: 0,
        placement_status: 'Not Started',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        tenant_id: 'default',
      }
    );

    const syncResult = await syncLinkedStudentContact({
      studentId: 'stu-sync-1',
      updates: {
        country_code: '+61',
        phone: '+61 401 916 990',
        email: 'mukesh.verified@test.local',
        training_category: 'Personal Training',
        training_mode: 'Offline',
      },
      reason: 'Approved ADM-2026-0093 contact & Personal Training remediation',
      actor: admin,
    });

    expect(syncResult.changes.phone).toEqual({
      previous: '+91 95501 91219',
      next: '+61 401 916 990',
    });
    expect(store.students[0].phone).toBe('+61 401 916 990');
    expect(store.admissions[0].phone).toBe('+61 401 916 990');
    expect(store.admissions[0].training_category).toBe('Personal Training');
    expect(store.admissions[0].training_mode).toBe('Classroom');
    expect(store.leads[0].phone).toBe('+61 401 916 990');
    expect(portalUser.phone).toBe('+61 401 916 990');
    expect(portalUser.email).toBe('mukesh.verified@test.local');

    // Unrelated student with same name remains completely untouched
    expect(store.students[1].phone).toBe('+91 98888 77777');
    expect(unrelatedStudentUser.phone).toBe('+91 98888 77777');

    // Audit trail recorded
    const audit = store.auditLogs.find((a) => a.action === 'CONTACT_SYNCED');
    expect(audit).toBeDefined();
    expect(audit?.user_id).toBe(admin.id);
    expect(audit?.old_value?.phone).toBe('+91 95501 91219');
    expect(audit?.new_value?.phone).toBe('+61 401 916 990');
  });

  it('4. Enforces RBAC and tenant isolation on linked contact synchronization', async () => {
    const admin = makeAdmin({ tenant_id: 'tenant-alpha' });
    store.students.push({
      id: 'stu-tenant-a',
      user_id: 'portal-user-ta',
      admission_id: 'adm-ta',
      student_code: 'STU-TA',
      admission_number: 'ADM-TA',
      full_name: 'Tenant A Student',
      email: 'ta@test.local',
      phone: '+91 98765 00001',
      address: 'Hyd',
      course_id: 'c1000000-0000-4000-a000-000000000103',
      joining_date: '2026-12-05',
      status: 'Active',
      total_fee: 35000,
      paid_amount: 0,
      outstanding_amount: 35000,
      attendance_percentage: 0,
      course_progress: 0,
      placement_status: 'Not Started',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      tenant_id: 'tenant-alpha',
    });

    const counsellor = makeAdmin({ role: 'counsellor', tenant_id: 'tenant-alpha' });
    await expect(
      syncLinkedStudentContact({
        studentId: 'stu-tenant-a',
        updates: { phone: '+91 98765 00002' },
        reason: 'Unauthorized sync',
        actor: counsellor,
      })
    ).rejects.toThrow(StudentSyncError);

    const tenantBAdmin = makeAdmin({ tenant_id: 'tenant-beta' });
    await expect(
      syncLinkedStudentContact({
        studentId: 'stu-tenant-a',
        updates: { phone: '+91 98765 00002' },
        reason: 'Cross-tenant sync',
        actor: tenantBAdmin,
      })
    ).rejects.toThrow(/another tenant/i);

    await expect(
      syncLinkedStudentContact({
        studentId: 'stu-tenant-a',
        updates: { phone: '+91 98765 00002' },
        reason: '   ',
        actor: admin,
      })
    ).rejects.toThrow(/reason is required/i);
  });
});
