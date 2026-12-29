import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMISSION_CONTACT_SYNC_COLUMNS,
  ADMISSION_DETAIL_COLUMNS,
  ADMISSION_PORTAL_COLUMNS,
  ADMISSION_WORKFLOW_COLUMNS,
  BATCH_COLUMNS,
  CLASS_SESSION_COLUMNS,
  COURSE_MODULE_COLUMNS,
  COURSE_PORTAL_COLUMNS,
  COURSE_SUMMARY_COLUMNS,
  DOUBT_COUNT_COLUMNS,
  DOUBT_DETAIL_COLUMNS,
  DOUBT_LIST_COLUMNS,
  DOUBT_MESSAGE_COLUMNS,
  EXTERNAL_SAP_SERVER_COLUMNS,
  FEE_ACCOUNT_COLUMNS,
  IDEMPOTENCY_KEY_COLUMNS,
  INSTALLMENT_COLUMNS,
  JOB_APPLICATION_COLUMNS,
  JOB_OPENING_COLUMNS,
  LEAD_CONTACT_SYNC_COLUMNS,
  LEAD_HISTORY_AUDIT_COLUMNS,
  MOCK_INTERVIEW_SLOT_COLUMNS,
  MODULE_MOCK_INTERVIEW_COLUMNS,
  ONBOARDING_CASE_DETAIL_COLUMNS,
  ONBOARDING_CASE_WORKFLOW_COLUMNS,
  PLACEMENT_ENROLLMENT_COLUMNS,
  PLACEMENT_PROFILE_COLUMNS,
  PROFILE_AUTH_COLUMNS,
  PROFILE_IDENTITY_COLUMNS,
  PROFILE_SUMMARY_COLUMNS,
  SAP_ALLOCATION_DETAIL_COLUMNS,
  SAP_ALLOCATION_LIST_COLUMNS,
  SAP_SYSTEM_COLUMNS,
  STAFF_LEAVE_COLUMNS,
  STAFF_LEAVE_OVERLAP_COLUMNS,
  STUDENT_CONTACT_SYNC_COLUMNS,
  STUDENT_DASHBOARD_PROFILE_COLUMNS,
  STUDENT_DETAIL_COLUMNS,
  STUDENT_LIST_COLUMNS,
  STUDENT_PORTAL_COLUMNS,
  SYSTEM_SETTINGS_COLUMNS,
  TIMESHEET_ENTRY_COLUMNS,
  TIMESHEET_OVERLAP_COLUMNS,
  TIMESHEET_SUBMISSION_COLUMNS,
} from '@/lib/db/projections';

const ALL_PROJECTIONS = {
  PROFILE_AUTH_COLUMNS,
  PROFILE_SUMMARY_COLUMNS,
  PROFILE_IDENTITY_COLUMNS,
  STUDENT_PORTAL_COLUMNS,
  STUDENT_LIST_COLUMNS,
  STUDENT_DETAIL_COLUMNS,
  ADMISSION_WORKFLOW_COLUMNS,
  ADMISSION_PORTAL_COLUMNS,
  ADMISSION_DETAIL_COLUMNS,
  COURSE_PORTAL_COLUMNS,
  COURSE_SUMMARY_COLUMNS,
  ONBOARDING_CASE_WORKFLOW_COLUMNS,
  ONBOARDING_CASE_DETAIL_COLUMNS,
  SAP_ALLOCATION_LIST_COLUMNS,
  SAP_ALLOCATION_DETAIL_COLUMNS,
  SAP_SYSTEM_COLUMNS,
  LEAD_HISTORY_AUDIT_COLUMNS,
  BATCH_COLUMNS,
  CLASS_SESSION_COLUMNS,
  COURSE_MODULE_COLUMNS,
  DOUBT_COUNT_COLUMNS,
  DOUBT_LIST_COLUMNS,
  DOUBT_DETAIL_COLUMNS,
  DOUBT_MESSAGE_COLUMNS,
  FEE_ACCOUNT_COLUMNS,
  INSTALLMENT_COLUMNS,
  MOCK_INTERVIEW_SLOT_COLUMNS,
  PLACEMENT_PROFILE_COLUMNS,
  JOB_OPENING_COLUMNS,
  JOB_APPLICATION_COLUMNS,
  SYSTEM_SETTINGS_COLUMNS,
  TIMESHEET_OVERLAP_COLUMNS,
  TIMESHEET_ENTRY_COLUMNS,
  TIMESHEET_SUBMISSION_COLUMNS,
  STAFF_LEAVE_OVERLAP_COLUMNS,
  STAFF_LEAVE_COLUMNS,
  MODULE_MOCK_INTERVIEW_COLUMNS,
  STUDENT_DASHBOARD_PROFILE_COLUMNS,
  PLACEMENT_ENROLLMENT_COLUMNS,
  EXTERNAL_SAP_SERVER_COLUMNS,
  IDEMPOTENCY_KEY_COLUMNS,
  STUDENT_CONTACT_SYNC_COLUMNS,
  ADMISSION_CONTACT_SYNC_COLUMNS,
  LEAD_CONTACT_SYNC_COLUMNS,
};

