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

export const STUDENT_DASHBOARD_SUMMARY_COLUMNS =
  'id, course_id, status' as const;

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

export const BATCH_COLUMNS =
  'id, batch_code, batch_name, course_id, trainer_id, training_mode, start_date, end_date, start_time, end_time, days, maximum_capacity, status, created_at, updated_at' as const;

export const CLASS_SESSION_COLUMNS =
  'id, batch_id, course_id, trainer_id, title, session_date, start_time, end_time, meeting_link, room_number, status, created_at, updated_at, topic, mode, classroom, notes' as const;

export const COURSE_MODULE_COLUMNS =
  'id, course_id, title, description, order_index, created_at, updated_at' as const;

export const DOUBT_COUNT_COLUMNS =
  'id, student_id, assigned_to_id, status, priority, updated_at, consultant_read_at' as const;

export const DOUBT_LIST_COLUMNS =
  'id, ticket_number, student_id, student_name, admission_number, course_id, course_name, batch_id, batch_name, assigned_to_id, assigned_to_name, assigned_to_role, title, description, category, priority, status, sap_tcode, resolved_at, created_at, updated_at, assigned_to, module_name, consultant_read_at' as const;

export const DOUBT_DETAIL_COLUMNS =
  `${DOUBT_LIST_COLUMNS}, resolution_notes, status_history` as const;

export const DOUBT_MESSAGE_COLUMNS =
  'id, doubt_id, sender_id, sender_name, sender_role, message, attachment_url, created_at' as const;

export const FEE_ACCOUNT_COLUMNS =
  'id, student_id, admission_id, original_fee, discount, net_payable, collected_amount, outstanding_balance, status, created_at, updated_at, course_id, discount_reason, paid_amount, outstanding_amount, payment_plan, institute_id, institute_name' as const;

export const INSTALLMENT_COLUMNS =
  'id, fee_account_id, installment_number, due_date, due_amount, paid_amount, status, paid_at, student_id, amount, paid_date, created_at' as const;

export const MOCK_INTERVIEW_SLOT_COLUMNS =
  'id, tenant_id, consultant_id, consultant_name, course_id, module_id, mock_topic, slot_date, slot_time, status, booked_student_id, booked_student_name, booked_at, notes, created_at, updated_at' as const;

export const PLACEMENT_PROFILE_COLUMNS =
  'id, student_id, resume_url, is_resume_approved, mock_interview_score, mock_interview_feedback, linkedin_url, github_url, skills, is_placement_ready, updated_at, resume_status, mock_interview_status, technical_interview_score, hr_interview_score, experience_years, preferred_location, expected_salary_lpa, placement_status, placed_company, placed_package_lpa, placed_date, created_at' as const;

export const JOB_OPENING_COLUMNS =
  'id, company_name, position, job_description, location, min_package, max_package, eligible_courses, application_deadline, status, posted_by, created_at, updated_at, job_title, module, experience_required, salary_range, description' as const;

export const JOB_APPLICATION_COLUMNS =
  'id, job_id, student_id, applied_at, status, notes' as const;

export const SYSTEM_SETTINGS_COLUMNS =
  'id, institute_name, tagline, address, phone, email, gst_number, default_currency, academic_year, receipt_prefix, invoice_prefix, timezone, enable_email_notifications, enable_sms_notifications, updated_at, logo_url, enable_whatsapp_notifications, authorized_bank_accounts' as const;

export const TIMESHEET_OVERLAP_COLUMNS =
  'id, tenant_id, consultant_user_id, activity_date, started_at, ended_at, start_time_ist, end_time_ist, crosses_midnight, duration_minutes, status' as const;

export const TIMESHEET_ENTRY_COLUMNS =
  'id, tenant_id, institute_id, consultant_user_id, consultant_name, activity_date, activity_type, sub_activity, student_id, student_name, course_id, course_name, enrollment_id, ticket_id, ticket_number, is_ticket_linked, mock_interview_id, onboarding_case_id, entry_method, started_at, ended_at, start_time_ist, end_time_ist, crosses_midnight, duration_minutes, description, work_status, remarks, status, submission_id, submitted_at, approved_at, approved_by, approved_by_name, returned_at, returned_by, return_reason, retroactive_reason, created_at, updated_at' as const;

