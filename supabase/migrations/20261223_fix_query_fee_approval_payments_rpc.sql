-- Fix public.query_fee_approval_payments so /api/fees/approvals queries Postgres
-- directly instead of always failing and falling back to fee_workflow_state.snapshot:
--   1. Join public.student_fee_accounts (was non-existent public.fee_accounts).
--   2. Remove references to non-existent public.students.counsellor_id.
--   3. Remove references to non-existent public.receipts.receipt_status / status.
--   4. Join public.admissions via COALESCE(fa.admission_id, s.admission_id) to avoid duplicate rows.
--   5. Hydrate student_name and phone from public.contacts when linked.
--   6. Prefer live public.profiles.full_name for counsellor_name so renamed staff stay synced.
--   7. Preserve service_role-only execution (DEF-SA-003).

CREATE OR REPLACE FUNCTION public.query_fee_approval_payments(
  p_tenant text,
  p_allowed_counsellor_ids text[] DEFAULT NULL,
  p_filters jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_student_q text := NULLIF(BTRIM(COALESCE(p_filters->>'studentQuery', '')), '');
  v_phone_q text := NULLIF(BTRIM(COALESCE(p_filters->>'phoneQuery', '')), '');
  v_global_q text := NULLIF(BTRIM(COALESCE(p_filters->>'globalSearch', '')), '');
  v_amount_exact numeric := CASE WHEN NULLIF(BTRIM(COALESCE(p_filters->>'amountExact', '')), '') IS NOT NULL THEN (p_filters->>'amountExact')::numeric ELSE NULL END;
  v_amount_min numeric := CASE WHEN NULLIF(BTRIM(COALESCE(p_filters->>'amountMin', '')), '') IS NOT NULL THEN (p_filters->>'amountMin')::numeric ELSE NULL END;
  v_amount_max numeric := CASE WHEN NULLIF(BTRIM(COALESCE(p_filters->>'amountMax', '')), '') IS NOT NULL THEN (p_filters->>'amountMax')::numeric ELSE NULL END;
  v_date_from date := CASE WHEN NULLIF(BTRIM(COALESCE(p_filters->>'dateFrom', '')), '') IS NOT NULL THEN (p_filters->>'dateFrom')::date ELSE NULL END;
  v_date_to date := CASE WHEN NULLIF(BTRIM(COALESCE(p_filters->>'dateTo', '')), '') IS NOT NULL THEN (p_filters->>'dateTo')::date ELSE NULL END;
  v_account_holder text := NULLIF(BTRIM(COALESCE(p_filters->>'accountHolder', '')), '');
  v_counsellor text := NULLIF(BTRIM(COALESCE(p_filters->>'counsellor', '')), '');
  v_institute text := NULLIF(BTRIM(COALESCE(p_filters->>'institute', '')), '');
  v_status text := COALESCE(NULLIF(BTRIM(COALESCE(p_filters->>'status', '')), ''), 'Pending Verification');
  v_sort_by text := COALESCE(NULLIF(BTRIM(COALESCE(p_filters->>'sortBy', '')), ''), 'payment_date');
  v_sort_dir text := CASE WHEN LOWER(COALESCE(p_filters->>'sortDir', 'desc')) = 'asc' THEN 'asc' ELSE 'desc' END;
  v_limit integer := LEAST(GREATEST(COALESCE((p_filters->>'limit')::integer, 25), 1), 200);
  v_offset integer := GREATEST(COALESCE((p_filters->>'offset')::integer, 0), 0);
  v_has_normalized boolean := false;
  v_result jsonb;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.payments p WHERE p.tenant_id = p_tenant LIMIT 1
  ) INTO v_has_normalized;

  IF NOT v_has_normalized THEN
    RETURN jsonb_build_object('use_snapshot_fallback', true);
  END IF;

  WITH enriched AS (
    SELECT
      COALESCE(p.external_payment_id, p.id::text) AS id,
      p.fee_account_id AS fee_id,
      p.student_id::text AS student_id,
      COALESCE(NULLIF(BTRIM(c.full_name), ''), NULLIF(BTRIM(s.full_name), ''), NULLIF(BTRIM(adm.student_name), ''), 'Student') AS student_name,
      COALESCE(adm.admission_number, s.admission_number, '') AS admission_number,
      COALESCE(s.student_unique_id, adm.student_unique_id, '') AS student_unique_id,
      COALESCE(s.student_code, '') AS student_code,
      COALESCE(NULLIF(BTRIM(c.phone), ''), NULLIF(BTRIM(s.phone), ''), NULLIF(BTRIM(adm.phone), ''), '') AS student_phone,
      COALESCE(adm.counsellor_id::text, '') AS counsellor_id,
      COALESCE(NULLIF(BTRIM(prof.full_name), ''), NULLIF(BTRIM(adm.counsellor_name), ''), 'Unassigned') AS counsellor_name,
      COALESCE(adm.institute_id, s.institute_id, '') AS institute_id,
      COALESCE(adm.institute_name, s.institute_name, '') AS institute_name,
      p.amount AS amount_paid,
      p.payment_date::text AS payment_date,
      p.payment_mode,
      p.transaction_reference,
      p.receipt_number,
      p.remarks AS notes,
      p.collected_by::text AS recorded_by,
      COALESCE(rec_prof.full_name, 'Staff') AS recorded_by_name,
      p.verification_status,
      p.status,
      p.verified_by::text AS verified_by,
      p.verified_at,
      p.rejection_reason,
      p.our_bank_profile_id,
      p.our_bank_name,
      p.our_bank_account_name,
      p.our_bank_account_id,
      p.our_upi_details,
      p.created_at,
      CASE
        WHEN LOWER(COALESCE(p.verification_status, '')) = 'verified' OR LOWER(COALESCE(p.status, '')) IN ('verified', 'approved', 'paid', 'settled') THEN 'Verified'
        WHEN LOWER(COALESCE(p.verification_status, '')) = 'rejected' OR LOWER(COALESCE(p.status, '')) IN ('rejected', 'cancelled', 'reversed') THEN 'Rejected'
        ELSE 'Pending Verification'
      END AS norm_status,
      CASE
        WHEN LOWER(COALESCE(p.payment_mode, '')) = 'cash' THEN 'Institute Cash Counter'
        ELSE COALESCE(NULLIF(BTRIM(p.our_bank_account_name), ''), '')
      END AS effective_account_holder
    FROM public.payments p
    LEFT JOIN public.students s ON s.id = p.student_id
    LEFT JOIN public.contacts c ON c.id = s.contact_id
    LEFT JOIN public.student_fee_accounts fa ON fa.id = p.fee_account_id
    LEFT JOIN public.admissions adm ON adm.id = COALESCE(fa.admission_id, s.admission_id)
    LEFT JOIN public.profiles prof ON prof.id = adm.counsellor_id
    LEFT JOIN public.profiles rec_prof ON rec_prof.id = p.collected_by
    WHERE p.tenant_id = p_tenant
      AND (
        p_allowed_counsellor_ids IS NULL
        OR adm.counsellor_id::text = ANY(p_allowed_counsellor_ids)
        OR p.collected_by::text = ANY(p_allowed_counsellor_ids)
      )
  ),
  base_filtered AS (
    SELECT *
    FROM enriched e
    WHERE
      (v_student_q IS NULL OR (
        e.student_name ILIKE '%' || v_student_q || '%'
        OR e.admission_number ILIKE '%' || v_student_q || '%'
        OR e.student_unique_id ILIKE '%' || v_student_q || '%'
        OR e.student_code ILIKE '%' || v_student_q || '%'
      ))
      AND (v_phone_q IS NULL OR (
        e.student_phone ILIKE '%' || v_phone_q || '%'
        OR regexp_replace(e.student_phone, '[^0-9]', '', 'g') ILIKE '%' || regexp_replace(v_phone_q, '[^0-9]', '', 'g') || '%'
      ))
      AND (v_global_q IS NULL OR (
        e.id ILIKE '%' || v_global_q || '%'
        OR e.student_name ILIKE '%' || v_global_q || '%'
        OR e.admission_number ILIKE '%' || v_global_q || '%'
        OR e.student_unique_id ILIKE '%' || v_global_q || '%'
        OR e.student_code ILIKE '%' || v_global_q || '%'
        OR e.student_phone ILIKE '%' || v_global_q || '%'
        OR COALESCE(e.receipt_number, '') ILIKE '%' || v_global_q || '%'
        OR COALESCE(e.transaction_reference, '') ILIKE '%' || v_global_q || '%'
        OR e.counsellor_name ILIKE '%' || v_global_q || '%'
        OR e.effective_account_holder ILIKE '%' || v_global_q || '%'
      ))
      AND (v_amount_exact IS NULL OR e.amount_paid = v_amount_exact)
      AND (v_amount_min IS NULL OR e.amount_paid >= v_amount_min)
      AND (v_amount_max IS NULL OR e.amount_paid <= v_amount_max)
      AND (v_date_from IS NULL OR e.payment_date::date >= v_date_from)
      AND (v_date_to IS NULL OR e.payment_date::date <= v_date_to)
      AND (v_account_holder IS NULL OR (
        (v_account_holder = '__CASH__' AND LOWER(COALESCE(e.payment_mode, '')) = 'cash')
        OR COALESCE(e.our_bank_profile_id, '') = v_account_holder
        OR LOWER(e.effective_account_holder) = LOWER(v_account_holder)
      ))
      AND (v_counsellor IS NULL OR (
        (v_counsellor = '__UNASSIGNED__' AND (e.counsellor_id = '' OR e.counsellor_name = 'Unassigned'))
        OR e.counsellor_id = v_counsellor
        OR LOWER(e.counsellor_name) = LOWER(v_counsellor)
      ))
      AND (v_institute IS NULL OR (
        (v_institute = '__UNASSIGNED__' AND e.institute_id = '' AND e.institute_name = '')
        OR e.institute_id = v_institute
        OR LOWER(e.institute_name) = LOWER(v_institute)
      ))
  ),
  status_filtered AS (
    SELECT *
    FROM base_filtered bf
    WHERE v_status = 'All' OR bf.norm_status = v_status
  ),
  status_summary AS (
    SELECT
      COUNT(*) FILTER (WHERE norm_status = 'Pending Verification') AS pending_count,
      COALESCE(SUM(amount_paid) FILTER (WHERE norm_status = 'Pending Verification'), 0) AS pending_amount,
      COUNT(*) FILTER (WHERE norm_status = 'Verified') AS verified_count,
      COALESCE(SUM(amount_paid) FILTER (WHERE norm_status = 'Verified'), 0) AS verified_amount,
      COUNT(*) FILTER (WHERE norm_status = 'Rejected') AS rejected_count,
      COALESCE(SUM(amount_paid) FILTER (WHERE norm_status = 'Rejected'), 0) AS rejected_amount,
      COUNT(*) AS all_count,
      COALESCE(SUM(amount_paid), 0) AS all_amount
    FROM base_filtered
  ),
  filtered_totals AS (
    SELECT
      COUNT(*) AS total_count,
      COALESCE(SUM(amount_paid), 0) AS total_amount
    FROM status_filtered
  ),
  paged AS (
    SELECT *
    FROM status_filtered sf
    ORDER BY
      CASE WHEN v_sort_by = 'student_name' AND v_sort_dir = 'asc' THEN LOWER(sf.student_name) END ASC NULLS LAST,
      CASE WHEN v_sort_by = 'student_name' AND v_sort_dir = 'desc' THEN LOWER(sf.student_name) END DESC NULLS LAST,
      CASE WHEN v_sort_by = 'amount_paid' AND v_sort_dir = 'asc' THEN sf.amount_paid END ASC NULLS LAST,
      CASE WHEN v_sort_by = 'amount_paid' AND v_sort_dir = 'desc' THEN sf.amount_paid END DESC NULLS LAST,
      CASE WHEN v_sort_by = 'payment_date' AND v_sort_dir = 'asc' THEN sf.payment_date END ASC NULLS LAST,
      CASE WHEN v_sort_by = 'payment_date' AND v_sort_dir = 'desc' THEN sf.payment_date END DESC NULLS LAST,
      sf.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'use_snapshot_fallback', false,
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(paged)) FROM paged), '[]'::jsonb),
    'totalCount', (SELECT total_count FROM filtered_totals),
    'totalAmount', (SELECT total_amount FROM filtered_totals),
    'statusCounts', (
      SELECT jsonb_build_object(
        'Pending Verification', pending_count,
        'Verified', verified_count,
        'Rejected', rejected_count,
        'All', all_count
      ) FROM status_summary
    ),
    'statusAmounts', (
      SELECT jsonb_build_object(
        'Pending Verification', pending_amount,
        'Verified', verified_amount,
        'Rejected', rejected_amount,
        'All', all_amount
      ) FROM status_summary
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
