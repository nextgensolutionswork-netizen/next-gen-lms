-- Incremental, non-destructive migration for SAP Server Entitlements & Renewals.
-- Preserves all existing admissions, students, fee accounts, payments, receipts, and allocations.

-- 1. Expand sap_server_allocations status check constraint and allow NULL dates for Pending Allocation
ALTER TABLE public.sap_server_allocations
  DROP CONSTRAINT IF EXISTS sap_server_allocations_status_check;

ALTER TABLE public.sap_server_allocations
  ADD CONSTRAINT sap_server_allocations_status_check
  CHECK (
    status = ANY (
      ARRAY[
        'Pending Allocation'::text,
        'Active – Complimentary'::text,
        'Active – Paid'::text,
        'Active'::text,
        'Expired'::text,
        'Suspended'::text,
        'Revoked'::text,
        'Cancelled'::text
      ]
    )
  );

ALTER TABLE public.sap_server_allocations
  ALTER COLUMN valid_from DROP NOT NULL,
  ALTER COLUMN valid_to DROP NOT NULL;

-- 2. Add complimentary entitlement and renewal tracking columns to sap_server_allocations
ALTER TABLE public.sap_server_allocations
  ADD COLUMN IF NOT EXISTS enrollment_id uuid REFERENCES public.admissions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS server_type text,
  ADD COLUMN IF NOT EXISTS is_complimentary boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS entitlement_amount numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS entitlement_months integer,
  ADD COLUMN IF NOT EXISTS entitlement_key text,
  ADD COLUMN IF NOT EXISTS complimentary_consumed boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS activated_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS applied_payment_ids jsonb DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS sap_server_allocations_entitlement_key_uidx
  ON public.sap_server_allocations (entitlement_key)
  WHERE entitlement_key IS NOT NULL;

-- 3. Ensure default SAP Server Systems exist (idempotent)
INSERT INTO public.sap_server_systems (id, system_name, sid, instance_number, server_host, sap_router, default_client, description, status)
VALUES
  (
    'd1000000-0000-4000-a000-000000000001'::uuid,
    'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
    'S4H',
    '00',
    's4h.lab.next-generpsolutions.com',
    '/H/103.212.120.45/S/3299',
    '800',
    'Dedicated S/4HANA practice sandbox (₹1,000 / 1 month; 1 month complimentary on confirmed enrollment).',
    'Online'
  ),
  (
    'd1000000-0000-4000-a000-000000000002'::uuid,
    'SAP ECC 6.0 EHP8 Production Simulation',
    'DEV',
    '01',
    'ecc.lab.next-generpsolutions.com',
    NULL,
    '100',
    'Classic ECC environment (₹1,000 / 3 months; 3 months complimentary on confirmed enrollment).',
    'Online'
  )
ON CONFLICT (id) DO NOTHING;

-- 4. Idempotent backfill of complimentary entitlements for existing Confirmed enrollments.
--    Validity and usable credentials remain unset until actual server activation.
--    Reconciles legacy allocations and handles multiple student rows per admission deterministically.
INSERT INTO public.sap_server_allocations (
  student_id,
  enrollment_id,
  student_name,
  admission_number,
  course_id,
  course_name,
  system_id,
  system_name,
  server_host,
  sid,
  instance_number,
  client_number,
  sap_user_id,
  sap_password,
  server_type,
  is_complimentary,
  entitlement_amount,
  entitlement_months,
  entitlement_key,
  complimentary_consumed,
  valid_from,
  valid_to,
  status
)
SELECT
  s.id AS student_id,
  a.id AS enrollment_id,
  s.full_name AS student_name,
  a.admission_number,
  COALESCE(s.course_id, a.course_id),
  COALESCE(c.course_name, 'SAP Professional Program') AS course_name,
  sys.id AS system_id,
  sys.system_name,
  sys.server_host,
  sys.sid,
  sys.instance_number,
  sys.default_client AS client_number,
  'PENDING' AS sap_user_id,
  '' AS sap_password,
  plan.server_type,
  true AS is_complimentary,
  0 AS entitlement_amount,
  plan.months AS entitlement_months,
  a.id::text || '::' || plan.server_type AS entitlement_key,
  false AS complimentary_consumed,
  NULL AS valid_from,
  NULL AS valid_to,
  'Pending Allocation' AS status
FROM public.admissions a
JOIN LATERAL (
  SELECT st.id, st.full_name, st.course_id
  FROM public.students st
  WHERE st.admission_id = a.id
  ORDER BY st.created_at ASC NULLS LAST, st.id ASC
  LIMIT 1
) s ON true
LEFT JOIN public.courses c ON c.id = COALESCE(s.course_id, a.course_id)
CROSS JOIN (
  VALUES
    ('SAP_ECC'::text, 3, 'DEV'::text),
    ('SAP_S4HANA'::text, 1, 'S4H'::text)
) AS plan(server_type, months, target_sid)
JOIN LATERAL (
  SELECT sy.id, sy.system_name, sy.server_host, sy.sid, sy.instance_number, sy.default_client
  FROM public.sap_server_systems sy
  WHERE UPPER(sy.sid) = plan.target_sid
  ORDER BY sy.created_at ASC NULLS LAST, sy.id ASC
  LIMIT 1
) sys ON true
WHERE a.status = 'Confirmed'
  AND NOT EXISTS (
    SELECT 1
    FROM public.sap_server_allocations existing
    WHERE existing.entitlement_key = (a.id::text || '::' || plan.server_type)
       OR (
         existing.student_id = s.id
         AND (
           existing.server_type = plan.server_type
           OR UPPER(existing.sid) = plan.target_sid
         )
       )
  );
