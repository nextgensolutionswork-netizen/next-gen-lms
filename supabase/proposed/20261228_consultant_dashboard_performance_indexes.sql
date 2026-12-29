-- =============================================================================
-- PROPOSED PERFORMANCE INDEXES (DO NOT AUTO-APPLY WITHOUT EXPLICIT APPROVAL)
-- Target: Consultant Dashboard & Ticketing Count APIs
-- Environment: Safe staging verification first via EXPLAIN (ANALYZE, BUFFERS)
-- =============================================================================
-- These indexes are placed outside supabase/migrations/ so no automated runner
-- applies them. Run CONCURRENTLY on production only after staging validation.

-- 1. Consultant student scope lookups (used by /api/dashboard/consultant, /api/ticketing, student scoping)
-- Existing indexes cover (student_id) and (tenant_id), NOT (consultant_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sdp_consultant_student
  ON public.student_dashboard_profiles (consultant_id, student_id);

-- 2. Consultant mock interview slots lookup
-- Existing indexes cover (tenant_id, slot_date, status) and (booked_student_id), NOT (consultant_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mock_interview_slots_tenant_consultant_date
  ON public.mock_interview_slots (tenant_id, consultant_id, slot_date);

-- 3. Module mock interviews scoped by tenant + student + date
-- Existing indexes cover (student_id, module_id), (batch_id, module_id), (course_id, module_id), (status), (tenant_id).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mmi_tenant_student_date
  ON public.module_mock_interviews (tenant_id, student_id, interview_date);

-- 4. Directly assigned consultant tickets sorted by recency
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_student_doubts_assigned_updated
  ON public.student_doubts (assigned_to_id, updated_at DESC);

-- 5. Partial index for active tickets requiring unread-message checks on count_only=true
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_student_doubts_active_read
  ON public.student_doubts (student_id, consultant_read_at)
  WHERE status NOT IN ('Resolved', 'Closed');

-- =============================================================================
-- READ-ONLY DIAGNOSTIC QUERIES (Run on staging to verify plan improvements)
-- =============================================================================
/*
EXPLAIN (ANALYZE, BUFFERS)
SELECT student_id
FROM public.student_dashboard_profiles
WHERE consultant_id = '<CONSULTANT_UUID>';

EXPLAIN (ANALYZE, BUFFERS)
SELECT id, student_id, assigned_to_id, status, priority, updated_at, consultant_read_at
FROM public.student_doubts
WHERE assigned_to_id = '<CONSULTANT_UUID>'
ORDER BY updated_at DESC;

EXPLAIN (ANALYZE, BUFFERS)
SELECT status, slot_date, booked_student_id
FROM public.mock_interview_slots
WHERE tenant_id = 'default'
  AND consultant_id = '<CONSULTANT_UUID>';

EXPLAIN (ANALYZE, BUFFERS)
SELECT student_id, status, interview_date
FROM public.module_mock_interviews
WHERE tenant_id = 'default'
  AND student_id = ANY(ARRAY['<STUDENT_UUID_1>'::uuid]);
*/
