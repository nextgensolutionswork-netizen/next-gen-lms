-- Allow SAP User ID reuse across allocations (e.g., reassigning a server/user ID
-- after previous students complete, expire, or leave).
-- Drops the unique indexes on (system_id, UPPER(sap_user_id)) while keeping a
-- standard non-unique index for fast lookup.

DROP INDEX IF EXISTS public.sap_server_allocations_system_sap_user_uidx;
DROP INDEX IF EXISTS public.ux_sap_allocations_active_user_per_system;

CREATE INDEX IF NOT EXISTS ix_sap_server_allocations_system_sap_user
  ON public.sap_server_allocations (system_id, UPPER(sap_user_id));
