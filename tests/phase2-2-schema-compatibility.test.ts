import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import { loadDashboardRelationalData } from '@/lib/services/dashboard-data-loader';
import { GET as getDashboardMetrics } from '@/app/api/dashboard/metrics/route';
import { GET as getDashboardEnhancements } from '@/app/api/dashboard/enhancements/route';
import { GET as getCrmSummary } from '@/app/api/crm/summary/route';
import { GET as getStudents } from '@/app/api/students/route';
import { GET as getAdmissions } from '@/app/api/admissions/route';
import { getLeadsPaginated } from '@/lib/services/crm-service';
import type { UserProfile } from '@/types';

/**
 * Authoritative column inventory from live PostgreSQL information_schema.columns
 * on project tgohtdzwehhjfahtgovq (captured 2026-12-14).
 */
const LIVE_SCHEMA_COLUMNS: Record<string, Set<string>> = {
  courses: new Set(['id', 'course_name', 'course_code', 'description', 'duration_weeks', 'category', 'trainer_id', 'thumbnail_url', 'price', 'status', 'created_at', 'updated_at', 'syllabus_url']),
  batches: new Set(['id', 'batch_code', 'batch_name', 'course_id', 'trainer_id', 'training_mode', 'start_date', 'end_date', 'start_time', 'end_time', 'days', 'maximum_capacity', 'status', 'created_at', 'updated_at']),
  batch_students: new Set(['id', 'batch_id', 'student_id', 'enrolled_at', 'status']),
  expenses: new Set(['id', 'voucher_number', 'vendor_id', 'category', 'amount', 'expense_date', 'payment_mode', 'reference_number', 'invoice_url', 'recorded_by', 'status', 'notes', 'created_at', 'tenant_id', 'bank_account_profile_id', 'bank_account', 'settled_by', 'settled_at', 'validated_amount', 'settlement_idempotency_key', 'approved_by', 'approved_at', 'rejected_by', 'rejected_at', 'rejection_reason', 'institute_id', 'institute_name', 'updated_at', 'creation_idempotency_key']),
  job_openings: new Set(['id', 'company_name', 'position', 'job_description', 'location', 'min_package', 'max_package', 'eligible_courses', 'application_deadline', 'status', 'posted_by', 'created_at', 'updated_at', 'description', 'job_title', 'module', 'experience_required', 'salary_range']),
  receipts: new Set(['id', 'receipt_number', 'payment_id', 'student_id', 'student_name', 'student_code', 'course_name', 'amount', 'amount_in_words', 'payment_mode', 'transaction_reference', 'receipt_date', 'issued_by', 'pdf_url', 'supply_type', 'place_of_supply', 'place_of_supply_code', 'sac_code', 'taxable_amount', 'cgst_rate', 'cgst_amount', 'sgst_rate', 'sgst_amount', 'igst_rate', 'igst_amount', 'total_tax', 'is_reverse_charge', 'irn', 'ack_no', 'ack_date', 'created_at', 'tenant_id', 'institute_id', 'institute_name', 'payment_category', 'fee_category', 'server_type', 'server_validity_months', 'server_start_date', 'server_expiry_date', 'sap_allocation_id']),
  admissions: new Set(['id', 'admission_number', 'student_name', 'phone', 'email', 'dob', 'gender', 'address', 'city', 'state', 'state_code', 'gstin', 'education', 'experience_years', 'current_employment_status', 'course_id', 'training_mode', 'batch_id', 'trainer_id', 'admission_date', 'course_fee', 'discount', 'discount_reason', 'net_payable', 'payment_plan', 'counsellor_id', 'status', 'created_at', 'updated_at', 'tenant_id', 'student_unique_id', 'alternate_phone', 'photo_url', 'our_bank_name', 'our_bank_account_name', 'our_bank_account_id', 'our_upi_details', 'counsellor_name', 'training_category', 'lead_id', 'institute_id', 'institute_name']),
  students: new Set(['id', 'user_id', 'admission_id', 'student_code', 'admission_number', 'full_name', 'email', 'phone', 'profile_photo', 'address', 'state', 'state_code', 'gstin', 'course_id', 'batch_id', 'trainer_id', 'joining_date', 'status', 'total_fee', 'paid_amount', 'outstanding_amount', 'attendance_percentage', 'course_progress', 'placement_status', 'created_at', 'updated_at', 'tenant_id', 'student_unique_id', 'alternate_phone', 'photo_url', 'institute_id', 'institute_name']),
  payments: new Set(['id', 'receipt_number', 'fee_account_id', 'student_id', 'amount', 'payment_mode', 'transaction_reference', 'payment_date', 'collected_by', 'remarks', 'created_at', 'tenant_id', 'our_bank_name', 'our_bank_account_name', 'our_bank_account_id', 'our_upi_details', 'our_bank_profile_id', 'status', 'verification_status', 'external_payment_id', 'verified_by', 'verified_at', 'rejection_reason', 'institute_id', 'institute_name', 'payment_category', 'fee_category', 'server_type', 'server_validity_months', 'server_start_date', 'server_expiry_date', 'sap_allocation_id', 'rejected_by', 'rejected_by_name', 'rejected_at', 'rejection_category', 'accountant_remarks', 'resubmission_count', 'resubmitted_by', 'resubmitted_by_name', 'resubmitted_at', 'correction_remarks', 'previous_values_snapshot', 'corrected_fields', 'version', 'updated_at']),
  leads: new Set(['id', 'lead_code', 'full_name', 'phone', 'email', 'interested_course_id', 'current_status', 'experience_years', 'training_preference', 'lead_source', 'campaign', 'counsellor_id', 'demo_preference', 'demo_date', 'follow_up_date', 'notes', 'stage', 'created_at', 'updated_at', 'country_code', 'whatsapp_country_code', 'whatsapp_number', 'tenant_id', 'created_by', 'canonical_phone', 'external_lead_id', 'idempotency_key', 'institute_id', 'institute_name', 'dob', 'address', 'education']),
  sap_server_allocations: new Set(['id', 'student_id', 'student_name', 'admission_number', 'course_id', 'course_name', 'system_id', 'system_name', 'server_host', 'sid', 'instance_number', 'client_number', 'sap_user_id', 'sap_password', 'valid_from', 'valid_to', 'status', 'allocated_by', 'created_at', 'updated_at', 'enrollment_id', 'server_type', 'is_complimentary', 'entitlement_amount', 'entitlement_months', 'entitlement_key', 'complimentary_consumed', 'activated_at', 'applied_payment_ids', 'tenant_id', 'institute_id', 'institute_name', 'provisioning_status', 'sap_provisioned_at', 'provisioning_reference']),
  onboarding_cases: new Set(['id', 'case_number', 'admission_id', 'admission_number', 'student_id', 'student_name', 'student_email', 'student_phone', 'course_id', 'course_name', 'batch_id', 'batch_name', 'trainer_id', 'trainer_name', 'assigned_staff_id', 'assigned_staff_name', 'assigned_at', 'status', 'blocked_reason', 'checklist', 'documents', 'orientation_date', 'orientation_mode', 'lms_account_created', 'lms_account_activated_at', 'portal_access_confirmed', 'academic_handover_confirmed', 'completed_at', 'completed_by', 'notes', 'due_date', 'created_at', 'updated_at', 'tenant_id', 'institute_id', 'institute_name', 'lms_id', 'training_type', 'admission_date', 'counsellor_id', 'counsellor_name', 'consultant_id', 'consultant_name', 'sap_package', 'completion_percentage']),
  profiles: new Set(['id', 'email', 'full_name', 'role', 'phone', 'avatar_url', 'is_active', 'must_change_password', 'branch_id', 'assigned_course_ids', 'created_at', 'updated_at', 'tenant_id', 'institute_id', 'allowed_institutes', 'tenant_wide_access']),
  student_dashboard_profiles: new Set(['id', 'tenant_id', 'student_id', 'course_duration', 'consultant_id', 'consultant_name', 'support_time_slot', 'shift_plan', 'current_topic', 'aadhar_full_name', 'dob', 'gender', 'mobile_number', 'alternate_mobile_number', 'whatsapp_same_as_mobile', 'whatsapp_number', 'email', 'current_city', 'state', 'native_place', 'current_address', 'highest_qualification', 'year_of_passing', 'percentage_or_cgpa', 'current_employment_status', 'total_work_experience', 'current_or_last_company', 'domain_experience', 'career_gap_duration', 'planned_start_date', 'planned_end_date', 'actual_start_date', 'actual_end_date', 'topic_schedule', 'created_at', 'updated_at', 'consultant_student_status']),
  crm_teams: new Set(['id', 'tenant_id', 'name', 'leader_id']),
  fee_workflow_state: new Set(['tenant_id', 'revision', 'snapshot', 'updated_at']),
  student_fee_accounts: new Set(['id', 'admission_id', 'student_id', 'tenant_id', 'institute_id']),
};

