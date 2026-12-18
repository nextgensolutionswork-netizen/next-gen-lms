import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, type AuthResult } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { recordAuditLog } from '@/lib/services/audit-service';
import { clearPaymentTransactionHydrationCache } from '@/lib/services/payment-workflow-transaction';
import type { UserProfile } from '@/types';

export type DeletableModuleKey =
  | 'leads'
  | 'lead_followups'
  | 'admissions'
  | 'students'
  | 'onboarding_cases'
  | 'mock_interviews'
  | 'mock_interview_slots'
  | 'courses'
  | 'course_modules'
  | 'lessons'
  | 'batches'
  | 'class_sessions'
  | 'assignments'
  | 'quizzes'
  | 'quiz_questions'
  | 'sap_server_systems'
  | 'sap_server_allocations'
  | 'external_sap_servers'
  | 'vendors'
  | 'expenses'
  | 'job_openings'
  | 'job_applications'
  | 'placement_enrollments'
  | 'student_doubts'
  | 'certificates'
  | 'profiles'
  | 'institutes'
  | 'bank_account_presets';

export interface DeletableModuleSpec {
  moduleKey: DeletableModuleKey;
  moduleName: string;
  tableName: string;
  label: string;
  storeKey?: keyof typeof store;
  dependencyWarning: string;
}

export const PROTECTED_RETENTION_TABLES = new Set([
  'audit_logs',
  'onboarding_audit_logs',
  'payment_email_logs',
  'payment_email_deliveries',
  'placement_enrollment_status_histories',
  'batch_transfer_audits',
  'payments',
  'receipts',
  'installments',
  'student_fee_accounts',
]);

