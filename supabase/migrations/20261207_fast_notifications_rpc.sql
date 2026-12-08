-- Fast, user-scoped notifications RPCs + composite index
-- Eliminates 2.6 MB full-snapshot downloads and transactionQueue contention on /api/workflow/notifications

CREATE INDEX IF NOT EXISTS idx_notifications_tenant_user_created
  ON public.notifications (tenant_id, user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.get_user_notifications(
  p_tenant text,
  p_user_id text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_safe_limit integer := LEAST(100, GREATEST(1, COALESCE(p_limit, 20)));
  v_safe_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_items jsonb := '[]'::jsonb;
  v_unread integer := 0;
  v_total integer := 0;
BEGIN
  -- 1. Prefer normalized public.notifications table when populated
  SELECT count(*), count(*) FILTER (WHERE is_read = false)
  INTO v_total, v_unread
  FROM public.notifications
  WHERE tenant_id = p_tenant AND user_id::text = p_user_id;

  IF v_total > 0 THEN
    SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT id, tenant_id, user_id, title, message, category, type, is_read, action_url, created_at
      FROM public.notifications
      WHERE tenant_id = p_tenant AND user_id::text = p_user_id
      ORDER BY created_at DESC
      LIMIT v_safe_limit OFFSET v_safe_offset
    ) t;

    RETURN jsonb_build_object(
      'notifications', v_items,
      'unreadCount', v_unread,
      'totalCount', v_total
    );
  END IF;

  -- 2. Fallback: filter inside Postgres on fee_workflow_state.snapshot->'notifications'
  SELECT
    count(*),
    count(*) FILTER (WHERE COALESCE((elem->>'is_read')::boolean, false) = false)
  INTO v_total, v_unread
  FROM public.fee_workflow_state s,
       jsonb_array_elements(COALESCE(s.snapshot->'notifications', '[]'::jsonb)) elem
  WHERE s.tenant_id = p_tenant
    AND elem->>'user_id' = p_user_id
    AND COALESCE(elem->>'tenant_id', 'default') = p_tenant;

  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT elem
    FROM public.fee_workflow_state s,
         jsonb_array_elements(COALESCE(s.snapshot->'notifications', '[]'::jsonb)) elem
    WHERE s.tenant_id = p_tenant
      AND elem->>'user_id' = p_user_id
      AND COALESCE(elem->>'tenant_id', 'default') = p_tenant
    ORDER BY elem->>'created_at' DESC
    LIMIT v_safe_limit OFFSET v_safe_offset
  ) sub;

  RETURN jsonb_build_object(
    'notifications', v_items,
    'unreadCount', COALESCE(v_unread, 0),
    'totalCount', COALESCE(v_total, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_user_notifications_read(
  p_tenant text,
  p_user_id text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_updated integer := 0;
BEGIN
  UPDATE public.notifications
  SET is_read = true
  WHERE tenant_id = p_tenant AND user_id::text = p_user_id AND is_read = false;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Also mark matching items in fee_workflow_state.snapshot->'notifications' without rewriting other keys
  UPDATE public.fee_workflow_state
  SET snapshot = jsonb_set(
    snapshot,
    '{notifications}',
    COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN elem->>'user_id' = p_user_id AND COALESCE(elem->>'tenant_id', 'default') = p_tenant
            THEN jsonb_set(elem, '{is_read}', 'true'::jsonb)
          ELSE elem
        END
      )
      FROM jsonb_array_elements(COALESCE(snapshot->'notifications', '[]'::jsonb)) elem
    ), '[]'::jsonb)
  )
  WHERE tenant_id = p_tenant
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(snapshot->'notifications', '[]'::jsonb)) elem
      WHERE elem->>'user_id' = p_user_id
        AND COALESCE(elem->>'tenant_id', 'default') = p_tenant
        AND COALESCE((elem->>'is_read')::boolean, false) = false
    );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_notifications(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_notifications(text, text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.mark_user_notifications_read(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_user_notifications_read(text, text) TO service_role;
