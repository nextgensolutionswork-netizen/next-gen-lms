-- Additive, backward-compatible migration for Enterprise Student Onboarding & SAP Server Management
-- Prepared locally; do NOT apply to production without verified backup and explicit approval.

BEGIN;

-- 1. Extend onboarding_cases with enterprise student/admission synchronization columns
ALTER TABLE public.onboarding_cases
  ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS institute_id TEXT,
  ADD COLUMN IF NOT EXISTS institute_name TEXT,
  ADD COLUMN IF NOT EXISTS lms_id TEXT,
  ADD COLUMN IF NOT EXISTS training_type TEXT,
  ADD COLUMN IF NOT EXISTS admission_date DATE,
  ADD COLUMN IF NOT EXISTS counsellor_id TEXT,
  ADD COLUMN IF NOT EXISTS counsellor_name TEXT,
  ADD COLUMN IF NOT EXISTS consultant_id TEXT,
  ADD COLUMN IF NOT EXISTS consultant_name TEXT,
  ADD COLUMN IF NOT EXISTS batch_id UUID,
  ADD COLUMN IF NOT EXISTS batch_name TEXT,
  ADD COLUMN IF NOT EXISTS assigned_staff_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_staff_name TEXT,
  ADD COLUMN IF NOT EXISTS due_date DATE,
  ADD COLUMN IF NOT EXISTS sap_package TEXT,
  ADD COLUMN IF NOT EXISTS completion_percentage INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_onboarding_cases_tenant_institute
  ON public.onboarding_cases (tenant_id, institute_id);
CREATE INDEX IF NOT EXISTS idx_onboarding_cases_admission_date
  ON public.onboarding_cases (admission_date);

-- 2. Seven Mandatory Onboarding Activities table
CREATE TABLE IF NOT EXISTS public.onboarding_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  case_id UUID NOT NULL REFERENCES public.onboarding_cases(id) ON DELETE CASCADE,
  activity_key TEXT NOT NULL CHECK (activity_key IN (
    'batch_assignment',
    'welcome_notification',
    'drive_lms_access',
    'sap_server_access',
    'class_consultant_assignment',
    'whatsapp_community',
    'whatsapp_batch_group'
  )),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending',
    'in_progress',
    'completed',
    'blocked',
    'not_applicable'
  )),
  assigned_staff_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_staff_name TEXT,
  due_date DATE,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_by_name TEXT,
  remarks TEXT,
  blocking_reason TEXT,
  evidence TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_onboarding_activity_case_key UNIQUE (case_id, activity_key)
);

CREATE INDEX IF NOT EXISTS idx_onboarding_activities_case ON public.onboarding_activities (case_id);
CREATE INDEX IF NOT EXISTS idx_onboarding_activities_status ON public.onboarding_activities (status);
CREATE INDEX IF NOT EXISTS idx_onboarding_activities_staff ON public.onboarding_activities (assigned_staff_id);

-- 3. Immutable Onboarding Activity History table
CREATE TABLE IF NOT EXISTS public.onboarding_activity_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  activity_id UUID REFERENCES public.onboarding_activities(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES public.onboarding_cases(id) ON DELETE CASCADE,
  activity_key TEXT NOT NULL,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  changed_by_name TEXT NOT NULL,
  changed_by_role TEXT NOT NULL,
  remarks TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_onboarding_activity_history_case ON public.onboarding_activity_history (case_id, created_at DESC);

-- 4. Onboarding & Server Notification Tracking table (idempotent deduplication)
CREATE TABLE IF NOT EXISTS public.onboarding_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL DEFAULT 'default',
  institute_id TEXT,
  case_id UUID REFERENCES public.onboarding_cases(id) ON DELETE CASCADE,
  student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email',
  recipient TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'failed')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  dedupe_key TEXT UNIQUE,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_onboarding_notifications_case ON public.onboarding_notifications (case_id);
CREATE INDEX IF NOT EXISTS idx_onboarding_notifications_status ON public.onboarding_notifications (status);

-- 5. Enable Row Level Security (RLS)
ALTER TABLE public.onboarding_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_activity_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_notifications ENABLE ROW LEVEL SECURITY;

-- Policies for onboarding_activities
DROP POLICY IF EXISTS "Admins manage all onboarding activities" ON public.onboarding_activities;
CREATE POLICY "Admins manage all onboarding activities" ON public.onboarding_activities
  FOR ALL USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Onboarding team manage assigned activities" ON public.onboarding_activities;
CREATE POLICY "Onboarding team manage assigned activities" ON public.onboarding_activities
  FOR ALL USING (
    crm_private.get_current_user_role() = 'onboarding_team' AND
    EXISTS (
      SELECT 1 FROM public.onboarding_cases oc
      WHERE oc.id = case_id AND oc.assigned_staff_id = auth.uid()
    )
  );

-- Policies for onboarding_activity_history
DROP POLICY IF EXISTS "Admins view all onboarding activity history" ON public.onboarding_activity_history;
CREATE POLICY "Admins view all onboarding activity history" ON public.onboarding_activity_history
  FOR SELECT USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Onboarding team view assigned activity history" ON public.onboarding_activity_history;
CREATE POLICY "Onboarding team view assigned activity history" ON public.onboarding_activity_history
  FOR SELECT USING (
    crm_private.get_current_user_role() = 'onboarding_team' AND
    EXISTS (
      SELECT 1 FROM public.onboarding_cases oc
      WHERE oc.id = case_id AND oc.assigned_staff_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Staff insert onboarding activity history" ON public.onboarding_activity_history;
CREATE POLICY "Staff insert onboarding activity history" ON public.onboarding_activity_history
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- Policies for onboarding_notifications
DROP POLICY IF EXISTS "Admins manage all onboarding notifications" ON public.onboarding_notifications;
CREATE POLICY "Admins manage all onboarding notifications" ON public.onboarding_notifications
  FOR ALL USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Onboarding team manage assigned notifications" ON public.onboarding_notifications;
CREATE POLICY "Onboarding team manage assigned notifications" ON public.onboarding_notifications
  FOR ALL USING (
    crm_private.get_current_user_role() = 'onboarding_team' AND
    (case_id IS NULL OR EXISTS (
      SELECT 1 FROM public.onboarding_cases oc
      WHERE oc.id = case_id AND oc.assigned_staff_id = auth.uid()
    ))
  );

-- 6. Durable Scheduler Lock & Execution History (cross-instance serverless safety)
CREATE TABLE IF NOT EXISTS public.onboarding_scheduler_locks (
  lock_name TEXT PRIMARY KEY,
  locked_by TEXT NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.onboarding_scheduler_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  dry_run BOOLEAN NOT NULL DEFAULT false,
  triggered_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  notifications_created INTEGER NOT NULL DEFAULT 0,
  retried_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

ALTER TABLE public.onboarding_scheduler_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_scheduler_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage onboarding scheduler locks" ON public.onboarding_scheduler_locks;
CREATE POLICY "Admins manage onboarding scheduler locks" ON public.onboarding_scheduler_locks
  FOR ALL USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Admins view onboarding scheduler runs" ON public.onboarding_scheduler_runs;
CREATE POLICY "Admins view onboarding scheduler runs" ON public.onboarding_scheduler_runs
  FOR SELECT USING (crm_private.get_current_user_role() IN ('super_admin', 'admin'));

NOTIFY pgrst, 'reload schema';

COMMIT;
