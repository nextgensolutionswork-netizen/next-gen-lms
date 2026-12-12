import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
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

  it('UI hides Shortcut/Reset/+30 Days on Pending Allocation and replaces +30 Days with Allocate & Activate and Paid Renewal', () => {
    const src = fs.readFileSync(path.join(root, 'app/(dashboard)/academics/sap-servers/page.tsx'), 'utf8');
    expect(src).toContain('Allocate &amp; Activate');
    expect(src).toContain('Allocate & Activate SAP Server Access');
    expect(src).toContain('Renew SAP Server Access (Paid Renewal)');
    expect(src).not.toContain('+30 Days');
    expect(src).not.toContain('handleExtend');
  });

  it('enforces Academic Support, Onboarding Team, Accounts Team, Admin, and Student RBAC responsibility matrix', async () => {
    const prevAllocs = [...store.sapAllocations];
    const prevPayments = [...store.studentPayments];
    const prevFees = [...store.studentFees];
    const prevStudents = [...store.students];
    const prevUsers = [...store.users];

    try {
      store.users = [
        ...prevUsers,
        { id: 'usr-sup-rbac', email: 'sup-rbac@test.local', full_name: 'Support RBAC', role: 'support', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-trn-rbac', email: 'trn-rbac@test.local', full_name: 'Trainer RBAC', role: 'trainer', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-onb-rbac', email: 'onb-rbac@test.local', full_name: 'Onboarding RBAC', role: 'onboarding_team', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-acc-rbac', email: 'acc-rbac@test.local', full_name: 'Accountant RBAC', role: 'accountant', is_active: true, tenant_id: 'default', institute_id: 'inst-1', allowed_institutes: ['inst-1'] } as any,
        { id: 'usr-stu-rbac', email: 'stu-rbac@test.local', full_name: 'RBAC Student', role: 'student', is_active: true, tenant_id: 'default', institute_id: 'inst-1' } as any,
        { id: 'usr-couns-rbac', email: 'couns-rbac@test.local', full_name: 'Counsellor RBAC', role: 'counsellor', is_active: true, tenant_id: 'default', institute_id: 'inst-1' } as any,
      ];
      store.students = [
        {
          id: 'stu-rbac-1',
          user_id: 'usr-stu-rbac',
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
      const stuGet = await sapAllocationsGet(
        await makeAuthedRequest('student', 'GET', undefined, roleOverride('student'))
      );
      expect(stuGet.status).toBe(200);
      const stuJson = await stuGet.json();
      expect(stuJson.allocations).toHaveLength(1);

      const counsellorGet = await sapAllocationsGet(await makeAuthedRequest('counsellor', 'GET', undefined, roleOverride('counsellor')));
      expect(counsellorGet.status).toBe(403);

      // 2. Trainer, Accounts Team, Student, Counsellor CANNOT confirm provisioning (Allocate & Activate);
      // Onboarding Team IS authorized for Allocate & Activate per approved policy
      for (const deniedRole of ['trainer', 'accountant', 'student', 'counsellor']) {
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

      // 2b. Onboarding Team CAN Allocate & Activate an eligible pending allocation
      const onbPendingAlloc = {
        ...store.sapAllocations.find((a) => a.id === 'alloc-rbac-pend')!,
        id: 'alloc-rbac-onb-pend',
        student_id: 'stu-rbac-onb',
        enrollment_id: 'enr-rbac-onb',
      };
      store.sapAllocations.push(onbPendingAlloc);
      const onbActivate = await sapAllocationsPost(
        await makeAuthedPost(
          'onboarding_team',
          {
            action: 'confirm_provisioning',
            allocationId: 'alloc-rbac-onb-pend',
            sap_provisioned_confirmed: true,
            provisioning_reference: 'SU01-ONB-001',
            activation_date: '2026-12-03',
            sap_user_id: 'SAPONB01',
            sap_password: 'InitPass#99',
          },
          roleOverride('onboarding_team')
        )
      );
      expect(onbActivate.status).toBe(200);
      const onbActJson = await onbActivate.json();
      expect(onbActJson.allocation.status).toBe('Active – Complimentary');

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

      // 4. Academic Support CAN reset password; Trainer, Onboarding Team, Accounts Team, Student CANNOT
      for (const deniedRole of ['trainer', 'onboarding_team', 'accountant', 'student', 'counsellor']) {
        const res = await sapAllocationsPost(
          await makeAuthedPost(
            deniedRole,
            { action: 'reset_password', allocationId: 'alloc-rbac-pend' },
            roleOverride(deniedRole)
          )
        );
        expect(res.status).toBe(403);
      }
      const supportReset = await sapAllocationsPost(
        await makeAuthedPost('support', { action: 'reset_password', allocationId: 'alloc-rbac-pend' }, roleOverride('support'))
      );
      expect(supportReset.status).toBe(200);
      const resetJson = await supportReset.json();
      expect(String(resetJson.generatedPassword).length).toBeGreaterThanOrEqual(6);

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
      expect(stuRevealJson.sap_password).toBe(resetJson.generatedPassword);

      // 6. Paid Renewal Verification: Academic Support & Accounts Team allowed; Trainer, Onboarding Team, Student denied (403)
      for (const deniedRole of ['trainer', 'onboarding_team', 'student', 'counsellor']) {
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
      const accountantRenew = await sapAllocationsPost(
        await makeAuthedPost(
          'accountant',
          {
            action: 'renew_allocation',
            allocationId: 'alloc-rbac-pend',
            paymentId: 'pay-rbac-ecc-1',
            provisioning_reference: 'ACC-VER-001',
          },
          roleOverride('accountant')
        )
      );
      expect(accountantRenew.status).toBe(200);
      const renewJson = await accountantRenew.json();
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
          'accountant',
          { action: 'renew_allocation', allocationId: 'alloc-revoked-ecc', paymentId: 'pay-rbac-ecc-2' },
          roleOverride('accountant')
        )
      );
      expect(revokedRenew.status).toBe(409);

      // Direct service call also refuses to reactivate a Revoked allocation
      const idxActive = store.sapAllocations.findIndex((a) => a.id === 'alloc-rbac-pend');
      if (idxActive >= 0) store.sapAllocations[idxActive].status = 'Revoked';
      const directRevoked = applyVerifiedServerFeePayment(
        store.studentPayments[1] as any,
        store.studentFees[0] as any,
        'usr-acc-rbac',
        { sapProvisionedConfirmed: true }
      );
      expect(directRevoked).toBeUndefined();
    } finally {
      store.sapAllocations = prevAllocs;
      store.studentPayments = prevPayments;
      store.studentFees = prevFees;
      store.students = prevStudents;
      store.users = prevUsers;
    }
  });
});
