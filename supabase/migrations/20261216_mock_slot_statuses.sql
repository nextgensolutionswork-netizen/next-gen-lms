-- Widen mock_interview_slots.status check constraint to support Pending and Absent outcomes
ALTER TABLE public.mock_interview_slots
  DROP CONSTRAINT IF EXISTS mock_interview_slots_status_check;

ALTER TABLE public.mock_interview_slots
  ADD CONSTRAINT mock_interview_slots_status_check
  CHECK (status IN ('Available', 'Booked', 'Pending', 'Completed', 'Absent', 'Cancelled'));
 