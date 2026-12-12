-- Additive, backward-compatible migration for Canonical Server Customers & Renewal History
-- Preserves all existing students, admissions, onboarding_cases, sap_server_allocations, and financial records.

CREATE TABLE IF NOT EXISTS public.sap_server_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  institute_name TEXT,
  customer_code TEXT NOT NULL,
  customer_type TEXT NOT NULL DEFAULT 'server_only'
    CHECK (customer_type IN ('training_student', 'server_only')),
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  mobile_normalized TEXT NOT NULL,
  alternate_mobile TEXT,
  alternate_mobile_normalized TEXT,
  email TEXT,
  email_normalized TEXT,
  preferred_module TEXT,
  source TEXT DEFAULT 'direct_server_purchase',
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sap_server_customers_tenant_code
  ON public.sap_server_customers (tenant_id, customer_code);
CREATE INDEX IF NOT EXISTS idx_sap_server_customers_mobile_norm
  ON public.sap_server_customers (tenant_id, mobile_normalized);
CREATE INDEX IF NOT EXISTS idx_sap_server_customers_alt_mobile_norm
  ON public.sap_server_customers (tenant_id, alternate_mobile_normalized);
CREATE INDEX IF NOT EXISTS idx_sap_server_customers_email_norm
  ON public.sap_server_customers (tenant_id, email_normalized);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sap_server_customers_student_id
  ON public.sap_server_customers (tenant_id, student_id)
  WHERE student_id IS NOT NULL;

ALTER TABLE public.sap_server_allocations
  ALTER COLUMN student_id DROP NOT NULL;

ALTER TABLE public.sap_server_allocations
  ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.sap_server_customers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS customer_type TEXT NOT NULL DEFAULT 'training_student',
  ADD COLUMN IF NOT EXISTS customer_mobile TEXT,
  ADD COLUMN IF NOT EXISTS customer_email TEXT,
  ADD COLUMN IF NOT EXISTS sap_module TEXT,
  ADD COLUMN IF NOT EXISTS validity_package TEXT,
  ADD COLUMN IF NOT EXISTS renewal_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_renewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_id UUID,
  ADD COLUMN IF NOT EXISTS payment_amount NUMERIC,
  ADD COLUMN IF NOT EXISTS assigned_staff_id UUID,
  ADD COLUMN IF NOT EXISTS assigned_staff_name TEXT,
  ADD COLUMN IF NOT EXISTS remarks TEXT;

CREATE INDEX IF NOT EXISTS idx_sap_allocations_customer_id
  ON public.sap_server_allocations (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_sap_allocations_status_valid_to
  ON public.sap_server_allocations (tenant_id, status, valid_to);

CREATE TABLE IF NOT EXISTS public.sap_server_renewal_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  allocation_id UUID NOT NULL REFERENCES public.sap_server_allocations(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.sap_server_customers(id) ON DELETE SET NULL,
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL DEFAULT 'renewal'
    CHECK (event_type IN ('initial_activation', 'renewal', 'extension', 'additional_system')),
  validity_months INTEGER NOT NULL DEFAULT 1,
  amount NUMERIC NOT NULL DEFAULT 0,
  is_complimentary BOOLEAN NOT NULL DEFAULT false,
  payment_id UUID,
  payment_verified BOOLEAN NOT NULL DEFAULT false,
  previous_valid_to DATE,
  new_valid_from DATE,
  new_valid_to DATE,
  processed_by UUID,
  processed_by_name TEXT,
  remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sap_renewal_history_alloc
  ON public.sap_server_renewal_history (allocation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sap_renewal_history_tenant_event
  ON public.sap_server_renewal_history (tenant_id, event_type, created_at DESC);

ALTER TABLE public.sap_server_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_server_renewal_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage sap_server_customers" ON public.sap_server_customers;
CREATE POLICY "Staff manage sap_server_customers" ON public.sap_server_customers
  FOR ALL
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'accountant', 'support')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'accountant', 'support')
  );

DROP POLICY IF EXISTS "Staff manage sap_server_renewal_history" ON public.sap_server_renewal_history;
CREATE POLICY "Staff manage sap_server_renewal_history" ON public.sap_server_renewal_history
  FOR ALL
  USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'accountant', 'support')
  )
  WITH CHECK (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'onboarding_team', 'accountant', 'support')
  );
