-- Fail-closed rollback for MST-011: removes the atomic delta commit RPC.
-- Note: Reverting this RPC causes timed-out full-snapshot commits to fail closed
-- instead of falling back to non-atomic sequential PostgREST upserts.

DROP FUNCTION IF EXISTS public.commit_fee_workflow_delta(text, bigint, jsonb, jsonb);
