-- MST-034 (CFG-006) Fail-closed rollback.
-- Drops the atomic lifecycle RPC without restoring any insecure grants or public policies.

DROP FUNCTION IF EXISTS public.commit_bank_preset_lifecycle_transition(
  text, text, uuid, text, text, text, text, text[], boolean, text, text, text
);
