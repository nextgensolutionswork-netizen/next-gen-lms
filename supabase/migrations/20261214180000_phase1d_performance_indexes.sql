-- Phase 1D: Additive, Backward-Compatible Database Performance Indexes
-- Target tables: leads, students, student_dashboard_profiles, admissions, payments, audit_logs, sap_server_allocations
-- Note: Uses CREATE INDEX IF NOT EXISTS for transactional migration compatibility (e.g. supabase db push).
-- For zero-lock production execution, use the CONCURRENTLY rollout procedure in phase_1d_database_index_optimization_report.md.

-- ============================================================================
-- Priority 1: CRM Leads (Phase 1A)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_leads_tenant_created_id
  ON public.leads USING btree (tenant_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_counsellor_created_id
  ON public.leads USING btree (tenant_id, counsellor_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_stage_created_id
  ON public.leads USING btree (tenant_id, stage, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_institute_created_id
  ON public.leads USING btree (tenant_id, institute_id, created_at DESC, id);

-- ============================================================================
-- Priority 2: Students & Consultant Profiles (Phase 1B)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_students_tenant_status_created_id
  ON public.students USING btree (tenant_id, status, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_students_tenant_institute_created_id
  ON public.students USING btree (tenant_id, institute_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_sdp_tenant_consultant_student
  ON public.student_dashboard_profiles USING btree (tenant_id, consultant_id, student_id);

CREATE INDEX IF NOT EXISTS idx_sdp_tenant_status_topic
  ON public.student_dashboard_profiles USING btree (tenant_id, consultant_student_status, current_topic);

-- ============================================================================
-- Priority 3: Admissions (Phase 1C)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_created_id
  ON public.admissions USING btree (tenant_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_counsellor_created_id
  ON public.admissions USING btree (tenant_id, counsellor_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_institute_date_id
  ON public.admissions USING btree (tenant_id, institute_id, admission_date DESC, id);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_status_created_id
  ON public.admissions USING btree (tenant_id, status, created_at DESC, id);

-- ============================================================================
-- Priority 4: Payments & First-Payment-Date Lookups
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_payments_tenant_student_verif_date
  ON public.payments USING btree (tenant_id, student_id, verification_status, payment_date ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_institute_verif_date
  ON public.payments USING btree (tenant_id, institute_id, verification_status, payment_date DESC);

-- ============================================================================
-- Priority 6: External SAP Server Allocations
-- (Note: idx_audit_logs_module_action_created already exists from 20261208_audit_trail_reconciliation_indexes.sql)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_sap_allocations_tenant_status_valid_to
  ON public.sap_server_allocations USING btree (tenant_id, status, valid_to);
