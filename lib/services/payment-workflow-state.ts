import { store } from './data-store';
import { canAccessInstituteRecord, isActorUnrestrictedInstitute, tenantId } from '@/lib/auth/tenant';
import { maskBankAccountFieldsForRole } from '@/lib/utils/bank-autofill';
import type { UserProfile } from '@/types';
import { resolveCanonicalCounsellorId } from './counsellor-service';
import { localTeamMembers } from './lead-security';

export const workflowKeys = [
  'studentPayments',
  'studentFees',
  'studentFinancialLedgers',
  'feeAccounts',
  'installments',
  'payments',
  'receipts',
  'students',
  'admissions',
  'onboardingCases',
  'onboardingAuditLogs',
  'notifications',
  'auditLogs',
  'users',
  'batches',
  'leads',
  'feeApprovalHistories',
  'feeRevisionRequests',
  'feeCategories',
] as const;
export type WorkflowSnapshot = Record<typeof workflowKeys[number], any[]>;

export function workflowSnapshot(tenant: string): WorkflowSnapshot {
  const students = new Set(store.students.filter((s) => tenantId(s) === tenant).map((s) => s.id));
  const users = new Set(store.users.filter((u) => tenantId(u) === tenant).map((u) => u.id));
  return Object.fromEntries(
    workflowKeys.map((key) => [
      key,
      structuredClone(
        (store[key] as any[])
          .filter((r) =>
            r.tenant_id
              ? r.tenant_id === tenant
              : r.student_id
              ? students.has(r.student_id)
              : r.user_id
              ? users.has(r.user_id)
              : tenant === 'default'
          )
          .map((r) => ({ ...r, tenant_id: tenant }))
      ),
    ])
  ) as WorkflowSnapshot;
}

export function mergeWorkflowSnapshot(snapshot: Partial<WorkflowSnapshot>, tenant?: string): void {
  for (const key of workflowKeys) {
    if (!snapshot[key]) continue;
    const rows = snapshot[key]!;
    const ids = new Set(rows.map((r) => r.id));
    (store as any)[key] =
      typeof window !== 'undefined'
        ? [...rows]
        : [
            ...rows,
            ...(store[key] as any[]).filter(
              (r) => !ids.has(r.id) && (!tenant || tenantId(r) !== tenant)
            ),
          ];
  }
}

function filterStudentsByAuthorizedAdmissions(
  students: WorkflowSnapshot['students'],
  allTenantAdmissions: WorkflowSnapshot['admissions'],
  allowedAdmissionIds: Set<string>,
  allowedCounsellorIds: Set<string>,
  actorTenant: string
) {
  const admissionsById = new Map(allTenantAdmissions.map((a) => [a.id, a]));
  const admissionsByNumber = new Map(
    allTenantAdmissions
      .filter((a) => Boolean(a.admission_number))
      .map((a) => [a.admission_number, a])
  );

  return students.filter((s) => {
    if (tenantId(s) !== actorTenant) return false;

    const hasAdmissionId = Boolean(s.admission_id);
    const hasAdmissionNumber = Boolean(s.admission_number);

    if (hasAdmissionId || hasAdmissionNumber) {
      const admById = hasAdmissionId ? admissionsById.get(s.admission_id) : undefined;
      const admByNumber = hasAdmissionNumber
        ? admissionsByNumber.get(s.admission_number)
        : undefined;

      // Deny if an explicit admission reference does not resolve in this tenant
      if (hasAdmissionId && !admById) return false;
      if (hasAdmissionNumber && !admByNumber) return false;

      // Deny conflicting admission references on the same student record
      if (admById && admByNumber && admById.id !== admByNumber.id) return false;

      const resolvedAdmission = admById || admByNumber;
      return Boolean(resolvedAdmission && allowedAdmissionIds.has(resolvedAdmission.id));
    }

    // Legacy counsellor_id fallback ONLY for genuinely unlinked student records
    const canonicalStudentCounsellorId =
      resolveCanonicalCounsellorId(s.counsellor_id) || s.counsellor_id;
    return (
      (Boolean(s.counsellor_id) && allowedCounsellorIds.has(s.counsellor_id)) ||
      (Boolean(canonicalStudentCounsellorId) &&
        allowedCounsellorIds.has(canonicalStudentCounsellorId))
    );
  });
}

