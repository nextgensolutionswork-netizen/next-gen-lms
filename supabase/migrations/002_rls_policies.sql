-- Next-Gen ERP LMS: 002_rls_policies.sql
-- Enforce Row Level Security (RLS) with Default-Deny Authorization

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE batch_transfer_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE class_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_fee_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE placement_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_settings ENABLE ROW LEVEL SECURITY;

-- Helper function: get current user role
CREATE OR REPLACE FUNCTION get_current_user_role()
RETURNS TEXT AS $$
  SELECT role FROM profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- Ensure profiles.tenant_id exists before helper function and RLS policies reference it
-- (Matches 20261012094737_payment_approval_workflow.sql: TEXT NOT NULL DEFAULT 'default')
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';

-- Helper function: get current user tenant
CREATE OR REPLACE FUNCTION get_current_user_tenant_id()
RETURNS TEXT AS $$
  SELECT COALESCE(tenant_id, 'default') FROM profiles WHERE id = auth.uid();
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- 1. Profiles
DROP POLICY IF EXISTS "Super Admins can manage all profiles" ON profiles;
CREATE POLICY "Super Admins can manage all profiles" ON profiles
  FOR ALL USING (get_current_user_role() = 'super_admin');

DROP POLICY IF EXISTS "Users can view their own profile" ON profiles;
CREATE POLICY "Users can view their own profile" ON profiles
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "Staff can view staff profiles" ON profiles;
CREATE POLICY "Staff can view staff profiles" ON profiles
  FOR SELECT USING (
    get_current_user_role() IN ('admin', 'counsellor', 'trainer', 'placement_coordinator', 'accountant')
    AND COALESCE(tenant_id, 'default') = get_current_user_tenant_id()
  );

-- 2. Courses & Academic Content
-- Super Admins and Admins can view/edit all courses
DROP POLICY IF EXISTS "Super Admins and Admins manage courses" ON courses;
CREATE POLICY "Super Admins and Admins manage courses" ON courses
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin'));

-- Trainers can ONLY view courses they are explicitly assigned to (zero access if empty)
DROP POLICY IF EXISTS "Trainers view assigned courses only" ON courses;
CREATE POLICY "Trainers view assigned courses only" ON courses
  FOR SELECT USING (
    get_current_user_role() = 'trainer' AND
    id IN (SELECT unnest(assigned_course_ids) FROM profiles WHERE id = auth.uid())
  );

-- Counsellors can view courses for admission counseling
DROP POLICY IF EXISTS "Counsellors view courses" ON courses;
CREATE POLICY "Counsellors view courses" ON courses
  FOR SELECT USING (get_current_user_role() = 'counsellor');

-- Students can ONLY view published courses they are enrolled in
DROP POLICY IF EXISTS "Students view enrolled courses" ON courses;
CREATE POLICY "Students view enrolled courses" ON courses
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    status = 'Published' AND
    id IN (SELECT course_id FROM students WHERE user_id = auth.uid())
  );

-- Course Modules & Lessons inherit course permissions
DROP POLICY IF EXISTS "Super Admins and Admins manage modules" ON course_modules;
CREATE POLICY "Super Admins and Admins manage modules" ON course_modules
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Trainers view assigned modules" ON course_modules;
CREATE POLICY "Trainers view assigned modules" ON course_modules
  FOR SELECT USING (
    get_current_user_role() = 'trainer' AND
    course_id IN (SELECT unnest(assigned_course_ids) FROM profiles WHERE id = auth.uid())
  );

DROP POLICY IF EXISTS "Students view enrolled modules" ON course_modules;
CREATE POLICY "Students view enrolled modules" ON course_modules
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    course_id IN (SELECT course_id FROM students WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Super Admins and Admins manage lessons" ON lessons;
CREATE POLICY "Super Admins and Admins manage lessons" ON lessons
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin'));

DROP POLICY IF EXISTS "Trainers manage assigned lessons" ON lessons;
CREATE POLICY "Trainers manage assigned lessons" ON lessons
  FOR ALL USING (
    get_current_user_role() = 'trainer' AND
    course_id IN (SELECT unnest(assigned_course_ids) FROM profiles WHERE id = auth.uid())
  );

DROP POLICY IF EXISTS "Students view published enrolled lessons" ON lessons;
CREATE POLICY "Students view published enrolled lessons" ON lessons
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    is_published = true AND
    course_id IN (SELECT course_id FROM students WHERE user_id = auth.uid())
  );

-- 3. CRM & Leads
DROP POLICY IF EXISTS "Super Admin, Admin, Counsellor manage leads" ON leads;
CREATE POLICY "Super Admin, Admin, Counsellor manage leads" ON leads
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'counsellor'));

-- 4. Admissions
DROP POLICY IF EXISTS "Admissions access" ON admissions;
CREATE POLICY "Admissions access" ON admissions
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'counsellor'));

-- 5. Financial Tables (Accountant, Admin, Super Admin)
DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage fee accounts" ON student_fee_accounts;
CREATE POLICY "Super Admin, Admin, Accountant manage fee accounts" ON student_fee_accounts
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'accountant'));

DROP POLICY IF EXISTS "Students view own fee account" ON student_fee_accounts;
CREATE POLICY "Students view own fee account" ON student_fee_accounts
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    student_id IN (SELECT id FROM students WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage payments" ON payments;
CREATE POLICY "Super Admin, Admin, Accountant manage payments" ON payments
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'accountant'));

DROP POLICY IF EXISTS "Students view own receipts" ON receipts;
CREATE POLICY "Students view own receipts" ON receipts
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    student_id IN (SELECT id FROM students WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage expenses" ON expenses;
CREATE POLICY "Super Admin, Admin, Accountant manage expenses" ON expenses
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'accountant'));

DROP POLICY IF EXISTS "Super Admin, Admin, Accountant manage vendors" ON vendors;
CREATE POLICY "Super Admin, Admin, Accountant manage vendors" ON vendors
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'accountant'));

-- 6. Placement Support
DROP POLICY IF EXISTS "Placement Coordinator, Admin, Super Admin manage placements" ON placement_profiles;
CREATE POLICY "Placement Coordinator, Admin, Super Admin manage placements" ON placement_profiles
  FOR ALL USING (get_current_user_role() IN ('super_admin', 'admin', 'placement_coordinator'));

DROP POLICY IF EXISTS "Students view own placement profile" ON placement_profiles;
CREATE POLICY "Students view own placement profile" ON placement_profiles
  FOR SELECT USING (
    get_current_user_role() = 'student' AND
    student_id IN (SELECT id FROM students WHERE user_id = auth.uid())
  );

-- 7. Audit Logs
DROP POLICY IF EXISTS "Super Admin can view audit logs" ON audit_logs;
CREATE POLICY "Super Admin can view audit logs" ON audit_logs
  FOR SELECT USING (get_current_user_role() = 'super_admin');

-- 8. Public Certificate Verification
DROP POLICY IF EXISTS "Anyone can verify valid certificates" ON certificates;
CREATE POLICY "Anyone can verify valid certificates" ON certificates
  FOR SELECT USING (is_valid = true);
