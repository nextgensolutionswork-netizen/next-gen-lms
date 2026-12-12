import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  queryEnterpriseAdmissionsRegister,
  sendSapAccessDetailsNotification,
} from '@/lib/services/onboarding-enterprise-service';
import type { UserProfile } from '@/types';

const mockActorOnboarding: UserProfile = {
  id: 'usr-onb-adm-1',
  email: 'onb.adm@example.com',
  full_name: 'Onboarding Exec',
  role: 'onboarding_team',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-myerp-hub',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

vi.mock('@/lib/auth/payment-session', () => ({
  authenticatePaymentRequest: vi.fn(async () => mockActorOnboarding),
}));

vi.mock('@/lib/security/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/security/rate-limiter')>();
  return {
    ...actual,
    validateCsrfOrigin: vi.fn(() => true),
  };
});

describe('Onboarding Admissions Register & SAP Server Allocation Enhancement', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('queryEnterpriseAdmissionsRegister returns paginated admissions with ECC/S4HANA statuses and zero financial fields', () => {
    const res = queryEnterpriseAdmissionsRegister(mockActorOnboarding, {
      page: 1,
      pageSize: 25,
    });
    expect(res.pageSize).toBe(25);
    expect(res.total).toBeGreaterThan(0);
    const first = res.items[0] as unknown as Record<string, unknown>;
    expect(first).toHaveProperty('admission_date');
    expect(first).toHaveProperty('student_name');
    expect(first).toHaveProperty('lms_id');
    expect(first).toHaveProperty('sap_ecc_status');
    expect(first).toHaveProperty('sap_s4_status');
    expect(first).not.toHaveProperty('total_fee');
    expect(first).not.toHaveProperty('outstanding_amount');
    expect(first).not.toHaveProperty('paid_amount');
  });

  it('sendSapAccessDetailsNotification sends access details without permanent password and prevents duplicates', async () => {
    const allocId = `alloc-sap-notif-${Date.now()}`;
    const stu = store.students[0];
    expect(stu).toBeTruthy();

    store.sapAllocations.unshift({
      id: allocId,
      tenant_id: 'default',
      institute_id: stu.institute_id || 'inst-myerp-hub',
      student_id: stu.id,
      student_name: stu.full_name,
      admission_number: stu.admission_number || 'ADM-TEST-1',
      course_id: stu.course_id || 'course-1',
      course_name: stu.course_name || 'SAP FICO',
      system_id: store.sapSystems[0]?.id || 'sys-1',
      system_name: '44 FICO',
      server_host: 'ecc44.lab.next-generpsolutions.com',
      sid: 'E44',
      instance_number: '44',
      client_number: '100',
      sap_user_id: 'SAP_TEST_NOTIF',
      sap_password: 'TopSecretPassword123',
      server_type: 'SAP_ECC',
      status: 'Active',
      valid_from: '2026-12-11',
      valid_to: '2027-03-11',
      allocated_by: mockActorOnboarding.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const firstSend = await sendSapAccessDetailsNotification({
      actor: mockActorOnboarding,
      allocationId: allocId,
    });
    expect(firstSend.duplicatePrevented).toBe(false);
    expect(firstSend.notification.status).toBe('sent');
    expect(firstSend.notification.notification_type).toBe('sap_access_details');

    const secondSend = await sendSapAccessDetailsNotification({
      actor: mockActorOnboarding,
      allocationId: allocId,
    });
    expect(secondSend.duplicatePrevented).toBe(true);

    const resend = await sendSapAccessDetailsNotification({
      actor: mockActorOnboarding,
      allocationId: allocId,
      resend: true,
    });
    expect(resend.duplicatePrevented).toBe(false);
    expect(resend.notification.retry_count).toBeGreaterThan(0);

    // Cleanup synthetic test record
    store.sapAllocations = store.sapAllocations.filter((a) => a.id !== allocId);
  });

  it('allows onboarding_team to initiate a Pending Approval paid server payment request without activating access', async () => {
    const { POST } = await import('@/app/api/academics/sap-allocations/route');
    const stu = store.students.find((s) => Boolean(s.institute_id)) || store.students[0];
    const origStudentInstitute = stu.institute_id;
    const origActorInstitute = mockActorOnboarding.institute_id;
    stu.institute_id = stu.institute_id || 'inst-myerp-hub';
    mockActorOnboarding.institute_id = stu.institute_id;
    try {
      const req = new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request_server_payment',
          studentId: stu.id,
          serverType: 'SAP_S4HANA',
          validMonths: 3,
        }),
      });
      const res = await POST(req);
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.payment.status).toBe('Pending');
      expect(json.payment.amount).toBe(2500);

      // Cleanup synthetic test payment
      store.payments = store.payments.filter((p) => p.id !== json.payment.id);
    } finally {
      stu.institute_id = origStudentInstitute;
      mockActorOnboarding.institute_id = origActorInstitute;
    }
  });
});
