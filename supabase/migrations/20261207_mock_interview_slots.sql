-- Mock Interview Slots & Student Booking
CREATE TABLE IF NOT EXISTS public.mock_interview_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL DEFAULT 'default',
  consultant_id text NOT NULL,
  consultant_name text,
  course_id text,
  module_id text,
  mock_topic text NOT NULL,
  slot_date date NOT NULL,
  slot_time text NOT NULL,
  status text NOT NULL DEFAULT 'Available'
    CHECK (status IN ('Available', 'Booked', 'Completed', 'Cancelled')),
  booked_student_id text,
  booked_student_name text,
  booked_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mock_interview_slots_tenant_date
  ON public.mock_interview_slots (tenant_id, slot_date, status);

CREATE INDEX IF NOT EXISTS idx_mock_interview_slots_student
  ON public.mock_interview_slots (booked_student_id);

ALTER TABLE public.mock_interview_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mock_slots_read" ON public.mock_interview_slots;
CREATE POLICY "mock_slots_read" ON public.mock_interview_slots
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "mock_slots_write_staff" ON public.mock_interview_slots;
CREATE POLICY "mock_slots_write_staff" ON public.mock_interview_slots
  FOR ALL TO authenticated
  USING (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'))
  WITH CHECK (crm_private.get_current_user_role() IN ('super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mock_interview_slots TO authenticated;
GRANT ALL ON public.mock_interview_slots TO service_role;

