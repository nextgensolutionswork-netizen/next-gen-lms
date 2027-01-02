export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'accountant'
  | 'counsellor'
  | 'counsellor_lead'
  | 'trainer'
  | 'placement_coordinator'
  | 'support'
  | 'onboarding_team'
  | 'consultant'
  | 'student';

export type ConsultantShift = '9_to_6' | '6_to_2' | '2_to_10';

export interface UserProfile {
  tenant_id?: string;
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  phone?: string;
  avatar_url?: string;
  is_active: boolean;
  must_change_password?: boolean;
  status?: string;
  branch_id?: string;
  institute_id?: string;
  allowed_institutes?: string[];
  tenant_wide_access?: boolean;
  assigned_course_ids?: string[];
  consultant_shift?: ConsultantShift | null;
  permissions?: Permission[];
  can_assign_admissions?: boolean;
  can_act_as_counsellor?: boolean;
  admissions_assignment?: boolean;
  created_at: string;
  updated_at: string;
}

export type Permission =
  | 'all:manage'
  | 'users:read'
  | 'users:write'
  | 'users:manage'
  | 'roles:manage'
  | 'crm:read'
  | 'crm:write'
  | 'crm:convert'
  | 'admissions:read'
  | 'admissions:write'
  | 'admissions:approve'
  | 'students:read'
  | 'students:write'
  | 'students:export'
  | 'courses:read'
  | 'courses:write'
  | 'courses:publish'
  | 'batches:read'
  | 'batches:write'
  | 'batches:transfer'
  | 'schedule:read'
  | 'schedule:write'
  | 'attendance:read'
  | 'attendance:write'
  | 'assignments:read'
  | 'assignments:write'
  | 'assignments:grade'
  | 'assessments:read'
  | 'assessments:write'
  | 'assessments:grade'
  | 'accounts:read'
  | 'accounts:write'
  | 'payments:create'
  | 'receipts:read'
  | 'receipts:create'
  | 'expenses:read'
  | 'expenses:write'
  | 'expenses:approve'
  | 'vendors:read'
  | 'vendors:write'
  | 'placements:read'
  | 'placements:write'
  | 'placement:read'
  | 'placement:write'
  | 'certificates:read'
  | 'certificates:generate'
  | 'certificates:issue'
  | 'certificates:revoke'
  | 'reports:read'
  | 'audit:read'
  | 'settings:manage'
  | 'settings:write'
  | 'doubts:read'
  | 'doubts:write'
  | 'doubts:assign'
  | 'doubts:resolve'
  | 'support:reply'
  | 'onboarding:read'
  | 'onboarding:write'
  | 'onboarding:assign'
  | 'onboarding:activate'
  | 'onboarding:complete'
  | 'mock_interviews:read'
  | 'mock_interviews:write'
  | 'timesheet:read_own'
  | 'timesheet:write_own'
  | 'timesheet:submit_own'
  | 'timesheet:read_team'
  | 'timesheet:approve'
  | 'timesheet:export'
  | 'timesheet:audit'
  | 'holidays:read'
  | 'holidays:write'
  | 'leaves:apply'
  | 'leaves:read_own'
  | 'leaves:cancel_own'
  | 'leaves:read_team'
  | 'leaves:approve'
  | 'leaves:reject'
  | 'leaves:reports';

export type LeadStage =
  | 'New'
  | 'Contacted'
  | 'Follow-up'
  | 'Demo Scheduled'
  | 'Demo Attended'
  | 'Interested'
  | 'Not Interested'
  | 'Converted'
  | 'Enrolled'
  | 'Lost';

export type LeadTrainingPreference = 'Online' | 'Offline' | 'Classroom' | 'Hybrid';
export type LeadSource = 'Website' | 'Google Ads' | 'Meta Ads' | 'YouTube' | 'Referral' | 'Walk-in' | 'Other';
export type LeadCurrentStatus =
  | 'Fresher'
  | 'Career Gap'
  | 'Working Professional'
  | 'Experienced + Career Gap';

export interface InstituteBrand {
  id: string;
  name: string;
  code?: string;
  is_active: boolean;
  tagline?: string;
  email?: string;
  phone?: string;
  address?: string;
  created_at: string;
  updated_at: string;
}

export type HolidayCategory = 'COMPANY' | 'FESTIVAL' | 'WEEKLY_OFF';

