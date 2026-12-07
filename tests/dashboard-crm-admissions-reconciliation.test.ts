import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as dashboardMetricsGet } from '@/app/api/dashboard/metrics/route';
import { GET as admissionsGet } from '@/app/api/admissions/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { getPeriodDateBoundaries, isDateInPeriod, formatDashboardPercentage } from '@/lib/utils/dashboard-metrics';
import { classifyLeadConversion } from '@/lib/services/crm-service';
import type { Admission, Lead, UserProfile, UserRole } from '@/types';

function makeSignedRequest(url: string, user: UserProfile) {
  const req = new NextRequest(new URL(url, 'http://localhost:3000'), {
    method: 'GET',
    headers: { host: 'localhost:3000' },
  });
  const payload = JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    tenant_id: user.tenant_id || 'default',
    is_active: true,
    full_name: user.full_name,
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

describe('BUG-01 / BUG-02 / BUG-03: Dashboard, CRM & Admissions Reconciliation across 4 Roles', () => {
  const vineethaa: UserProfile = {
    id: '7ead8be8-7101-4a59-bec6-7a01a1c98f09',
    full_name: 'Vineethaa',
    email: 'vineethaa.myerp@gmail.com',
    role: 'counsellor',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const otherCounsellor: UserProfile = {
    id: '33dc6980-d1a6-4e70-8386-932aae1cf672',
    full_name: 'Mohan Reddy',
    email: 'mohan@myerp.local',
    role: 'counsellor',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const counsellorLead: UserProfile = {
    id: 'lead-mgr-001',
    full_name: 'Sales Lead',
    email: 'lead@myerp.local',
    role: 'counsellor_lead',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const adminUser: UserProfile = {
    id: '00de0997-dd11-4f44-be7c-efe0cba84a96',
    full_name: 'Niranjan Emparala',
    email: 'admin@myerp.local',
    role: 'admin',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  const superAdminUser: UserProfile = {
    id: '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630',
    full_name: 'Dilip Palukuri',
    email: 'super@myerp.local',
    role: 'super_admin',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };

  beforeEach(() => {
    store.hydrateFromDisk();
    store.users = [vineethaa, otherCounsellor, counsellorLead, adminUser, superAdminUser];

    const vinAdmNums = ['ADM-2026-0004', 'ADM-2026-0005', 'ADM-2026-0006', 'ADM-2026-0010', 'ADM-2026-0012', 'ADM-2026-0013'];
    const vinAdmissions: Admission[] = vinAdmNums.map((num, idx) => ({
      tenant_id: 'default',
      id: `adm-v-${idx}`,
      admission_number: num,
      student_id: `stu-v-${idx}`,
      student_name: `Vineethaa Student ${idx}`,
      phone: `+91 90000 0000${idx}`,
      email: `v${idx}@example.com`,
      dob: '1999-01-01',
      gender: 'Female',
      address: 'Addr',
      city: 'Hyderabad',
      education: 'B.Tech',
      experience_years: 1,
      current_employment_status: 'Student',
      course_id: 'c1000000-0000-4000-a000-000000000101',
      course_name: 'SAP FICO PERSONAL TRAINING',
      training_mode: 'Online',
      admission_date: '2026-11-30',
      course_fee: 35000,
      discount: 0,
      net_payable: 35000,
      payment_plan: 'Full Payment',
      counsellor_id: vineethaa.id,
      lead_id: `lead-v-${idx}`,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      created_at: '2026-11-30T11:00:00.000Z',
      updated_at: '2026-11-30T11:00:00.000Z',
    }));

    const otherAdm: Admission = {
      ...vinAdmissions[0],
      id: 'adm-other-01',
      admission_number: 'ADM-2026-0003',
      student_id: 'stu-other-01',
      counsellor_id: otherCounsellor.id,
      lead_id: 'lead-other-01',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
    };

    store.admissions = [...vinAdmissions, otherAdm];
    store.payments = store.admissions.map((adm, idx) => ({
      id: `pay-crm-${idx}`,
      tenant_id: 'default',
      student_id: adm.student_id || '',
      admission_id: adm.id,
      fee_account_id: `fa-${adm.id}`,
      institute_id: adm.institute_id,
      institute_name: adm.institute_name,
      amount: 25000,
      payment_date: adm.admission_date,
      payment_mode: 'UPI',
      status: 'Success',
      verification_status: 'Verified',
      payment_category: 'COURSE_FEE',
      receipt_number: `REC-CRM-${idx + 1}`,
      collected_by: adm.counsellor_id || vineethaa.id,
      collected_by_name: 'Counsellor',
      created_at: adm.created_at,
    })) as any;
    store.studentPayments = [];
    store.leads = [
      ...vinAdmNums.map((num, idx): Lead => ({
        id: `lead-v-${idx}`,
        tenant_id: 'default',
        lead_code: `LD-V-${idx}`,
        full_name: `Vineethaa Student ${idx}`,
        phone: `+91 90000 0000${idx}`,
        email: `v${idx}@example.com`,
        stage: 'Converted',
        notes: `Converted to Admission: ${num}`,
        counsellor_id: vineethaa.id,
        created_by: vineethaa.id,
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        created_at: '2026-11-30T10:00:00.000Z',
        updated_at: '2026-11-30T11:00:00.000Z',
      })),
      // Add 28 unconverted Nov leads for Vineethaa -> 6/34 = 17.6%
      ...Array.from({ length: 28 }, (_, i): Lead => ({
        id: `lead-v-unconv-${i}`,
        tenant_id: 'default',
        lead_code: `LD-U-${i}`,
        full_name: `Prospect ${i}`,
        phone: `+91 91111 000${String(i).padStart(2, '0')}`,
        email: `p${i}@example.com`,
        stage: 'Interested',
        counsellor_id: vineethaa.id,
        created_by: vineethaa.id,
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        created_at: '2026-11-25T10:00:00.000Z',
        updated_at: '2026-11-25T10:00:00.000Z',
      })),
    ];
  });

  it('BUG-03: strictly separates This Month (Dec 1, 2026) from Last Month (Nov 1-30, 2026) in Asia/Kolkata', () => {
    const dec1 = new Date('2026-12-01T07:00:00.000Z'); // 12:30 PM IST on 1 Dec 2026

    const thisMonthBounds = getPeriodDateBoundaries('month', null, dec1, 'Asia/Kolkata');
    expect(thisMonthBounds).toEqual({ startDate: '2026-12-01', endDate: '2026-12-01' });

    const lastMonthBounds = getPeriodDateBoundaries('last_month', null, dec1, 'Asia/Kolkata');
    expect(lastMonthBounds).toEqual({ startDate: '2026-11-01', endDate: '2026-11-30' });

    // November 30, 2026 must NOT appear in "This Month" on Dec 1, 2026
    expect(isDateInPeriod('2026-11-30', 'month', null, dec1, 'Asia/Kolkata')).toBe(false);
    expect(isDateInPeriod('2026-11-30', 'last_month', null, dec1, 'Asia/Kolkata')).toBe(true);
    expect(isDateInPeriod('2026-12-01', 'month', null, dec1, 'Asia/Kolkata')).toBe(true);

    // Custom date range in Asia/Kolkata
    expect(isDateInPeriod('2026-11-30', 'custom', { startDate: '2026-11-01', endDate: '2026-11-30' }, dec1, 'Asia/Kolkata')).toBe(true);
    expect(isDateInPeriod('2026-12-01', 'custom', { startDate: '2026-11-01', endDate: '2026-11-30' }, dec1, 'Asia/Kolkata')).toBe(false);

    // Conversion % accuracy: 6 / 34 = 17.6% for Nov; 0 / 0 = N/A for Dec; 0 / 5 = 0.0%
    expect(formatDashboardPercentage(6, 34)).toBe('17.6%');
    expect(formatDashboardPercentage(0, 0)).toBe('N/A');
    expect(formatDashboardPercentage(0, 5)).toBe('0.0%');
  });

  it('BUG-01 & BUG-02: reconciles Dashboard API, Admissions API, and CRM across Counsellor, Counsellor Lead, Admin, and Super Admin', async () => {
    const scenarios: Array<{ user: UserProfile; expectedAdmissions: number }> = [
      { user: vineethaa, expectedAdmissions: 6 },
      { user: counsellorLead, expectedAdmissions: 0 }, // No team members configured in test -> sees only own 0
      { user: adminUser, expectedAdmissions: 7 },
      { user: superAdminUser, expectedAdmissions: 7 },
    ];

    for (const { user, expectedAdmissions } of scenarios) {
      const admRes = await admissionsGet(makeSignedRequest('http://localhost:3000/api/admissions', user));
      expect(admRes.status).toBe(200);
      const admJson = await admRes.json();
      expect(admJson.admissions).toHaveLength(expectedAdmissions);

      const dashRes = await dashboardMetricsGet(
        makeSignedRequest('http://localhost:3000/api/dashboard/metrics?period=all', user)
      );
      expect(dashRes.status).toBe(200);
      const dashJson = await dashRes.json();
      expect(dashJson.metrics.enrollment.newEnrollmentsCount).toBe(expectedAdmissions);
    }

    // Verify CRM classifies all 6 Vineethaa leads as active (0 Historical, 0 Integrity Error)
    const vinAdmRes = await admissionsGet(makeSignedRequest('http://localhost:3000/api/admissions', vineethaa));
    const vinAdmJson = await vinAdmRes.json();
    const vinLeads = store.leads.filter((l) => l.counsellor_id === vineethaa.id && l.stage === 'Converted');
    expect(vinLeads).toHaveLength(6);
    for (const lead of vinLeads) {
      const info = classifyLeadConversion(lead, vinAdmJson.admissions);
      expect(info.status).toBe('active');
      expect(info.isIntegrityError).toBe(false);
    }
  });
});
