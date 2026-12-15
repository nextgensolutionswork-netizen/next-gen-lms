-- Rollback SQL for Phase 1D: 20261214180000_phase1d_performance_indexes.sql
-- Drops ONLY newly proposed Phase 1D indexes. Never touches primary keys, unique constraints, or pre-existing indexes.

DROP INDEX IF EXISTS public.idx_leads_tenant_created_id;
DROP INDEX IF EXISTS public.idx_leads_tenant_counsellor_created_id;
DROP INDEX IF EXISTS public.idx_leads_tenant_stage_created_id;
DROP INDEX IF EXISTS public.idx_leads_tenant_institute_created_id;

DROP INDEX IF EXISTS public.idx_students_tenant_status_created_id;
DROP INDEX IF EXISTS public.idx_students_tenant_institute_created_id;
DROP INDEX IF EXISTS public.idx_sdp_tenant_consultant_student;
DROP INDEX IF EXISTS public.idx_sdp_tenant_status_topic;

DROP INDEX IF EXISTS public.idx_admissions_tenant_created_id;
DROP INDEX IF EXISTS public.idx_admissions_tenant_counsellor_created_id;
DROP INDEX IF EXISTS public.idx_admissions_tenant_institute_date_id;
DROP INDEX IF EXISTS public.idx_admissions_tenant_status_created_id;

DROP INDEX IF EXISTS public.idx_payments_tenant_student_verif_date;
DROP INDEX IF EXISTS public.idx_payments_tenant_institute_verif_date;

DROP INDEX IF EXISTS public.idx_sap_allocations_tenant_status_valid_to;