export const DELETABLE_MODULES: Record<DeletableModuleKey, DeletableModuleSpec> = {
  leads: {
    moduleKey: 'leads',
    moduleName: 'CRM_LEADS',
    tableName: 'leads',
    label: 'CRM Lead',
    storeKey: 'leads',
    dependencyWarning: 'Linked follow-ups and lead activity history will be permanently removed.',
  },
  lead_followups: {
    moduleKey: 'lead_followups',
    moduleName: 'CRM_FOLLOWUPS',
    tableName: 'lead_followups',
    label: 'Follow-up / Demo',
    dependencyWarning: 'This scheduled follow-up or demo record will be permanently removed.',
  },
  admissions: {
    moduleKey: 'admissions',
    moduleName: 'ADMISSIONS',
    tableName: 'admissions',
    label: 'Admission',
    storeKey: 'admissions',
    dependencyWarning: 'Linked student, onboarding, and enrollment references may be affected.',
  },
  students: {
    moduleKey: 'students',
    moduleName: 'STUDENTS',
    tableName: 'students',
    label: 'Student',
    storeKey: 'students',
    dependencyWarning: 'Linked batch enrollments, attendance, mock interviews, doubts, and progress records may be cascaded.',
  },
  onboarding_cases: {
    moduleKey: 'onboarding_cases',
    moduleName: 'ONBOARDING',
    tableName: 'onboarding_cases',
    label: 'Onboarding Case',
    storeKey: 'onboardingCases',
    dependencyWarning: 'Student onboarding checklist and case tracking state will be permanently removed.',
  },
  mock_interviews: {
    moduleKey: 'mock_interviews',
    moduleName: 'MOCK_INTERVIEWS',
    tableName: 'module_mock_interviews',
    label: 'Mock Interview',
    dependencyWarning: 'Evaluation scores and attempt history for this mock interview will be permanently removed.',
  },
  mock_interview_slots: {
    moduleKey: 'mock_interview_slots',
    moduleName: 'MOCK_INTERVIEW_SLOTS',
    tableName: 'mock_interview_slots',
    label: 'Mock Interview Slot',
    dependencyWarning: 'Any student booking tied to this slot will be detached or removed.',
  },
  courses: {
    moduleKey: 'courses',
    moduleName: 'COURSES',
    tableName: 'courses',
    label: 'Course',
    storeKey: 'courses',
    dependencyWarning: 'Linked modules, lessons, and course assignments will be permanently affected.',
  },
  course_modules: {
    moduleKey: 'course_modules',
    moduleName: 'COURSE_MODULES',
    tableName: 'course_modules',
    label: 'Course Module',
    storeKey: 'modules',
    dependencyWarning: 'Linked lessons and module mock interview references will be affected.',
  },
  lessons: {
    moduleKey: 'lessons',
    moduleName: 'LESSONS',
    tableName: 'lessons',
    label: 'Lesson',
    storeKey: 'lessons',
    dependencyWarning: 'Student lesson progress records for this lesson will be removed.',
  },
  batches: {
    moduleKey: 'batches',
    moduleName: 'BATCHES',
    tableName: 'batches',
    label: 'Batch',
    storeKey: 'batches',
    dependencyWarning: 'Batch student rosters and class sessions tied to this batch will be affected.',
  },
  class_sessions: {
    moduleKey: 'class_sessions',
    moduleName: 'TRAINING_SCHEDULE',
    tableName: 'class_sessions',
    label: 'Class Session',
    dependencyWarning: 'Attendance records linked to this class session will be removed.',
  },
  assignments: {
    moduleKey: 'assignments',
    moduleName: 'ASSIGNMENTS',
    tableName: 'assignments',
    label: 'Assignment',
    storeKey: 'assignments',
    dependencyWarning: 'Student submissions and grades for this assignment will be permanently removed.',
  },
  quizzes: {
    moduleKey: 'quizzes',
    moduleName: 'ASSESSMENTS',
    tableName: 'quizzes',
    label: 'Assessment / Quiz',
    storeKey: 'quizzes',
    dependencyWarning: 'All quiz questions and student attempt records will be permanently removed.',
  },
  quiz_questions: {
    moduleKey: 'quiz_questions',
    moduleName: 'ASSESSMENT_QUESTIONS',
    tableName: 'quiz_questions',
    label: 'Quiz Question',
    storeKey: 'quizQuestions',
    dependencyWarning: 'This question will be permanently removed from the assessment bank.',
  },
  sap_server_systems: {
    moduleKey: 'sap_server_systems',
    moduleName: 'SAP_SERVERS',
    tableName: 'sap_server_systems',
    label: 'SAP Server System',
    storeKey: 'sapSystems',
    dependencyWarning: 'Active SAP allocations on this server system will be affected.',
  },
  sap_server_allocations: {
    moduleKey: 'sap_server_allocations',
    moduleName: 'SAP_ALLOCATIONS',
    tableName: 'sap_server_allocations',
    label: 'SAP Allocation',
    storeKey: 'sapAllocations',
    dependencyWarning: 'Student SAP credential and server allocation record will be permanently removed.',
  },
  external_sap_servers: {
    moduleKey: 'external_sap_servers',
    moduleName: 'EXTERNAL_SAP_SERVERS',
    tableName: 'external_sap_servers',
    label: 'External SAP Server',
    dependencyWarning: 'External SAP server tracking record will be permanently removed.',
  },
  vendors: {
    moduleKey: 'vendors',
    moduleName: 'VENDORS',
    tableName: 'vendors',
    label: 'Vendor',
    storeKey: 'vendors',
    dependencyWarning: 'Expense records referencing this vendor will have their vendor link cleared.',
  },
  expenses: {
    moduleKey: 'expenses',
    moduleName: 'EXPENSES',
    tableName: 'expenses',
    label: 'Expense',
    storeKey: 'expenses',
    dependencyWarning: 'Only non-protected operational expense entries can be permanently deleted.',
  },
  job_openings: {
    moduleKey: 'job_openings',
    moduleName: 'PLACEMENT_JOBS',
    tableName: 'job_openings',
    label: 'Job Opening',
    storeKey: 'jobOpenings',
    dependencyWarning: 'Candidate job applications for this opening will be removed.',
  },
  job_applications: {
    moduleKey: 'job_applications',
    moduleName: 'PLACEMENT_APPLICATIONS',
    tableName: 'job_applications',
    label: 'Job Application',
    storeKey: 'jobApplications',
    dependencyWarning: 'This placement application record will be permanently removed.',
  },
  placement_enrollments: {
    moduleKey: 'placement_enrollments',
    moduleName: 'PLACEMENT_ENROLLMENTS',
    tableName: 'placement_enrollments',
    label: 'Placement Enrollment',
    dependencyWarning: 'Placement eligibility and enrollment tracking record will be permanently removed.',
  },
  student_doubts: {
    moduleKey: 'student_doubts',
    moduleName: 'SUPPORT_TICKETS',
    tableName: 'student_doubts',
    label: 'Support Ticket',
    storeKey: 'doubts',
    dependencyWarning: 'All threaded messages and attachments on this ticket will be permanently removed.',
  },
  certificates: {
    moduleKey: 'certificates',
    moduleName: 'CERTIFICATES',
    tableName: 'certificates',
    label: 'Certificate',
    storeKey: 'certificates',
    dependencyWarning: 'Issued certificate verification record will be permanently removed.',
  },
  profiles: {
    moduleKey: 'profiles',
    moduleName: 'USER_MANAGEMENT',
    tableName: 'profiles',
    label: 'User / Staff Profile',
    storeKey: 'users',
    dependencyWarning: 'User course scopes and staff assignments for this account will be removed.',
  },
  institutes: {
    moduleKey: 'institutes',
    moduleName: 'INSTITUTES',
    tableName: 'system_settings',
    label: 'Institute Master',
    dependencyWarning: 'Institute configuration record will be permanently removed.',
  },
  bank_account_presets: {
    moduleKey: 'bank_account_presets',
    moduleName: 'BANK_ACCOUNTS',
    tableName: 'bank_account_presets',
    label: 'Bank Account Preset',
    dependencyWarning: 'Bank account preset configuration will be permanently removed.',
  },
};

