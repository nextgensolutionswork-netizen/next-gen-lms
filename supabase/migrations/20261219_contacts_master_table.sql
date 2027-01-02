-- Phase 2 (Step 1): Non-destructive introduction of the `contacts` master table.
-- Additive and idempotent: creates `public.contacts`, adds `contact_id` FK columns
-- to `leads`, `admissions`, and `students`, and backfills all existing records
-- without modifying or dropping any existing columns or rows.

CREATE TABLE IF NOT EXISTS public.contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  alternate_phone TEXT,
  whatsapp_same_as_mobile BOOLEAN NOT NULL DEFAULT true,
  whatsapp_number TEXT,
  country_code TEXT,
  whatsapp_country_code TEXT,
  dob DATE,
  gender TEXT CHECK (gender IS NULL OR gender IN ('Male', 'Female', 'Other')),
  current_address TEXT,
  current_city TEXT,
  state TEXT,
  native_place TEXT,
  highest_qualification TEXT,
  year_of_passing TEXT,
  percentage_or_cgpa TEXT,
  current_employment_status TEXT,
  total_work_experience TEXT,
  current_or_last_company TEXT,
  domain_experience TEXT,
  career_gap_duration TEXT,
  photo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_tenant_id ON public.contacts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_contacts_email ON public.contacts(email);
CREATE INDEX IF NOT EXISTS idx_contacts_phone ON public.contacts(phone);

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'contacts' AND policyname = 'contacts_authenticated_access'
  ) THEN
    CREATE POLICY contacts_authenticated_access
      ON public.contacts
      FOR ALL
      TO authenticated
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE public.admissions
  ADD COLUMN IF NOT EXISTS contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL;

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_leads_contact_id ON public.leads(contact_id);
CREATE INDEX IF NOT EXISTS idx_admissions_contact_id ON public.admissions(contact_id);
CREATE INDEX IF NOT EXISTS idx_students_contact_id ON public.students(contact_id);

-- Idempotent backfill: links Student -> Admission -> Lead chains to a single contact row,
-- then remaining Admissions -> Leads, then remaining unconverted Leads.
DO $$
DECLARE
  rec RECORD;
  new_contact_id UUID;
