/**
 * Centralized, typed explicit column projections for Supabase PostgREST queries.
 * Avoids wildcard `.select('*')` over-fetching while preserving every column
 * required for authorization, tenant/institute scoping, financial reconciliation,
 * and API response compatibility.
 */

export const PROFILE_AUTH_COLUMNS =
  'id, email, full_name, role, phone, avatar_url, is_active, branch_id, assigned_course_ids, created_at, updated_at, tenant_id, institute_id, allowed_institutes, tenant_wide_access' as const;

export const PROFILE_SUMMARY_COLUMNS =
  'id, email, full_name, role, phone, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access, assigned_course_ids' as const;

export const PROFILE_IDENTITY_COLUMNS =
  'id, full_name, email, role, phone, tenant_id, institute_id, is_active' as const;

export const STUDENT_PORTAL_COLUMNS =
  'id, user_id, admission_id, student_code, admission_number, full_name, email, phone, alternate_phone, course_id, batch_id, trainer_id, joining_date, status, total_fee, paid_amount, outstanding_amount, attendance_percentage, course_progress, placement_status, created_at, updated_at, tenant_id, student_unique_id, photo_url, institute_id, institute_name' as const;

export const STUDENT_LIST_COLUMNS =
  'id, user_id, admission_id, student_code, admission_number, full_name, email, phone, course_id, batch_id, trainer_id, joining_date, status, total_fee, paid_amount, outstanding_amount, attendance_percentage, course_progress, placement_status, created_at, tenant_id, student_unique_id, institute_id, institute_name' as const;

export const STUDENT_DETAIL_COLUMNS =
  'id, user_id, admission_id, student_code, admission_number, full_name, email, phone, alternate_phone, profile_photo, photo_url, address, state, state_code, gstin, course_id, batch_id, trainer_id, joining_date, status, total_fee, paid_amount, outstanding_amount, attendance_percentage, course_progress, placement_status, created_at, updated_at, tenant_id, student_unique_id, institute_id, institute_name' as const;

export const ADMISSION_WORKFLOW_COLUMNS =
  'id, admission_number, student_name, phone, email, course_id, training_mode, batch_id, trainer_id, admission_date, course_fee, discount, discount_reason, net_payable, payment_plan, counsellor_id, counsellor_name, training_category, lead_id, status, created_at, updated_at, tenant_id, student_unique_id, alternate_phone, institute_id, institute_name' as const;

export const ADMISSION_PORTAL_COLUMNS =
  'id, admission_number, student_name, phone, email, course_id, training_mode, batch_id, trainer_id, admission_date, course_fee, discount, net_payable, payment_plan, counsellor_id, counsellor_name, training_category, status, created_at, updated_at, tenant_id, student_unique_id, institute_id, institute_name' as const;

export const ADMISSION_DETAIL_COLUMNS =
  'id, admission_number, student_name, phone, email, dob, gender, address, city, state, state_code, gstin, education, experience_years, current_employment_status, course_id, training_mode, batch_id, trainer_id, admission_date, course_fee, discount, discount_reason, net_payable, payment_plan, counsellor_id, counsellor_name, training_category, lead_id, status, created_at, updated_at, tenant_id, student_unique_id, alternate_phone, photo_url, our_bank_name, our_bank_account_name, our_bank_account_id, our_upi_details, institute_id, institute_name' as const;

export const COURSE_PORTAL_COLUMNS =
  'id, course_name, course_code, description, duration_weeks, category, trainer_id, thumbnail_url, price, status, syllabus_url, created_at, updated_at' as const;

export const COURSE_SUMMARY_COLUMNS =
  'id, course_name, course_code, duration_weeks, category, trainer_id, price, status' as const;

export const ONBOARDING_CASE_WORKFLOW_COLUMNS =
  'id, case_number, admission_id, admission_number, student_id, student_name, student_email, student_phone, course_id, course_name, batch_id, batch_name, trainer_id, trainer_name, assigned_staff_id, assigned_staff_name, assigned_at, status, blocked_reason, orientation_date, orientation_mode, lms_account_created, lms_account_activated_at, portal_access_confirmed, academic_handover_confirmed, completed_at, completed_by, due_date, created_at, updated_at, tenant_id, institute_id, institute_name, lms_id, training_type, admission_date, counsellor_id, counsellor_name, consultant_id, consultant_name, sap_package, completion_percentage' as const;

export const ONBOARDING_CASE_DETAIL_COLUMNS =
  `${ONBOARDING_CASE_WORKFLOW_COLUMNS}, checklist, documents, notes` as const;

export const SAP_ALLOCATION_LIST_COLUMNS =
  'id, student_id, student_name, admission_number, course_id, course_name, system_id, system_name, server_host, sid, instance_number, client_number, sap_user_id, valid_from, valid_to, status, allocated_by, created_at, updated_at, enrollment_id, server_type, is_complimentary, entitlement_amount, entitlement_months, entitlement_key, complimentary_consumed, activated_at, tenant_id, institute_id, institute_name, provisioning_status, sap_provisioned_at, provisioning_reference' as const;

export const SAP_ALLOCATION_DETAIL_COLUMNS =
  `${SAP_ALLOCATION_LIST_COLUMNS}, sap_password, applied_payment_ids` as const;

export const SAP_SYSTEM_COLUMNS =
  'id, system_name, sid, instance_number, server_host, sap_router, default_client, description, status, server_type, sap_module, is_active, created_at, updated_at' as const;

export const LEAD_HISTORY_AUDIT_COLUMNS =
  'id, user_id, user_name, user_role, action, module, record_id, old_value, new_value, details, tenant_id, created_at' as const;
