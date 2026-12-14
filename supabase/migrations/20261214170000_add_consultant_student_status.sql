-- Add consultant_student_status column to student_dashboard_profiles
ALTER TABLE public.student_dashboard_profiles
  ADD COLUMN IF NOT EXISTS consultant_student_status text DEFAULT 'Active';

NOTIFY pgrst, 'reload schema';
