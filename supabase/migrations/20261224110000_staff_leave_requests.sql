-- Migration: 20261224110000_staff_leave_requests.sql
-- Purpose: Single-table Staff Leave Management persistence with strict constraints and RLS.
-- Note: Additive, idempotent migration. Do NOT execute against production without explicit authorization.

BEGIN;

CREATE TABLE IF NOT EXISTS public.staff_leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  employee_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  employee_role TEXT NOT NULL,
  leave_type TEXT NOT NULL CHECK (leave_type IN ('CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER')),
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  is_half_day BOOLEAN NOT NULL DEFAULT false,
  half_day_session TEXT CHECK (half_day_session IS NULL OR half_day_session IN ('FIRST_HALF', 'SECOND_HALF')),
  total_days NUMERIC(4,1) NOT NULL CHECK (total_days > 0),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by_name TEXT,
  reviewed_at TIMESTAMPTZ,
  review_remarks TEXT,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_slr_valid_dates CHECK (from_date <= to_date),
  CONSTRAINT chk_slr_half_day CHECK (
    (is_half_day = false AND half_day_session IS NULL)
    OR (
      is_half_day = true
      AND from_date = to_date
      AND half_day_session IN ('FIRST_HALF', 'SECOND_HALF')
      AND total_days = 0.5
    )
  ),
  CONSTRAINT chk_slr_no_self_review CHECK (reviewed_by IS NULL OR reviewed_by <> employee_id),
  CONSTRAINT chk_slr_reject_remarks CHECK (
    status <> 'REJECTED' OR (review_remarks IS NOT NULL AND length(trim(review_remarks)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_slr_tenant_employee_status_date
  ON public.staff_leave_requests (tenant_id, employee_id, status, from_date DESC);

CREATE INDEX IF NOT EXISTS idx_slr_tenant_status_created
  ON public.staff_leave_requests (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_slr_tenant_institute_dates
  ON public.staff_leave_requests (tenant_id, institute_id, from_date, to_date);

-- Database-level distributed concurrency protection across multiple serverless instances
CREATE OR REPLACE FUNCTION crm_private.prevent_overlapping_staff_leave()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_conflict_id UUID;
BEGIN
  IF NEW.status NOT IN ('PENDING', 'APPROVED') THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent leave mutations per (tenant_id, employee_id) within transaction
  PERFORM pg_advisory_xact_lock(hashtext(NEW.tenant_id || ':' || NEW.employee_id::TEXT));

  SELECT id INTO v_conflict_id
  FROM public.staff_leave_requests
  WHERE id <> NEW.id
    AND tenant_id = NEW.tenant_id
    AND employee_id = NEW.employee_id
    AND status IN ('PENDING', 'APPROVED')
    AND from_date <= NEW.to_date
    AND NEW.from_date <= to_date
    AND NOT (
      NEW.is_half_day = true
      AND is_half_day = true
      AND NEW.from_date = from_date
      AND NEW.half_day_session IS NOT NULL
      AND half_day_session IS NOT NULL
      AND NEW.half_day_session <> half_day_session
    )
  LIMIT 1;

  IF v_conflict_id IS NOT NULL THEN
    RAISE EXCEPTION 'Overlapping PENDING or APPROVED leave exists (%).', v_conflict_id
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_slr_prevent_overlap ON public.staff_leave_requests;
CREATE TRIGGER trg_slr_prevent_overlap
  BEFORE INSERT OR UPDATE OF from_date, to_date, is_half_day, half_day_session, status
  ON public.staff_leave_requests
  FOR EACH ROW
  EXECUTE FUNCTION crm_private.prevent_overlapping_staff_leave();

ALTER TABLE public.staff_leave_requests ENABLE ROW LEVEL SECURITY;

-- 1. Staff view own leave requests (students explicitly excluded)
DROP POLICY IF EXISTS "Staff view own leave requests" ON public.staff_leave_requests;
CREATE POLICY "Staff view own leave requests"
  ON public.staff_leave_requests
  FOR SELECT
  TO authenticated
  USING (
    employee_id = (SELECT auth.uid())
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() <> 'student'
  );

-- 2. Staff view approved leave calendar within tenant (students explicitly excluded)
DROP POLICY IF EXISTS "Staff view approved leave calendar" ON public.staff_leave_requests;
CREATE POLICY "Staff view approved leave calendar"
  ON public.staff_leave_requests
  FOR SELECT
  TO authenticated
  USING (
    status = 'APPROVED'
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() <> 'student'
  );

-- 3. Staff submit own PENDING leave request (students explicitly excluded)
DROP POLICY IF EXISTS "Staff apply own leave request" ON public.staff_leave_requests;
CREATE POLICY "Staff apply own leave request"
  ON public.staff_leave_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    employee_id = (SELECT auth.uid())
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() <> 'student'
    AND status = 'PENDING'
  );

-- 4. Staff cancel own PENDING leave request (cannot approve/reject or modify non-pending)
DROP POLICY IF EXISTS "Staff cancel own pending leave request" ON public.staff_leave_requests;
CREATE POLICY "Staff cancel own pending leave request"
  ON public.staff_leave_requests
  FOR UPDATE
  TO authenticated
  USING (
    employee_id = (SELECT auth.uid())
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() <> 'student'
    AND status = 'PENDING'
  )
  WITH CHECK (
    employee_id = (SELECT auth.uid())
    AND tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() <> 'student'
    AND status = 'CANCELLED'
  );

-- 5. Admin & Super Admin view tenant leave requests
DROP POLICY IF EXISTS "Management view tenant leave requests" ON public.staff_leave_requests;
CREATE POLICY "Management view tenant leave requests"
  ON public.staff_leave_requests
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin')
  );

-- 6. Admin & Super Admin approve/reject PENDING requests (self-review prohibited)
DROP POLICY IF EXISTS "Management review pending leave requests" ON public.staff_leave_requests;
CREATE POLICY "Management review pending leave requests"
  ON public.staff_leave_requests
  FOR UPDATE
  TO authenticated
  USING (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin')
    AND status = 'PENDING'
    AND employee_id <> (SELECT auth.uid())
  )
  WITH CHECK (
    tenant_id = crm_private.get_current_user_tenant_id()
    AND crm_private.get_current_user_role() IN ('super_admin', 'admin')
    AND status IN ('APPROVED', 'REJECTED')
    AND employee_id <> (SELECT auth.uid())
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
