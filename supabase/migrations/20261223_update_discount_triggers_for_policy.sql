-- Align legacy live Supabase discount triggers with the new 12-course + Super Admin
-- discount policy merged from origin/discount:
--   - Removes the hardcoded ₹20,000 minimum fee floor in enforce_admission_discount_policy()
--     so Recording courses (₹14,000 min) and Super Admin overrides (up to 100%) work.
--   - Removes the hardcoded 20% cap in enforce_addon_fee_no_discount_policy()
--     so Recording courses (30%) and Super Admin overrides (up to 100%) work.
--   - Preserves all core invariants:
--       * course_fee > 0
--       * 0 <= discount <= course_fee
--       * discount_reason mandatory when discount > 0
--       * no discounts on Server Fee or Rejoining Fee add-ons

CREATE OR REPLACE FUNCTION public.enforce_admission_discount_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_discount numeric := COALESCE(NEW.discount, 0);
  v_course_fee numeric := COALESCE(NEW.course_fee, 0);
  v_reason text := NULLIF(BTRIM(COALESCE(NEW.discount_reason, '')), '');
  v_is_new_or_changed boolean := (
    TG_OP = 'INSERT'
    OR NEW.discount IS DISTINCT FROM OLD.discount
    OR NEW.course_fee IS DISTINCT FROM OLD.course_fee
    OR NEW.discount_reason IS DISTINCT FROM OLD.discount_reason
  );
BEGIN
  IF NOT v_is_new_or_changed THEN
    RETURN NEW;
  END IF;

  IF v_course_fee <= 0 THEN
    RAISE EXCEPTION 'Course fee must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  IF v_discount < 0 THEN
    RAISE EXCEPTION 'Discount cannot be negative.' USING ERRCODE = '22023';
  END IF;

  IF v_discount > v_course_fee THEN
    RAISE EXCEPTION 'Invalid discount: Discount cannot exceed the course fee.' USING ERRCODE = '22023';
  END IF;

  IF v_discount > 0 AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Discount reason is mandatory whenever a non-zero Course Fee discount is entered.' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enforce_addon_fee_no_discount_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_is_addon boolean := (
    COALESCE(NEW.fee_category, '') ~* '(server|rejoin)'
    OR COALESCE(NEW.reference_type, '') IN ('SAP Server', 'Rejoining')
  );
  v_discount numeric := COALESCE(NEW.discount_amount, 0);
  v_disc_pct numeric := COALESCE(NEW.discount_percentage, 0);
  v_changed boolean := (
    TG_OP = 'INSERT'
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.discount_percentage IS DISTINCT FROM OLD.discount_percentage
    OR NEW.proposed_fee IS DISTINCT FROM OLD.proposed_fee
  );
BEGIN
  IF NOT v_changed THEN
    RETURN NEW;
  END IF;

  IF v_is_addon AND (v_discount > 0 OR v_disc_pct > 0) THEN
    RAISE EXCEPTION 'Course Fee discounts cannot be applied to Server Fees or Rejoining Fees.' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$function$;

NOTIFY pgrst, 'reload schema';
