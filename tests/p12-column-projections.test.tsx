import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADMISSION_DETAIL_COLUMNS,
  ADMISSION_PORTAL_COLUMNS,
  ADMISSION_WORKFLOW_COLUMNS,
  COURSE_PORTAL_COLUMNS,
  COURSE_SUMMARY_COLUMNS,
  LEAD_HISTORY_AUDIT_COLUMNS,
  ONBOARDING_CASE_DETAIL_COLUMNS,
  ONBOARDING_CASE_WORKFLOW_COLUMNS,
  PROFILE_AUTH_COLUMNS,
  PROFILE_IDENTITY_COLUMNS,
  PROFILE_SUMMARY_COLUMNS,
  SAP_ALLOCATION_DETAIL_COLUMNS,
  SAP_ALLOCATION_LIST_COLUMNS,
  SAP_SYSTEM_COLUMNS,
  STUDENT_DETAIL_COLUMNS,
  STUDENT_LIST_COLUMNS,
  STUDENT_PORTAL_COLUMNS,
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
    ];
    for (const rel of targetFiles) {
      const src = fs.readFileSync(path.resolve(rel), 'utf8');
      expect(src, `${rel} should not contain .select('*')`).not.toMatch(/\.select\(\s*['"]\*['"]\s*\)/);
    }
  });
});
