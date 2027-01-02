-- MST-034 (CFG-006): Atomic bank preset lifecycle transition + audit + idempotency RPC.
-- Guarantees bank_account_presets mutation, audit_logs insertion, and optional
-- idempotency_keys completion commit or roll back together in one PostgreSQL transaction.

CREATE OR REPLACE FUNCTION public.commit_bank_preset_lifecycle_transition(
  p_action text,
  p_account_id text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL,
  p_actor_email text DEFAULT NULL,
  p_actor_name text DEFAULT NULL,
  p_actor_role text DEFAULT NULL,
  p_actor_tenant_id text DEFAULT 'default',
  p_allowed_institutes text[] DEFAULT ARRAY[]::text[],
  p_tenant_wide_access boolean DEFAULT false,
  p_expected_status text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_payload_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_tenant text := COALESCE(NULLIF(trim(p_actor_tenant_id), ''), 'default');
  v_actor_name text := COALESCE(NULLIF(trim(p_actor_name), ''), 'Administrator');
  v_actor_email text := lower(trim(COALESCE(p_actor_email, '')));
  v_op text := 'bank_preset:' || COALESCE(p_action, '');
  v_idem public.idempotency_keys%ROWTYPE;
  v_preset public.bank_account_presets%ROWTYPE;
  v_updated public.bank_account_presets%ROWTYPE;
  v_prev_status text;
  v_prev_state text;
  v_new_status text;
  v_new_state text;
  v_audit_action text;
  v_audit_id uuid;
  v_row_count integer;
  v_transitions jsonb := '[]'::jsonb;
  v_old_transitions jsonb := '[]'::jsonb;
  v_verified_count integer := 0;
  v_result jsonb;
  v_has_idem boolean := (p_idempotency_key IS NOT NULL AND trim(p_idempotency_key) <> '');
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('verify', 'set_pending', 'archive', 'verify_all') THEN
    RAISE EXCEPTION 'UNSUPPORTED_ACTION: %', COALESCE(p_action, 'null') USING ERRCODE = '22023';
  END IF;

  IF p_actor_id IS NULL OR v_actor_email = '' OR p_actor_role IS NULL OR p_actor_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTOR' USING ERRCODE = '42501';
  END IF;

  -- Check/lock durable idempotency record when provided.
  IF v_has_idem THEN
    IF p_payload_hash IS NULL OR trim(p_payload_hash) = '' THEN
      RAISE EXCEPTION 'IDEMPOTENCY_HASH_REQUIRED' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_idem
    FROM public.idempotency_keys
    WHERE tenant_id = v_tenant
      AND actor_id = p_actor_id::text
      AND key = trim(p_idempotency_key)
    FOR UPDATE;

    IF FOUND THEN
      IF v_idem.tenant_id IS DISTINCT FROM v_tenant
         OR v_idem.actor_id IS DISTINCT FROM p_actor_id::text
         OR v_idem.operation IS DISTINCT FROM v_op
         OR v_idem.payload_hash IS DISTINCT FROM p_payload_hash THEN
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
      END IF;
      IF v_idem.status = 'completed' AND v_idem.result IS NOT NULL THEN
        RETURN jsonb_set(v_idem.result, '{replayed}', 'true'::jsonb, true);
      END IF;
    END IF;
  END IF;

  IF p_action = 'verify_all' THEN
    FOR v_preset IN
      SELECT *
      FROM public.bank_account_presets
      WHERE verification_status = 'pending'
        AND COALESCE(is_archived, false) = false
        AND (
          p_actor_role = 'super_admin'
          OR COALESCE(p_tenant_wide_access, false) = true
          OR institute_id IS NULL
          OR institute_id = ANY(COALESCE(p_allowed_institutes, ARRAY[]::text[]))
        )
      ORDER BY id ASC
      FOR UPDATE
    LOOP
      v_prev_status := COALESCE(
        v_preset.verification_status,
        CASE WHEN COALESCE(v_preset.is_verified, false) THEN 'verified' ELSE 'pending' END
      );

      UPDATE public.bank_account_presets
      SET is_verified = true,
          is_active = true,
          verification_status = 'verified',
          verified_at = v_now,
          verified_by = p_actor_id::text,
          updated_at = v_now
      WHERE id = v_preset.id;

      v_verified_count := v_verified_count + 1;
      v_old_transitions := v_old_transitions || jsonb_build_object(
        'id', v_preset.id,
        'previousStatus', v_prev_status
      );
      v_transitions := v_transitions || jsonb_build_object(
        'id', v_preset.id,
        'previousStatus', v_prev_status,
        'newStatus', 'verified'
      );
    END LOOP;

    IF v_verified_count > 0 THEN
      INSERT INTO public.audit_logs (
        user_id, user_email, user_name, user_role, tenant_id,
        module, action, record_id, old_value, new_value, created_at
      )
      VALUES (
        p_actor_id,
        v_actor_email,
        v_actor_name,
        p_actor_role,
        v_tenant,
        'SETTINGS',
        'ALL_BANK_PRESETS_VERIFIED',
        'bank_account_presets',
        jsonb_build_object('transitions', v_old_transitions),
        jsonb_build_object('verifiedCount', v_verified_count, 'transitions', v_transitions),
        v_now
      )
      RETURNING id INTO v_audit_id;
    END IF;

    v_result := jsonb_build_object(
      'success', true,
      'replayed', false,
      'action', p_action,
      'verifiedCount', v_verified_count,
      'audit_id', v_audit_id
    );
  ELSE
    IF p_account_id IS NULL OR trim(p_account_id) = '' THEN
      RAISE EXCEPTION 'ACCOUNT_ID_REQUIRED' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_preset
    FROM public.bank_account_presets
    WHERE id = p_account_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF p_actor_role <> 'super_admin'
       AND COALESCE(p_tenant_wide_access, false) = false
       AND v_preset.institute_id IS NOT NULL
       AND NOT (v_preset.institute_id = ANY(COALESCE(p_allowed_institutes, ARRAY[]::text[]))) THEN
      RAISE EXCEPTION 'FORBIDDEN_INSTITUTE' USING ERRCODE = '42501';
    END IF;

    v_prev_status := COALESCE(
      v_preset.verification_status,
      CASE
        WHEN COALESCE(v_preset.is_archived, false) THEN 'archived'
        WHEN COALESCE(v_preset.is_verified, false) THEN 'verified'
        ELSE 'pending'
      END
    );
    v_prev_state := CASE
      WHEN COALESCE(v_preset.is_archived, false) THEN 'archived'
      WHEN COALESCE(v_preset.is_active, false) THEN 'active'
      ELSE 'inactive'
    END;

    IF p_expected_status IS NOT NULL AND v_prev_status IS DISTINCT FROM p_expected_status THEN
      RAISE EXCEPTION 'STATUS_CONFLICT' USING ERRCODE = '40001';
    END IF;

    IF p_action = 'verify' THEN
      v_audit_action := 'BANK_PRESET_VERIFIED';
      v_new_status := 'verified';
      v_new_state := 'active';
      UPDATE public.bank_account_presets
      SET is_verified = true,
          is_active = true,
          verification_status = 'verified',
          verified_at = v_now,
          verified_by = p_actor_id::text,
          updated_at = v_now
      WHERE id = v_preset.id
      RETURNING * INTO v_updated;
    ELSIF p_action = 'set_pending' THEN
      v_audit_action := 'BANK_PRESET_PENDING';
      v_new_status := 'pending';
      v_new_state := 'inactive';
      UPDATE public.bank_account_presets
      SET is_verified = false,
          is_active = false,
          verification_status = 'pending',
          updated_at = v_now
      WHERE id = v_preset.id
      RETURNING * INTO v_updated;
    ELSE
      v_audit_action := 'BANK_PRESET_ARCHIVED';
      v_new_status := 'archived';
      v_new_state := 'archived';
      UPDATE public.bank_account_presets
      SET is_archived = true,
          is_active = false,
          is_verified = false,
          verification_status = 'archived',
          archived_at = v_now,
          updated_at = v_now
      WHERE id = v_preset.id
      RETURNING * INTO v_updated;
    END IF;

    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 1 THEN
      RAISE EXCEPTION 'ZERO_ROW_UPDATE' USING ERRCODE = '40001';
    END IF;

    -- Insert lifecycle audit event atomically; excludes account_number / secrets.
    INSERT INTO public.audit_logs (
      user_id, user_email, user_name, user_role, tenant_id,
      module, action, record_id, old_value, new_value, created_at
    )
    VALUES (
      p_actor_id,
      v_actor_email,
      v_actor_name,
      p_actor_role,
      v_tenant,
      'SETTINGS',
      v_audit_action,
      v_updated.id,
      jsonb_build_object(
        'previousStatus', v_prev_status,
        'previousState', v_prev_state
      ),
      jsonb_strip_nulls(jsonb_build_object(
        'newStatus', v_new_status,
        'newState', v_new_state,
        'account_holder_name', v_updated.account_holder_name,
        'institute_id', v_updated.institute_id
      )),
      v_now
    )
    RETURNING id INTO v_audit_id;

    v_result := jsonb_build_object(
      'success', true,
      'replayed', false,
      'action', p_action,
      'audit_id', v_audit_id,
      'previousStatus', v_prev_status,
      'previousState', v_prev_state,
      'newStatus', v_new_status,
      'newState', v_new_state,
      'account', jsonb_build_object(
        'id', v_updated.id,
        'account_holder_name', v_updated.account_holder_name,
        'bank_name', v_updated.bank_name,
        'account_number', v_updated.account_number,
        'branch', v_updated.branch,
        'account_type', v_updated.account_type,
        'upi_id', v_updated.upi_id,
        'institute_id', v_updated.institute_id,
        'is_primary', v_updated.is_primary,
        'is_active', v_updated.is_active,
        'is_verified', v_updated.is_verified,
        'verification_status', v_updated.verification_status,
        'is_archived', v_updated.is_archived,
        'archived_at', v_updated.archived_at,
        'verified_at', v_updated.verified_at,
        'verified_by', v_updated.verified_by,
        'created_at', v_updated.created_at,
        'updated_at', v_updated.updated_at
      )
    );
  END IF;

  IF v_has_idem THEN
    INSERT INTO public.idempotency_keys (
      key, tenant_id, actor_id, operation, payload_hash, status, result, created_at, completed_at
    )
    VALUES (
      trim(p_idempotency_key), v_tenant, p_actor_id::text, v_op, p_payload_hash, 'completed', v_result, v_now, v_now
    )
    ON CONFLICT (tenant_id, actor_id, key) DO UPDATE
      SET status = 'completed',
          result = EXCLUDED.result,
          completed_at = v_now;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_bank_preset_lifecycle_transition(
  text, text, uuid, text, text, text, text, text[], boolean, text, text, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.commit_bank_preset_lifecycle_transition(
  text, text, uuid, text, text, text, text, text[], boolean, text, text, text
) TO service_role;
