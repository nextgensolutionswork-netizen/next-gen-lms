-- =============================================================================
-- Expenses Module — Additive, Non-Destructive Enterprise Remediation Migration
-- Target: Supabase PostgreSQL (NOT YET APPLIED — PENDING USER APPROVAL)
-- =============================================================================

-- 1. Add missing workflow, approval, rejection, institute, and idempotency columns
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejected_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS creation_idempotency_key text UNIQUE;

-- 2. Allow custom categories (non-empty) while preserving existing valid categories
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_category_check
  CHECK (char_length(btrim(category)) > 0);

-- 3. Performance indexes for tenant-scoped listing, filtering, and reporting
CREATE INDEX IF NOT EXISTS idx_expenses_tenant_date
  ON public.expenses (tenant_id, expense_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_status
  ON public.expenses (tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_expenses_tenant_institute
  ON public.expenses (tenant_id, institute_id);

-- 4. Authoritative expense_categories table (additive)
CREATE TABLE IF NOT EXISTS public.expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'expense_categories' AND policyname = 'Accounts manage expense categories'
  ) THEN
    CREATE POLICY "Accounts manage expense categories"
      ON public.expense_categories
      FOR ALL
      USING (crm_private.get_current_user_role() = ANY (ARRAY['super_admin'::text, 'admin'::text, 'accountant'::text]));
  END IF;
END $$;

INSERT INTO public.expense_categories (name)
VALUES
  ('Trainer Honorarium'),
  ('Facility Rent'),
  ('Electricity & Utilities'),
  ('Cloud & Servers'),
  ('Marketing & Ads'),
  ('Software Licenses'),
  ('Office Supplies'),
  ('Miscellaneous')
ON CONFLICT (name) DO NOTHING;

-- 5. Atomic Approve Expense RPC (enforces <= 50k vs > 50k Super Admin policy)
CREATE OR REPLACE FUNCTION public.approve_expense_atomic(
  p_expense_id uuid,
  p_tenant text,
  p_approver_id uuid,
  p_approver_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_exp public.expenses%ROWTYPE;
BEGIN
  SELECT * INTO v_exp
    FROM public.expenses
    WHERE id = p_expense_id AND tenant_id = p_tenant
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found';
  END IF;

  IF v_exp.status NOT IN ('Pending Approval', 'Pending') THEN
    RAISE EXCEPTION 'Conflict: Only Pending Approval expenses can be approved (current: %)', v_exp.status USING ERRCODE = '40001';
  END IF;

  IF v_exp.amount > 50000 AND p_approver_role <> 'super_admin' THEN
    RAISE EXCEPTION 'Approval Policy Violation: Expenses exceeding 50000 require Super Admin authorization.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.expenses
    SET status = 'Approved',
        approved_by = p_approver_id,
        approved_at = now(),
        updated_at = now()
    WHERE id = p_expense_id AND tenant_id = p_tenant AND status IN ('Pending Approval', 'Pending')
    RETURNING * INTO v_exp;

  INSERT INTO public.audit_logs(user_id, user_email, module, action, record_id, payload)
    VALUES (
      p_approver_id,
      COALESCE((SELECT email FROM public.profiles WHERE id = p_approver_id), 'system@next-generpsolutions.com'),
      'FINANCE',
      'EXPENSE_APPROVED',
      p_expense_id::text,
      jsonb_build_object('status', 'Approved', 'amount', v_exp.amount, 'voucher_number', v_exp.voucher_number)
    );

  RETURN to_jsonb(v_exp);
END;
$$;
