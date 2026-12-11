import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as sapAllocationsGet, POST as sapAllocationsPost } from '@/app/api/academics/sap-allocations/route';
import { GET as sapSystemsGet, POST as sapSystemsPost } from '@/app/api/academics/sap-systems/route';
import type { SapServerAllocation } from '@/types';

function makeHeaders(actor: {
  id: string;
  role: string;
  email?: string;
  full_name?: string;
  tenant_id?: string;
  institute_id?: string;
  is_active?: boolean;
}) {
  const payload = encodeURIComponent(JSON.stringify({ is_active: true, tenant_id: 'default', ...actor }));
  const sig = generateAuthCookieSignatureSync(payload);
  return {
    cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`,
    'Content-Type': 'application/json',
  };
}

describe('SAP Lab Servers — Onboarding Team Allocate & Activate Access', () => {
  const onboardingActor = {
    id: 'usr-onboard-sap',
    email: 'onboarding-sap@nextgenlms.in',
    full_name: 'Onboarding Specialist',
    role: 'onboarding_team',
    tenant_id: 'default',
    institute_id: 'inst-hyd',
  };
  const onboardingHeaders = makeHeaders(onboardingActor);

  const trainerActor = {
    id: 'usr-trainer-sap',
    email: 'trainer-sap@nextgenlms.in',
    full_name: 'SAP Trainer',
    role: 'trainer' as const,
    tenant_id: 'default',
    institute_id: 'inst-hyd',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const trainerHeaders = makeHeaders(trainerActor);

  const crossInstituteOnboardingActor = {
    id: 'usr-onboard-blr',
    email: 'onboarding-blr@nextgenlms.in',
    full_name: 'BLR Onboarding',
    role: 'onboarding_team' as const,
    tenant_id: 'default',
    institute_id: 'inst-blr',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const crossInstituteOnboardingHeaders = makeHeaders(crossInstituteOnboardingActor);

  const crossTenantOnboardingActor = {
    id: 'usr-onboard-other-tenant',
    email: 'onboarding-t2@other.in',
    full_name: 'Other Tenant Onboarding',
    role: 'onboarding_team' as const,
    tenant_id: 'tenant-other',
    institute_id: 'inst-hyd',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const crossTenantOnboardingHeaders = makeHeaders(crossTenantOnboardingActor);

  beforeEach(() => {
    store.hydrateFromDisk();
    for (const actor of [
      { ...onboardingActor, role: 'onboarding_team' as const, is_active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      trainerActor,
      crossInstituteOnboardingActor,
      crossTenantOnboardingActor,
    ]) {
      if (!store.users.some((u) => u.id === actor.id)) {
        store.users.push(actor);
      }
    }
  });

  it('allows Onboarding Team to view active SAP systems and allocations, but blocks SAP Master mutations and credential reveal', async () => {
    const sysGetRes = await sapSystemsGet(
      new NextRequest('http://localhost:3000/api/academics/sap-systems', { headers: onboardingHeaders })
    );
    expect(sysGetRes.status).toBe(200);

    const allocGetRes = await sapAllocationsGet(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', { headers: onboardingHeaders })
    );
    expect(allocGetRes.status).toBe(200);

    // Cannot create/edit/toggle/delete SAP Server Master systems
    const sysCreateRes = await sapSystemsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-systems', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'create',
          system_name: 'Unauthorized System',
          sid: 'UNX',
          instance_number: '99',
          server_host: 'unx.example.com',
        }),
      })
    );
    expect(sysCreateRes.status).toBe(403);

    const sysToggleRes = await sapSystemsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-systems', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'toggle_active',
          systemId: store.sapSystems[0].id,
          is_active: false,
        }),
      })
    );
    expect(sysToggleRes.status).toBe(403);
  });

  it('allows Onboarding Team to confirm_provisioning for complimentary ECC (3m), blocks duplicate activation, records audit log without password, and blocks unauthorized/cross-scope/unpaid attempts', async () => {
    const activeEcc = store.sapSystems.find((s) => s.is_active !== false && s.status !== 'Offline' && s.system_name.includes('44'));
    expect(activeEcc).toBeDefined();

    const pendingAlloc: SapServerAllocation = {
      id: `sap-onb-test-${Date.now()}`,
      tenant_id: 'default',
      institute_id: 'inst-hyd',
      student_id: store.students[0]?.id || 'stu-01',
      student_name: store.students[0]?.full_name || 'Test Student',
      enrollment_id: 'ADM-2026-ONB1',
      admission_number: 'ADM-2026-ONB1',
      course_id: 'crs-fico-01',
      course_name: 'SAP FICO NORMAL TRAINING',
      system_id: activeEcc!.id,
      system_name: activeEcc!.system_name,
      server_host: activeEcc!.server_host,
      sid: activeEcc!.sid,
      instance_number: activeEcc!.instance_number,
      client_number: '100',
      server_type: 'SAP_ECC',
      sap_user_id: 'PENDING',
      sap_password: '',
      valid_from: '',
      valid_to: '',
      provisioning_status: 'pending',
      is_complimentary: true,
      complimentary_consumed: false,
      status: 'Pending Allocation',
      allocated_by: 'system',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.sapAllocations.push(pendingAlloc);

    // 1. Unauthorized role (trainer) blocked
    const trainerRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: trainerHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: pendingAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'REF-TRN-01',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_TRN_TEST',
          sap_password: 'SecretPass@123',
        }),
      })
    );
    expect(trainerRes.status).toBe(403);

    // 2. Cross-institute Onboarding Team blocked
    const crossInstRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: crossInstituteOnboardingHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: pendingAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'REF-INST-01',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_BLR_TEST',
          sap_password: 'SecretPass@123',
        }),
      })
    );
    expect(crossInstRes.status).toBe(403);

    // 3. Cross-tenant Onboarding Team blocked
    const crossTenantRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: crossTenantOnboardingHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: pendingAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'REF-TEN-01',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_TEN_TEST',
          sap_password: 'SecretPass@123',
        }),
      })
    );
    expect(crossTenantRes.status).toBe(403);

    // 4. Valid Onboarding Team activation succeeds
    const secretPwd = 'SapPwd@98765';
    const activateRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: pendingAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'ONB-PROV-2026-01',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_ONB_USER_01',
          sap_password: secretPwd,
          system_id: activeEcc!.id,
          client_number: '100',
        }),
      })
    );
    expect(activateRes.status).toBe(200);
    const activateJson = await activateRes.json();
    expect(activateJson.success).toBe(true);
    expect(activateJson.allocation.status).toBe('Active – Complimentary');
    expect(activateJson.allocation.valid_from).toBe('2026-12-09');
    expect(activateJson.allocation.valid_to).toBe('2027-03-09');
    expect(JSON.stringify(activateJson)).not.toContain(secretPwd);

    // 5. Audit log recorded with required fields and NEVER plaintext password
    const audit = store.auditLogs.find(
      (l) => l.action === 'SAP_PROVISIONING_CONFIRMED' && l.record_id === pendingAlloc.id
    );
    expect(audit).toBeDefined();
    expect(JSON.stringify(audit)).not.toContain(secretPwd);
    expect((audit?.new_value as any)?.student_id).toBe(pendingAlloc.student_id);
    expect((audit?.new_value as any)?.previous_status).toBe('Pending Allocation');
    expect((audit?.new_value as any)?.new_status).toBe('Active – Complimentary');

    // 6. Duplicate activation prevented (409)
    const dupRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: pendingAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'ONB-PROV-2026-02',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_ONB_USER_01',
          sap_password: secretPwd,
        }),
      })
    );
    expect(dupRes.status).toBe(409);

    // 7. Onboarding Team cannot reveal stored SAP passwords
    const revealRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'reveal_credentials',
          allocationId: pendingAlloc.id,
        }),
      })
    );
    expect(revealRes.status).toBe(403);

    // 8. Paid allocation without approved payment cannot be activated
    const unpaidAlloc: SapServerAllocation = {
      ...pendingAlloc,
      id: `sap-unpaid-test-${Date.now()}`,
      is_complimentary: false,
      complimentary_consumed: false,
      applied_payment_ids: [],
      status: 'Pending Allocation',
      provisioning_status: 'pending',
    };
    store.sapAllocations.push(unpaidAlloc);
    const unpaidRes = await sapAllocationsPost(
      new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method: 'POST',
        headers: onboardingHeaders,
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: unpaidAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: 'ONB-UNPAID-01',
          activation_date: '2026-12-09',
          sap_user_id: 'SAP_UNPAID_01',
          sap_password: secretPwd,
        }),
      })
    );
    expect(unpaidRes.status).toBe(403);
  });
});
