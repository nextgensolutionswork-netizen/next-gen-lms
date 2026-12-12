-- Additive, idempotent indexes for Enterprise Onboarding, Admissions Register & Student Search
CREATE INDEX IF NOT EXISTS idx_students_tenant_created_id
  ON public.students (tenant_id, created_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_students_tenant_institute_course
  ON public.students (tenant_id, institute_id, course_id);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_date_id
  ON public.admissions (tenant_id, admission_date DESC, id);

CREATE INDEX IF NOT EXISTS idx_onboarding_cases_tenant_institute_status
  ON public.onboarding_cases (tenant_id, institute_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sap_allocations_tenant_student_status
  ON public.sap_server_allocations (tenant_id, student_id, status, valid_to);