BEGIN
  -- Pass 1: Enrolled students (and their linked admission + dashboard profile + lead)
  FOR rec IN
    SELECT
      s.id AS student_id,
      COALESCE(s.tenant_id, a.tenant_id, l.tenant_id, 'default') AS tenant_id,
      s.admission_id,
      a.lead_id,
      COALESCE(NULLIF(TRIM(dp.aadhar_full_name), ''), NULLIF(TRIM(s.full_name), ''), NULLIF(TRIM(a.student_name), ''), NULLIF(TRIM(l.full_name), ''), 'Unknown') AS full_name,
      COALESCE(NULLIF(TRIM(dp.email), ''), NULLIF(TRIM(s.email), ''), NULLIF(TRIM(a.email), ''), NULLIF(TRIM(l.email), '')) AS email,
      COALESCE(NULLIF(TRIM(dp.mobile_number), ''), NULLIF(TRIM(s.phone), ''), NULLIF(TRIM(a.phone), ''), NULLIF(TRIM(l.phone), '')) AS phone,
      COALESCE(NULLIF(TRIM(dp.alternate_mobile_number), ''), NULLIF(TRIM(s.alternate_phone), ''), NULLIF(TRIM(a.alternate_phone), '')) AS alternate_phone,
      COALESCE(dp.whatsapp_same_as_mobile, true) AS whatsapp_same_as_mobile,
      COALESCE(NULLIF(TRIM(dp.whatsapp_number), ''), NULLIF(TRIM(l.whatsapp_number), '')) AS whatsapp_number,
      l.country_code,
      l.whatsapp_country_code,
      COALESCE(dp.dob, a.dob, l.dob) AS dob,
      COALESCE(dp.gender, a.gender) AS gender,
      COALESCE(NULLIF(TRIM(dp.current_address), ''), NULLIF(TRIM(s.address), ''), NULLIF(TRIM(a.address), ''), NULLIF(TRIM(l.address), '')) AS current_address,
      COALESCE(NULLIF(TRIM(dp.current_city), ''), NULLIF(TRIM(a.city), '')) AS current_city,
      COALESCE(NULLIF(TRIM(dp.state), ''), NULLIF(TRIM(s.state), ''), NULLIF(TRIM(a.state), '')) AS state,
      NULLIF(TRIM(dp.native_place), '') AS native_place,
      COALESCE(NULLIF(TRIM(dp.highest_qualification), ''), NULLIF(TRIM(a.education), ''), NULLIF(TRIM(l.education), '')) AS highest_qualification,
      NULLIF(TRIM(dp.year_of_passing), '') AS year_of_passing,
      NULLIF(TRIM(dp.percentage_or_cgpa), '') AS percentage_or_cgpa,
      COALESCE(NULLIF(TRIM(dp.current_employment_status), ''), NULLIF(TRIM(a.current_employment_status), '')) AS current_employment_status,
      COALESCE(NULLIF(TRIM(dp.total_work_experience), ''), CASE WHEN a.experience_years IS NOT NULL THEN a.experience_years::TEXT WHEN l.experience_years IS NOT NULL THEN l.experience_years::TEXT ELSE NULL END) AS total_work_experience,
      NULLIF(TRIM(dp.current_or_last_company), '') AS current_or_last_company,
      NULLIF(TRIM(dp.domain_experience), '') AS domain_experience,
      NULLIF(TRIM(dp.career_gap_duration), '') AS career_gap_duration,
      COALESCE(NULLIF(TRIM(s.photo_url), ''), NULLIF(TRIM(s.profile_photo), ''), NULLIF(TRIM(a.photo_url), '')) AS photo_url,
      COALESCE(s.created_at, a.created_at, l.created_at, NOW()) AS created_at,
      GREATEST(COALESCE(dp.updated_at, s.updated_at, NOW()), COALESCE(s.updated_at, NOW())) AS updated_at
    FROM public.students s
    LEFT JOIN public.admissions a ON a.id = s.admission_id
    LEFT JOIN public.student_dashboard_profiles dp ON dp.student_id = s.id
    LEFT JOIN public.leads l ON l.id = a.lead_id
    WHERE s.contact_id IS NULL
  LOOP
    INSERT INTO public.contacts (
      tenant_id, full_name, email, phone, alternate_phone,
      whatsapp_same_as_mobile, whatsapp_number, country_code, whatsapp_country_code,
      dob, gender, current_address, current_city, state, native_place,
      highest_qualification, year_of_passing, percentage_or_cgpa,
      current_employment_status, total_work_experience, current_or_last_company,
      domain_experience, career_gap_duration, photo_url, created_at, updated_at
    )
    VALUES (
      rec.tenant_id, rec.full_name, rec.email, rec.phone, rec.alternate_phone,
      rec.whatsapp_same_as_mobile, rec.whatsapp_number, rec.country_code, rec.whatsapp_country_code,
      rec.dob, rec.gender, rec.current_address, rec.current_city, rec.state, rec.native_place,
      rec.highest_qualification, rec.year_of_passing, rec.percentage_or_cgpa,
      rec.current_employment_status, rec.total_work_experience, rec.current_or_last_company,
      rec.domain_experience, rec.career_gap_duration, rec.photo_url, rec.created_at, rec.updated_at
    )
    RETURNING id INTO new_contact_id;

    UPDATE public.students SET contact_id = new_contact_id WHERE id = rec.student_id;

    IF rec.admission_id IS NOT NULL THEN
      UPDATE public.admissions SET contact_id = new_contact_id WHERE id = rec.admission_id AND contact_id IS NULL;
    END IF;

    IF rec.lead_id IS NOT NULL THEN
      UPDATE public.leads SET contact_id = new_contact_id WHERE id = rec.lead_id AND contact_id IS NULL;
    END IF;
  END LOOP;

  -- Pass 2: Admissions without a linked student yet
  FOR rec IN
    SELECT
      a.id AS admission_id,
      COALESCE(a.tenant_id, l.tenant_id, 'default') AS tenant_id,
      a.lead_id,
      COALESCE(NULLIF(TRIM(a.student_name), ''), NULLIF(TRIM(l.full_name), ''), 'Unknown') AS full_name,
      COALESCE(NULLIF(TRIM(a.email), ''), NULLIF(TRIM(l.email), '')) AS email,
      COALESCE(NULLIF(TRIM(a.phone), ''), NULLIF(TRIM(l.phone), '')) AS phone,
      NULLIF(TRIM(a.alternate_phone), '') AS alternate_phone,
      NULLIF(TRIM(l.whatsapp_number), '') AS whatsapp_number,
      l.country_code,
      l.whatsapp_country_code,
      COALESCE(a.dob, l.dob) AS dob,
      a.gender,
      COALESCE(NULLIF(TRIM(a.address), ''), NULLIF(TRIM(l.address), '')) AS current_address,
      NULLIF(TRIM(a.city), '') AS current_city,
      NULLIF(TRIM(a.state), '') AS state,
      COALESCE(NULLIF(TRIM(a.education), ''), NULLIF(TRIM(l.education), '')) AS highest_qualification,
      NULLIF(TRIM(a.current_employment_status), '') AS current_employment_status,
      COALESCE(CASE WHEN a.experience_years IS NOT NULL THEN a.experience_years::TEXT ELSE NULL END, CASE WHEN l.experience_years IS NOT NULL THEN l.experience_years::TEXT ELSE NULL END) AS total_work_experience,
      NULLIF(TRIM(a.photo_url), '') AS photo_url,
      COALESCE(a.created_at, NOW()) AS created_at,
      COALESCE(a.updated_at, NOW()) AS updated_at
    FROM public.admissions a
    LEFT JOIN public.leads l ON l.id = a.lead_id
    WHERE a.contact_id IS NULL
  LOOP
    INSERT INTO public.contacts (
      tenant_id, full_name, email, phone, alternate_phone,
      whatsapp_number, country_code, whatsapp_country_code,
      dob, gender, current_address, current_city, state,
      highest_qualification, current_employment_status, total_work_experience,
      photo_url, created_at, updated_at
    )
    VALUES (
      rec.tenant_id, rec.full_name, rec.email, rec.phone, rec.alternate_phone,
      rec.whatsapp_number, rec.country_code, rec.whatsapp_country_code,
      rec.dob, rec.gender, rec.current_address, rec.current_city, rec.state,
      rec.highest_qualification, rec.current_employment_status, rec.total_work_experience,
      rec.photo_url, rec.created_at, rec.updated_at
    )
    RETURNING id INTO new_contact_id;

    UPDATE public.admissions SET contact_id = new_contact_id WHERE id = rec.admission_id;

    IF rec.lead_id IS NOT NULL THEN
      UPDATE public.leads SET contact_id = new_contact_id WHERE id = rec.lead_id AND contact_id IS NULL;
    END IF;
  END LOOP;

  -- Pass 3: Unconverted leads
  FOR rec IN
    SELECT
      l.id AS lead_id,
      COALESCE(l.tenant_id, 'default') AS tenant_id,
      COALESCE(NULLIF(TRIM(l.full_name), ''), 'Unknown') AS full_name,
      NULLIF(TRIM(l.email), '') AS email,
      NULLIF(TRIM(l.phone), '') AS phone,
      NULLIF(TRIM(l.whatsapp_number), '') AS whatsapp_number,
      l.country_code,
      l.whatsapp_country_code,
      l.dob,
      NULLIF(TRIM(l.address), '') AS current_address,
      NULLIF(TRIM(l.education), '') AS highest_qualification,
      CASE WHEN l.experience_years IS NOT NULL THEN l.experience_years::TEXT ELSE NULL END AS total_work_experience,
      COALESCE(l.created_at, NOW()) AS created_at,
      COALESCE(l.updated_at, NOW()) AS updated_at
    FROM public.leads l
    WHERE l.contact_id IS NULL
  LOOP
    INSERT INTO public.contacts (
      tenant_id, full_name, email, phone,
      whatsapp_number, country_code, whatsapp_country_code,
      dob, current_address, highest_qualification, total_work_experience,
      created_at, updated_at
    )
    VALUES (
      rec.tenant_id, rec.full_name, rec.email, rec.phone,
      rec.whatsapp_number, rec.country_code, rec.whatsapp_country_code,
      rec.dob, rec.current_address, rec.highest_qualification, rec.total_work_experience,
      rec.created_at, rec.updated_at
    )
    RETURNING id INTO new_contact_id;

    UPDATE public.leads SET contact_id = new_contact_id WHERE id = rec.lead_id;
  END LOOP;
END $$;
