-- Rollback SQL for Phase 1F: 20261214200000_phase1f_external_sap_servers.sql
-- Drops only the newly proposed Phase 1F table and its policies/indexes. Never deletes historical audit_logs.

DROP FUNCTION IF EXISTS public.upsert_external_sap_server_with_audit(jsonb, uuid, uuid, text, text, jsonb);
DROP POLICY IF EXISTS external_sap_servers_tenant_isolation ON public.external_sap_servers;
DROP TABLE IF EXISTS public.external_sap_servers;