export interface HolidayRecord {
  id: string;
  tenant_id: string;
  institute_id?: string | null;
  institute_name?: string | null;
  name: string;
  holiday_date: string; // YYYY-MM-DD
  category?: HolidayCategory;
  description?: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export type LeaveType = 'CASUAL' | 'SICK' | 'EARNED' | 'UNPAID' | 'OTHER';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type HalfDaySession = 'FIRST_HALF' | 'SECOND_HALF';

export interface StaffLeaveRequest {
  id: string;
  tenant_id: string;
  institute_id?: string | null;
  employee_id: string;
  employee_name: string;
  employee_role: UserRole;
  leave_type: LeaveType;
  from_date: string; // YYYY-MM-DD
  to_date: string; // YYYY-MM-DD
  is_half_day: boolean;
  half_day_session?: HalfDaySession | null;
  total_days: number;
  reason: string;
  status: LeaveStatus;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_remarks?: string | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Lead {
  id: string;
  created_by?: string | null;
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  lead_code: string;
  full_name: string;
  country_code?: string;
  phone: string;
  whatsapp_country_code?: string;
  whatsapp_number?: string;
  email: string;
  interested_course_id?: string;
  interested_course_name?: string;
  current_status?: LeadCurrentStatus | string;
  education?: string;
  experience_years?: number;
  experience?: 'Fresher' | '0–2 Years' | '2–5 Years' | '5+ Years' | string;
  dob?: string;
  address?: string;
  training_preference?: LeadTrainingPreference;
  lead_source?: LeadSource;
  campaign?: string;
  counsellor_id?: string;
  counsellor_name?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  demo_preference?: boolean;
  demo_date?: string;
  follow_up_date?: string;
  notes?: string;
  stage: LeadStage;
  created_at: string;
  updated_at: string;
}

export interface LeadFollowup {
  id: string;
  lead_id: string;
  counsellor_id: string;
  counsellor_name: string;
  stage_before: LeadStage;
  stage_after: LeadStage;
  notes: string;
  next_follow_up_date?: string;
  created_at: string;
}

export type AdmissionStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Active'
  | 'Completed'
  | 'Cancelled'
  | 'On Hold';

export interface Admission {
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  admission_number: string;
  student_unique_id?: string;
  student_id?: string;
  student_name: string;
  phone: string;
  alternate_phone?: string;
  email: string;
  photo_url?: string;
  dob: string;
  gender: 'Male' | 'Female' | 'Other';
  address: string;
  city: string;
  state?: string;
  state_code?: string;
  gstin?: string;
  education: string;
  experience_years: number;
  current_employment_status: 'Employed' | 'Unemployed' | 'Student' | 'Career Gap';
  course_id: string;
  course_name?: string;
  training_mode: 'Online' | 'Offline' | 'Classroom' | 'Hybrid';
  training_category?: 'Normal Training' | 'Personal Training';
  batch_id?: string;
  batch_name?: string;
  trainer_id?: string;
  trainer_name?: string;
  admission_date: string;
  fee_due_date?: string;
  course_fee: number;
  discount: number;
  discount_reason?: string;
  net_payable: number;
  payment_plan: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
  counsellor_id?: string;
  counsellor_name?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  lead_id?: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
  status: AdmissionStatus;
  created_at: string;
  updated_at: string;
}

export interface Student {
  onboarding_required?: boolean;
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  user_id: string;
  admission_id: string;
  student_code: string;
  student_unique_id?: string;
  admission_number: string;
  full_name: string;
  email: string;
  phone: string;
  alternate_phone?: string;
  profile_photo?: string;
  photo_url?: string;
  dob?: string;
  address?: string;
  city?: string;
  state?: string;
  state_code?: string;
  gstin?: string;
  course_id: string;
  course_name?: string;
  sap_module?: string;
  batch_id?: string;
  batch_name?: string;
  trainer_id?: string;
  trainer_name?: string;
  counsellor_id?: string;
  counsellor_name?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  training_category?: Admission['training_category'];
  training_mode?: Admission['training_mode'];
  lead_id?: string;
  joining_date: string;
  status: 'Active' | 'On Hold' | 'Completed' | 'Suspended' | 'Dropped';
  total_fee: number;
  discount?: number;
  paid_amount: number;
  outstanding_amount: number;
  attendance_percentage: number;
  course_progress: number;
  placement_status: 'Not Started' | 'Resume Preparation' | 'Mock Interview' | 'Job Search' | 'Interview Scheduled' | 'Interview Completed' | 'Offer Received' | 'Placed';
  portal_access_status?: PortalAccessStatus;
  portal_access_revoked_at?: string | null;
  portal_access_revoked_by?: string | null;
  portal_access_restored_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Course {
  id: string;
  course_name: string;
  course_code: string;
  description: string;
  duration_weeks: number;
  category: 'SAP Functional' | 'SAP Technical' | 'SAP Cloud' | 'Enterprise Other';
  trainer_id?: string;
  trainer_name?: string;
  thumbnail_url?: string;
  price: number;
  status: 'Draft' | 'Under Review' | 'Published' | 'Archived';
  syllabus_url?: string;
  modules_count?: number;
  lessons_count?: number;
  created_at: string;
  updated_at: string;
}

export interface CourseModule {
  id: string;
  course_id: string;
  title: string;
  description?: string;
  order_index: number;
  lessons_count?: number;
  created_at: string;
  updated_at: string;
}

export type LessonType =
  | 'Video'
  | 'PDF'
  | 'Document'
  | 'Text'
  | 'Quiz'
  | 'Assignment'
  | 'External link'
  | 'Live session';

export interface Lesson {
  id: string;
  module_id: string;
  course_id: string;
  title: string;
  lesson_type?: LessonType;
  content_type?: LessonType;
  duration_minutes: number;
  order_index: number;
  is_published: boolean;
  content_url?: string;
  text_content?: string;
  video_signed_path?: string;
  created_at: string;
  updated_at: string;
}

export interface LessonProgress {
  id: string;
  student_id: string;
  course_id: string;
  lesson_id: string;
  last_watched_seconds: number;
  video_total_seconds: number;
  completed_percentage: number;
  is_completed: boolean;
  completion_date?: string;
  updated_at: string;
}

export interface Batch {
  id: string;
  batch_code: string;
  batch_name: string;
  name?: string;
  course_id: string;
  course_name?: string;
  trainer_id: string;
  trainer_name?: string;
  training_mode: 'Online' | 'Classroom' | 'Hybrid';
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  days: string[]; // e.g. ['Mon', 'Wed', 'Fri']
  maximum_capacity: number;
  current_enrolled: number;
  status: 'Upcoming' | 'Active' | 'Completed' | 'Cancelled' | 'On Hold';
  created_at: string;
  updated_at: string;
}

export interface BatchTransferAudit {
  id: string;
  student_id: string;
  student_name: string;
  from_batch_id: string;
  from_batch_name: string;
  to_batch_id: string;
  to_batch_name: string;
  reason: string;
  transferred_by: string;
  transferred_at: string;
}

export interface ClassSession {
  id: string;
  course_id: string;
  course_name?: string;
  batch_id: string;
  batch_name?: string;
  trainer_id: string;
  trainer_name?: string;
  topic: string;
  session_date: string;
  start_time: string;
  end_time: string;
  mode: 'Online' | 'Classroom' | 'Hybrid';
  meeting_link?: string;
  meeting_id?: string;
  meeting_provider?: 'Zoom' | 'Google Meet';
  classroom?: string;
  notes?: string;
  status: 'Scheduled' | 'In Progress' | 'Completed' | 'Cancelled' | 'Rescheduled';
  created_at: string;
}

export type AttendanceStatus = 'Present' | 'Absent' | 'Late' | 'Excused';
export type AttendanceSource = 'Manual' | 'Zoom' | 'Google Meet';

export interface AttendanceRecord {
  id: string;
  student_id: string;
  student_name?: string;
  batch_id: string;
  session_id: string;
  attendance_date: string;
  status: AttendanceStatus;
  notes?: string;
  marked_by: string;
  marked_by_name?: string;
  marked_at: string;
  source?: AttendanceSource;
  meeting_id?: string;
  duration_minutes?: number;
  join_time?: string;
  leave_time?: string;
}

export interface MeetingParticipantLog {
  id: string;
  meeting_id: string;
  provider: 'Zoom' | 'Google Meet';
  participant_email: string;
  participant_name: string;
  join_time: string;
  leave_time?: string;
  duration_seconds: number;
  created_at: string;
}

export interface MeetingAttendanceSyncResult {
  session_id: string;
  meeting_id: string;
  provider: 'Zoom' | 'Google Meet';
  total_meeting_minutes: number;
  synced_records_count: number;
  records: AttendanceRecord[];
  alerts_dispatched: number;
}

export interface Assignment {
  id: string;
  title: string;
  description: string;
  course_id: string;
  course_name?: string;
  batch_id: string;
  batch_name?: string;
  module_id?: string;
  due_date: string;
  maximum_marks: number;
  attachment_url?: string;
  created_by: string;
  created_at: string;
  submissions_count?: number;
}

export interface AssignmentSubmission {
  id: string;
  assignment_id: string;
  student_id: string;
  student_name?: string;
  submission_text?: string;
  attachment_url?: string;
  submitted_at: string;
  status: 'Submitted' | 'Graded' | 'Resubmission Requested';
  marks_obtained?: number;
  feedback?: string;
  graded_by?: string;
  graded_at?: string;
}

export interface Quiz {
  id: string;
  course_id: string;
  course_name?: string;
  title: string;
  description?: string;
  duration_minutes: number;
  time_limit_minutes?: number;
  pass_percentage: number;
  passing_percentage?: number;
  attempts_allowed?: number;
  randomize_questions?: boolean;
  show_answers_after?: boolean;
  start_date?: string;
  end_date?: string;
  questions_count?: number;
  status?: 'Draft' | 'Published' | 'Archived';
  created_at: string;
}

export interface QuizQuestion {
  id: string;
  quiz_id: string;
  question_text: string;
  question_type: 'MCQ' | 'Multiple' | 'TrueFalse' | 'ShortAnswer' | 'Multiple Choice';
  points: number;
  order_index: number;
  options: {
    id: string;
    text: string;
    is_correct?: boolean;
    [key: string]: any;
  }[];
  correct_option?: string;
  explanation?: string;
  created_at?: string;
}

export interface QuizAttempt {
  id: string;
  quiz_id: string;
  quiz_title?: string;
  student_id: string;
  student_name?: string;
  score: number;
  total_points: number;
  percentage: number;
  passed: boolean;
  started_at: string;
  completed_at?: string;
  status: 'In Progress' | 'Completed' | 'Timed Out';
  answers?: Record<string, string>;
  question_results?: any[];
}

export type FeeStatus = 'Unpaid' | 'Partially Paid' | 'Paid' | 'Overdue' | 'Refunded' | 'Discontinued / Adjusted';

export interface FeeDiscontinuationRecord {
  discontinued_at: string;
  reason: string;
  approved_by: string;
  approved_by_name: string;
  adjusted_amount: number;
  original_outstanding: number;
}

export interface StudentFeeAccount {
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  student_id: string;
  student_name?: string;
  admission_id: string;
  course_id: string;
  course_name?: string;
  original_fee: number;
  discount: number;
  discount_reason?: string;
  net_payable: number;
  paid_amount: number;
  outstanding_amount: number;
  payment_plan: string;
  status: FeeStatus;
  next_due_date?: string | null;
  due_date?: string | null;
  hard_balance_status?: 'Active' | 'Wants to Rejoin' | 'Closed';
  hard_balance_entered_at?: string;
  hard_balance_reason?: string;
  rejoin_reminder_date?: string;
  hard_balance_closed_at?: string;
  hard_balance_closed_reason?: string;
  due_date_revised_count?: number;
  discontinuation_record?: FeeDiscontinuationRecord;
  created_at: string;
  updated_at: string;
}

export interface Installment {
  tenant_id?: string;
  id: string;
  fee_account_id: string;
  student_id: string;
  installment_number: number;
  amount: number;
  due_date: string;
  paid_amount: number;
  paid_date?: string;
  status: 'Upcoming' | 'Due' | 'Paid' | 'Partial' | 'Overdue' | 'Pending';
}

export type PaymentDueStatus =
  | 'Overdue'
  | 'Due Today'
  | 'Due Tomorrow'
  | 'Due in 2 Days'
  | 'Upcoming'
  | 'Unscheduled';

export interface UpcomingPaymentDueItem {
  id: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  course_id: string;
  course_name: string;
  installment_number?: number;
  due_date: string;
  installment_amount: number;
  paid_amount: number;
  pending_amount?: number;
  outstanding_amount: number;
  due_status: PaymentDueStatus;
  fee_account_id?: string;
  is_partial?: boolean;
}

export interface AllPaymentDuesSummary {
  totalOutstanding: number;
  totalCount: number;
  scheduledAmount?: number;
  scheduledCount?: number;
  unscheduledAmount?: number;
  unscheduledCount?: number;
  totalCourseOutstanding?: number;
  pendingPaymentsAmount?: number;
  pendingPaymentsCount?: number;
  verifiedCollectionsAmount?: number;
  overdueAmount: number;
  overdueCount: number;
  todayAmount: number;
  todayCount: number;
  next3DaysAmount: number;
  next3DaysCount: number;
  upcomingAmount: number;
  upcomingCount: number;
}

export interface AllPaymentDuesPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface UpcomingPaymentDuesResponse {
  success: boolean;
  dues: UpcomingPaymentDueItem[];
  totalDueAmount: number;
  asOfDate: string;
  dates: [string, string, string];
  error?: string;
  summary?: AllPaymentDuesSummary;
  pagination?: AllPaymentDuesPagination;
}

export interface AllPaymentDuesResponse {
  success: boolean;
  dues: UpcomingPaymentDueItem[];
  totalDueAmount: number;
  summary: AllPaymentDuesSummary;
  pagination: AllPaymentDuesPagination;
  asOfDate: string;
  dates: [string, string, string];
  error?: string;
}

export type PaymentMethod =
  | 'Cash'
  | 'UPI'
  | 'Bank Transfer'
  | 'Card'
  | 'Credit Card'
  | 'Debit Card'
  | 'Net Banking'
  | 'Cheque'
  | 'Payment Gateway'
  | 'Other';

export interface Payment {
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  receipt_number: string;
  student_id: string;
  student_name?: string;
  admission_number?: string;
  fee_account_id: string;
  installment_id?: string;
  course_id: string;
  course_name?: string;
  payment_category?: 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';
  fee_category?: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  server_validity_months?: number;
  server_start_date?: string;
  server_expiry_date?: string;
  sap_allocation_id?: string;
  amount: number;
  payment_date: string;
  payment_mode: PaymentMethod;
  transaction_reference?: string | null;
  gateway_order_id?: string;
  gateway_payment_id?: string;
  gateway_signature?: string;
  gateway_name?: 'Razorpay' | 'Cashfree';
  status?: 'Success' | 'Pending' | 'Failed' | 'Refunded';
  collected_by: string;
  collected_by_name?: string;
  notes?: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
  created_at: string;
}

export interface Receipt {
  tenant_id?: string;
  institute_id?: string | null;
  id: string;
  receipt_number: string;
  payment_id: string;
  student_id: string;
  student_name: string;
  student_email?: string;
  admission_number: string;
  course_name: string;
  payment_category?: 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';
  fee_category?: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  server_validity_months?: number;
  server_start_date?: string;
  server_expiry_date?: string;
  sap_allocation_id?: string;
  payment_amount: number;
  payment_mode: PaymentMethod;
  transaction_reference?: string | null;
  payment_date: string;
  remaining_balance: number;
  authorized_by: string;
  institute_name: string;
  institute_address: string;
  institute_phone: string;
  institute_gst: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
  created_at: string;

