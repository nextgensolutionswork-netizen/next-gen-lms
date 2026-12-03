import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { GET as sapAllocationsGet, POST as sapAllocationsPost } from '@/app/api/academics/sap-allocations/route';
import { applyVerifiedServerFeePayment } from '@/lib/services/sap-entitlement-service';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';

const root = process.cwd();

async function makeAuthedRequest(
  role: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>,
  overrides?: Record<string, unknown>
) {
  const baseActor = store.users.find((u) => u.role === role) || {
    id: `usr-${role}`,
    email: `${role}@test.local`,
    full_name: role,
    role,
    is_active: true,
    tenant_id: 'default',
  };
  const actor = { ...baseActor, ...overrides };
  const payload = encodeURIComponent(
    JSON.stringify({
      id: actor.id,
      email: actor.email,
      full_name: actor.full_name,
      role: actor.role,
      is_active: actor.is_active !== false,
      tenant_id: actor.tenant_id || 'default',
      institute_id: (actor as any).institute_id,
      allowed_institutes: (actor as any).allowed_institutes,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
    method,
    headers: {
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
      ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
    },
    ...(method === 'POST' && body ? { body: JSON.stringify(body) } : {}),
  });
}

async function makeAuthedPost(role: string, body: Record<string, unknown>, overrides?: Record<string, unknown>) {
  return makeAuthedRequest(role, 'POST', body, overrides);
}

describe('SAP Server Pending Allocation Activation & Paid Renewal Workflow', () => {
  it('activates Pending Allocation ECC (3m) and S4H (1m) complimentary entitlements, prevents duplicate activation, and blocks unverified renewals', async () => {
    const prevAllocs = [...store.sapAllocations];
    const prevPayments = [...store.studentPayments];
    const prevFees = [...store.studentFees];

    try {
      store.sapAllocations = [
        {
          id: 'alloc-pend-ecc',
          tenant_id: 'default',
          institute_id: 'inst-myerp-hub',
          student_id: 'stu-test-act',
          student_name: 'Test Student',
          admission_number: 'ADM-TEST-01',
          course_id: 'c1',
          course_name: 'SAP FICO',
          system_id: 'sys-ecc',
          system_name: 'SAP ECC DEV',
          server_host: 'ecc.test.local',
          sid: 'DEV',
          instance_number: '01',
          client_number: '800',
          sap_user_id: 'PENDING',
          sap_password: '',
          server_type: 'SAP_ECC',
          is_complimentary: true,
          entitlement_amount: 0,
          entitlement_months: 3,
          complimentary_consumed: false,
          provisioning_status: 'pending',
          valid_from: '',
          valid_to: '',
          status: 'Pending Allocation',
          allocated_by: 'usr-admin',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: 'alloc-pend-s4h',
          tenant_id: 'default',
          institute_id: 'inst-myerp-hub',
          student_id: 'stu-test-act',
          student_name: 'Test Student',
          admission_number: 'ADM-TEST-01',
          course_id: 'c1',
          course_name: 'SAP FICO',
          system_id: 'sys-s4h',
          system_name: 'SAP S/4HANA',
          server_host: 's4h.test.local',
          sid: 'S4H',
          instance_number: '00',
          client_number: '800',
          sap_user_id: 'PENDING',
          sap_password: '',
          server_type: 'SAP_S4HANA',
          is_complimentary: true,
          entitlement_amount: 0,
          entitlement_months: 1,
          complimentary_consumed: false,
          provisioning_status: 'pending',
          valid_from: '',
          valid_to: '',
          status: 'Pending Allocation',
          allocated_by: 'usr-admin',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];

      // 1. Activate ECC complimentary (3 months free)
      const eccRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'confirm_provisioning',
          allocationId: 'alloc-pend-ecc',
          sap_provisioned_confirmed: true,
          provisioning_reference: 'SU01-DEV-001',
          activation_date: '2026-12-03',
          sap_user_id: 'SAP_TEST_DEV01',
          sap_password: 'StrongSapPassword#1',
        })
      );
      expect(eccRes.status).toBe(200);
      const eccJson = await eccRes.json();
      expect(eccJson.allocation.status).toBe('Active – Complimentary');
      expect(eccJson.allocation.provisioning_status).toBe('provisioned');
      expect(eccJson.allocation.complimentary_consumed).toBe(true);
      expect(eccJson.allocation.valid_from).toBe('2026-12-03');
      expect(eccJson.allocation.valid_to).toBe('2027-03-03');
      expect(eccJson.allocation.sap_password).toBe(''); // Redacted in API response

      // 2. Duplicate activation must be rejected (409)
      const dupRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'confirm_provisioning',
          allocationId: 'alloc-pend-ecc',
          sap_provisioned_confirmed: true,
          provisioning_reference: 'SU01-DEV-002',
          activation_date: '2026-12-03',
        })
      );
      expect(dupRes.status).toBe(409);

      // 3. Activate S4H complimentary (1 month free)
      const s4hRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'confirm_provisioning',
          allocationId: 'alloc-pend-s4h',
          sap_provisioned_confirmed: true,
          provisioning_reference: 'SU01-S4H-001',
          activation_date: '2026-12-03',
          sap_user_id: 'SAP_TEST_S4H01',
          sap_password: 'StrongSapPassword#2',
        })
      );
      expect(s4hRes.status).toBe(200);
      const s4hJson = await s4hRes.json();
      expect(s4hJson.allocation.valid_to).toBe('2027-01-03');

      // 4. Paid renewal without verified payment fails (404/400), and with verified payment extends from valid_to
      const missingPayRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'renew_allocation',
          allocationId: 'alloc-pend-ecc',
          paymentId: 'pay-nonexistent',
        })
      );
      expect(missingPayRes.status).toBe(404);

      store.studentPayments = [
        {
          id: 'pay-srv-ecc-1',
          student_id: 'stu-test-act',
          student_name: 'Test Student',
          admission_number: 'ADM-TEST-01',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Approved',
          payment_mode: 'UPI',
          payment_date: '2026-12-03',
          receipt_number: 'REC-SRV-001',
          tenant_id: 'default',
        } as any,
      ];
      store.studentFees = [{ id: 'sf-1', student_id: 'stu-test-act', tenant_id: 'default' } as any];

      const renewRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'renew_allocation',
          allocationId: 'alloc-pend-ecc',
          paymentId: 'pay-srv-ecc-1',
          provisioning_reference: 'SU01-REN-001',
        })
      );
      expect(renewRes.status).toBe(200);
      const renewJson = await renewRes.json();
      expect(renewJson.allocation.valid_to).toBe('2027-06-03');

      // Re-using same payment must be blocked (409)
      const reuseRes = await sapAllocationsPost(
        await makeAuthedPost('super_admin', {
          action: 'renew_allocation',
          allocationId: 'alloc-pend-ecc',
          paymentId: 'pay-srv-ecc-1',
        })
      );
      expect(reuseRes.status).toBe(409);
    } finally {
      store.sapAllocations = prevAllocs;
      store.studentPayments = prevPayments;
      store.studentFees = prevFees;
    }
  });

  it('UI hides Shortcut/Reset/+30 Days on Pending Allocation, replaces +30 Days with Allocate & Activate and Paid Renewal, and renders SU01 password reset & multi-entitlement Student Portal', () => {
    const src = fs.readFileSync(path.join(root, 'app/(dashboard)/academics/sap-servers/page.tsx'), 'utf8');
    expect(src).toContain('Allocate &amp; Activate');
    expect(src).toContain('Allocate & Activate SAP Server Access');
    expect(src).toContain('Renew SAP Server Access (Paid Renewal)');
    expect(src).toContain('Confirm SAP Password Reset (SU01)');
    expect(src).not.toContain('+30 Days');
    expect(src).not.toContain('handleExtend');

    const portalSrc = fs.readFileSync(path.join(root, 'app/portal/page.tsx'), 'utf8');
    expect(portalSrc).toContain('sapAllocations.map');
    expect(portalSrc).toContain('SAP ECC 6.0 Sandbox');
    expect(portalSrc).toContain('SAP S/4HANA Sandbox');
    expect(portalSrc).toContain("effStatus === 'Active' && alloc.provisioning_status === 'provisioned'");
  });

  it('enforces Academic Support, Onboarding Team, Accounts Team, Admin, and Student RBAC responsibility matrix', async () => {
    const prevAllocs = [...store.sapAllocations];
    const prevPayments = [...store.studentPayments];
    const prevFees = [...store.studentFees];
    const prevStudents = [...store.students];
    const prevUsers = [...store.users];
    const prevBatches = [...store.batches];

    try {
      store.batches = [
        {
          id: 'batch-trn-1',
          batch_code: 'TRN-B1',
          batch_name: 'Trainer Assigned Batch',
          trainer_id: 'usr-trn-rbac',
          trainer_name: 'Trainer RBAC',
          tenant_id: 'default',
          institute_id: 'inst-1',
        } as any,
      ];
      store.users = [
        ...prevUsers,
        { id: 'usr-sup-rbac', email: 'sup-rbac@test.local', full_name: 'Support RBAC', role: 'support', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-trn-rbac', email: 'trn-rbac@test.local', full_name: 'Trainer RBAC', role: 'trainer', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-trn-inst2', email: 'trn-inst2@test.local', full_name: 'Trainer Inst2', role: 'trainer', is_active: true, tenant_id: 'default', institute_id: 'inst-2', allowed_institutes: ['inst-2'] } as any,
        { id: 'usr-onb-rbac', email: 'onb-rbac@test.local', full_name: 'Onboarding RBAC', role: 'onboarding_team', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-acc-rbac', email: 'acc-rbac@test.local', full_name: 'Accountant RBAC', role: 'accountant', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-stu-rbac', email: 'stu-rbac@test.local', full_name: 'RBAC Student', role: 'student', is_active: true, tenant_id: 'default', institute_id: 'inst-1' } as any,
        { id: 'usr-couns-rbac', email: 'couns-rbac@test.local', full_name: 'Counsellor RBAC', role: 'counsellor', is_active: true, tenant_id: 'default', institute_id: 'inst-1' } as any,
      ];
      store.students = [
        {
          id: 'stu-rbac-1',
          user_id: 'usr-stu-rbac',
          batch_id: 'batch-trn-1',
          full_name: 'RBAC Student',
          admission_number: 'ADM-RBAC-01',
          email: 'stu-rbac@test.local',
          tenant_id: 'default',
          institute_id: 'inst-1',
        } as any,
      ];
      store.sapAllocations = [
        {
          id: 'alloc-rbac-pend',
          tenant_id: 'default',
          institute_id: 'inst-1',
          student_id: 'stu-rbac-1',
          student_name: 'RBAC Student',
          admission_number: 'ADM-RBAC-01',
          system_id: 'sys-ecc-1',
          system_name: 'SAP ECC Sandbox',
          sid: 'ECC',
          client: '800',
          server_type: 'SAP_ECC',
          sap_user_id: 'PENDING',
          sap_password: '',
          valid_from: '',
          valid_to: '',
          status: 'Pending Allocation',
          provisioning_status: 'pending',
          is_complimentary: true,
          complimentary_consumed: false,
          complimentary_months: 3,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        } as any,
      ];
      store.studentPayments = [
        {
          id: 'pay-rbac-ecc-1',
          student_id: 'stu-rbac-1',
          student_name: 'RBAC Student',
          admission_number: 'ADM-RBAC-01',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Approved',
          payment_mode: 'UPI',
          payment_date: '2026-12-03',
          receipt_number: 'REC-RBAC-001',
          tenant_id: 'default',
        } as any,
      ];
      store.studentFees = [{ id: 'sf-rbac-1', student_id: 'stu-rbac-1', tenant_id: 'default' } as any];

      const roleOverride = (r: string) => {
        if (r === 'support') return { id: 'usr-sup-rbac', email: 'sup-rbac@test.local', institute_id: 'inst-1', allowed_institutes: ['inst-1'] };
        if (r === 'trainer') return { id: 'usr-trn-rbac', email: 'trn-rbac@test.local', institute_id: 'inst-1', allowed_institutes: ['inst-1'] };
        if (r === 'onboarding_team') return { id: 'usr-onb-rbac', email: 'onb-rbac@test.local', institute_id: 'inst-1', allowed_institutes: ['inst-1'] };
        if (r === 'accountant') return { id: 'usr-acc-rbac', email: 'acc-rbac@test.local', institute_id: 'inst-1', allowed_institutes: ['inst-1'] };
        if (r === 'student') return { id: 'usr-stu-rbac', email: 'stu-rbac@test.local', institute_id: 'inst-1' };
        if (r === 'counsellor') return { id: 'usr-couns-rbac', email: 'couns-rbac@test.local', institute_id: 'inst-1' };
        return { institute_id: 'inst-1', allowed_institutes: ['inst-1'] };
      };

      // 1. GET allocations allowed for super_admin, admin, support, trainer, onboarding_team, accountant, student; denied for counsellor
      for (const allowedRole of ['super_admin', 'admin', 'support', 'trainer', 'onboarding_team', 'accountant']) {
        const res = await sapAllocationsGet(await makeAuthedRequest(allowedRole, 'GET', undefined, roleOverride(allowedRole)));
        expect(res.status).toBe(200);
      }
      // Trainer is strictly scoped to assigned batch students (not institute-wide) and rejects cross-institute
      store.students.push({
        id: 'stu-unassigned-1',
        user_id: 'usr-stu-unassigned',
        batch_id: 'batch-other-1',
        full_name: 'Unassigned Student',
        admission_number: 'ADM-UNASS-01',
        email: 'unassigned@test.local',
        tenant_id: 'default',
        institute_id: 'inst-1',
      } as any);
      store.sapAllocations.push({
        id: 'alloc-unassigned-1',
        tenant_id: 'default',
        institute_id: 'inst-1',
        student_id: 'stu-unassigned-1',
        student_name: 'Unassigned Student',
        admission_number: 'ADM-UNASS-01',
        system_id: 'sys-ecc-1',
        system_name: 'SAP ECC Sandbox',
        sid: 'ECC',
        client: '800',
        server_type: 'SAP_ECC',
        sap_user_id: 'PENDING',
        sap_password: '',
        valid_from: '',
        valid_to: '',
        status: 'Pending Allocation',
        provisioning_status: 'pending',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      } as any);
      const trainerScopedRes = await sapAllocationsGet(await makeAuthedRequest('trainer', 'GET', undefined, roleOverride('trainer')));
      const trainerScopedJson = await trainerScopedRes.json();
      expect(trainerScopedJson.allocations.map((a: any) => a.id)).toEqual(['alloc-rbac-pend']);
      const trainerOtherInstRes = await sapAllocationsGet(
        await makeAuthedRequest('trainer', 'GET', undefined, { id: 'usr-trn-inst2', email: 'trn-inst2@test.local', institute_id: 'inst-2', allowed_institutes: ['inst-2'] })
      );
      const trainerOtherInstJson = await trainerOtherInstRes.json();
      expect(trainerOtherInstJson.allocations).toHaveLength(0);
      store.sapAllocations = store.sapAllocations.filter((a) => a.id !== 'alloc-unassigned-1');
      store.students = store.students.filter((s) => s.id !== 'stu-unassigned-1');
      const stuGet = await sapAllocationsGet(
        await makeAuthedRequest('student', 'GET', undefined, roleOverride('student'))
      );
      expect(stuGet.status).toBe(200);
      const stuJson = await stuGet.json();
      expect(stuJson.allocations).toHaveLength(1);

      const counsellorGet = await sapAllocationsGet(await makeAuthedRequest('counsellor', 'GET', undefined, roleOverride('counsellor')));
      expect(counsellorGet.status).toBe(403);

      // 2. Trainer, Onboarding Team, Accounts Team, Student, Counsellor CANNOT confirm provisioning (Allocate & Activate)
      for (const deniedRole of ['trainer', 'onboarding_team', 'accountant', 'student', 'counsellor']) {
        const res = await sapAllocationsPost(
          await makeAuthedPost(
            deniedRole,
            {
              action: 'confirm_provisioning',
              allocationId: 'alloc-rbac-pend',
              sap_provisioned_confirmed: true,
              provisioning_reference: 'SU01-RBAC-DENY',
              activation_date: '2026-12-03',
            },
            roleOverride(deniedRole)
          )
        );
        expect(res.status).toBe(403);
      }

      // 3. Academic Support (support) CAN Allocate & Activate
      const supportActivate = await sapAllocationsPost(
        await makeAuthedPost(
          'support',
          {
            action: 'confirm_provisioning',
            allocationId: 'alloc-rbac-pend',
            sap_provisioned_confirmed: true,
            provisioning_reference: 'SU01-SUP-001',
            activation_date: '2026-12-03',
            sap_user_id: 'SAPRBAC01',
            sap_password: 'InitPass#99',
          },
          roleOverride('support')
        )
      );
      expect(supportActivate.status).toBe(200);
      const actJson = await supportActivate.json();
      expect(actJson.allocation.status).toBe('Active – Complimentary');

      // 4. Academic Support CAN reset password with SU01 confirmation; unconfirmed reset -> 400; Trainer, Onboarding Team, Accounts Team, Student CANNOT (403)
      for (const deniedRole of ['trainer', 'onboarding_team', 'accountant', 'student', 'counsellor']) {
        const res = await sapAllocationsPost(
          await makeAuthedPost(
            deniedRole,
            {
              action: 'reset_password',
              allocationId: 'alloc-rbac-pend',
              sap_password: 'NewSu01Pass#99',
              sap_reset_confirmed: true,
              provisioning_reference: 'SU01-PWD-DENY',
            },
            roleOverride(deniedRole)
          )
        );
        expect(res.status).toBe(403);
      }
      const unconfirmedReset = await sapAllocationsPost(
        await makeAuthedPost(
          'support',
          { action: 'reset_password', allocationId: 'alloc-rbac-pend', sap_password: 'NewSu01Pass#99' },
          roleOverride('support')
        )
      );
      expect(unconfirmedReset.status).toBe(400);

      const supportReset = await sapAllocationsPost(
        await makeAuthedPost(
          'support',
          {
            action: 'reset_password',
            allocationId: 'alloc-rbac-pend',
            sap_password: 'NewSu01Pass#99',
            sap_reset_confirmed: true,
            provisioning_reference: 'SU01-PWD-2026-001',
          },
          roleOverride('support')
        )
      );
      expect(supportReset.status).toBe(200);
      const resetJson = await supportReset.json();
      expect(resetJson.generatedPassword).toBeUndefined();
      expect(resetJson.allocation.sap_password).toBe('');

      // 5. Credential reveal: Academic Support & Student (own active provisioned) allowed; Trainer, Onboarding Team & Accounts Team denied (403)
      for (const deniedRole of ['trainer', 'onboarding_team', 'accountant', 'counsellor']) {
        const res = await sapAllocationsPost(
          await makeAuthedPost(deniedRole, { action: 'reveal_credentials', allocationId: 'alloc-rbac-pend' }, roleOverride(deniedRole))
        );
        expect(res.status).toBe(403);
      }
      const stuReveal = await sapAllocationsPost(
        await makeAuthedPost(
          'student',
          { action: 'reveal_credentials', allocationId: 'alloc-rbac-pend' },
          roleOverride('student')
        )
      );
      expect(stuReveal.status).toBe(200);
      const stuRevealJson = await stuReveal.json();
      expect(stuRevealJson.sap_user_id).toBe('SAPRBAC01');
      expect(stuRevealJson.sap_password).toBe('NewSu01Pass#99');

      // 6. Paid Renewal Verification: Academic Support allowed; Accountant, Trainer, Onboarding Team, Student denied (403)
      for (const deniedRole of ['accountant', 'trainer', 'onboarding_team', 'student', 'counsellor']) {
        const res = await sapAllocationsPost(
          await makeAuthedPost(
            deniedRole,
            {
              action: 'renew_allocation',
              allocationId: 'alloc-rbac-pend',
              paymentId: 'pay-rbac-ecc-1',
            },
            roleOverride(deniedRole)
          )
        );
        expect(res.status).toBe(403);
      }
      const supportRenew = await sapAllocationsPost(
        await makeAuthedPost(
          'support',
          {
            action: 'renew_allocation',
            allocationId: 'alloc-rbac-pend',
            paymentId: 'pay-rbac-ecc-1',
            provisioning_reference: 'SUP-REN-001',
          },
          roleOverride('support')
        )
      );
      expect(supportRenew.status).toBe(200);
      const renewJson = await supportRenew.json();
      expect(renewJson.allocation.valid_to).toBe('2027-06-03');
      // List responses never expose passwords
      const adminListRes = await sapAllocationsGet(await makeAuthedRequest('super_admin', 'GET', undefined, roleOverride('super_admin')));
      const adminListJson = await adminListRes.json();
      expect(adminListJson.allocations[0].sap_password).toBe('');

      // 7. Concurrent activation cannot consume the same entitlement twice
      store.sapAllocations.push({
        id: 'alloc-conc-s4h',
        tenant_id: 'default',
        institute_id: 'inst-1',
        student_id: 'stu-rbac-1',
        student_name: 'RBAC Student',
        admission_number: 'ADM-RBAC-01',
        system_id: 'sys-s4h-1',
        system_name: 'SAP S/4HANA Sandbox',
        sid: 'S4H',
        client: '100',
        server_type: 'SAP_S4HANA',
        sap_user_id: 'PENDING',
        sap_password: '',
        valid_from: '',
        valid_to: '',
        status: 'Pending Allocation',
        provisioning_status: 'pending',
        is_complimentary: true,
        complimentary_consumed: false,
        complimentary_months: 1,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      } as any);
      const [reqA, reqB] = await Promise.all([
        makeAuthedPost('support', {
          action: 'confirm_provisioning',
          allocationId: 'alloc-conc-s4h',
          sap_provisioned_confirmed: true,
          provisioning_reference: 'CONC-1',
          activation_date: '2026-12-03',
          sap_user_id: 'SAPS4HCONC1',
          sap_password: 'ConcPass#1',
        }, roleOverride('support')),
        makeAuthedPost('support', {
          action: 'confirm_provisioning',
          allocationId: 'alloc-conc-s4h',
          sap_provisioned_confirmed: true,
          provisioning_reference: 'CONC-2',
          activation_date: '2026-12-03',
          sap_user_id: 'SAPS4HCONC2',
          sap_password: 'ConcPass#2',
        }, roleOverride('support')),
      ]);
      const [concResA, concResB] = await Promise.all([sapAllocationsPost(reqA), sapAllocationsPost(reqB)]);
      const statuses = [concResA.status, concResB.status].sort();
      expect(statuses).toEqual([200, 409]);

      // 8. Revoked/Suspended accounts cannot be reactivated through payment alone & cross-allocation payment reuse is blocked
      store.sapAllocations.push({
        id: 'alloc-revoked-ecc',
        tenant_id: 'default',
        institute_id: 'inst-1',
        student_id: 'stu-rbac-1',
        student_name: 'RBAC Student',
        admission_number: 'ADM-RBAC-01',
        system_id: 'sys-ecc-1',
        system_name: 'SAP ECC Sandbox',
        sid: 'ECC',
        client: '800',
        server_type: 'SAP_ECC',
        sap_user_id: 'SAPREV01',
        sap_password: 'OldPass#1',
        valid_from: '2026-01-01',
        valid_to: '2026-04-01',
        status: 'Revoked',
        provisioning_status: 'provisioned',
        is_complimentary: true,
        complimentary_consumed: true,
        applied_payment_ids: [],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-04-01T00:00:00Z',
      } as any);
      store.studentPayments.push({
        id: 'pay-rbac-ecc-2',
        student_id: 'stu-rbac-1',
        student_name: 'RBAC Student',
        admission_number: 'ADM-RBAC-01',
        amount_paid: 1000,
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_ECC',
        server_validity_months: 3,
        status: 'Approved',
        payment_mode: 'UPI',
        payment_date: '2026-12-03',
        receipt_number: 'REC-RBAC-002',
        tenant_id: 'default',
      } as any);
      const revokedRenew = await sapAllocationsPost(
        await makeAuthedPost(
          'support',
          { action: 'renew_allocation', allocationId: 'alloc-revoked-ecc', paymentId: 'pay-rbac-ecc-2' },
          roleOverride('support')
        )
      );
      expect(revokedRenew.status).toBe(409);

      // Direct service call also refuses to reactivate a Revoked allocation
      const idxActive = store.sapAllocations.findIndex((a) => a.id === 'alloc-rbac-pend');
      if (idxActive >= 0) store.sapAllocations[idxActive].status = 'Revoked';
      const directRevoked = applyVerifiedServerFeePayment(
        store.studentPayments[1] as any,
        store.studentFees[0] as any,
        'usr-sup-rbac',
        { sapProvisionedConfirmed: true }
      );
      expect(directRevoked).toBeUndefined();
    } finally {
      store.sapAllocations = prevAllocs;
      store.studentPayments = prevPayments;
      store.studentFees = prevFees;
      store.students = prevStudents;
      store.users = prevUsers;
      store.batches = prevBatches;
    }
  });

  it('exposes eligiblePaymentsFor to support/admin only, excludes pending/rejected/consumed payments, and blocks pending/rejected renewal calls', async () => {
    const prevAllocs = [...store.sapAllocations];
    const prevPayments = [...store.studentPayments];
    const prevFees = [...store.studentFees];
    const prevUsers = [...store.users];
    const prevReceipts = [...store.receipts];

    try {
      store.users = [
        ...prevUsers,
        { id: 'usr-sup-elig', email: 'sup-elig@test.local', full_name: 'Support Elig', role: 'support', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-acc-elig', email: 'acc-elig@test.local', full_name: 'Acc Elig', role: 'accountant', is_active: true, tenant_id: 'default', institute_id: 'inst-1' } as any,
        { id: 'usr-admin-elig', email: 'admin-elig@test.local', full_name: 'Admin Elig', role: 'admin', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
      ];
      store.sapAllocations = [
        {
          id: 'alloc-elig-ecc',
          tenant_id: 'default',
          institute_id: 'inst-1',
          student_id: 'stu-elig-1',
          student_name: 'Elig Student',
          admission_number: 'ADM-ELIG-01',
          course_id: 'c1',
          course_name: 'SAP FICO',
          system_id: 'sys-ecc',
          system_name: 'SAP ECC',
          server_host: 'ecc.test.local',
          sid: 'DEV',
          instance_number: '01',
          client_number: '100',
          sap_user_id: 'SAP_ELIG_01',
          sap_password: 'StrongPassword#1',
          server_type: 'SAP_ECC',
          is_complimentary: true,
          complimentary_consumed: true,
          provisioning_status: 'provisioned',
          valid_from: '2026-12-01',
          valid_to: '2027-03-01',
          status: 'Active – Complimentary',
          applied_payment_ids: ['spr-consumed-ecc'],
          allocated_by: 'usr-sup-elig',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
      ];
      store.studentPayments = [
        {
          id: 'spr-pending-ecc',
          student_id: 'stu-elig-1',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Pending Approval',
          verification_status: 'Pending Verification',
          institute_id: 'inst-1',
          tenant_id: 'default',
        } as any,
        {
          id: 'spr-rejected-ecc',
          student_id: 'stu-elig-1',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Rejected',
          verification_status: 'Rejected',
          institute_id: 'inst-1',
          tenant_id: 'default',
        } as any,
        {
          id: 'spr-consumed-ecc',
          student_id: 'stu-elig-1',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Approved',
          verification_status: 'Verified',
          sap_allocation_id: 'alloc-elig-ecc',
          institute_id: 'inst-1',
          tenant_id: 'default',
        } as any,
        {
          id: 'spr-eligible-ecc',
          student_id: 'stu-elig-1',
          amount_paid: 1000,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_ECC',
          server_validity_months: 3,
          status: 'Approved',
          verification_status: 'Verified',
          institute_id: 'inst-1',
          tenant_id: 'default',
        } as any,
      ];
      store.studentFees = [{ id: 'sf-elig-1', student_id: 'stu-elig-1', tenant_id: 'default' } as any];

      const makeEligReq = async (role: string, overrides?: Record<string, unknown>) => {
        const actor = {
          id: `usr-${role}-elig`,
          email: `${role}@test.local`,
          full_name: role,
          role,
          is_active: true,
          tenant_id: 'default',
          institute_id: 'inst-1',
          allowed_institutes: ['inst-1'],
          ...overrides,
        };
        const payload = encodeURIComponent(JSON.stringify(actor));
        const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
        return new NextRequest(
          'http://localhost:3000/api/academics/sap-allocations?eligiblePaymentsFor=alloc-elig-ecc',
          {
            method: 'GET',
            headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
          }
        );
      };

      const supRes = await sapAllocationsGet(await makeEligReq('support', { id: 'usr-sup-elig' }));
      expect(supRes.status).toBe(200);
      const supJson = await supRes.json();
      expect(supJson.payments.map((p: any) => p.id)).toEqual(['spr-eligible-ecc']);

      const accDenied = await sapAllocationsGet(await makeEligReq('accountant', { id: 'usr-acc-elig' }));
      expect(accDenied.status).toBe(403);

      // Pending and rejected payments cannot extend SAP validity
      for (const badId of ['spr-pending-ecc', 'spr-rejected-ecc']) {
        const badRes = await sapAllocationsPost(
          await makeAuthedPost(
            'support',
            { action: 'renew_allocation', allocationId: 'alloc-elig-ecc', paymentId: badId },
            { id: 'usr-sup-elig', email: 'sup-elig@test.local', institute_id: 'inst-1', allowed_institutes: ['inst-1'] }
          )
        );
        expect(badRes.status).toBe(400);
      }
      expect(store.sapAllocations[0].valid_to).toBe('2027-03-01');

      // Consumed SAP SERVER_FEE receipt cannot be silently voided via feeWorkflowService.voidReceipt
      const consumedPay = store.studentPayments.find((p) => p.id === 'spr-eligible-ecc')!;
      consumedPay.sap_allocation_id = 'alloc-elig-ecc';
      consumedPay.receipt_number = 'REC-CONSUMED-001';
      store.receipts.push({
        id: 'rcpt-consumed-001',
        receipt_number: 'REC-CONSUMED-001',
        payment_id: 'spr-eligible-ecc',
        student_id: 'stu-elig-1',
        student_name: 'Eligible Student',
        student_code: 'STU-ELIG',
        course_name: 'SAP FICO',
        payment_amount: 1000,
        amount_in_words: 'One Thousand Rupees Only',
        payment_mode: 'UPI',
        payment_date: '2026-12-03',
        issued_by: 'usr-acc-elig',
        issued_at: '2026-12-03T10:00:00.000Z',
        status: 'Issued',
        tenant_id: 'default',
        sap_allocation_id: 'alloc-elig-ecc',
      } as any);
      expect(() =>
        feeWorkflowService.voidReceipt('rcpt-consumed-001', 'usr-admin-elig', 'Attempt to void consumed SAP payment')
      ).toThrow(/cannot be voided/i);
    } finally {
      store.sapAllocations = prevAllocs;
      store.studentPayments = prevPayments;
      store.studentFees = prevFees;
      store.users = prevUsers;
      store.receipts = prevReceipts;
    }
  });
});
