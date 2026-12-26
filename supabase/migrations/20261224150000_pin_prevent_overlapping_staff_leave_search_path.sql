-- Phase 2C (DEF-SEC-001): Pin search_path on crm_private.prevent_overlapping_staff_leave()
-- NOT EXECUTED ON PRODUCTION — Requires explicit approval before applying.
--
-- Rollback:
--   ALTER FUNCTION crm_private.prevent_overlapping_staff_leave() RESET search_path;

CREATE OR REPLACE FUNCTION crm_private.prevent_overlapping_staff_leave()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = ''
AS $function$
DECLARE
  v_conflict_id UUID;
BEGIN
  IF NEW.status NOT IN ('PENDING', 'APPROVED') THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent leave mutations per (tenant_id, employee_id) within transaction
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(NEW.tenant_id || ':' || NEW.employee_id::TEXT)
  );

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
$function$;
