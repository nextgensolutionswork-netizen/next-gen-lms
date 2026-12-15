-- Rollback SQL for Phase 1E.1: 20261214190000_phase1e1_dashboard_aggregation_rpc.sql
DROP FUNCTION IF EXISTS public.get_dashboard_summary_counts(text);
