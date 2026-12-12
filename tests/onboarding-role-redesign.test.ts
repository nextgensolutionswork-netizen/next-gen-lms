import { describe, it, expect, beforeEach } from 'vitest';
import { canAccessOnboardingCase } from '@/lib/auth/rbac';
import { store } from '@/lib/services/data-store';
import {
  getEnterpriseDashboardData,
  getServerRenewalRegister,
} from '@/lib/services/onboarding-enterprise-service';
import {
  normalizeEmailValue,
  normalizePhoneDigits,
} from '@/lib/services/sap-server-customer-service';
import type { OnboardingCase, UserProfile } from '@/types';

describe('Onboarding Role Redesign — Two Workflows & Data Consistency', () => {
  const onboardingUser: UserProfile = {
    id: 'usr-onb-main',
    email: 'onboarding@nextgen.local',
    full_name: 'Onboarding Team',
    role: 'onboarding_team',
    tenant_id: 'default',
    institute_id: 'inst-myerp-hub',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  beforeEach(() => {
    store.onboardingCases = [];
    store.sapAllocations = [];
    store.studentPayments = [];
    store.payments = [];
  });

  it('normalizes phone numbers and emails consistently for canonical customer deduplication', () => {
    expect(normalizePhoneDigits('+91 98765-43210')).toBe('9876543210');
    expect(normalizePhoneDigits('9876543210')).toBe('9876543210');
    expect(normalizeEmailValue('  User@Example.COM ')).toBe('user@example.com');
  });

  it('allows onboarding_team to access unassigned institute-scoped cases while blocking other staff cases', () => {
    const unassignedSameInst = {
      id: 'case-unassigned',
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      assigned_staff_id: undefined,
    } as unknown as OnboardingCase;

    const assignedOtherStaff = {
      id: 'case-other-staff',
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      assigned_staff_id: 'usr-onb-other',
    } as unknown as OnboardingCase;

    const otherInstitute = {
      id: 'case-other-inst',
      tenant_id: 'default',
      institute_id: 'inst-nextgen',
      assigned_staff_id: undefined,
    } as unknown as OnboardingCase;

    expect(canAccessOnboardingCase(onboardingUser, unassignedSameInst)).toBe(true);
    expect(canAccessOnboardingCase(onboardingUser, assignedOtherStaff)).toBe(false);
    expect(canAccessOnboardingCase(onboardingUser, otherInstitute)).toBe(false);
  });

  it('excludes never-activated Pending Allocation servers from upcomingServerRenewals and expiredServerAccess', () => {
    store.onboardingCases = [
      {
        id: 'case-1',
        case_number: 'ONB-1',
        admission_id: 'adm-1',
        admission_number: 'ADM-1',
        student_id: 'stu-1',
        student_name: 'Ravi Kumar',
        student_email: 'ravi@example.com',
        student_phone: '9999999999',
        course_name: 'SAP FICO',
        status: 'pending',
        checklist: [],
        documents: [],
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as unknown as OnboardingCase,
    ];

    store.sapAllocations = [
      {
        id: 'alloc-pending-1',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        student_id: 'stu-1',
        student_name: 'Ravi Kumar',
        admission_number: 'ADM-1',
        course_name: 'SAP FICO',
        system_id: 'sys-1',
        system_name: '44 FICO',
        server_host: 'sap.local',
        sid: 'ECC',
        instance_number: '00',
        client_number: '100',
        sap_user_id: 'PENDING_1',
        sap_password: '',
        server_type: 'SAP ECC',
        status: 'Pending Allocation',
        valid_from: undefined,
        valid_to: undefined,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      {
        id: 'alloc-server-only-active',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        student_id: null,
        customer_id: 'cust-1',
        customer_type: 'server_only',
        student_name: 'External SAP Client',
        admission_number: 'SRV-2026-0001',
        course_name: 'SAP Server Access Only',
        system_id: 'sys-2',
        system_name: '41 FICO',
        server_host: 's4.local',
        sid: 'S4H',
        instance_number: '01',
        client_number: '800',
        sap_user_id: 'S4_EXT_01',
        sap_password: '',
        server_type: 'SAP S/4HANA',
        status: 'Active',
        activated_at: new Date().toISOString(),
        valid_from: new Date().toISOString().slice(0, 10),
        valid_to: new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
    ];

    const dashboard = getEnterpriseDashboardData(onboardingUser);
    expect(dashboard.kpis.total).toBe(1);
    expect(dashboard.kpis.pending).toBe(1);
    expect(dashboard.kpis.unassigned).toBe(1);
    expect(dashboard.kpis.pendingServerActivations).toBe(1);
    expect(dashboard.kpis.activeServers).toBe(1);
    expect(dashboard.kpis.upcomingServerRenewals).toBe(1);
    expect(dashboard.kpis.expiredServerAccess).toBe(0);
    expect(dashboard.kpis.totalServerRenewals).toBe(0);
    expect(dashboard.kpis.uniqueServerCustomers).toBe(2);
    expect(dashboard.kpis.totalServerSubscriptions).toBe(2);
    expect(dashboard.kpis.serverOnlyCustomers).toBe(1);

    const expiring30 = getServerRenewalRegister(onboardingUser, 'expiring_30d');
    expect(expiring30).toHaveLength(1);
    expect(expiring30[0].allocation_id).toBe('alloc-server-only-active');
  });
});