export const TIMESHEET_SUBMISSION_COLUMNS =
  'id, tenant_id, consultant_user_id, reporting_date, status, total_entries, total_minutes, submitted_at, reviewed_at, reviewed_by, reviewed_by_name, return_reason, idempotency_key, created_at, updated_at' as const;

export const STAFF_LEAVE_OVERLAP_COLUMNS =
  'id, from_date, to_date, is_half_day, half_day_session, status' as const;

export const STAFF_LEAVE_COLUMNS =
  'id, tenant_id, institute_id, employee_id, employee_name, employee_role, leave_type, from_date, to_date, is_half_day, half_day_session, total_days, reason, status, reviewed_by, reviewed_by_name, reviewed_at, review_remarks, cancelled_at, cancellation_reason, created_at, updated_at' as const;

export const MODULE_MOCK_INTERVIEW_COLUMNS =
  'id, tenant_id, student_id, course_id, module_id, batch_id, attempt_number, status, score, remarks, internal_notes, interview_date, evaluated_by, evaluated_by_name, created_at, updated_at, topics, rubric_scores, total_score' as const;

export const STUDENT_DASHBOARD_PROFILE_COLUMNS =
  'id, tenant_id, student_id, course_duration, consultant_id, consultant_name, support_time_slot, shift_plan, current_topic, aadhar_full_name, dob, gender, mobile_number, alternate_mobile_number, whatsapp_same_as_mobile, whatsapp_number, email, current_city, state, native_place, current_address, highest_qualification, year_of_passing, percentage_or_cgpa, current_employment_status, total_work_experience, current_or_last_company, domain_experience, career_gap_duration, planned_start_date, planned_end_date, actual_start_date, actual_end_date, topic_schedule, created_at, updated_at, consultant_student_status' as const;

export const PLACEMENT_ENROLLMENT_COLUMNS =
  'id, tenant_id, student_id, student_name, admission_number, student_code, email, mobile_number, whatsapp_number, course_id, course_name, sap_module, batch_id, batch_name, trainer_id, trainer_name, enrollment_status, is_placement_eligible, eligibility_reasons, eligibility_overridden, override_reason, overridden_by, overridden_at, current_status, employment_status, current_company, current_designation, total_experience_years, relevant_sap_experience_years, current_ctc_lpa, expected_ctc_lpa, notice_period, last_working_date, highest_qualification, degree, specialization, college_university, graduation_year, percentage_or_cgpa, preferred_job_roles, preferred_locations, preferred_work_mode, willing_to_relocate, immediate_joiner, preferred_industry, resume_url, resume_name, resume_status, documents, declaration, enrollment_date, reviewed_at, reviewed_by, reviewed_by_name, assigned_placement_officer_id, assigned_placement_officer_name, internal_notes, rejection_reason, hold_reason, withdrawal_reason, more_info_required_notes, created_at, updated_at, institute_id, institute_name' as const;

export const EXTERNAL_SAP_SERVER_COLUMNS =
  'id, payment_id, tenant_id, institute_id, student_name, country_code, phone, canonical_phone, email, server_type, system_id, system_name, server_host, instance_number, sid, client_number, sap_user_id, activation_date, validity_months, valid_to, provisioning_reference, course_fee, discount, discount_reason, charges, net_payable, amount_paid, payment_mode, transaction_reference, payment_date, payment_proof_url, payment_notes, our_bank_profile_id, our_bank_name, our_bank_account_name, our_bank_account_id, our_upi_details, verification_status, status, is_renewal, renewed_from_id, receipt_number, verified_by, verified_by_name, verified_at, verification_notes, rejection_reason, recorded_by, recorded_by_name, recorded_by_role, source_audit_id, created_at, updated_at' as const;

export const IDEMPOTENCY_KEY_COLUMNS =
  'key, tenant_id, actor_id, operation, payload_hash, status, result, created_at, completed_at' as const;

export const STUDENT_CONTACT_SYNC_COLUMNS =
  'id, user_id, admission_id, full_name, phone, alternate_phone, email, tenant_id' as const;

export const ADMISSION_CONTACT_SYNC_COLUMNS =
  'id, lead_id, student_name, phone, alternate_phone, email, training_category, training_mode, tenant_id' as const;

export const LEAD_CONTACT_SYNC_COLUMNS =
  'id, full_name, phone, whatsapp_number, email, training_preference, tenant_id' as const;
