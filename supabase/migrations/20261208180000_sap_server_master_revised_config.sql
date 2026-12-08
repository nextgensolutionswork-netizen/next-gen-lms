-- Additive, backward-compatible migration for Revised SAP Server Master Configuration.
-- Preserves ALL existing SAP server configurations, student allocations, credentials, validity dates, and payment history.
-- Deactivates obsolete configurations for new allocations instead of deleting them.

-- 1. Add server_type, sap_module, and is_active columns to public.sap_server_systems
ALTER TABLE public.sap_server_systems
  ADD COLUMN IF NOT EXISTS server_type text,
  ADD COLUMN IF NOT EXISTS sap_module text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.sap_server_systems
  DROP CONSTRAINT IF EXISTS sap_server_systems_server_type_check;
ALTER TABLE public.sap_server_systems
  ADD CONSTRAINT sap_server_systems_server_type_check
  CHECK (server_type IS NULL OR server_type IN ('SAP_ECC', 'SAP_S4HANA'));

ALTER TABLE public.sap_server_systems
  DROP CONSTRAINT IF EXISTS sap_server_systems_sap_module_check;
ALTER TABLE public.sap_server_systems
  ADD CONSTRAINT sap_server_systems_sap_module_check
  CHECK (sap_module IS NULL OR sap_module IN ('FICO', 'MM', 'ABAP'));

-- 2. Backfill server_type on legacy rows so historical allocations remain resolvable,
--    and deactivate obsolete systems for new allocations without deleting them.
UPDATE public.sap_server_systems
SET
  server_type = COALESCE(
    server_type,
    CASE
      WHEN UPPER(COALESCE(sid, '')) LIKE 'S4%' OR UPPER(COALESCE(system_name, '')) LIKE '%S/4%' THEN 'SAP_S4HANA'
      WHEN UPPER(COALESCE(sid, '')) IN ('DEV', 'ECC') OR UPPER(COALESCE(system_name, '')) LIKE '%ECC%' THEN 'SAP_ECC'
      ELSE NULL
    END
  ),
  is_active = false,
  updated_at = now()
WHERE system_name NOT IN (
  '41 FICO', '42 FICO', '6 FICO', '08 MM',
  '44 FICO', '45 FICO', '46 FICO', '50 FICO',
  '51 FICO', '52 FICO', '47 MM', '48 ABAP'
);

-- 3. Upsert the 12 approved SAP Server Master configurations (4 S/4HANA + 8 ECC)
INSERT INTO public.sap_server_systems (
  id, system_name, server_type, sap_module, sid, instance_number,
  server_host, default_client, description, status, is_active
)
VALUES
  -- SAP S/4HANA
  ('d1000000-0000-4000-a000-000000000101'::uuid, '41 FICO', 'SAP_S4HANA', 'FICO', 'S41', '41', 's4h41.lab.next-generpsolutions.com', '800', 'SAP S/4HANA — 41 FICO practice server.', 'Online', true),
  ('d1000000-0000-4000-a000-000000000102'::uuid, '42 FICO', 'SAP_S4HANA', 'FICO', 'S42', '42', 's4h42.lab.next-generpsolutions.com', '800', 'SAP S/4HANA — 42 FICO practice server.', 'Online', true),
  ('d1000000-0000-4000-a000-000000000103'::uuid, '6 FICO',  'SAP_S4HANA', 'FICO', 'S06', '06', 's4h06.lab.next-generpsolutions.com', '800', 'SAP S/4HANA — 6 FICO practice server.',  'Online', true),
  ('d1000000-0000-4000-a000-000000000104'::uuid, '08 MM',   'SAP_S4HANA', 'MM',   'S08', '08', 's4h08.lab.next-generpsolutions.com', '800', 'SAP S/4HANA — 08 MM practice server.',   'Online', true),
  -- SAP ECC
  ('d1000000-0000-4000-a000-000000000105'::uuid, '44 FICO', 'SAP_ECC',    'FICO', 'E44', '44', 'ecc44.lab.next-generpsolutions.com', '100', 'SAP ECC — 44 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000106'::uuid, '45 FICO', 'SAP_ECC',    'FICO', 'E45', '45', 'ecc45.lab.next-generpsolutions.com', '100', 'SAP ECC — 45 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000107'::uuid, '46 FICO', 'SAP_ECC',    'FICO', 'E46', '46', 'ecc46.lab.next-generpsolutions.com', '100', 'SAP ECC — 46 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000108'::uuid, '50 FICO', 'SAP_ECC',    'FICO', 'E50', '50', 'ecc50.lab.next-generpsolutions.com', '100', 'SAP ECC — 50 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000109'::uuid, '51 FICO', 'SAP_ECC',    'FICO', 'E51', '51', 'ecc51.lab.next-generpsolutions.com', '100', 'SAP ECC — 51 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000110'::uuid, '52 FICO', 'SAP_ECC',    'FICO', 'E52', '52', 'ecc52.lab.next-generpsolutions.com', '100', 'SAP ECC — 52 FICO practice server.',     'Online', true),
  ('d1000000-0000-4000-a000-000000000111'::uuid, '47 MM',   'SAP_ECC',    'MM',   'E47', '47', 'ecc47.lab.next-generpsolutions.com', '100', 'SAP ECC — 47 MM practice server.',       'Online', true),
  ('d1000000-0000-4000-a000-000000000112'::uuid, '48 ABAP', 'SAP_ECC',    'ABAP', 'E48', '48', 'ecc48.lab.next-generpsolutions.com', '100', 'SAP ECC — 48 ABAP practice server.',     'Online', true)
ON CONFLICT (id) DO UPDATE SET
  system_name = EXCLUDED.system_name,
  server_type = EXCLUDED.server_type,
  sap_module = EXCLUDED.sap_module,
  sid = EXCLUDED.sid,
  instance_number = EXCLUDED.instance_number,
  default_client = EXCLUDED.default_client,
  is_active = EXCLUDED.is_active,
  updated_at = now();

CREATE INDEX IF NOT EXISTS idx_sap_server_systems_type_active
  ON public.sap_server_systems (server_type, is_active);

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
