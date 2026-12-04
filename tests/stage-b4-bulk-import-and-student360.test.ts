import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { executeBulkImport, previewBulkImport } from '@/lib/services/bulk-import-service';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { detectPhoneValidationCountry, validatePhoneNumber } from '@/lib/utils/phone-validation';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { POST as executeBulkRoute } from '@/app/api/bulk-import/execute/route';
import { PATCH as patchStudentRoute } from '@/app/api/students/[id]/route';
import { fixtureActor } from './helpers/crm-fixtures';

function makeAuthCookie(user: Record<string, any>): string {
  const encoded = encodeURIComponent(JSON.stringify(user));
  const sig = generateAuthCookieSignatureSync(encoded);
  return `next_gen_auth_user=${encoded}; next_gen_auth_user_sig=${sig}`;
}

describe('Stage B4 (AUD-029) — Bulk Import Atomicity, International Phones & Student 360 Persistence', () => {
  let snapshotJson: string;

  beforeEach(() => {
    snapshotJson = JSON.stringify(store);
    vi.stubEnv('ALLOW_INMEMORY_MOCK_DB', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.assign(store, JSON.parse(snapshotJson));
    store.persistSync();
  });

  it('1. Accepts valid international E.164 phone numbers during admission validation without forcing India IN rules', async () => {
    expect(detectPhoneValidationCountry('+1 202 555 0198')).toBe('US');
    expect(detectPhoneValidationCountry('+44 20 7946 0958')).toBe('GB');

    const usRes = validatePhoneNumber(detectPhoneValidationCountry('+1 202 555 0198'), '+1 202 555 0198', 'Phone', true);
    expect(usRes.isValid).toBe(true);

    const admin =
      store.users.find((u) => ['super_admin', 'admin'].includes(u.role) && u.is_active !== false) || fixtureActor();
    const course = store.courses[0]!;
    const uniqueEmail = `intl.${Date.now()}@example.com`;
    const created = await createAdmissionWorkflow(
      {
        student_name: 'John International',
        phone: '+1 202 555 0198',
        email: uniqueEmail,
        dob: '1999-05-01',
        gender: 'Male',
        address: 'New York',
        city: 'New York',
        education: "Bachelor's Degree",
        experience_years: 2,
        current_employment_status: 'Working Professional',
        course_id: course.id,
        training_mode: 'Online',
        admission_date: '2026-12-04',
        course_fee: 40000,
        discount: 0,
        payment_plan: 'Full Payment',
      },
      admin,
      false
    );

    expect(created.student.phone).toMatch(/^\+1/);
    const entitlements = (store.sapAllocations || []).filter((a) => a.student_id === created.student.id);
    expect(entitlements.length).toBe(2);
  });

  it('2. Bulk CSV student import provisions Admission, Student, Fee Account, Complimentary SAP entitlements and persists across reload', async () => {
    const email = `bulk.b4.${Date.now()}@example.com`;
    const csv = [
      'full_name,email,phone,course_code,course_fee,paid_amount,address,city',
      `Meera Nair,${email},+91 98450 11223,crs-fico-01,40000,15000,Indiranagar,Bengaluru`,
    ].join('\n');

    const res = await executeBulkImport('students', csv, 'usr-admin', 'Admin', {}, fixtureActor());
    expect(res.success).toBe(true);
    expect(res.importedCount).toBe(1);

    // Verify duplicate email+course in subsequent import is blocked
    const dupRes = await executeBulkImport('students', csv, 'usr-admin', 'Admin', { skipInvalidRows: true }, fixtureActor());
    expect(dupRes.importedCount).toBe(0);
    expect(dupRes.errors.some((e) => e.message.includes('Duplicate student admission'))).toBe(true);

    // Clear volatile arrays and reload from disk to prove persistence
    store.admissions = [];
    store.students = [];
    store.feeAccounts = [];
    store.sapAllocations = [];
    store.hydrateFromDisk();

    const reloadedStu = store.students.find((s) => s.email === email);
    expect(reloadedStu).toBeDefined();
    expect(reloadedStu?.paid_amount).toBe(15000);
    expect(reloadedStu?.outstanding_amount).toBe(25000);

    const sapEntitlements = (store.sapAllocations || []).filter((a) => a.student_id === reloadedStu!.id);
    expect(sapEntitlements.some((a) => a.server_type === 'SAP_ECC' && a.entitlement_months === 3)).toBe(true);
    expect(sapEntitlements.some((a) => a.server_type === 'SAP_S4HANA' && a.entitlement_months === 1)).toBe(true);
  });

  it('3. Bulk student preview rejects explicit unknown courses instead of silently falling back to courses[0]', () => {
    const csv = [
      'full_name,email,phone,course_code',
      'Bad Course User,badcourse@example.com,+91 98450 22334,NON_EXISTENT_COURSE',
    ].join('\n');

    const preview = previewBulkImport('students', csv);
    expect(preview.errorRowsCount).toBe(1);
    expect(preview.errors.some((e) => e.field === 'course_code' && e.severity === 'error')).toBe(true);
  });

  it('4. POST /api/bulk-import/execute enforces CSRF and PATCH /api/students/[id] persists Student 360 profile edits safely', async () => {
    const admin = {
      id: 'usr-admin',
      email: 'admin@erp.test',
      full_name: 'Admin',
      role: 'admin',
      is_active: true,
      tenant_id: 'default',
      tenant_wide_access: true,
      institute_id: 'inst-myerp-hub',
    };
    const trainer = {
      id: 'usr-trainer-fico',
      email: 'trainer@erp.test',
      full_name: 'Trainer',
      role: 'trainer',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
    };
    const adminCookie = makeAuthCookie(admin);
    const trainerCookie = makeAuthCookie(trainer);

    // CSRF rejection on bulk-import execute
    const csrfBulkRes = await executeBulkRoute(
      new NextRequest('http://localhost:3000/api/bulk-import/execute', {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: 'https://evil.example',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ entityType: 'leads', csvContent: 'full_name,email\nA,a@b.com' }),
      })
    );
    expect(csrfBulkRes.status).toBe(403);

    const targetStudent =
      store.students.find((s) => (s.institute_id || 'inst-myerp-hub') === 'inst-myerp-hub') || store.students[0]!;
    const superAdmin = {
      id: 'usr-superadmin',
      email: 'superadmin@erp.test',
      full_name: 'Super Admin',
      role: 'super_admin',
      is_active: true,
      tenant_id: targetStudent.tenant_id || 'default',
      tenant_wide_access: true,
    };
    const superCookie = makeAuthCookie(superAdmin);

    // Trainer blocked from Student 360 profile edits (AUD-018/AUD-029)
    const trainerPatch = await patchStudentRoute(
      new NextRequest(`http://localhost:3000/api/students/${targetStudent.id}`, {
        method: 'PATCH',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: trainerCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ alternate_phone: '+1 202 555 0198' }),
      }),
      { params: Promise.resolve({ id: targetStudent.id }) }
    );
    expect(trainerPatch.status).toBe(403);

    // Reject javascript: XSS photo URL
    const xssPatch = await patchStudentRoute(
      new NextRequest(`http://localhost:3000/api/students/${targetStudent.id}`, {
        method: 'PATCH',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: adminCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ photo_url: 'javascript:alert(1)' }),
      }),
      { params: Promise.resolve({ id: targetStudent.id }) }
    );
    expect(xssPatch.status).toBe(400);

    // Authorized super_admin updates Student 360 alternate phone & photo URL
    const okPatch = await patchStudentRoute(
      new NextRequest(`http://localhost:3000/api/students/${targetStudent.id}`, {
        method: 'PATCH',
        headers: {
          host: 'localhost:3000',
          origin: 'http://localhost:3000',
          cookie: superCookie,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          alternate_phone: '+1 202 555 0198',
          alternate_phone_country_code: 'US',
          photo_url: 'https://cdn.example.com/photos/stu1.jpg',
        }),
      }),
      { params: Promise.resolve({ id: targetStudent.id }) }
    );
    expect(okPatch.status).toBe(200);

    // Reload from disk and verify persisted updates on both Student and Admission
    store.students = [];
    store.admissions = [];
    store.hydrateFromDisk();
    const persistedStudent = store.students.find((s) => s.id === targetStudent.id);
    expect(persistedStudent?.alternate_phone).toMatch(/^\+1/);
    expect(persistedStudent?.photo_url).toBe('https://cdn.example.com/photos/stu1.jpg');
  });
});