/**
 * Centralized Super Admin-only deletion authorization guard.
 * Uses existing RBAC / session authentication and never trusts client-supplied roles.
 * Returns 401 for unauthenticated requests and 403 for any non-Super Admin role.
 */
export async function requireSuperAdminDeletion(
  request: NextRequest
): Promise<AuthResult> {
  const auth = await authenticateApiRequest(request, {
    allowedRoles: ['super_admin'],
  });
  if (auth.errorResponse) return auth;

  if (auth.user.role !== 'super_admin' || auth.user.is_active === false) {
    return {
      user: null,
      errorResponse: NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Permanent record deletion is restricted exclusively to Super Admin.',
        },
        { status: 403 }
      ),
    };
  }

  return auth;
}

export interface ExecuteDeletionParams {
  actor: UserProfile;
  moduleKey: DeletableModuleKey;
  ids: string[];
  reason: string;
}

export interface ExecuteDeletionResult {
  success: true;
  moduleName: string;
  tableName: string;
  deletionMode: 'individual' | 'bulk';
  affectedCount: number;
  deletedIds: string[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function executeSuperAdminDeletion(
  params: ExecuteDeletionParams
): Promise<ExecuteDeletionResult> {
  const { actor, moduleKey, ids, reason } = params;

  if (!actor || actor.role !== 'super_admin' || actor.is_active === false) {
    throw new Error('Forbidden: Only an active Super Admin can permanently delete records.');
  }

  const spec = DELETABLE_MODULES[moduleKey];
  if (!spec || PROTECTED_RETENTION_TABLES.has(spec.tableName)) {
    throw new Error(`Forbidden: Module "${moduleKey}" is protected and cannot be deleted.`);
  }

  const cleanReason = (reason || '').trim();
  if (cleanReason.length < 3) {
    throw new Error('A deletion reason (minimum 3 characters) is mandatory.');
  }

  const uniqueIds = Array.from(new Set((ids || []).map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('At least one record ID is required for deletion.');
  }

  if (moduleKey === 'profiles' && uniqueIds.includes(actor.id)) {
    throw new Error('Super Admin cannot delete their own active account.');
  }

  const deletionMode: 'individual' | 'bulk' = uniqueIds.length > 1 ? 'bulk' : 'individual';
  const now = new Date().toISOString();
  let affectedCount = 0;

  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const allUuids = uniqueIds.every((id) => UUID_REGEX.test(id));

    // Remove dependent onboarding_cases first (schema uses ON DELETE RESTRICT on student_id/admission_id)
    if (moduleKey === 'students' || moduleKey === 'admissions') {
      const fkColumn = moduleKey === 'students' ? 'student_id' : 'admission_id';
      const { error: obErr } = await admin
        .from('onboarding_cases')
        .delete()
        .in(fkColumn, uniqueIds);
      if (obErr) {
        throw new Error(
          obErr.message || 'Failed to delete linked onboarding case(s) before deletion.'
        );
      }
    }

    if (allUuids) {
      const { data: rpcData, error: rpcError } = await admin.rpc('execute_super_admin_delete', {
        p_module_name: spec.moduleName,
        p_table_name: spec.tableName,
        p_record_ids: uniqueIds,
        p_reason: cleanReason,
        p_actor_id: actor.id,
      });

      if (!rpcError && rpcData) {
        affectedCount = Number((rpcData as any).affected_count || uniqueIds.length);
      } else if (
        rpcError &&
        !/function.*execute_super_admin_delete|could not find the function/i.test(rpcError.message || '')
      ) {
        throw new Error(rpcError.message || 'Database deletion failed.');
      } else {
        // Fallback if migration RPC is not yet applied on a dev DB: snapshot -> delete -> audit
        const { data: snapshots } = await admin
          .from(spec.tableName)
          .select('*')
          .in('id', uniqueIds);

        const { error: delErr, count } = await admin
          .from(spec.tableName)
          .delete({ count: 'exact' })
          .in('id', uniqueIds);

        if (delErr) {
          throw new Error(delErr.message || 'Failed to delete record(s) from database.');
        }
        affectedCount = typeof count === 'number' ? count : (snapshots?.length || uniqueIds.length);

        const { error: auditErr } = await admin.from('audit_logs').insert({
          id: crypto.randomUUID(),
          user_id: actor.id,
          user_email: actor.email,
          action: deletionMode === 'bulk' ? 'BULK_PERMANENT_DELETE' : 'PERMANENT_DELETE',
          module: spec.moduleName,
          record_id: uniqueIds[0],
          payload: {
            tenant_id: actor.tenant_id || 'default',
            actor_id: actor.id,
            user_name: actor.full_name,
            user_role: actor.role,
            table_name: spec.tableName,
            record_ids: uniqueIds,
            reason: cleanReason,
            deletion_mode: deletionMode,
            affected_count: affectedCount,
            deletion_timestamp: now,
            old_value: snapshots || [],
            new_value: {
              table_name: spec.tableName,
              record_ids: uniqueIds,
              deleted_by: actor.id,
              deleted_by_email: actor.email,
              user_role: actor.role,
              deletion_reason: cleanReason,
              deletion_timestamp: now,
              deletion_mode: deletionMode,
              affected_count: affectedCount,
            },
          },
          created_at: now,
        });

        if (auditErr) {
          throw new Error(`Audit log creation failed: ${auditErr.message}`);
        }
      }
    } else {
      // Non-UUID string IDs (e.g. legacy local/demo IDs)
      const { data: snapshots } = await admin
        .from(spec.tableName)
        .select('*')
        .in('id', uniqueIds);

      const { error: delErr, count } = await admin
        .from(spec.tableName)
        .delete({ count: 'exact' })
        .in('id', uniqueIds);

      if (delErr) throw new Error(delErr.message || 'Failed to delete record(s).');
      affectedCount = typeof count === 'number' ? count : (snapshots?.length || uniqueIds.length);

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action: deletionMode === 'bulk' ? 'BULK_PERMANENT_DELETE' : 'PERMANENT_DELETE',
        module: spec.moduleName,
        record_id: uniqueIds[0],
        old_value: snapshots || [],
        new_value: {
          table_name: spec.tableName,
          record_ids: uniqueIds,
          deleted_by: actor.id,
          user_role: actor.role,
          deletion_reason: cleanReason,
          deletion_timestamp: now,
          deletion_mode: deletionMode,
          affected_count: affectedCount,
        },
      });
    }
  }

