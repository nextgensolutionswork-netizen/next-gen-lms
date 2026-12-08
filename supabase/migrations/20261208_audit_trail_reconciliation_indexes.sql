-- Additive Audit Trail Performance Indexes & Append-Only Immutability
-- Safe, non-destructive migration: preserves all existing audit_logs records.

-- 1. Enforce privilege-level append-only immutability for API roles
REVOKE UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;

-- 2. Enforce trigger-level append-only immutability against any UPDATE or DELETE
CREATE OR REPLACE FUNCTION public.prevent_audit_logs_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'public.audit_logs is append-only and immutable (% is not allowed)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_logs_mutation ON public.audit_logs;
CREATE TRIGGER trg_prevent_audit_logs_mutation
BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_audit_logs_mutation();

-- 3. Performance indexes for server-side pagination, filtering, and JSONB payload facets
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module_action_created
  ON public.audit_logs (module, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_record_id
  ON public.audit_logs (record_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created
  ON public.audit_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_payload_gin
  ON public.audit_logs USING gin (payload);