  // GST & e-Invoice Compliance Fields
  supply_type?: 'INTRA_STATE' | 'INTER_STATE';
  place_of_supply?: string;
  place_of_supply_code?: string;
  sac_code?: string;
  taxable_amount?: number;
  cgst_rate?: number;
  cgst_amount?: number;
  sgst_rate?: number;
  sgst_amount?: number;
  igst_rate?: number;
  igst_amount?: number;
  total_tax?: number;
  is_reverse_charge?: boolean;
  irn?: string;
  ack_no?: string;
  ack_date?: string;
  pdf_url?: string;

  // Terms, Due Date & Branding
  terms_and_conditions?: string;
  due_date?: string;
  logo_url?: string;

  // Receipt Cancellation, Reversal & Credit Note Workflow
  status?: 'Valid' | 'Void' | 'Partially Reversed';
  original_amount?: number;
  reversed_amount?: number;
  reversals?: ReceiptReversal[];
  void_reason?: string;
  void_at?: string;
  void_by?: string;
  credit_note_number?: string;
}

export interface ReceiptReversal {
  id: string;
  credit_note_number: string;
  amount: number;
  reason: string;
  reversed_by: string;
  reversed_by_name?: string;
  reversed_at: string;
}

export type ExpenseCategory =
  | 'Trainer payment'
  | 'Salary'
  | 'Rent'
  | 'Marketing'
  | 'Meta Ads'
  | 'Google Ads'
  | 'Software'
  | 'Internet'
  | 'Electricity'
  | 'Office supplies'
  | 'Refund'
  | 'Travel'
  | 'Maintenance'
  | 'Miscellaneous'
  | (string & {});

export type ExpenseStatus =
  | 'Draft'
  | 'Pending Approval'
  | 'Approved'
  | 'Paid'
  | 'Settled'
  | 'Rejected';

export interface Expense {
  id: string;
  expense_code: string;
  expense_date: string;
  category: ExpenseCategory;
  vendor_id?: string;
  vendor_name?: string;
  description: string;
  amount: number;
  payment_mode: PaymentMethod;
  reference?: string;
  attachment_url?: string;
  paid_by?: string;
  paid_by_name?: string;
  approved_by?: string;
  approved_by_name?: string;
  settled_by?: string;
  settled_by_name?: string;
  settled_at?: string;
  bank_account?: string;
  validated_amount?: number;
  status: ExpenseStatus;
  created_at: string;
  updated_at: string;
}

export interface Vendor {
  id: string;
  vendor_name: string;
  contact_person: string;
  phone?: string;
  email?: string;
  address?: string;
  gst_number?: string;
  pan_number?: string;
  tds_section?: string;
  tds_rate?: number;
  bank_name?: string;
  bank_account_number?: string;
  bank_ifsc?: string;
  notes?: string;
  total_paid?: number;
  is_active?: boolean;
  status?: 'Active' | 'Archived';
  category?: string;
  created_at: string;
  updated_at?: string;
}

export interface PlacementProfile {
  id: string;
  student_id: string;
  student_name?: string;
  resume_url?: string;
  resume_status: 'Not Uploaded' | 'Pending Review' | 'Reviewed & Approved' | 'Needs Improvement';
  mock_interview_status: 'Not Scheduled' | 'Scheduled' | 'Completed' | 'Needs Retake';
  technical_interview_score?: number; // 0 - 100
  hr_interview_score?: number; // 0 - 100
  skills: string[];
  experience_years: number;
  preferred_location: string;
  expected_salary_lpa: number;
  placement_status: 'Not Started' | 'Resume Preparation' | 'Mock Interview' | 'Job Search' | 'Interview Scheduled' | 'Interview Completed' | 'Offer Received' | 'Placed';
  placed_company?: string;
  placed_package_lpa?: number;
  placed_date?: string;
  created_at: string;
  updated_at: string;
}

export interface JobOpening {
  id: string;
  company_name: string;
  job_title: string;
  module: string; // e.g., 'SAP FICO', 'SAP MM'
  experience_required: string;
  location: string;
  salary_range: string;
  description: string;
  application_deadline: string;
  status: 'Open' | 'Closed' | 'Draft';
  applications_count?: number;
  created_at: string;
}

export type JobApplicationStatus =
  | 'Applied'
  | 'Shortlisted'
  | 'Interview Scheduled'
  | 'Selected'
  | 'Rejected'
  | 'Withdrawn';

export interface JobApplication {
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  job_id: string;
  job_title?: string;
  company_name?: string;
  student_id: string;
  student_name?: string;
  student_code?: string;
  student_email?: string;
  applied_at: string;
  status: JobApplicationStatus;
  notes?: string;
  tenant_id?: string;
  withdrawn_at?: string;
  withdrawal_reason?: string;
}

export interface Certificate {
  id: string;
  certificate_id: string; // e.g. "CERT-2026-FICO-0091"
  student_id: string;
  student_name: string;
  course_id: string;
  course_name: string;
  grade: string;
  issue_date: string;
  completion_date: string;
  attendance_percentage: number;
  assignment_completion_rate: number;
  exam_score_percentage: number;
  verification_url: string;
  pdf_url?: string;
  is_valid: boolean;
  status?: 'Issued' | 'Revoked' | 'Suspended' | 'Fraudulent';
  revocation_reason?: string;
  revoked_at?: string;
  revoked_by?: string;
  created_at: string;
}

export type NotificationCategory =
  | 'admission'
  | 'payment'
  | 'fee'
  | 'class'
  | 'assignment'
  | 'exam'
  | 'certificate'
  | 'placement'
  | 'support'
  | 'onboarding'
  | 'general';

export type NotificationChannel = 'in_app' | 'email' | 'whatsapp' | 'sms';

export interface NotificationItem {
  tenant_id?: string;
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  category: NotificationCategory;
  is_read: boolean;
  action_url?: string;
  created_at: string;
}

export interface MultiChannelDispatchPayload {
  userId: string;
  recipientName: string;
  recipientEmail?: string;
  recipientPhone?: string;
  title: string;
  message: string;
  category: NotificationCategory;
  type?: 'info' | 'success' | 'warning' | 'error';
  channels?: NotificationChannel[];
  actionUrl?: string;
  metadata?: Record<string, any>;
}

export interface RealtimeMessageEvent {
  id: string;
  topic: string;
  event: string;
  payload: any;
  timestamp: string;
}

export interface AuditLog {
  tenant_id?: string;
  id: string;
  user_id: string;
  user_name: string;
  user_role: string;
  action: string;
  module: string;
  record_id: string;
  old_value?: Record<string, any>;
  new_value?: Record<string, any>;
  ip_address?: string;
  created_at: string;
}

export interface AuthorizedBankAccount {
  id: string;
  account_holder_name: string;
  bank_name: string;
  account_number: string;
  ifsc_code?: string; // Optional: completely removed from active bank UI while preserving DB compatibility
  branch?: string;
  account_type?: 'Current' | 'Savings' | 'Escrow';
  upi_id?: string;
  is_primary?: boolean;
  is_active?: boolean;
  is_verified?: boolean;
  verification_status?: 'verified' | 'pending' | 'rejected' | 'archived';
  is_archived?: boolean;
  archived_at?: string;
  verified_at?: string;
  verified_by?: string;
  authorized_signatory?: string;
  authorized_roles?: string[];
  tenant_id?: string;
  institute_id?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SystemSettings {
  id: string;
  institute_name: string;
  logo_url?: string;
  tagline?: string;
  address: string;
  phone: string;
  email: string;
  gst_number: string;
  bank_account_name?: string;
  bank_name?: string;
  bank_account_no?: string;
  bank_account_number?: string;
  bank_ifsc?: string;
  bank_branch?: string;
  upi_id?: string;
  authorized_bank_accounts?: AuthorizedBankAccount[];
  default_currency: string;
  academic_year: string;
  receipt_prefix: string;
  invoice_prefix?: string;
  admission_prefix?: string;
  student_code_prefix?: string;
  invoice_terms?: string;
  authorized_signatory_name?: string;
  authorized_signatory_designation?: string;
  timezone: string;
  enable_email_notifications: boolean;
  enable_sms_notifications: boolean;
  enable_whatsapp_notifications: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SapServerSystem {
  id: string;
  system_name: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  sap_module?: 'FICO' | 'MM' | 'ABAP';
  sid: string;
  instance_number: string;
  server_host: string;
  sap_router?: string;
  default_client: string;
  description: string;
  status: 'Online' | 'Maintenance' | 'Offline';
  is_active?: boolean;
  capacity?: number;
  active_users?: number;
}

export interface SapServerAllocation {
  id: string;
  tenant_id?: string;
  institute_id?: string;
  institute_name?: string;
  student_id: string;
  enrollment_id?: string;
  student_name: string;
  admission_number: string;
  course_id: string;
  course_name: string;
  system_id: string;
  system_name: string;
  server_host: string;
  sid: string;
  instance_number: string;
  client_number: string;
  sap_user_id: string;
  sap_password: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  is_complimentary?: boolean;
  entitlement_amount?: number;
  entitlement_months?: number;
  entitlement_key?: string;
  complimentary_consumed?: boolean;
  activated_at?: string;
  applied_payment_ids?: string[];
  provisioning_status?: 'pending' | 'provisioned' | 'failed';
  sap_provisioned_at?: string;
  provisioning_reference?: string;
  valid_from: string;
  valid_to: string;
  status:
    | 'Pending Allocation'
    | 'Active – Complimentary'
    | 'Active – Paid'
    | 'Active'
    | 'Expired'
    | 'Suspended'
    | 'Revoked'
    | 'Cancelled';
  allocated_by: string;
  created_at: string;
  updated_at: string;
}

export type DoubtStatus =
  | 'Open'
  | 'Assigned'
  | 'In Progress'
  | 'Waiting for Student'
  | 'Resolved'
  | 'Closed'
  | 'Reopened';
export type DoubtPriority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type DoubtCategory =
  | 'Academic Concept'
  | 'SAP Configuration'
  | 'Lab / Server Error'
  | 'Assignment Doubt'
  | 'General Query';

export interface DoubtMessage {
  id: string;
  doubt_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: UserRole;
  message: string;
  attachment_url?: string;
  created_at: string;
}

export interface DoubtStatusHistoryEntry {
  id: string;
  from_status: DoubtStatus | null;
  to_status: DoubtStatus;
  changed_by_id: string;
  changed_by_name: string;
  changed_by_role: UserRole;
  remarks?: string;
  changed_at: string;
}

export interface StudentDoubt {
  id: string;
  ticket_number: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  course_id: string;
  course_name: string;
  batch_id?: string;
  batch_name?: string;
  assigned_to_id?: string;
  assigned_to_name?: string;
  assigned_to_role?: 'support' | 'trainer' | 'consultant';
  title: string;
  description: string;
  category: DoubtCategory;
  priority: DoubtPriority;
  status: DoubtStatus;
  sap_tcode?: string;
  module_name?: string;
  messages: DoubtMessage[];
  status_history?: DoubtStatusHistoryEntry[];
  resolution_notes?: string;
  resolved_at?: string;
  consultant_read_at?: string;
  unread_for_consultant?: boolean;
  created_at: string;
  updated_at: string;
}

// --- Placement Enrollment & Eligibility Architecture ---

export type PlacementCurrentStatus =
  | 'Student'
  | 'Fresher'
  | 'Working Professional'
  | 'Career Restart'
  | 'Looking for Job Change';

export type PlacementEmploymentStatus =
  | 'Fresher'
  | 'Currently Working'
  | 'Not Working'
  | 'Serving Notice Period'
  | 'Immediate Joiner';

export type PlacementWorkMode = 'On-Site' | 'Hybrid' | 'Remote' | 'Any';

export type PlacementEnrollmentStatus =
  | 'Not Enrolled'
  | 'Application Submitted'
  | 'Under Review'
  | 'More Information Required'
  | 'Enrollment Approved'
  | 'Profile Completion Pending'
  | 'Documents Pending'
  | 'Resume Review Pending'
  | 'Mock Interview Pending'
  | 'Placement Eligible'
  | 'Active Placement'
  | 'Placed'
  | 'Placement Closed'
  | 'Enrollment Rejected'
  | 'Enrollment On Hold'
  | 'Student Withdrawn'
  | 'Re-enrollment Requested'
  | 'Re-enrollment Under Review'
  | 'Re-enrollment Approved'
  | 'Re-enrollment Rejected';

export interface PlacementDocumentItem {
  id: string;
  document_type:
    | 'Passport Photo'
    | 'Aadhaar / ID Proof'
    | 'PAN Card'
    | 'Degree Certificate'
    | 'Marksheets'
    | 'Experience Letter'
    | 'Relieving Letter'
    | 'SAP Certification'
    | 'Other Certification';
  file_name: string;
  file_url: string;
  uploaded_at: string;
  is_verified?: boolean;
  verified_by?: string;
  verified_at?: string;
  verification_notes?: string;
}

export interface PlacementDeclaration {
  terms_version: string;
  accepted_by: string;
  accepted_by_name: string;
  accepted_at: string;
  confirmed_information_correct: boolean;
  understands_no_guarantee: boolean;
  agrees_attend_scheduled_interviews: boolean;
  agrees_inform_external_offer: boolean;
  authorizes_resume_sharing: boolean;
  understands_sensitive_docs_policy: boolean;
  agrees_keep_profile_updated: boolean;
  ip_address?: string;
  user_agent?: string;
}

export interface PlacementEnrollment {
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  student_code: string;
  email: string;
  mobile_number: string;
  whatsapp_number: string;
  course_id: string;
  course_name: string;
  sap_module: string;
  batch_id?: string;
  batch_name?: string;
  trainer_id?: string;
  trainer_name?: string;

  // Status Lifecycle
  enrollment_status: PlacementEnrollmentStatus;
  is_placement_eligible: boolean;
  eligibility_reasons?: string[];
  eligibility_overridden?: boolean;
  override_reason?: string;
  overridden_by?: string;
  overridden_at?: string;

  // Current & Employment Status
  current_status: PlacementCurrentStatus;
  employment_status: PlacementEmploymentStatus;

  // Professional Experience (if experienced/working)
  current_company?: string;
  current_designation?: string;
  total_experience_years?: number;
  relevant_sap_experience_years?: number;
  current_ctc_lpa?: number;
  expected_ctc_lpa?: number;
  notice_period?: string;
  last_working_date?: string;

  // Academic Education
  highest_qualification: string;
  degree: string;
  specialization: string;
  college_university: string;
  graduation_year: number;
  percentage_or_cgpa: string;

  // Placement Preferences
  preferred_job_roles: string[];
  preferred_locations: string[];
  preferred_work_mode: PlacementWorkMode;
  willing_to_relocate: boolean;
  immediate_joiner: boolean;
  preferred_industry?: string;

  // Resume & Documents
  resume_url?: string;
  resume_name?: string;
  resume_status: 'Not Uploaded' | 'Pending Review' | 'Reviewed & Approved' | 'Needs Improvement';
  documents: PlacementDocumentItem[];

  // Terms and Declaration
  declaration: PlacementDeclaration;

  // Administration Review
  enrollment_date: string;
  reviewed_at?: string;
  reviewed_by?: string;
  reviewed_by_name?: string;
  assigned_placement_officer_id?: string;
  assigned_placement_officer_name?: string;
  internal_notes?: string[];

  // Rejection, Hold & Change Notes
  rejection_reason?: string;
  hold_reason?: string;
  withdrawal_reason?: string;
  more_info_required_notes?: string;

  created_at: string;
  updated_at: string;
}

export interface PlacementEnrollmentStatusHistory {
  id: string;
  enrollment_id: string;
  student_id: string;
  old_status: PlacementEnrollmentStatus;
  new_status: PlacementEnrollmentStatus;
  changed_by: string;
  changed_by_name: string;
  changed_by_role: string;
  changed_at: string;
  reason?: string;
  notes?: string;
}

export interface PlacementEligibilitySettings {
  id: string;
  min_course_progress_percentage: number; // default 80
  min_attendance_percentage: number; // default 80
  require_assessments_completed: boolean; // default true
  require_mock_interview_completed: boolean; // default true
  min_mock_interview_score: number; // default 75
  require_resume_approved: boolean; // default true
  require_mandatory_documents_verified: boolean; // default true
  require_fees_cleared: boolean; // default true
  allow_admin_override: boolean; // default true
  updated_at: string;
  updated_by?: string;
}

// ============================================================================
// GLOBAL LMS FEE APPROVAL & FINANCIAL MANAGEMENT WORKFLOW ARCHITECTURE
// ============================================================================

export type GlobalFeeCategory =
  | 'Course Admission Fee'
  | 'Course Fee'
  | 'Registration Fee'
  | 'Placement Fee'
  | 'Certification Fee'
  | 'Exam / Assessment Fee'
  | 'Fast Track Fee'
  | 'Additional Training Fee'
  | 'Rejoining Fee'
  | 'Module Change Fee'
  | 'Batch Transfer Fee'
  | 'Late Fee'
  | 'Material Fee'
  | 'Project Fee'
  | 'Other Student Charges';

export type FeeApprovalStatus =
  | 'Draft'
  | 'Submitted for Approval'
  | 'Pending Accountant Approval'
  | 'Approved'
  | 'Rejected'
  | 'Correction Required'
  | 'Cancelled'
  | 'Superseded';

export type PaymentVerificationStatus =
  | 'Pending'
  | 'Recorded'
  | 'Pending Verification'
  | 'Verified'
  | 'Rejected'
  | 'Partially Paid'
  | 'Fully Paid'
  | 'Refunded'
  | 'Cancelled';

export type StudentFinancialStatus =
  | 'No Fee Created'
  | 'Approval Pending'
  | 'Approved'
  | 'Payment Pending'
  | 'Partially Paid'
  | 'Fully Paid'
  | 'Overdue'
  | 'Payment Verification Pending'
  | 'Refund Pending'
  | 'Financial Hold'
  | 'Financially Cleared';

export type FeeReferenceType =
  | 'Course'
  | 'Placement'
  | 'Certification'
  | 'Assessment'
  | 'Fast Track'
  | 'General'
  | 'Other';

export interface FeeCategoryItem {
  id: string;
  name: string;
  code: string;
  default_amount: number;
  is_taxable: boolean;
  gst_rate: number;
  sac_code?: string;
  reference_type: FeeReferenceType;
  description: string;
  is_active: boolean;
  created_at: string;
}

export interface StudentFee {
  /** Original invoice snapshot; carried unchanged through approved revisions. */
  invoice_number?: string;
  invoice_date?: string;
  invoice_approved_amount?: number;
  enrollment_id?: string;
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  student_id: string;
  student_name: string;
  student_code: string;
  admission_number: string;
  fee_category: string;
  reference_type: FeeReferenceType;
  reference_id?: string;
  course_id?: string;
  course_name?: string;
  batch_id?: string;
  batch_name?: string;
  sap_module?: string;
  placement_enrollment_id?: string;
  fee_account_id?: string;

  standard_fee: number;
  proposed_fee: number;
  discount_amount: number;
  discount_percentage: number;
  discount_reason?: string;
  discount_approval_level?: 'Accountant' | 'Finance Manager' | 'Management';
  tax_gst_amount: number;
  additional_charges: number;
  final_payable: number;
  paid_amount: number;
  outstanding_amount: number;

  payment_plan: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
  number_of_installments: number;
  first_due_date: string;
  next_due_date?: string | null;

  counsellor_id: string;
  counsellor_name: string;
  counsellor_notes?: string;
  notes?: string;

  approval_status: FeeApprovalStatus;
  submitted_by?: string;
  submitted_by_name?: string;
  submitted_at?: string;

  approved_by?: string;
  approved_by_name?: string;
  approved_at?: string;
  approved_fee?: number;
  approved_discount?: number;
  approved_tax?: number;
  approved_total?: number;
  approval_notes?: string;

  rejection_reason?: string;
  correction_reason?: string;
  correction_notes?: string;

  version: number;
  parent_fee_id?: string;
  is_payable: boolean;

  created_at: string;
  updated_at: string;
}

export interface FeeApprovalHistory {
  id: string;
  fee_id: string;
  student_id: string;
  action: 'Created' | 'Submitted' | 'Approved' | 'Rejected' | 'Correction Requested' | 'Revised' | 'Cancelled';
  actor_id: string;
  actor_name: string;
  actor_role: string;
  old_status?: FeeApprovalStatus;
  new_status: FeeApprovalStatus;
  amount_snapshot: number;
  discount_snapshot: number;
  reason?: string;
  notes?: string;
  timestamp: string;
}

export interface FeeRevisionRequest {
  id: string;
  original_fee_id: string;
  student_id: string;
  student_name: string;
  revision_type:
    | 'Additional Discount'
    | 'Wrong Fee Amount'
    | 'Course Change'
    | 'Module Change'
    | 'Batch Change'
    | 'Installment Change'
    | 'Offer Adjustment'
    | 'Management Approval'
    | 'Cancellation';
  requested_by: string;
  requested_by_name: string;
  requested_at: string;
  justification: string;
  proposed_changes: Partial<StudentFee>;
  status: 'Pending Review' | 'Approved' | 'Rejected';
  reviewed_by?: string;
  reviewed_by_name?: string;
  reviewed_at?: string;
  review_notes?: string;
  created_at: string;
}

export interface StudentPaymentRecord {
  status?: 'Pending Approval' | 'Approved' | 'Rejected' | 'Voided';
  enrollment_id?: string;
  idempotency_key?: string;
  rejection_reason?: string;
  rejected_by?: string;
  rejected_at?: string;
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  fee_id: string;
  installment_id?: string;
  student_id: string;
  student_name: string;
  admission_number: string;
  student_unique_id?: string;
  student_code?: string;
  student_phone?: string;
  counsellor_id?: string;
  counsellor_name?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  payment_category?: 'COURSE_FEE' | 'SERVER_FEE' | 'REJOINING_FEE';
  fee_category: string;
  server_type?: 'SAP_ECC' | 'SAP_S4HANA';
  server_validity_months?: number;
  server_start_date?: string;
  server_expiry_date?: string;
  sap_allocation_id?: string;
  amount_paid: number;
  payment_date: string;
  next_due_date?: string | null;
  previous_due_date?: string | null;
  payment_mode: PaymentMethod;
  transaction_reference?: string | null;
  bank_upi_reference?: string;
  receipt_number?: string;
  payment_proof_url?: string;
  notes?: string;
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;

  recorded_by: string;
  recorded_by_name: string;
  recorded_by_role: string;

  verification_status: PaymentVerificationStatus;
  verified_by?: string;
  verified_by_name?: string;
  verified_at?: string;
  verification_notes?: string;
  verified_bank_profile_id?: string;
  verified_our_bank_name?: string;
  verified_our_bank_account_name?: string;
  verified_our_bank_account_id?: string;
  verified_our_upi_details?: string;
  bank_account_discrepancy_reason?: string;
  manual_verification?: {
    reference?: string;
    amount: string;
    payment_date: string;
    receiving_bank_profile_id?: string;
    bank_account_discrepancy_reason?: string;
  };

  updated_at?: string;
  updated_by?: string;
  updated_by_name?: string;
  updated_by_role?: string;

  created_at: string;
}

export interface StudentFinancialLedgerEntry {
  tenant_id?: string;
  id: string;
  student_id: string;
  entry_date: string;
  entry_type:
    | 'Fee Raised'
    | 'Discount Approved'
    | 'Payment Recorded'
    | 'Payment Verified'
    | 'Refund Processed'
    | 'Fee Adjustment'
    | 'Fee Waiver'
    | 'Debit Note'
    | 'Credit Note';
  fee_category: string;
  reference_type: string;
  reference_id: string;
  debit: number;
  credit: number;
  running_balance: number;
  description: string;
  recorded_by: string;
  receipt_id?: string;
  created_at: string;
}

export interface StudentRefundRequest {
  id: string;
  student_id: string;
  student_name: string;
  fee_id: string;
  payment_id: string;
  receipt_number?: string;
  refund_amount: number;
  refund_reason: string;
  requested_by: string;
  requested_by_name: string;
  requested_at: string;
  status: 'Requested' | 'Pending Approval' | 'Approved' | 'Rejected' | 'Processed' | 'Cancelled';
  approved_by?: string;
  approved_by_name?: string;
  approved_at?: string;
  processed_by?: string;
  processed_by_name?: string;
  processed_at?: string;
  transaction_reference?: string | null;
  created_at: string;
}

export interface FinanceWorkflowSettings {
  id: string;
  low_discount_max_percent: number;
  medium_discount_max_percent: number;
  exceptional_discount_threshold: number;
  minimum_down_payment_percent?: number;
  require_payment_verification_for_all_non_accountants: boolean;
  auto_clearance_on_zero_balance: boolean;
  clearance_rules: {
    course_access: boolean;
    certificate_generation: boolean;
    placement_eligibility: boolean;
    exam_access: boolean;
    project_access: boolean;
    batch_transfer: boolean;
  };
  updated_at: string;
  updated_by: string;
}

// ==========================================
// ONBOARDING TEAM & WORKFLOW DOMAIN TYPES
// ==========================================

export type OnboardingStatus = 'pending' | 'in_progress' | 'blocked' | 'completed';

export type OnboardingChecklistKey =
  | 'batch_allocation'
  | 'welcome_notification'
  | 'lms_account_activation'
  | 'server_access'
  | 'class_consultant_assignment'
  | 'whatsapp_community'
  | 'whatsapp_group';

export interface OnboardingChecklistItem {
  key: OnboardingChecklistKey;
  title: string;
  description: string;
  completed: boolean;
  completed_at?: string;
  completed_by?: string;
  completed_by_name?: string;
  notes?: string;
  mandatory: boolean;
}

export interface OnboardingDocument {
  id: string;
  name: string;
  doc_type: 'photo' | 'id_proof' | 'degree_certificate' | 'marksheets' | 'experience_letter' | 'other';
  status: 'pending' | 'verified' | 'rejected';
  file_url: string;
  uploaded_at: string;
  verified_at?: string;
  verified_by?: string;
  rejection_reason?: string;
}

export interface OnboardingAuditEvent {
  tenant_id?: string;
  id: string;
  case_id: string;
  timestamp: string;
  action: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  details: string;
}

export interface OnboardingFinancialClearance {
  net_payable: number;
  paid_amount: number;
  outstanding_amount: number;
  is_cleared: boolean;
}

export interface OnboardingCase {
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  id: string;
  case_number: string;
  admission_id: string;
  admission_number: string;
  student_id: string;
  student_name: string;
  student_email: string;
  student_phone: string;
  course_id: string;
  course_name: string;
  batch_id?: string;
  batch_name?: string;
  trainer_id?: string;
  trainer_name?: string;
  assigned_staff_id?: string;
  assigned_staff_name?: string;
  assigned_at?: string;
  consultant_id?: string | null;
  consultant_name?: string | null;
  counsellor_name?: string | null;
  status: OnboardingStatus;
  blocked_reason?: string;
  checklist: Record<string, OnboardingChecklistItem>;
  documents: OnboardingDocument[];
  orientation_date?: string;
  orientation_mode?: 'Online' | 'Classroom' | 'Hybrid';
  lms_account_created: boolean;
  lms_account_activated_at?: string;
  portal_access_confirmed: boolean;
  academic_handover_confirmed: boolean;
  completed_at?: string;
  completed_by?: string;
  notes?: string;
  due_date?: string;
  financial_clearance?: OnboardingFinancialClearance;
  checklist_removed_for_revoke?: boolean;
  checklist_removed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OnboardingKpis {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  blocked: number;
  overdue: number;
}

export interface OnboardingStaffPerformance {
  staff_id: string;
  staff_name: string;
  staff_email: string;
  staff_role: string;
  total_assigned: number;
  pending_count: number;
  in_progress_count: number;
  blocked_count: number;
  completed_count: number;
  overdue_count: number;
  avg_completion_days: number;
  sla_compliance_rate: number;
  workload_status: 'Available' | 'Balanced' | 'High Workload';
}

export interface LegacyBackfillResult {
  total_processed: number;
  cases_created: number;
  cases_skipped: number;
  created_case_numbers: string[];
  message: string;
}

export type MockInterviewStatus =
  | 'Pending'
  | 'Reattempt'
  | 'Cleared'
  | 'Not Cleared'
  | 'Absent'
  | 'Scheduled';

export interface MockInterviewRubricScores {
  communication: number | '';
  business_process: number | '';
  configuration: number | '';
  master_data: number | '';
  transaction_data?: number | '';
  transaction?: number | '';
  t_codes?: number | '';
  entries?: number | '';
  tables?: number | '';
  // Legacy fields retained as optional for backward compatibility with older records
  subject?: number;
  reports?: number;
  realtime_scenario?: number;
  accounting_entry?: number;
  confidence_level?: number;
}

export interface ModuleMockInterview {
  id: string;
  tenant_id?: string;
  student_id: string;
  course_id: string;
  module_id: string;
  batch_id?: string | null;
  attempt_number: number;
  status: MockInterviewStatus;
  score?: number | null;
  topics?: string | null;
  rubric_scores?: MockInterviewRubricScores | null;
  total_score?: number | null;
  remarks: string;
  internal_notes?: string | null;
  interview_date: string;
  evaluated_by?: string | null;
  evaluated_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export type SupportTimeSlot =
  | '6 AM – 2 PM'
  | '9 AM – 6 PM'
  | '2 PM – 10 PM'
  | '6:00 AM'
  | '9:00 AM'
  | '2:00 PM';

export interface StudentFollowUpNote {
  id: string;
  student_id: string;
  author_id?: string | null;
  author_name: string;
  author_role?: string;
  channel?: 'Call' | 'WhatsApp' | 'Email' | 'In-Person' | 'Other';
  note: string;
  next_follow_up_date?: string | null;
  created_at: string;
}

export interface TopicScheduleItem {
  id: string;
  module?: string;
  topic: string;
  days: number;
  day_label?: string;
  planned_start_date?: string;
  planned_end_date?: string;
  actual_start_date?: string;
  actual_end_date?: string;
  status?: 'Upcoming' | 'In Progress' | 'Completed';
}

export type ConsultantStudentStatus =
  | 'Active'
  | 'Inactive'
  | 'Removed'
  | 'Reassigned'
  | 'Completed'
  | 'Moved to Placements'
  | 'Placed';

export interface StudentDashboardProfile {
  id: string;
  tenant_id?: string;
  student_id: string;
  // Overview (Consultant-managed)
  course_duration?: string | null;
  consultant_id?: string | null;
  consultant_name?: string | null;
  support_time_slot?: SupportTimeSlot | null;
  shift_plan?: string | null;
  current_topic?: string | null;
  consultant_student_status?: ConsultantStudentStatus | null;
  // Personal Information (Student-editable)
  aadhar_full_name?: string | null;
  dob?: string | null;
  gender?: 'Male' | 'Female' | 'Other' | null;
  mobile_number?: string | null;
  alternate_mobile_number?: string | null;
  whatsapp_same_as_mobile: boolean;
  whatsapp_number?: string | null;
  email?: string | null;
  current_city?: string | null;
  state?: string | null;
  native_place?: string | null;
  current_address?: string | null;
  // Education & Work Experience (Student-editable)
  highest_qualification?: string | null;
  year_of_passing?: string | null;
  percentage_or_cgpa?: string | null;
  current_employment_status?: string | null;
  total_work_experience?: string | null;
  current_or_last_company?: string | null;
  domain_experience?: string | null;
  career_gap_duration?: string | null;
  // Course Plan vs Actual (Consultant-managed)
  planned_start_date?: string | null;
  planned_end_date?: string | null;
  actual_start_date?: string | null;
  actual_end_date?: string | null;
  topic_schedule?: TopicScheduleItem[];
  created_at: string;
  updated_at: string;
}

export type MockInterviewSlotStatus =
  | 'Available'
  | 'Booked'
  | 'Pending'
  | 'Completed'
  | 'Absent'
  | 'Cancelled';

export interface MockInterviewSlot {
  id: string;
  tenant_id?: string;
  consultant_id: string;
  consultant_name?: string | null;
  course_id?: string | null;
  module_id?: string | null;
  mock_topic: string;
  slot_date: string;
  slot_time: string;
  status: MockInterviewSlotStatus;
  booked_student_id?: string | null;
  booked_student_name?: string | null;
  booked_at?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export type PortalAccessStatus = 'Active' | 'Revoked';
export type ChecklistRemovalStatus = 'Pending' | 'Completed';
export type RejoinCaseStatus = 'Pending Checklist Removal' | 'Wants to Rejoin' | 'Rejoined';
export type RejoinFollowupStatus =
  | 'Pending Follow-up'
  | 'Contacted'
  | 'Rejoin Scheduled'
  | 'Rejoining Confirmed';

export interface StudentRejoinFollowup {
  id: string;
  case_id: string;
  tenant_id?: string;
  sales_user_id: string;
  sales_user_name?: string | null;
  followup_date: string;
  followup_status: RejoinFollowupStatus;
  notes?: string | null;
  next_followup_date?: string | null;
  planned_rejoin_date?: string | null;
  idempotency_key?: string | null;
  created_at: string;
}

export interface StudentAccessRejoinCase {
  id: string;
  tenant_id?: string;
  institute_id?: string | null;
  institute_name?: string | null;
  student_id: string;
  enrollment_id?: string | null;
  admission_number?: string | null;
  student_name: string;
  mobile_number?: string | null;
  course_id?: string | null;
  course_name?: string | null;
  access_status: PortalAccessStatus;
  revoked_by: string;
  revoked_by_name?: string | null;
  revoked_at: string;
  planned_rejoin_date?: string | null;
  revoke_note?: string | null;
  checklist_removal_status: ChecklistRemovalStatus;
  checklist_removed_by?: string | null;
  checklist_removed_by_name?: string | null;
  checklist_removed_at?: string | null;
  checklist_removal_mode?: 'removed_from_active' | 'marked_cleared' | null;
  rejoin_case_status: RejoinCaseStatus;
  followup_status: RejoinFollowupStatus;
  next_followup_date?: string | null;
  rejoined_by?: string | null;
  rejoined_by_name?: string | null;
  rejoined_at?: string | null;
  actual_rejoin_date?: string | null;
  rejoin_note?: string | null;
  created_at: string;
  updated_at: string;
  followups?: StudentRejoinFollowup[];
  has_active_checklist?: boolean;
  checklist_status_label?: string;
}

export type TimesheetActivityType =
  | 'ONBOARDING'
  | 'STUDENT_TRACKING'
  | 'ERROR_SOLVING'
  | 'CONCEPTUAL_DOUBTS'
  | 'MOCK_INTERVIEWS'
  | 'RESUME_REVIEW'
  | 'OTHERS';

export type TimesheetEntryStatus =
  | 'DRAFT'
  | 'SAVED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'RETURNED';

export type TimesheetSubmissionStatus = 'SUBMITTED' | 'APPROVED' | 'RETURNED';

export type TimesheetEntryMethod = 'MANUAL' | 'TIMER';

export interface ConsultantTimesheetEntry {
  id: string;
  tenant_id: string;
  institute_id?: string | null;
  consultant_user_id: string;
  consultant_name: string;
  activity_date: string; // YYYY-MM-DD in Asia/Kolkata
  activity_type: TimesheetActivityType;
  sub_activity?: string | null;
  student_id?: string | null;
  student_name?: string | null;
  course_id?: string | null;
  course_name?: string | null;
  enrollment_id?: string | null;
  ticket_id?: string | null;
  ticket_number?: string | null;
  is_ticket_linked: boolean;
  mock_interview_id?: string | null;
  onboarding_case_id?: string | null;
  entry_method: TimesheetEntryMethod;
  started_at?: string | null;
  ended_at?: string | null;
  start_time_ist?: string | null;
  end_time_ist?: string | null;
  crosses_midnight: boolean;
  duration_minutes: number;
  description: string;
  work_status?: string | null;
  remarks?: string | null;
  status: TimesheetEntryStatus;
  submission_id?: string | null;
  submitted_at?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  approved_by_name?: string | null;
  returned_at?: string | null;
  returned_by?: string | null;
  return_reason?: string | null;
  retroactive_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsultantTimesheetSubmission {
  id: string;
  tenant_id: string;
  consultant_user_id: string;
  consultant_name?: string;
  reporting_date: string; // YYYY-MM-DD
  status: TimesheetSubmissionStatus;
  total_entries: number;
  total_minutes: number;
  submitted_at: string;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  return_reason?: string | null;
  idempotency_key?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsultantTimesheetTimer {
  id: string;
  tenant_id: string;
  consultant_user_id: string;
  activity_date: string;
  activity_type?: TimesheetActivityType | null;
  sub_activity?: string | null;
  student_id?: string | null;
  course_id?: string | null;
  ticket_id?: string | null;
  mock_interview_id?: string | null;
  onboarding_case_id?: string | null;
  description?: string | null;
  started_at: string;
  paused_at?: string | null;
  accumulated_paused_seconds?: number;
  ended_at?: string | null;
  is_active: boolean;
  is_paused?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ConsultantTimesheetAuditLog {
  id: string;
  tenant_id: string;
  timesheet_entry_id?: string | null;
  submission_id?: string | null;
  action: string;
  old_values?: Record<string, any> | null;
  new_values?: Record<string, any> | null;
  actor_user_id?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  reason?: string | null;
  created_at: string;
}




