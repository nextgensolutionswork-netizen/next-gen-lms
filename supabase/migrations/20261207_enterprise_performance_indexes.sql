-- Non-destructive Enterprise Performance Indexes
-- All indexes use IF NOT EXISTS; zero data mutation or RLS weakening.

CREATE INDEX IF NOT EXISTS idx_payments_tenant_payment_date
  ON public.payments (tenant_id, payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_status
  ON public.payments (tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_payments_tenant_student
  ON public.payments (tenant_id, student_id);

CREATE INDEX IF NOT EXISTS idx_receipts_tenant_payment
  ON public.receipts (tenant_id, payment_id);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_admission_date
  ON public.admissions (tenant_id, admission_date DESC);

CREATE INDEX IF NOT EXISTS idx_admissions_tenant_institute
  ON public.admissions (tenant_id, institute_id);

CREATE INDEX IF NOT EXISTS idx_students_tenant_status
  ON public.students (tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_students_tenant_institute
  ON public.students (tenant_id, institute_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created_at
  ON public.audit_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_tenant_created_at
  ON public.leads (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_tenant_active_role
  ON public.profiles (tenant_id, is_active, role);
