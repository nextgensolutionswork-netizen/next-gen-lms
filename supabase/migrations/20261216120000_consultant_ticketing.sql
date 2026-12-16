-- Migration: 20261216120000_consultant_ticketing.sql
-- Purpose: Support Consultant Portal Ticketing statuses, status history, unread tracking, and consultant RLS scoping.

-- 1. Extend student_doubts columns (idempotent, non-destructive)
ALTER TABLE public.student_doubts
  ADD COLUMN IF NOT EXISTS module_name TEXT,
  ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS consultant_read_at TIMESTAMPTZ;

-- 2. Extend student_doubts status CHECK constraint to include Waiting for Student and Reopened
ALTER TABLE public.student_doubts DROP CONSTRAINT IF EXISTS student_doubts_status_check;
ALTER TABLE public.student_doubts
  ADD CONSTRAINT student_doubts_status_check CHECK (
    status IN (
      'Open',
      'Assigned',
      'In Progress',
      'Waiting for Student',
      'Resolved',
      'Closed',
      'Reopened'
    )
  );

-- 3. Helpful index for student_doubts updated_at & status filtering
CREATE INDEX IF NOT EXISTS idx_student_doubts_student_updated
  ON public.student_doubts (student_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_doubts_status
  ON public.student_doubts (status);

-- 4. Consultant RLS policies on student_doubts (assigned students only; never DELETE)
DROP POLICY IF EXISTS "Consultants view assigned student doubts" ON public.student_doubts;
CREATE POLICY "Consultants view assigned student doubts"
  ON public.student_doubts
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = 'consultant'
    AND (
      assigned_to_id = auth.uid()
      OR student_id IN (
        SELECT sdp.student_id
        FROM public.student_dashboard_profiles sdp
        WHERE sdp.consultant_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Consultants update assigned student doubts" ON public.student_doubts;
CREATE POLICY "Consultants update assigned student doubts"
  ON public.student_doubts
  FOR UPDATE
  TO authenticated
  USING (
    crm_private.get_current_user_role() = 'consultant'
    AND (
      assigned_to_id = auth.uid()
      OR student_id IN (
        SELECT sdp.student_id
        FROM public.student_dashboard_profiles sdp
        WHERE sdp.consultant_id = auth.uid()
      )
    )
  )
  WITH CHECK (
    crm_private.get_current_user_role() = 'consultant'
    AND (
      assigned_to_id = auth.uid()
      OR student_id IN (
        SELECT sdp.student_id
        FROM public.student_dashboard_profiles sdp
        WHERE sdp.consultant_id = auth.uid()
      )
    )
  );

-- 5. Consultant RLS policies on doubt_messages (assigned students only; never DELETE)
DROP POLICY IF EXISTS "Consultants view assigned doubt messages" ON public.doubt_messages;
CREATE POLICY "Consultants view assigned doubt messages"
  ON public.doubt_messages
  FOR SELECT
  TO authenticated
  USING (
    crm_private.get_current_user_role() = 'consultant'
    AND doubt_id IN (
      SELECT sd.id
      FROM public.student_doubts sd
      WHERE sd.assigned_to_id = auth.uid()
         OR sd.student_id IN (
           SELECT sdp.student_id
           FROM public.student_dashboard_profiles sdp
           WHERE sdp.consultant_id = auth.uid()
         )
    )
  );

DROP POLICY IF EXISTS "Consultants insert assigned doubt messages" ON public.doubt_messages;
CREATE POLICY "Consultants insert assigned doubt messages"
  ON public.doubt_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    crm_private.get_current_user_role() = 'consultant'
    AND doubt_id IN (
      SELECT sd.id
      FROM public.student_doubts sd
      WHERE sd.assigned_to_id = auth.uid()
         OR sd.student_id IN (
           SELECT sdp.student_id
           FROM public.student_dashboard_profiles sdp
           WHERE sdp.consultant_id = auth.uid()
         )
    )
  );