describe('P1.2 Explicit Supabase Column Projections', () => {
  it('defines non-empty explicit column lists with no wildcards or sensitive auth/credential fields', () => {
    const forbiddenFields = ['password_hash', 'access_token', 'refresh_token', 'service_role'];
    for (const [name, cols] of Object.entries(ALL_PROJECTIONS)) {
      const list = cols.split(',').map((c) => c.trim()).filter(Boolean);
      expect(list.length, `${name} should not be empty`).toBeGreaterThan(3);
      expect(list.includes('*'), `${name} must not contain wildcard *`).toBe(false);
      expect(new Set(list).size, `${name} should not have duplicate columns`).toBe(list.length);
      for (const forbidden of forbiddenFields) {
        expect(list, `${name} must not expose ${forbidden}`).not.toContain(forbidden);
      }
    }
  });

  it('excludes sap_password and applied_payment_ids from SAP_ALLOCATION_LIST_COLUMNS', () => {
    const list = SAP_ALLOCATION_LIST_COLUMNS.split(',').map((c) => c.trim());
    expect(list).not.toContain('sap_password');
    expect(list).not.toContain('applied_payment_ids');
    expect(list).toContain('tenant_id');
    expect(list).toContain('institute_id');
  });

  it('excludes heavy checklist/documents/notes blobs from ONBOARDING_CASE_WORKFLOW_COLUMNS', () => {
    const list = ONBOARDING_CASE_WORKFLOW_COLUMNS.split(',').map((c) => c.trim());
    expect(list).not.toContain('checklist');
    expect(list).not.toContain('documents');
    expect(list).not.toContain('notes');
    expect(list).toContain('completion_percentage');
    expect(list).toContain('tenant_id');
    expect(list).toContain('institute_id');
  });

  it('preserves required tenant, institute, and financial fields in student & admission projections', () => {
    for (const proj of [STUDENT_PORTAL_COLUMNS, STUDENT_LIST_COLUMNS, STUDENT_DETAIL_COLUMNS]) {
      const cols = proj.split(',').map((c) => c.trim());
      expect(cols).toEqual(
        expect.arrayContaining(['id', 'tenant_id', 'institute_id', 'institute_name', 'total_fee', 'paid_amount', 'outstanding_amount'])
      );
    }
    for (const proj of [ADMISSION_WORKFLOW_COLUMNS, ADMISSION_PORTAL_COLUMNS, ADMISSION_DETAIL_COLUMNS]) {
      const cols = proj.split(',').map((c) => c.trim());
      expect(cols).toEqual(
        expect.arrayContaining(['id', 'tenant_id', 'institute_id', 'institute_name', 'course_fee', 'discount', 'net_payable', 'status'])
      );
    }
  });

  it('removes wildcard .select(*) from high-priority read routes', () => {
    const targetFiles = [
      'app/api/portal/me/route.ts',
      'app/api/dashboard/onboarding/route.ts',
      'app/api/users/route.ts',
      'app/api/staff/route.ts',
      'app/api/consultants/route.ts',
      'app/api/crm/history/route.ts',
      'app/api/ticketing/route.ts',
      'app/api/ticketing/[id]/route.ts',
      'app/api/students/[id]/route.ts',
      'app/api/students/[id]/tickets/route.ts',
      'lib/auth/payment-session.ts',
      'lib/supabase/sync-service.ts',
      'lib/services/sap-lab-service.ts',
      'lib/services/doubt-service.ts',
      'lib/services/leave-service.ts',
      'lib/services/mock-interview-slot-service.ts',
      'lib/services/mock-interview-service.ts',
      'lib/services/student-dashboard-service.ts',
      'lib/services/placement-service.ts',
      'lib/services/student-sync-service.ts',
      'lib/services/external-sap-server-service.ts',
      'lib/services/idempotency-service.ts',
      'lib/auth/credentials.ts',
    ];
    for (const rel of targetFiles) {
      const src = fs.readFileSync(path.resolve(rel), 'utf8');
      expect(src, `${rel} should not contain .select('*')`).not.toMatch(/\.select\(\s*['"]\*['"]\s*\)/);
    }
  });
});
