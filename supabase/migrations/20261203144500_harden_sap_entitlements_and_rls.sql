-- Incremental hardening migration for SAP Server Allocations & Systems.
-- Unapplied until approved: preserves all existing admissions, students, allocations, and valid credentials.

-- 1. Add tenant, institute, and SAP provisioning confirmation columns to sap_server_allocations (6 columns)
ALTER TABLE public.sap_server_allocations
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS institute_name text,
  ADD COLUMN IF NOT EXISTS provisioning_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS sap_provisioned_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS provisioning_reference text;

ALTER TABLE public.sap_server_allocations
  DROP CONSTRAINT IF EXISTS sap_server_allocations_provisioning_status_check;

ALTER TABLE public.sap_server_allocations
  ADD CONSTRAINT sap_server_allocations_provisioning_status_check
  CHECK (provisioning_status IN ('pending', 'provisioned', 'failed'));

-- Add explicit institute scoping & tenant-wide authorization columns to profiles
-- (profiles.branch_id is uuid and is NOT interchangeable with text institute_id such as 'inst-myerp-hub')
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS institute_id text,
  ADD COLUMN IF NOT EXISTS allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS tenant_wide_access boolean NOT NULL DEFAULT false;

-- Backfill missing institute assignments on admissions from authoritative leads
UPDATE public.admissions AS a
SET
  institute_id = l.institute_id,
  institute_name = COALESCE(a.institute_name, l.institute_name)
FROM public.leads AS l
WHERE a.lead_id = l.id
  AND a.institute_id IS NULL
  AND l.institute_id IS NOT NULL;

-- Backfill missing institute assignments on students from authoritative admissions
UPDATE public.students AS s
SET
  institute_id = a.institute_id,
  institute_name = COALESCE(s.institute_name, a.institute_name)
FROM public.admissions AS a
WHERE s.admission_id = a.id
  AND s.institute_id IS NULL
  AND a.institute_id IS NOT NULL;

-- Assign default-tenant staff profiles to their authoritative institute ('inst-myerp-hub') without granting blanket tenant_wide_access
UPDATE public.profiles
SET institute_id = 'inst-myerp-hub'
WHERE tenant_id = 'default'
  AND institute_id IS NULL
  AND role IN ('admin', 'trainer', 'counsellor', 'counsellor_lead', 'accountant', 'onboarding_team')
  AND EXISTS (SELECT 1 FROM public.admissions WHERE institute_id = 'inst-myerp-hub');

-- Backfill tenant_id, institute_id, and institute_name on sap_server_allocations from linked admissions or students
UPDATE public.sap_server_allocations AS alloc
SET
  tenant_id = COALESCE(a.tenant_id, s.tenant_id, alloc.tenant_id, 'default'),
  institute_id = COALESCE(alloc.institute_id, a.institute_id, s.institute_id),
  institute_name = COALESCE(alloc.institute_name, a.institute_name, s.institute_name)
FROM public.students AS s
LEFT JOIN public.admissions AS a ON a.id = s.admission_id
WHERE alloc.student_id = s.id
  AND (
    alloc.tenant_id = 'default'
    OR alloc.institute_id IS NULL
    OR alloc.institute_name IS NULL
  );

UPDATE public.sap_server_allocations AS alloc
SET
  tenant_id = COALESCE(a.tenant_id, alloc.tenant_id, 'default'),
  institute_id = COALESCE(alloc.institute_id, a.institute_id),
  institute_name = COALESCE(alloc.institute_name, a.institute_name)
FROM public.admissions AS a
WHERE alloc.enrollment_id = a.id
  AND (
    alloc.tenant_id = 'default'
    OR alloc.institute_id IS NULL
    OR alloc.institute_name IS NULL
  );

CREATE INDEX IF NOT EXISTS idx_sap_alloc_tenant_institute
  ON public.sap_server_allocations (tenant_id, institute_id);

-- 2. Remove placeholder/shared passwords from Pending Allocation rows ONLY.
--    Never alters Active, Expired, Suspended, Revoked, or Cancelled allocations,
--    and never marks historical SAP accounts as provisioned solely because a username exists.
UPDATE public.sap_server_allocations
SET
  sap_user_id = 'PENDING',
  sap_password = '',
  provisioning_status = 'pending'
WHERE status = 'Pending Allocation'
  AND (sap_password = 'Welcome#2026' OR sap_password LIKE 'Welcome#%');

-- 3. Enforce unique SAP System SID (case-insensitive) and unique provisioned SAP username per system
CREATE UNIQUE INDEX IF NOT EXISTS sap_server_systems_sid_uidx
  ON public.sap_server_systems (UPPER(sid))
  WHERE sid IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS sap_server_allocations_system_sap_user_uidx
  ON public.sap_server_allocations (system_id, UPPER(sap_user_id))
  WHERE sap_user_id IS NOT NULL
    AND sap_user_id <> ''
    AND sap_user_id <> 'PENDING';

-- 4. Ensure RLS is enabled and tighten policies for tenant, institute, and write protection
ALTER TABLE public.sap_server_systems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sap_server_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff view SAP systems" ON public.sap_server_systems;
CREATE POLICY "Staff view SAP systems" ON public.sap_server_systems
  FOR SELECT USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Admins manage SAP systems" ON public.sap_server_systems;
CREATE POLICY "Admins manage SAP systems" ON public.sap_server_systems
  FOR ALL USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Staff manage SAP allocations" ON public.sap_server_allocations;
DROP POLICY IF EXISTS "Staff view SAP allocations" ON public.sap_server_allocations;
DROP POLICY IF EXISTS "Super Admins manage SAP allocations" ON public.sap_server_allocations;

-- Read access for authorized SAP staff (super_admin, explicit tenant_wide_access admin, or matching institute_id)
CREATE POLICY "Staff view SAP allocations" ON public.sap_server_allocations
  FOR SELECT USING (
    crm_private.get_current_user_role() IN ('super_admin', 'admin', 'trainer')
    AND (
      crm_private.get_current_user_role() = 'super_admin'
      OR EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND COALESCE(p.tenant_id, 'default') = COALESCE(sap_server_allocations.tenant_id, 'default')
          AND (
            (p.role = 'admin' AND p.tenant_wide_access = true)
            OR (
              sap_server_allocations.institute_id IS NOT NULL
              AND (
                sap_server_allocations.institute_id = p.institute_id
                OR sap_server_allocations.institute_id = ANY(COALESCE(p.allowed_institutes, ARRAY[]::text[]))
              )
            )
          )
      )
    )
  );

-- Direct client-side writes are restricted to super_admin; standard staff writes must go through
-- server-side API routes (/api/academics/sap-allocations, /api/fees/payments) using service_role + audit logging.
CREATE POLICY "Super Admins manage SAP allocations" ON public.sap_server_allocations
  FOR ALL USING (crm_private.get_current_user_role() = 'super_admin')
  WITH CHECK (crm_private.get_current_user_role() = 'super_admin');

DROP POLICY IF EXISTS "Students view own SAP allocations" ON public.sap_server_allocations;
CREATE POLICY "Students view own SAP allocations" ON public.sap_server_allocations
  FOR SELECT USING (
    student_id IN (
      SELECT s.id
      FROM public.students s
      WHERE s.user_id = auth.uid()
        AND COALESCE(s.tenant_id, 'default') = COALESCE(sap_server_allocations.tenant_id, 'default')
        AND (
          (s.institute_id IS NULL AND sap_server_allocations.institute_id IS NULL)
          OR s.institute_id = sap_server_allocations.institute_id
        )
    )
  );