function makeStrictSchemaDb(tables: Record<string, any[]>) {
  return {
    from: (table: string) => {
      if (table === 'revoked_auth_sessions') {
        return { select: () => ({ in: () => ({ gt: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) };
      }
      let schemaError: any = null;
      const validCols = LIVE_SCHEMA_COLUMNS[table];

      const checkCol = (col: string) => {
        if (!schemaError && validCols && col && !validCols.has(col)) {
          schemaError = { code: '42703', message: `column ${table}.${col} does not exist` };
        }
      };

      const builder: any = {
        select: (cols: string) => {
          if (!validCols) {
            schemaError = { code: '42P01', message: `relation "public.${table}" does not exist` };
            return builder;
          }
          if (cols.trim() !== '*') {
            for (const rawCol of cols.split(',')) {
              const col = rawCol.trim();
              if (col && !validCols.has(col)) {
                schemaError = { code: '42703', message: `column ${table}.${col} does not exist` };
                break;
              }
            }
          }
          return builder;
        },
        eq: (col: string) => { checkCol(col); return builder; },
        neq: (col: string) => { checkCol(col); return builder; },
        gt: (col: string) => { checkCol(col); return builder; },
        gte: (col: string) => { checkCol(col); return builder; },
        lte: (col: string) => { checkCol(col); return builder; },
        is: (col: string) => { checkCol(col); return builder; },
        ilike: (col: string) => { checkCol(col); return builder; },
        in: (col: string) => { checkCol(col); return builder; },
        or: () => builder,
        order: (col: string) => { checkCol(col); return builder; },
        range: () => builder,
        limit: () => builder,
        maybeSingle: async () => (schemaError ? { data: null, error: schemaError } : { data: (tables[table] || [])[0] || null, error: null }),
        single: async () => (schemaError ? { data: null, error: schemaError } : { data: (tables[table] || [])[0] || null, error: null }),
        then: (resolve: (val: any) => void) => {
          if (schemaError) {
            resolve({ data: null, count: null, error: schemaError });
          } else {
            const rows = tables[table] || [];
            resolve({ data: rows, count: rows.length, error: null });
          }
        },
      };
      return builder;
    },
  };
}

async function makeAuthRequest(url: string, user: UserProfile): Promise<NextRequest> {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest(url, {
    headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
  });
}

describe('P0 Runtime Schema Compatibility — Live PostgreSQL Column Audit', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes strict live-schema column validation across dashboard, crm/summary, students, and admissions', async () => {
    const adminActor: UserProfile = {
      id: 'adm-1',
      email: 'admin@test.local',
      full_name: 'Admin',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const strictDb = makeStrictSchemaDb({
      profiles: [adminActor],
      courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', price: '35000', status: 'Published' }],
      batches: [{ id: 'bat-1', batch_name: 'FICO Batch', course_id: 'crs-1', status: 'Ongoing' }],
      batch_students: [],
      expenses: [],
      job_openings: [],
      receipts: [],
      admissions: [{ id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 35000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' }],
      students: [{ id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Active', total_fee: 35000, paid_amount: 35000, outstanding_amount: 0, created_at: '2026-12-05T10:00:00Z' }],
      payments: [{ id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 35000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' }],
      sap_server_allocations: [],
      leads: [],
      student_dashboard_profiles: [],
      crm_teams: [],
      fee_workflow_state: [
        {
          tenant_id: 'default',
          revision: 1,
          snapshot: {
            admissions: [
              { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 35000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
            ],
            students: [
              { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Inactive', total_fee: 35000, paid_amount: 20000, outstanding_amount: 15000, created_at: '2026-12-05T10:00:00Z' },
            ],
            payments: [
              { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 20000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
            ],
            feeAccounts: [
              { id: 'fa-1', tenant_id: 'default', student_id: 'stu-1', admission_id: 'adm-1', course_id: 'crs-1', original_fee: 35000, net_payable: 35000, paid_amount: 20000, outstanding_amount: 15000, status: 'Active', notes: 'hard balance', created_at: '2026-12-05T10:00:00Z' },
            ],
            studentFees: [],
            studentPayments: [
              { id: 'sp-1', tenant_id: 'default', student_id: 'stu-1', fee_id: 'fee-fa-1', enrollment_id: 'adm-1', amount_paid: 20000, status: 'Success', verification_status: 'Verified', payment_date: '2026-12-05' },
            ],
            receipts: [],
          },
        },
      ],
      onboarding_cases: [],
    });

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(strictDb as any);

    const rel = await loadDashboardRelationalData(adminActor, {
      includeCourses: true,
      includeBatches: true,
      includeExpenses: true,
      includeJobs: true,
      includeSapAllocations: true,
      includeLeads: true,
    });
    expect(rel.courses).toHaveLength(1);
    expect(rel.courses[0].course_name).toBe('SAP FICO');

    const metricsRes = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', adminActor)
    );
    expect(metricsRes.status).toBe(200);
    const metricsJson = await metricsRes.json();
    expect(metricsJson.courses).toHaveLength(1);
    expect(metricsJson.metrics.outstandingFees.totalOutstanding).toBe(15000);

    const enhRes = await getDashboardEnhancements(
      await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements', adminActor)
    );
    expect(enhRes.status).toBe(200);
    const enhJson = await enhRes.json();
    expect(enhJson.data.financialSummary.totalOutstanding).toBe(15000);
    expect(enhJson.data.hardBalance.activeCount).toBe(1);

    const crmRes = await getCrmSummary(
      await makeAuthRequest('http://localhost:3000/api/crm/summary?period=all', adminActor)
    );
    expect(crmRes.status).toBe(200);

    const studentsRes = await getStudents(
      await makeAuthRequest('http://localhost:3000/api/students?page=1&limit=25', adminActor)
    );
    expect(studentsRes.status).toBe(200);

    const admissionsRes = await getAdmissions(
      await makeAuthRequest('http://localhost:3000/api/admissions?page=1&limit=25', adminActor)
    );
    expect(admissionsRes.status).toBe(200);

    const leadsPage = await getLeadsPaginated({}, adminActor, { page: 1, pageSize: 25 });
    expect(leadsPage.pagination.pageSize).toBe(25);
  });

  it('fails closed for empty counsellor authorization scope under strict schema contract', async () => {
    const counsellorActor: UserProfile = {
      id: 'c-empty',
      email: 'empty@test.local',
      full_name: 'Empty Counsellor',
      role: 'counsellor',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const strictDb = makeStrictSchemaDb({
      profiles: [counsellorActor],
      courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', price: '35000', status: 'Published' }],
      batches: [],
      batch_students: [],
      expenses: [],
      job_openings: [],
      receipts: [],
      admissions: [{ id: 'adm-other', tenant_id: 'default', counsellor_id: 'c-other', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' }],
      students: [{ id: 'stu-other', tenant_id: 'default', admission_id: 'adm-other', status: 'Active', total_fee: 50000, paid_amount: 50000, outstanding_amount: 0, created_at: '2026-12-05T10:00:00Z' }],
      payments: [{ id: 'pay-other', tenant_id: 'default', student_id: 'stu-other', amount: 50000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05' }],
      sap_server_allocations: [],
      leads: [],
      onboarding_cases: [],
      fee_workflow_state: [
        {
          tenant_id: 'default',
          revision: 1,
          snapshot: {
            admissions: [{ id: 'adm-other', tenant_id: 'default', counsellor_id: 'c-other', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' }],
            students: [{ id: 'stu-other', tenant_id: 'default', admission_id: 'adm-other', status: 'Active', total_fee: 50000, paid_amount: 50000, outstanding_amount: 0, created_at: '2026-12-05T10:00:00Z' }],
            payments: [{ id: 'pay-other', tenant_id: 'default', student_id: 'stu-other', amount: 50000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05' }],
            feeAccounts: [],
            studentFees: [],
            studentPayments: [],
            receipts: [],
          },
        },
      ],
    });

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(strictDb as any);

    const metricsRes = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', counsellorActor)
    );
    expect(metricsRes.status).toBe(200);
    const body = await metricsRes.json();
    expect(body.metrics.collections.periodCollections).toBe(0);
    expect(body.metrics.instituteTotalAdmissions).toBe(0);
    expect(body.metrics.lifetime.totalStudents).toBe(0);
  });
});