  // Synchronize in-memory store
  if (spec.storeKey && Array.isArray(store[spec.storeKey])) {
    const idSet = new Set(uniqueIds);
    const list = store[spec.storeKey] as any[];
    const snapshots = list.filter((item) => idSet.has(String(item.id)));
    if (!isLiveSupabaseEnabled()) {
      affectedCount = snapshots.length;
      if (affectedCount === 0) {
        throw new Error('No matching records found for deletion.');
      }
      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action: deletionMode === 'bulk' ? 'BULK_PERMANENT_DELETE' : 'PERMANENT_DELETE',
        module: spec.moduleName,
        record_id: uniqueIds[0],
        old_value: snapshots,
        new_value: {
          table_name: spec.tableName,
          record_ids: uniqueIds,
          deleted_by: actor.id,
          user_role: actor.role,
          deletion_reason: cleanReason,
          deletion_timestamp: now,
          deletion_mode: deletionMode,
          affected_count: affectedCount,
        },
      });
    }
    (store as any)[spec.storeKey] = list.filter((item) => !idSet.has(String(item.id)));
    if (moduleKey === 'students') {
      store.onboardingCases = (store.onboardingCases || []).filter(
        (c) => !idSet.has(String(c.student_id))
      );
    } else if (moduleKey === 'admissions') {
      store.onboardingCases = (store.onboardingCases || []).filter(
        (c) => !idSet.has(String(c.admission_id))
      );
    }
    store.persist();
  }

  clearPaymentTransactionHydrationCache();

  return {
    success: true,
    moduleName: spec.moduleName,
    tableName: spec.tableName,
    deletionMode,
    affectedCount,
    deletedIds: uniqueIds,
  };
}