export function visibleWorkflowSnapshot(
  actor: UserProfile,
  explicitTeamMembers?: string[]
): Partial<WorkflowSnapshot> {
  const actorTenant = tenantId(actor);
  const snapshot = workflowSnapshot(actorTenant);
  // Profiles and operational configuration are not part of a payment response.
  const { users, batches, leads, ...result } = snapshot;

  const clearFinancialKeys = (keys: readonly (keyof typeof result)[]) => {
    for (const k of keys) {
      if (Array.isArray(result[k])) {
        (result as any)[k] = [];
      }
    }
  };

  if (!actor || actor.is_active === false || !actor.role) {
    for (const k of Object.keys(result)) {
      if (Array.isArray((result as any)[k])) (result as any)[k] = [];
    }
    return result;
  }

  // Build verified student, admission & lead institute maps for relationship-based legacy NULL backfill resolution
  const admissionById = new Map((result.admissions || []).map((a) => [a.id, a]));
  const studentById = new Map((result.students || []).map((s) => [s.id, s]));
  const feeAccountById = new Map((result.feeAccounts || []).map((f) => [f.id, f]));
  const leadById = new Map((leads || []).map((l) => [l.id, l]));

  const resolveRecordInstituteId = (r: any): string | null => {
    if (!r) return null;
    if (typeof r.institute_id === 'string' && r.institute_id.trim()) {
      return r.institute_id.trim();
    }
    if (r.student_id && studentById.get(r.student_id)?.institute_id) {
      return studentById.get(r.student_id)!.institute_id || null;
    }
    const admId = r.admission_id || r.enrollment_id || studentById.get(r.student_id)?.admission_id;
    if (admId && admissionById.get(admId)?.institute_id) {
      return admissionById.get(admId)!.institute_id || null;
    }
    if (r.lead_id && leadById.get(r.lead_id)?.institute_id) {
      return leadById.get(r.lead_id)!.institute_id || null;
    }
    if (r.fee_account_id && feeAccountById.get(r.fee_account_id)?.institute_id) {
      return feeAccountById.get(r.fee_account_id)!.institute_id || null;
    }
    if (r.fee_id && feeAccountById.get(r.fee_id)?.institute_id) {
      return feeAccountById.get(r.fee_id)!.institute_id || null;
    }
    return null;
  };

  const isAllowedByInstitute = (r: any): boolean => {
    if (isActorUnrestrictedInstitute(actor)) return true;
    const resolvedInst = resolveRecordInstituteId(r);
    return canAccessInstituteRecord(actor, { tenant_id: r?.tenant_id || actorTenant, institute_id: resolvedInst });
  };

  // CRM history is served only through the parent-authorized CRM history endpoint.
  result.auditLogs = (result.auditLogs || []).filter((a) => a.module?.toUpperCase() !== 'CRM');
  result.notifications = (result.notifications || []).filter((n) => n.user_id === actor.id);

  // Enforce tenant + institute scoping across all core records BEFORE role narrowing
  if (!isActorUnrestrictedInstitute(actor) && actor.role !== 'student') {
    for (const key of [
      'admissions',
      'students',
      'feeAccounts',
      'studentFees',
      'studentPayments',
      'payments',
      'receipts',
      'installments',
      'onboardingCases',
      'studentFinancialLedgers',
      'feeApprovalHistories',
      'feeRevisionRequests',
    ] as const) {
      result[key] = (result[key] || []).filter((r: any) => isAllowedByInstitute(r));
    }
    const visibleStudentIds = new Set((result.students || []).map((s: any) => s.id));
    const visibleAdmIds = new Set((result.admissions || []).map((a: any) => a.id));
    const visiblePayIds = new Set([
      ...(result.payments || []).map((p: any) => p.id),
      ...(result.studentPayments || []).map((p: any) => p.id),
    ]);
    result.auditLogs = (result.auditLogs || []).filter(
      (a: any) =>
        a.user_id === actor.id ||
        visibleAdmIds.has(a.record_id) ||
        visibleStudentIds.has(a.record_id) ||
        visiblePayIds.has(a.record_id)
    );
    result.onboardingAuditLogs = (result.onboardingAuditLogs || []).filter((o: any) =>
      (result.onboardingCases || []).some((c: any) => c.id === o.case_id)
    );
  }

  if (actor.role === 'student' || actor.role === 'onboarding_team') {
    const allowed = new Set(
      result.students
        .filter((s) =>
          actor.role === 'student'
            ? s.user_id === actor.id
            : result.onboardingCases.some(
                (c) => c.student_id === s.id && c.assigned_staff_id === actor.id
              )
        )
        .map((s) => s.id)
    );
    for (const key of [
      'studentPayments',
      'studentFees',
      'studentFinancialLedgers',
      'feeAccounts',
      'installments',
      'payments',
      'receipts',
      'onboardingCases',
      'feeApprovalHistories',
      'feeRevisionRequests',
    ] as const) {
      result[key] = (result[key] || []).filter((r) => allowed.has(r.student_id));
    }
    result.students = result.students.filter((s) => allowed.has(s.id));
    result.admissions = result.admissions.filter((a) =>
      result.students.some((s) => s.admission_id === a.id)
    );
    result.auditLogs = [];
    result.onboardingAuditLogs = [];

    // Onboarding staff do not access raw payment instruments, receipts, or full financial ledgers
    if (actor.role === 'onboarding_team') {
      clearFinancialKeys([
        'studentPayments',
        'studentFinancialLedgers',
        'installments',
        'payments',
        'receipts',
        'feeApprovalHistories',
        'feeRevisionRequests',
      ]);
    }
  } else if (actor.role === 'counsellor') {
    const canonicalActorId = resolveCanonicalCounsellorId(actor.id) || actor.id;
    const allowedCounsellorIds = new Set([actor.id, canonicalActorId]);
    const allTenantAdmissions = (result.admissions || []).filter((a) => tenantId(a) === actorTenant);

    // Strict role-based isolation: Counsellors see ONLY admissions assigned to their counsellor_id
    result.admissions = allTenantAdmissions.filter((a) => {
      const canonicalAdmCounsellorId =
        resolveCanonicalCounsellorId(a.counsellor_id) || a.counsellor_id;
      return canonicalAdmCounsellorId === canonicalActorId || a.counsellor_id === actor.id;
    });

    const allowedAdmissionIds = new Set(result.admissions.map((a) => a.id));
    const allowedAdmissionNumbers = new Set(
      result.admissions.map((a) => a.admission_number).filter(Boolean)
    );

    result.students = filterStudentsByAuthorizedAdmissions(
      result.students || [],
      allTenantAdmissions,
      allowedAdmissionIds,
      allowedCounsellorIds,
      actorTenant
    );
    const allowedStudentIds = new Set(result.students.map((s) => s.id));

    result.studentPayments = (result.studentPayments || []).filter(
      (p) =>
        isAllowedByInstitute(p) &&
        (p.recorded_by === actor.id ||
          allowedStudentIds.has(p.student_id) ||
          allowedAdmissionIds.has(p.enrollment_id))
    );

    for (const key of [
      'studentFees',
      'studentFinancialLedgers',
      'feeAccounts',
      'installments',
      'payments',
      'receipts',
      'feeApprovalHistories',
      'feeRevisionRequests',
    ] as const) {
      result[key] = (result[key] || []).filter(
        (r: any) =>
          allowedStudentIds.has(r.student_id) ||
          allowedAdmissionIds.has(r.admission_id || r.enrollment_id) ||
          allowedAdmissionNumbers.has(r.admission_number)
      );
    }

    result.auditLogs = (result.auditLogs || []).filter(
      (a) =>
        a.user_id === actor.id ||
        allowedAdmissionIds.has(a.record_id) ||
        result.studentPayments.some((p: any) => p.id === a.record_id)
    );
    result.onboardingCases = [];
    result.onboardingAuditLogs = [];
  } else if (actor.role === 'counsellor_lead') {
    // Sales Lead sees own admissions + admissions assigned to verified team members
    const teamMembers =
      explicitTeamMembers ||
      localTeamMembers
        .filter((m) => m.tenant_id === actorTenant && m.leader_id === actor.id)
        .map((m) => m.member_id);

    const allowedCounsellorIds = new Set([
      actor.id,
      resolveCanonicalCounsellorId(actor.id) || actor.id,
      ...teamMembers,
      ...teamMembers.map((id) => resolveCanonicalCounsellorId(id) || id),
    ]);

    const allTenantAdmissions = (result.admissions || []).filter((a) => tenantId(a) === actorTenant);

    result.admissions = allTenantAdmissions.filter((a) => {
      const canonicalAdmCounsellorId =
        resolveCanonicalCounsellorId(a.counsellor_id) || a.counsellor_id;
      return Boolean(
        (canonicalAdmCounsellorId && allowedCounsellorIds.has(canonicalAdmCounsellorId)) ||
          (a.counsellor_id && allowedCounsellorIds.has(a.counsellor_id))
      );
    });

    const allowedAdmissionIds = new Set(result.admissions.map((a) => a.id));
    const allowedAdmissionNumbers = new Set(
      result.admissions.map((a) => a.admission_number).filter(Boolean)
    );

    result.students = filterStudentsByAuthorizedAdmissions(
      result.students || [],
      allTenantAdmissions,
      allowedAdmissionIds,
      allowedCounsellorIds,
      actorTenant
    );
    const allowedStudentIds = new Set(result.students.map((s) => s.id));

    for (const key of [
      'studentPayments',
      'studentFees',
      'studentFinancialLedgers',
      'feeAccounts',
      'installments',
      'payments',
      'receipts',
      'feeApprovalHistories',
      'feeRevisionRequests',
    ] as const) {
      result[key] = (result[key] || []).filter(
        (r: any) =>
          allowedStudentIds.has(r.student_id) ||
          allowedAdmissionIds.has(r.admission_id || r.enrollment_id) ||
          allowedAdmissionNumbers.has(r.admission_number)
      );
    }
    result.onboardingCases = [];
    result.onboardingAuditLogs = [];
  } else if (!['super_admin', 'admin', 'accountant'].includes(actor.role)) {
    // Non-finance roles (trainer, support, placement_coordinator, or unknown roles) must NEVER receive tenant fee/payment ledgers
    clearFinancialKeys([
      'studentPayments',
      'studentFees',
      'studentFinancialLedgers',
      'feeAccounts',
      'installments',
      'payments',
      'receipts',
      'feeApprovalHistories',
      'feeRevisionRequests',
      'feeCategories',
      'auditLogs',
      'onboardingCases',
      'onboardingAuditLogs',
    ]);
  }

  for (const key of ['studentPayments', 'payments', 'receipts', 'admissions'] as const) {
    if (Array.isArray(result[key])) {
      result[key] = result[key].map((rec: any) => maskBankAccountFieldsForRole(rec, actor.role));
    }
  }

  return result;
}
