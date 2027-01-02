'use client';
import Image from 'next/image';
import { PaymentReferenceField } from '@/components/ui/payment-reference-input';
import {
  actualPaymentDate,
  findPotentialDuplicatePayments,
  isValidPaymentReference,
  NEXT_DUE_DATE_ORDER_ERROR,
  PAYMENT_REFERENCE_ERROR,
  validateNextDueDate,
} from '@/lib/services/payment-entry-rules';

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
const StudentFeeStatement = dynamic(
  () => import('@/components/accounts/student-fee-statement').then((m) => m.StudentFeeStatement),
  { ssr: false }
);
const NewAdmissionModal = dynamic(
  () => import('@/components/admissions/new-admission-modal').then((m) => m.NewAdmissionModal),
  { ssr: false }
);
import { useParams } from 'next/navigation';
import { DetailPageSkeleton, AppErrorState } from '@/components/ui/app-design-system';
import {
  User,
  GraduationCap,
  Calendar,
  CreditCard,
  FileCheck,
  Award,
  Briefcase,
  FileText,
  Clock,
  CheckCircle,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  ExternalLink,
  ShieldCheck,
  ArrowRightLeft,
  Send,
  UploadCloud,
  XCircle,
  Plus,
  RefreshCw,
  Check,
  Camera,
  X,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { FileUpload } from '@/components/ui/file-upload';
import { store } from '@/lib/services/data-store';
import { getStudentProfileFullDetails } from '@/lib/services/student-service';
const StudentFollowUpNotesCard = dynamic(
  () => import('@/components/students/student-follow-up-notes-card').then((m) => m.StudentFollowUpNotesCard),
  { ssr: false }
);
import { formatINR, formatDate, formatDateDdMmYyyy, formatDateTime } from '@/lib/utils/formatters';
import { calculateAuthoritativeStudentFinancials } from '@/lib/utils/student-financials';
import { PhoneInput } from '@/components/ui/phone-input';
import { validateAlternatePhoneNumber, validatePhoneNumber, parseStoredPhone } from '@/lib/utils/phone-validation';
import { useAuth } from '@/components/providers/auth-provider';
import { paymentWorkflowClient } from '@/lib/services/payment-workflow-client';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import {
  addCalendarMonthsYmd,
  calculateServerFeeAmount,
  getPaymentCategoryLabel,
  getServerValidityLabel,
  isNonCourseAddonPayment,
  SAP_SERVER_PRICING,
  SAP_SERVER_VALIDITY_OPTIONS,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { isPaymentPending } from '@/lib/utils/dashboard-metrics';
import { BankAccountSearchableDropdown } from '@/components/ui/bank-account-searchable-dropdown';
import { transferStudentBatch, getModulesForCourse } from '@/lib/services/academics-service';
import { StudentDashboardHub } from '@/components/portal/student-dashboard-hub';
import type { CourseModule, ModuleMockInterview, StudentAccessRejoinCase } from '@/types';
import { StudentMockInterviewsCard } from '@/components/students/student-mock-interviews-card';
import { ConsultantStudentPlanCard } from '@/components/students/consultant-student-plan-card';
import { PaymentMethod } from '@/types';
import { useRecordLoad } from '@/lib/hooks/use-record-load';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';

export default function StudentDetailsPage() {
  const { user, role, isLoading: authLoading } = useAuth();
  const params = useParams();
  const studentId = typeof params?.id === 'string' ? params.id : '';
  const [activeTab, setActiveTab] = React.useState<
    | 'overview'
    | 'onboarding'
    | 'courses'
    | 'batch'
    | 'attendance'
    | 'assignments'
    | 'assessments'
    | 'mock_interviews'
    | 'course_plan'
    | 'follow_up_notes'
    | 'payments'
    | 'receipts'
    | 'finance'
    | 'certificates'
    | 'placement'
    | 'documents'
    | 'activity'
  >('overview');

  const loadDetails = React.useCallback(async () => {
    return getStudentProfileFullDetails(studentId);
  }, [studentId]);
  const { data, status: loadStatus, error: loadError, reload: reloadData } = useRecordLoad<any>(
    !authLoading && user?.id && studentId ? `${user.id}:${studentId}` : null, loadDetails
  );

  const [dashboardModules, setDashboardModules] = React.useState<CourseModule[]>([]);
  const [dashboardMocks, setDashboardMocks] = React.useState<ModuleMockInterview[]>([]);
  const [consultantStudentStatus, setConsultantStudentStatus] = React.useState<string | null>(null);

  const studentRecordId = data?.student?.id as string | undefined;
  const studentCourseId = data?.student?.course_id as string | undefined;

  React.useEffect(() => {
    if (!studentRecordId) return;
    let active = true;
    if (studentCourseId) {
      getModulesForCourse(studentCourseId)
        .then((mods) => {
          if (active) setDashboardModules(mods);
        })
        .catch(() => {});
    }
    fetch(`/api/academics/mock-interviews?student_id=${encodeURIComponent(studentRecordId)}`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((resData) => {
        if (active && resData?.success && Array.isArray(resData.interviews)) {
          setDashboardMocks(resData.interviews);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [studentRecordId, studentCourseId]);

  // Quick Record Payment Modal state
  const [isPaymentModalOpen, setIsPaymentModalOpen] = React.useState(false);
  const [payFeeId, setPayFeeId] = React.useState('');
  const [payServerType, setPayServerType] = React.useState<SapServerTypeCode | ''>('');
  const [payServerMonths, setPayServerMonths] = React.useState<number>(3);
  const [payServerStartDate, setPayServerStartDate] = React.useState<string>(new Date().toISOString().slice(0, 10));
  const [payAmount, setPayAmount] = React.useState<number>(0);
  const [payCharges, setPayCharges] = React.useState<number | ''>('');
  const [payMode, setPayMode] = React.useState<PaymentMethod>('UPI');
  const [payDate, setPayDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [payNextDueDate, setPayNextDueDate] = React.useState('');
  const [payTxnRef, setPayTxnRef] = React.useState('');
  const [payBankUpiRef, setPayBankUpiRef] = React.useState('');
  const [payNotes, setPayNotes] = React.useState('');
  const [payProofUrl, setPayProofUrl] = React.useState('');
  const [payProofUploading, setPayProofUploading] = React.useState(false);
  const [payLoading, setPayLoading] = React.useState(false);
  const [payError, setPayError] = React.useState<string | null>(null);
  const [paySuccessMsg, setPaySuccessMsg] = React.useState<string | null>(null);
  const [pagePayBanner, setPagePayBanner] = React.useState<string | null>(null);
  const [isDiscountModalOpen, setIsDiscountModalOpen] = React.useState(false);
  const [editDiscountAmount, setEditDiscountAmount] = React.useState<number>(0);
  const [editDiscountReason, setEditDiscountReason] = React.useState('');
  const [editDiscountError, setEditDiscountError] = React.useState<string | null>(null);
  const [editDiscountSaving, setEditDiscountSaving] = React.useState(false);
  // Hard Balance & Revise Due Date modal state
  const [isReviseDueModalOpen, setIsReviseDueModalOpen] = React.useState(false);
  const [reviseDueDate, setReviseDueDate] = React.useState('');
  const [reviseReason, setReviseReason] = React.useState('');
  const [isRejoinModalOpen, setIsRejoinModalOpen] = React.useState(false);
  const [rejoinDate, setRejoinDate] = React.useState('');
  const [rejoinNotes, setRejoinNotes] = React.useState('');
  const [isCloseHbModalOpen, setIsCloseHbModalOpen] = React.useState(false);
  const [closeHbReason, setCloseHbReason] = React.useState('');
  const [hbActionLoading, setHbActionLoading] = React.useState(false);
  const [hbActionError, setHbActionError] = React.useState<string | null>(null);
  // Revoke Access & Rejoin workflow state
  const [activeRejoinCase, setActiveRejoinCase] = React.useState<StudentAccessRejoinCase | null>(null);
  const [isRevokeModalOpen, setIsRevokeModalOpen] = React.useState(false);
  const [revokePlannedRejoinDate, setRevokePlannedRejoinDate] = React.useState('');
  const [revokeNote, setRevokeNote] = React.useState('');
  const [revokingAccess, setRevokingAccess] = React.useState(false);
  const [revokeError, setRevokeError] = React.useState<string | null>(null);
  const [revokeSuccessMsg, setRevokeSuccessMsg] = React.useState<string | null>(null);
  const [isRejoinConfirmModalOpen, setIsRejoinConfirmModalOpen] = React.useState(false);
  const [actualRejoinDate, setActualRejoinDate] = React.useState('');
  const [rejoinConfirmNote, setRejoinConfirmNote] = React.useState('');
  const [confirmingRejoin, setConfirmingRejoin] = React.useState(false);

  const loadRevokeStatus = React.useCallback(async () => {
    if (!studentRecordId) return;
    try {
      const res = await fetch(`/api/students/${encodeURIComponent(studentRecordId)}/revoke-access`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setActiveRejoinCase(json.activeCase || null);
      }
    } catch {}
  }, [studentRecordId]);

  React.useEffect(() => {
    void loadRevokeStatus();
  }, [loadRevokeStatus]);
  const [hbActionMsg, setHbActionMsg] = React.useState<string | null>(null);
  const authorizedBankAccounts = React.useMemo(() => getAuthorizedBankAccounts(role), [role]);
  const [payBankProfileId, setPayBankProfileId] = React.useState('');
  const [payBankName, setPayBankName] = React.useState('');
  const [payBankAccountName, setPayBankAccountName] = React.useState('');
  const [payBankAccountId, setPayBankAccountId] = React.useState('');
  const [payBankUpiDetails, setPayBankUpiDetails] = React.useState('');

  // Batch Transfer Modal state
  const [isTransferModalOpen, setIsTransferModalOpen] = React.useState(false);
  const [isEditEnrollmentOpen, setIsEditEnrollmentOpen] = React.useState(false);
  const [targetBatchId, setTargetBatchId] = React.useState('');
  const [transferReason, setTransferReason] = React.useState('');
  const [transferLoading, setTransferLoading] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  const [transferSuccess, setTransferSuccess] = React.useState<string | null>(null);
  const [sapAllocations, setSapAllocations] = React.useState<any[]>([]);

  React.useEffect(() => {
    const targetStudentId = data?.student?.id;
    if (!targetStudentId) return;
    let active = true;
    fetch(`/api/academics/sap-allocations?student_id=${encodeURIComponent(targetStudentId)}`, {
      credentials: 'same-origin',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!active || !json?.success || !Array.isArray(json.allocations)) return;
        setSapAllocations(json.allocations.filter((a: any) => a.student_id === targetStudentId));
      })
      .catch(() => {
        // Non-SAP roles (e.g. counsellor/accountant) do not have SAP credential API access
      });
    return () => {
      active = false;
    };
  }, [data?.student?.id]);

  const autoOpenedPaymentRef = React.useRef(false);
  React.useEffect(() => {
    if (autoOpenedPaymentRef.current) return;
    if (!data?.student || typeof window === 'undefined') return;
    const isAllowedToPay =
      role === 'accountant' ||
      role === 'admin' ||
      role === 'super_admin' ||
      role === 'counsellor';
    if (!isAllowedToPay) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('recordPayment') === '1') {
      autoOpenedPaymentRef.current = true;
      setPayError(null);
      setPaySuccessMsg(null);
      const feeCategoryParam = params.get('feeCategory');
      if (feeCategoryParam === 'SERVER_FEE') {
        setPayFeeId('SERVER_FEE');
        const requestedType = params.get('serverType') as SapServerTypeCode | null;
        const nextType: SapServerTypeCode =
          requestedType && SAP_SERVER_PRICING[requestedType] ? requestedType : 'SAP_ECC';
        setPayServerType(nextType);
        const defMonths = SAP_SERVER_PRICING[nextType].defaultValidityMonths;
        setPayServerMonths(defMonths);
        setPayAmount(calculateServerFeeAmount(nextType, defMonths));
      } else {
        const targetFeeId = data.studentFees?.[0]?.id || (data.feeAccount ? `fee-${data.feeAccount.id}` : '');
        setPayFeeId(targetFeeId);
        setPayAmount(0);
      }
      setPayDate(new Date().toISOString().slice(0, 10));
      setPayNextDueDate('');
      setPayTxnRef('');
      setPayBankUpiRef('');
      setPayProofUrl('');
      setPayNotes('');
      setPayBankProfileId('');
      setPayBankName('');
      setPayBankAccountName('');
      setPayBankAccountId('');
      setPayBankUpiDetails('');
      setIsPaymentModalOpen(true);
    } else if (params.get('editDiscount') === '1' && role === 'super_admin') {
      autoOpenedPaymentRef.current = true;
      const currentDiscount = Number(
        data.admission?.discount ?? data.feeAccount?.discount ?? data.studentFees?.[0]?.discount_amount ?? 0
      );
      setEditDiscountAmount(currentDiscount);
      setEditDiscountReason(data.studentFees?.[0]?.discount_reason || '');
      setEditDiscountError(null);
      setIsDiscountModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.student?.id, role]);

  // Edit Personal Details Modal state (Alternate Mobile Number & Photo)
  const [isEditProfileModalOpen, setIsEditProfileModalOpen] = React.useState(false);
  const [editAltPhone, setEditAltPhone] = React.useState('');
  const [editAltPhoneCountryCode, setEditAltPhoneCountryCode] = React.useState('+91');
  const [editAltPhoneError, setEditAltPhoneError] = React.useState('');
  const [editPhotoUrl, setEditPhotoUrl] = React.useState('');
  const [editPhotoPreview, setEditPhotoPreview] = React.useState('');
  const [editPhotoError, setEditPhotoError] = React.useState('');
  const [isEditPhotoUploading, setIsEditPhotoUploading] = React.useState(false);
  const [editProfileSaving, setEditProfileSaving] = React.useState(false);
  const [editProfileSuccess, setEditProfileSuccess] = React.useState<string | null>(null);

  // BUG-CO-002: Invariant hook execution - calculate financials above all early returns
  // to avoid React hook mismatch crashes during loading/error/auth transitions.
  const authoritativeFinancialsMemo = React.useMemo(() => {
    if (!data?.student) return null;
    return calculateAuthoritativeStudentFinancials({
      student: data.student,
      admission: data.admission,
      feeAccount: data.feeAccount,
      studentFees: data.studentFees || [],
      payments: data.payments || [],
      studentPayments: data.studentPayments || [],
      receipts: data.receipts || [],
      studentLedger: data.studentLedger || [],
    });
  }, [data]);

  if (!authLoading && !user) return <AppErrorState title="Authentication Required" message="Please sign in to view this student profile." />;
  if (loadStatus === 'loading') return <DetailPageSkeleton />;
  if (loadStatus === 'error') return <AppErrorState title="Unable to load student profile" message={loadError || 'Unable to load student record.'} onRetry={() => void reloadData()} />;
  if (loadStatus === 'missing' || !data?.student) {
    return (
      <div className="p-8 text-center">
        <p className="text-slate-500">Student profile not found.</p>
        <Link href="/students" className="mt-4 inline-block text-blue-600 hover:underline">
          Return to Student Directory
        </Link>
      </div>
    );
  }

  const {
    student,
    admission,
    course,
    batch,
    feeAccount,
    payments = [],
    receipts = [],
    attendance = [],
    submissions = [],
    quizAttempts = [],
    placement,
    certificate,
    transfers = [],
    studentFees = [],
    studentPayments = [],
    studentLedger = [],
    jobApplications = [],
    doubts = [],
  } = data;

  const pendingCoursePaymentsTotal = (studentPayments || [])
    .filter(
      (p: any) =>
        !isNonCourseAddonPayment(p) &&
        isPaymentPending({ status: p.status, verification_status: p.verification_status })
    )
    .reduce((sum: number, p: any) => sum + Number(p.amount_paid || 0), 0);

  // Student ownership security validation (IDOR protection)
  if (role === 'student' && user) {
    const isOwnProfile =
      student.user_id === user.id ||
      student.id === user.id ||
      student.email?.toLowerCase() === user.email?.toLowerCase();

    if (!isOwnProfile) {
      return (
        <div className="max-w-md mx-auto my-16 text-center space-y-4">
          <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Access Restricted</h2>
          <p className="text-xs text-slate-500">
            You are only authorized to view your own student academic and fee profile.
          </p>
          <div className="pt-2">
            <Link href="/portal">
              <Button variant="sap" size="sm" className="text-xs">
                Back to Student Portal
              </Button>
            </Link>
          </div>
        </div>
      );
    }
  }

  const canRecordPayment =
    role === 'accountant' ||
    role === 'admin' ||
    role === 'super_admin' ||
    role === 'counsellor' || 
    role === 'counsellor_lead';
  const canManageHardBalance =
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'counsellor' ||
    role === 'counsellor_lead';
  const canReviseDueDate = canManageHardBalance || role === 'accountant';
  const canRevokeStudentAccess =
    role === 'super_admin' || role === 'counsellor_lead' || role === 'counsellor';
  const canTransferBatch =
    role === 'admin' ||
    role === 'super_admin' ||
    role === 'trainer';
  const canEditStudent =
    role === 'admin' ||
    role === 'super_admin' ||
    role === 'counsellor' ||
    role === 'counsellor_lead' ||
    (role as string) === 'operations';

  const openEditProfileModal = () => {
    const parsed = parseStoredPhone(student?.alternate_phone || '');
    setEditAltPhoneCountryCode(parsed.dialCode || '+91');
    setEditAltPhone(parsed.nationalNumber);
    setEditAltPhoneError('');
    setEditPhotoUrl(student?.photo_url || student?.profile_photo || '');
    setEditPhotoPreview(student?.photo_url || student?.profile_photo || '');
    setEditPhotoError('');
    setEditProfileSuccess(null);
    setIsEditProfileModalOpen(true);
  };

  const handleEditPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditPhotoError('');
    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type.toLowerCase())) {
      setEditPhotoError('Supported photo formats: JPG, JPEG, PNG, WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setEditPhotoError('Student photograph size must not exceed 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setEditPhotoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);

    setIsEditPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('bucket', 'student-photos');
      const res = await fetch('/api/students/photo', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to upload photo');
      }
      setEditPhotoUrl(data.url);
    } catch (err: any) {
      setEditPhotoError(err.message || 'Upload failed');
    } finally {
      setIsEditPhotoUploading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!student) return;
    let normalizedAlt: string | undefined = undefined;
    if (editAltPhone.trim()) {
      const val = validatePhoneNumber(editAltPhoneCountryCode, editAltPhone, 'Alternate mobile number', false);
      if (!val.isValid) {
        setEditAltPhoneError(val.error || 'Invalid alternate mobile number.');
        return;
      }
      normalizedAlt = val.normalized || editAltPhone.trim();
    }
    setEditProfileSaving(true);
    setEditAltPhoneError('');
    try {
      const studentId = student.id;
      const studentCode = student.student_code;
      const admissionId = student.admission_id || (admission && admission.id);
      const targetStudent = store.students.find(
        (s) => s.id === studentId || s.student_code === studentCode
      );
      if (targetStudent) {
        targetStudent.alternate_phone = normalizedAlt;
        targetStudent.photo_url = editPhotoUrl.trim() || undefined;
        if (editPhotoUrl.trim()) {
          targetStudent.profile_photo = editPhotoUrl.trim();
        }
      }
      const targetAdmission = store.admissions.find(
        (a) => a.id === admissionId
      );
      if (targetAdmission) {
        targetAdmission.alternate_phone = normalizedAlt;
        targetAdmission.photo_url = editPhotoUrl.trim() || undefined;
      }
      store.persist();
      setEditProfileSuccess('Student personal details updated.');
      setTimeout(() => {
        setIsEditProfileModalOpen(false);
        reloadData();
      }, 700);
    } catch (err: any) {
      setEditAltPhoneError(err.message || 'Failed to save changes.');
    } finally {
      setEditProfileSaving(false);
    }
  };

  const onboardingCase = store.onboardingCases.find(
    (c) =>
      c.student_id === student.id ||
      c.student_id === student.student_code ||
      c.admission_id === student.admission_id ||
      c.admission_number === student.admission_number
  );

  const availableBatches = (store.batches || []).filter(
    (b) => b.course_id === student.course_id && b.id !== student.batch_id
  );

  const authoritativeFinancials = authoritativeFinancialsMemo || {
    contractTotal: 0,
    grossFee: 0,
    discountAmount: 0,
    totalPayable: 0,
    paidAmount: 0,
    outstandingDue: 0,
    isFullyPaid: false,
    verifiedPaymentsCount: 0,
    pendingPaymentsCount: 0,
    feePlansCount: 0,
  };

  const isCertEligible =
    (student.attendance_percentage || 0) >= 80 &&
    (student.course_progress || 0) >= 80 &&
    authoritativeFinancials.outstandingDue <= 0;

  const openRecordPaymentModal = (feeId?: string, defaultAmt?: number) => {
    setPayError(null);
    setPaySuccessMsg(null);
    const targetFeeId = feeId || studentFees[0]?.id || (feeAccount ? `fee-${feeAccount.id}` : '');
    setPayFeeId(targetFeeId);
    setPayAmount(0);
    setPayDate(new Date().toISOString().slice(0, 10));
    setPayNextDueDate('');
    setPayTxnRef('');
    setPayBankUpiRef('');
    setPayProofUrl('');
    setPayNotes('');
    setPayBankProfileId('');
    setPayBankName('');
    setPayBankAccountName('');
    setPayBankAccountId('');
    setPayBankUpiDetails('');
    setIsPaymentModalOpen(true);
  };

  const handleRecordPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !student) return;
    const isServerFee = payFeeId === 'SERVER_FEE';
    const isRejoiningFee = payFeeId === 'REJOINING_FEE';
    if (isServerFee && !payServerType) {
      setPayError('Please select a Server Type (SAP ECC or SAP S/4HANA) for Server Fee payments.');
      return;
    }
    const effectivePayAmount =
      isServerFee && payServerType
        ? calculateServerFeeAmount(payServerType, payServerMonths)
        : payAmount;
    const computedServerExpiry =
      isServerFee && payServerType && payServerStartDate
        ? addCalendarMonthsYmd(payServerStartDate, payServerMonths)
        : undefined;

    if (effectivePayAmount <= 0) {
      setPayError('Please enter a valid payment amount greater than zero.');
      return;
    }
    const todayYmd = actualPaymentDate();
    if (!payDate || payDate > todayYmd) {
      setPayError('Payment Date cannot be in the future.');
      return;
    }
    const isAddonCategoryCheck = isServerFee || isRejoiningFee;
    const remainingAfterPayment = isAddonCategoryCheck
      ? 0
      : Math.max(
          0,
          Number(
            (
              authoritativeFinancials.outstandingDue -
              pendingCoursePaymentsTotal -
              effectivePayAmount
            ).toFixed(2)
          )
        );
    let normalizedNextDueDate: string | null = null;
    if (!isAddonCategoryCheck && remainingAfterPayment > 0) {
      try {
        normalizedNextDueDate = validateNextDueDate({
          nextDueDate: payNextDueDate.trim(),
          paymentDate: payDate,
          remainingOutstanding: remainingAfterPayment,
        });
      } catch (err: any) {
        setPayError(err?.message || 'Please enter a valid Next Payment Due Date.');
        return;
      }
    }
    if (payProofUploading) {
      setPayError('Please wait for the payment proof file to finish uploading.');
      return;
    }
    if (payMode !== 'Cash' && !payProofUrl.trim()) {
      setPayError('Payment proof (deposit slip or transaction screenshot) is required for non-cash payments.');
      return;
    }
    if (payMode !== 'Cash' && !isValidPaymentReference(payTxnRef)) {
      setPayError(PAYMENT_REFERENCE_ERROR);
      return;
    }
    if (payMode !== 'Cash' && !payBankProfileId && !payBankName.trim() && !payBankAccountId.trim()) {
      setPayError('Receiving Bank Account is required for non-cash payments.');
      return;
    }

    setPayLoading(true);
    setPayError(null);
    try {
      const isServerFee = payFeeId === 'SERVER_FEE';
      const isRejoiningFee = payFeeId === 'REJOINING_FEE';
      const isAddonCategory = isServerFee || isRejoiningFee;
      const selectedPaymentCategory = isServerFee
        ? 'SERVER_FEE'
        : isRejoiningFee
        ? 'REJOINING_FEE'
        : 'COURSE_FEE';

      let feeIdToUse = isAddonCategory ? (studentFees[0]?.id || '') : payFeeId;
      if (!feeIdToUse && studentFees.length > 0) {
        feeIdToUse = studentFees[0].id;
      }
      if (!feeIdToUse) {
        const newSF = {
          id: `fee-${feeAccount?.id || Date.now()}`,
          student_id: student.id,
          student_name: student.full_name,
          student_code: student.student_code,
          admission_number: student.admission_number,
          course_id: student.course_id,
          course_name: course?.course_name || 'SAP Course',
          batch_id: student.batch_id,
          batch_name: batch?.batch_name || 'SAP Batch',
          fee_category: 'Tuition Fee',
          reference_type: 'Course' as const,
          standard_fee: feeAccount?.original_fee || 45000,
          proposed_fee: feeAccount?.original_fee || 45000,
          discount_amount: feeAccount?.discount || 0,
          discount_percentage: 0,
          tax_gst_amount: 0,
          additional_charges: 0,
          final_payable: feeAccount?.net_payable || 45000,
          paid_amount: feeAccount?.paid_amount || 0,
          outstanding_amount: feeAccount?.outstanding_amount || 45000,
          number_of_installments: 0,
          payment_plan: 'Full Payment',
          first_due_date: new Date().toISOString().split('T')[0],
          counsellor_id: user.id,
          counsellor_name: user.full_name || 'Admissions Desk',
          approval_status: 'Approved',
          version: 1,
          is_payable: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        store.studentFees.unshift(newSF as any);
        feeIdToUse = newSF.id;
      }

      const enrollmentId = student.admission_id || student.admission_number || student.id;
      const userRole = (role as any) || (user.role as any) || 'counsellor';
      const proofToUse = payProofUrl.trim();

      const paymentRec = await paymentWorkflowClient.recordPayment(
        {
          fee_id: feeIdToUse,
          student_id: student.id,
          enrollment_id: enrollmentId,
          amount_paid: effectivePayAmount,
          charges: typeof payCharges === 'number' && payCharges > 0 ? payCharges : undefined,
          payment_mode: payMode,
          payment_date: payDate,
          next_due_date:
            !isAddonCategory && normalizedNextDueDate
              ? normalizedNextDueDate
              : null,
          transaction_reference: payTxnRef.trim() || undefined,
          payment_proof_url: proofToUse,
          notes: payNotes.trim() || undefined,
          our_bank_profile_id:
            payMode !== 'Cash' && payBankProfileId && payBankProfileId !== 'custom'
              ? payBankProfileId
              : undefined,
          our_bank_name: payMode !== 'Cash' && payBankName.trim() ? payBankName.trim() : undefined,
          our_bank_account_name:
            payMode !== 'Cash' && payBankAccountName.trim() ? payBankAccountName.trim() : undefined,
          our_bank_account_id:
            payMode !== 'Cash' && payBankAccountId.trim() ? payBankAccountId.trim() : undefined,
          our_upi_details:
            payMode !== 'Cash' && payBankUpiDetails.trim() ? payBankUpiDetails.trim() : undefined,
          payment_category: selectedPaymentCategory,
          fee_category: isAddonCategory ? getPaymentCategoryLabel(selectedPaymentCategory) : undefined,
          ...(isServerFee && payServerType
            ? {
                server_type: payServerType,
                server_validity_months: payServerMonths,
                server_start_date: payServerStartDate,
                server_expiry_date: computedServerExpiry,
              }
            : {}),
        },
        user.id,
        userRole
      );

      store.reconcileDualLedgers();
      store.persist();
      await reloadData();

      const isCounsellor = userRole === 'counsellor';
      const successText =
        isCounsellor || paymentRec?.status === 'Pending Approval' || paymentRec?.verification_status === 'Pending Verification'
          ? `Payment of ${formatINR(effectivePayAmount)} submitted with status "Pending Approval" â€” awaiting Finance verification at /accounts/approvals.`
          : `Payment of ${formatINR(effectivePayAmount)} successfully recorded and verified!`;
      setPaySuccessMsg(successText);
      setPagePayBanner(successText);
      setTimeout(() => {
        setIsPaymentModalOpen(false);
        setPaySuccessMsg(null);
      }, 1600);
    } catch (err: any) {
      setPayError(err.message || 'Failed to record payment');
    } finally {
      setPayLoading(false);
    }
  };

  const handleBatchTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBatchId) {
      setTransferError('Please select a target batch.');
      return;
    }
    if (!transferReason.trim()) {
      setTransferError('Please provide a reason for the batch transfer.');
      return;
    }
    setTransferLoading(true);
    setTransferError(null);
    try {
      await transferStudentBatch(student.id, targetBatchId, transferReason, user?.id || 'usr-admin');
      store.persist();
      await reloadData();
      setTransferSuccess('Student transferred to new cohort successfully!');
      setTimeout(() => {
        setIsTransferModalOpen(false);
        setTransferSuccess(null);
        setTransferReason('');
      }, 1200);
    } catch (err: any) {
      setTransferError(err.message || 'Failed to transfer batch');
    } finally {
      setTransferLoading(false);
    }
  };

  const activityTimeline = (() => {
    const events: Array<{
      id: string;
      date: string;
      title: string;
      description: string;
      badge: string;
      badgeVariant: 'default' | 'success' | 'destructive' | 'warning' | 'info' | 'outline';
      iconType: 'payment' | 'assignment' | 'assessment' | 'batch' | 'onboarding' | 'admission' | 'doubt';
    }> = [];

    if (admission) {
      events.push({
        id: `adm-${admission.id}`,
        date: admission.admission_date || student.created_at,
        title: `Admission Confirmed (#${admission.admission_number})`,
        description: `Admitted into ${admission.course_name} (Counselor: ${admission.counsellor_name || 'Admissions Desk'})`,
        badge: 'Admission',
        badgeVariant: 'success',
        iconType: 'admission',
      });
    }

    if (student.joining_date) {
      events.push({
        id: `join-${student.id}`,
        date: student.joining_date,
        title: `Enrolled into ${batch?.batch_name || 'Academic Batch'}`,
        description: `Course: ${course?.course_name || 'SAP Program'} | Code: ${student.student_code}`,
        badge: 'Enrolled',
        badgeVariant: 'info',
        iconType: 'batch',
      });
    }

    (transfers || []).forEach((t: any) => {
      events.push({
        id: `transfer-${t.id}`,
        date: t.transferred_at,
        title: `Cohort Transferred: ${t.from_batch_name} â†’ ${t.to_batch_name}`,
        description: `Reason: ${t.reason} (Approved by ${t.transferred_by})`,
        badge: 'Batch Transfer',
        badgeVariant: 'warning',
        iconType: 'batch',
      });
    });

    const allPayments = studentPayments && studentPayments.length > 0 ? studentPayments : payments;
    (allPayments || []).forEach((p: any) => {
      const isVerified = p.verification_status === 'Verified' || p.status === 'Success';
      events.push({
        id: `pay-${p.id}`,
        date: p.payment_date || p.created_at,
        title: `Fee Payment Recorded (${formatINR(p.amount_paid ?? p.amount)})`,
        description: `Mode: ${p.payment_mode} | Ref: ${p.transaction_reference || p.bank_upi_reference || p.receipt_number || 'N/A'}${p.recorded_by_name ? ` | Collected by: ${p.recorded_by_name}` : ''}`,
        badge: isVerified ? 'Verified' : 'Pending',
        badgeVariant: isVerified ? 'success' : 'warning',
        iconType: 'payment',
      });
    });

    (submissions || []).forEach((s: any) => {
      events.push({
        id: `sub-${s.id}`,
        date: s.submitted_at,
        title: `Assignment Submission (${s.marks_obtained !== undefined ? `Score: ${s.marks_obtained}/100` : s.status})`,
        description: `${s.submission_text || 'Completed Assignment submission'}${s.feedback ? ` â€¢ Feedback: "${s.feedback}"` : ''}`,
        badge: s.status || 'Graded',
        badgeVariant: s.status === 'Graded' ? 'success' : 'info',
        iconType: 'assignment',
      });
    });

    (quizAttempts || []).forEach((qa: any) => {
      events.push({
        id: `quiz-${qa.id}`,
        date: qa.completed_at,
        title: `Quiz Attempt: ${qa.quiz_title || 'Modular Exam'}`,
        description: `Score: ${qa.score}/${qa.total_points} (${qa.percentage}%) â€¢ Result: ${qa.passed ? 'PASSED' : 'NEEDS RETAKE'}`,
        badge: qa.passed ? 'Passed' : 'Failed',
        badgeVariant: qa.passed ? 'success' : 'destructive',
        iconType: 'assessment',
      });
    });

    if (onboardingCase) {
      const caseLogs = (store.onboardingAuditLogs || []).filter((l) => l.case_id === onboardingCase.id);
      caseLogs.forEach((evt: any) => {
        events.push({
          id: `onb-${evt.id}`,
          date: evt.timestamp,
          title: `Onboarding Event: ${evt.action}`,
          description: `${evt.details} (Actor: ${evt.actor_name} [${evt.actor_role}])`,
          badge: 'Onboarding',
          badgeVariant: 'outline',
          iconType: 'onboarding',
        });
      });
    }

    (doubts || []).forEach((d: any) => {
      events.push({
        id: `dbt-${d.id}`,
        date: d.created_at,
        title: `Academic Query: ${d.title}`,
        description: `Module: ${d.sap_module || 'General'} | Status: ${d.status}${d.resolution_summary ? ` | Resolution: ${d.resolution_summary}` : ''}`,
        badge: d.status,
        badgeVariant: d.status === 'Resolved' ? 'success' : 'warning',
        iconType: 'doubt',
      });
    });

    return events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  })();

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'onboarding', label: 'Onboarding & Induction' },
    { id: 'courses', label: 'Courses' },
    { id: 'batch', label: 'Batch' },
    { id: 'attendance', label: 'Attendance' },
    { id: 'assignments', label: 'Assignments' },
    { id: 'assessments', label: 'Assessments' },
    { id: 'mock_interviews', label: 'Mock Interviews' },
    { id: 'course_plan', label: 'Course Plan & Shift' },
    { id: 'follow_up_notes', label: 'Follow-up Notes' },
    { id: 'payments', label: 'Payments' },
    { id: 'receipts', label: 'Receipts' },
    { id: 'finance', label: 'Finance & Ledger' },
    { id: 'placement', label: 'Placement' },
    { id: 'documents', label: 'Documents' },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <div className="space-y-6">
      {/* Back button and profile header */}
      <div className="flex items-center space-x-2">
        <Link href="/students">
          <Button variant="ghost" size="sm" className="text-xs flex items-center space-x-1">
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Students Directory</span>
          </Button>
        </Link>
      </div>

      {/* Main Student Header Card */}
      <Card className="bg-white border border-slate-200 border-t-4 border-t-[#0A6ED1] shadow-xs">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3.5">
              {student.photo_url || student.profile_photo ? (
                <Image
                  src={student.photo_url || student.profile_photo || ''}
                  alt={student.full_name}
                  width={56}
                  height={56}
                  className="h-14 w-14 rounded-xl object-cover border border-slate-200 shadow-2xs shrink-0"
                  unoptimized
                />
              ) : (
                <div className="h-14 w-14 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-xl font-extrabold text-[#0A6ED1] shrink-0">
                  {student.full_name?.charAt(0) || 'S'}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg font-bold text-slate-900">{student.full_name}</h1>
                  {(() => {
                    const effectiveStatus = consultantStudentStatus || student.status || 'Active';
                    const badgeVariant =
                      effectiveStatus === 'Active' || effectiveStatus === 'Placed' || effectiveStatus === 'Completed'
                        ? 'success'
                        : effectiveStatus === 'Inactive' || effectiveStatus === 'Removed'
                        ? 'danger'
                        : 'secondary';
                    return <Badge variant={badgeVariant}>{effectiveStatus}</Badge>;
                  })()}
                  {canEditStudent && (
                    <button
                      type="button"
                      onClick={openEditProfileModal}
                      className="text-[11px] font-medium text-slate-600 hover:text-[#0A6ED1] bg-slate-100 hover:bg-blue-50 border border-slate-200 px-2 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer"
                      title="Edit Personal Details & Photo"
                    >
                      <Camera className="h-3 w-3" />
                      <span>Edit Info</span>
                    </button>
                  )}
                  {onboardingCase && (
                    <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || student.full_name)}`}>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border inline-flex items-center gap-1 cursor-pointer hover:opacity-90 transition-opacity ${
                          onboardingCase.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : onboardingCase.status === 'in_progress'
                            ? 'bg-sky-50 text-sky-700 border-sky-200'
                            : onboardingCase.status === 'blocked'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        <span>Onboarding: {onboardingCase.status === 'in_progress' ? 'In Progress' : onboardingCase.status.replace('_', ' ')}</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </span>
                    </Link>
                  )}
                  {(student.portal_access_status === 'Revoked' ||
                    activeRejoinCase?.access_status === 'Revoked') && (
                    <Badge variant="danger" className="text-[11px] inline-flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3" />
                      <span>Access Revoked</span>
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-2">
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    <span>{student.email}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    <span>{student.phone}</span>
                  </span>
                  {student.alternate_phone && (
                    <span className="inline-flex items-center gap-1" title="Alternate Mobile Number">
                      <Phone className="h-3.5 w-3.5 text-emerald-500" />
                      <span>Alt: {student.alternate_phone}</span>
                    </span>
                  )}
                  {student.address && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      <span>{student.address}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {canRecordPayment && (
            <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-4 text-slate-600">
                <span>
                  Net Payable: <strong className="text-slate-900">{formatINR(authoritativeFinancials.totalPayable)}</strong>
                </span>
                <span>
                  Paid: <strong className="text-emerald-700">{formatINR(authoritativeFinancials.paidAmount)}</strong>
                </span>
                <span>
                  Balance: <strong className={authoritativeFinancials.outstandingDue > 0 ? 'text-amber-700' : 'text-emerald-700'}>{formatINR(authoritativeFinancials.outstandingDue)}</strong>
                </span>
                {(() => {
                  const pendingCount = (studentPayments || []).filter(
                    (p: any) =>
                      p.verification_status === 'Pending Verification' ||
                      p.status === 'Pending Approval'
                  ).length;
                  if (pendingCount === 0) return null;
                  return (
                    <Link
                      href="/accounts/approvals?desk=payments"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800 text-[11px] font-semibold hover:bg-amber-200 transition-colors"
                    >
                      <Clock className="h-3 w-3" />
                      <span>{pendingCount} Pending Approval</span>
                    </Link>
                  );
                })()}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {feeAccount?.hard_balance_status && (
                  <Badge
                    variant={
                      feeAccount.hard_balance_status === 'Closed'
                        ? 'secondary'
                        : feeAccount.hard_balance_status === 'Wants to Rejoin'
                          ? 'outline'
                          : 'warning'
                    }
                    className="text-[11px]"
                  >
                    {feeAccount.hard_balance_status === 'Wants to Rejoin' && feeAccount.rejoin_reminder_date
                      ? `Wants to Rejoin (${formatDate(feeAccount.rejoin_reminder_date)})`
                      : `Hard Balance: ${feeAccount.hard_balance_status}`}
                  </Badge>
                )}
                {canRevokeStudentAccess &&
                  student.portal_access_status !== 'Revoked' &&
                  activeRejoinCase?.access_status !== 'Revoked' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRevokeError(null);
                        setRevokePlannedRejoinDate('');
                        setRevokeNote('');
                        setIsRevokeModalOpen(true);
                      }}
                      className="text-xs flex items-center gap-1.5 border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>Revoke Access</span>
                    </Button>
                  )}
                {canRevokeStudentAccess &&
                  activeRejoinCase?.rejoin_case_status === 'Wants to Rejoin' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRevokeError(null);
                        setActualRejoinDate(new Date().toISOString().slice(0, 10));
                        setRejoinConfirmNote('');
                        setIsRejoinConfirmModalOpen(true);
                      }}
                      className="text-xs flex items-center gap-1.5 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Rejoin Student</span>
                    </Button>
                  )}
                {authoritativeFinancials.outstandingDue > 0 && (
                  <Button
                    type="button"
                    variant="sap"
                    size="sm"
                    onClick={() => openRecordPaymentModal()}
                    className="text-xs flex items-center gap-1.5"
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    <span>Record Fee Payment</span>
                  </Button>
                )}
                {canReviseDueDate &&
                  authoritativeFinancials.outstandingDue > 0 &&
                  feeAccount?.hard_balance_status !== 'Closed' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setHbActionError(null);
                        setReviseDueDate(
                          String(feeAccount?.next_due_date || feeAccount?.due_date || '').slice(0, 10) ||
                            new Date().toISOString().slice(0, 10)
                        );
                        setReviseReason('');
                        setIsReviseDueModalOpen(true);
                      }}
                      className="text-xs flex items-center gap-1.5"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      <span>Revise Due Date</span>
                    </Button>
                  )}
                {canManageHardBalance &&
                  feeAccount?.hard_balance_status &&
                  feeAccount.hard_balance_status !== 'Closed' && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setHbActionError(null);
                          setRejoinDate(feeAccount?.rejoin_reminder_date || new Date().toISOString().slice(0, 10));
                          setRejoinNotes('');
                          setIsRejoinModalOpen(true);
                        }}
                        className="text-xs"
                      >
                        Set Rejoin Date
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setHbActionError(null);
                          setCloseHbReason('');
                          setIsCloseHbModalOpen(true);
                        }}
                        className="text-xs text-rose-700 border-rose-200 hover:bg-rose-50"
                      >
                        Close Hard Balance
                      </Button>
                    </>
                  )}
                {role === 'super_admin' && (admission?.id || student.admission_id || student.admission_number) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const currentDisc = Number(
                        admission?.discount ?? feeAccount?.discount ?? studentFees?.[0]?.discount_amount ?? 0
                      );
                      setEditDiscountAmount(currentDisc);
                      setEditDiscountReason(studentFees?.[0]?.discount_reason || '');
                      setEditDiscountError(null);
                      setIsDiscountModalOpen(true);
                    }}
                    className="text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                  >
                    Edit Discount
                  </Button>
                )}
                {['super_admin', 'admin', 'counsellor', 'counsellor_lead'].includes(role || '') &&
                  (admission?.id || student.admission_id) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsEditEnrollmentOpen(true)}
                      className="text-xs"
                    >
                      Update Enrollment
                    </Button>
                  )}
                {(admission?.admission_number || student.admission_number) && (
                  <Link
                    href={`/accounts/invoices/${encodeURIComponent(
                      admission?.admission_number || student.admission_number || ''
                    )}`}
                  >
                    <Button type="button" variant="outline" size="sm" className="text-xs flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5" />
                      <span>Invoice</span>
                    </Button>
                  </Link>
                )}
                <Link
                  href={`/accounts/fees?search=${encodeURIComponent(
                    admission?.admission_number ||
                      student.admission_number ||
                      student.student_code ||
                      student.full_name
                  )}`}
                >
                  <Button type="button" variant="outline" size="sm" className="text-xs">
                    Open Payment Desk &rarr;
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Unified 5-Tab Student Dashboard (Role-Based Permissions) */}
      {revokeSuccessMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{revokeSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setRevokeSuccessMsg(null)}
            className="text-slate-500 hover:text-slate-800 font-bold px-1"
            aria-label="Dismiss"
          >
            Ã—
          </button>
        </div>
      )}
      {pagePayBanner && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{pagePayBanner}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link href="/accounts/approvals?desk=payments" className="text-[#0A6ED1] font-semibold hover:underline">
              Open Approvals Desk &rarr;
            </Link>
            <button
              type="button"
              onClick={() => setPagePayBanner(null)}
              className="text-slate-500 hover:text-slate-800 font-bold px-1"
            >
              Ã—
            </button>
          </div>
        </div>
      )}
      <StudentDashboardHub
        student={student}
        courseName={course?.course_name || student.course_name || 'SAP Course'}
        modules={dashboardModules}
        mockInterviews={dashboardMocks}
        mode="staff"
        canEditStudentFields={['super_admin', 'admin', 'consultant', 'counsellor', 'counsellor_lead', 'student'].includes(role || '')}
        canEditConsultantFields={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'].includes(role || '')}
        canAssignConsultant={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator', 'counsellor', 'counsellor_lead'].includes(role || '')}
        canEvaluateMocks={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'].includes(role || '')}
        onConsultantStatusChange={setConsultantStudentStatus}
        onStudentContactUpdated={() => {
          void reloadData();
        }}
      />


      {/* Modal: Super Admin Edit Discount */}
      {role === 'super_admin' && (
        <Modal
          isOpen={isDiscountModalOpen}
          onClose={() => setIsDiscountModalOpen(false)}
          title="Edit Post-Admission Discount"
          description={`Student: ${student.full_name} (Super Admin Only)`}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const targetAdmId = admission?.id || student.admission_id || student.admission_number;
              if (!targetAdmId) {
                setEditDiscountError('No linked admission record found.');
                return;
              }
              setEditDiscountError(null);
              setEditDiscountSaving(true);
              try {
                const res = await fetch(`/api/admissions/${encodeURIComponent(targetAdmId)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  credentials: 'same-origin',
                  body: JSON.stringify({
                    discount: editDiscountAmount,
                    discount_reason: editDiscountReason.trim(),
                  }),
                });
                const json = await res.json();
                if (!res.ok || !json?.success) {
                  throw new Error(json?.error || 'Failed to update discount.');
                }
                await reloadData();
                setIsDiscountModalOpen(false);
                setPagePayBanner(
                  `Discount updated to ${formatINR(editDiscountAmount)} (New Net Payable: ${formatINR(json.net_payable)}).`
                );
              } catch (err: any) {
                setEditDiscountError(err?.message || 'Failed to update discount.');
              } finally {
                setEditDiscountSaving(false);
              }
            }}
            className="space-y-4 text-xs"
          >
            {editDiscountError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 font-medium">
                {editDiscountError}
              </div>
            )}

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 gap-2">
              <div>
                <span className="text-slate-500 block">Course Fee</span>
                <strong className="text-slate-900">
                  {formatINR(admission?.course_fee ?? feeAccount?.original_fee ?? authoritativeFinancials.totalPayable)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Already Paid</span>
                <strong className="text-emerald-700">{formatINR(authoritativeFinancials.paidAmount)}</strong>
              </div>
            </div>

            <Input
              label="Discount Amount (â‚¹) *"
              type="number"
              min="0"
              max={admission?.course_fee ?? feeAccount?.original_fee ?? authoritativeFinancials.totalPayable}
              value={editDiscountAmount}
              onChange={(e) => setEditDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
              required
            />

            <Input
              label="Discount Reason"
              placeholder="e.g. Management Approval, Scholarship, Alumni Referral"
              value={editDiscountReason}
              onChange={(e) => setEditDiscountReason(e.target.value)}
            />

            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center justify-between">
              <span className="text-blue-900 font-medium">New Net Payable:</span>
              <strong className="text-sm text-blue-900">
                {formatINR(
                  Math.max(
                    0,
                    (admission?.course_fee ?? feeAccount?.original_fee ?? authoritativeFinancials.totalPayable) -
                      editDiscountAmount
                  )
                )}
              </strong>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsDiscountModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm" disabled={editDiscountSaving}>
                {editDiscountSaving ? 'Saving...' : 'Save Discount'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: Quick Record Fee Payment */}
      <Modal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        title="Record Student Fee Payment"
        description={`Student: ${student.full_name}`}
      >
        <form onSubmit={handleRecordPaymentSubmit} className="space-y-4 text-xs">
          {payError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-center space-x-2">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{payError}</span>
            </div>
          )}
          {paySuccessMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 flex items-center space-x-2">
              <CheckCircle className="h-4 w-4 flex-shrink-0" />
              <span>{paySuccessMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="font-semibold text-slate-700 block mb-1">Fee Category / Plan</label>
              <select
                value={payFeeId}
                onChange={(e) => {
                  const val = e.target.value;
                  setPayFeeId(val);
                  if (val === 'SERVER_FEE') {
                    const nextType = payServerType || 'SAP_ECC';
                    setPayServerType(nextType);
                    const defMonths = SAP_SERVER_PRICING[nextType].defaultValidityMonths;
                    setPayServerMonths(defMonths);
                    setPayAmount(calculateServerFeeAmount(nextType, defMonths));
                  } else if (val === 'REJOINING_FEE') {
                    setPayServerType('');
                    setPayAmount(0);
                  } else {
                    setPayServerType('');
                    const matchedFee = studentFees.find((f: any) => f.id === val);
                    void matchedFee;
                    setPayAmount(0);
                  }
                }}
                className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              >
                {studentFees.length > 0 ? (
                  studentFees.map((f: any) => (
                    <option key={f.id} value={f.id}>
                      {f.fee_category} - {formatINR(f.final_payable)} (Due: {formatINR(f.outstanding_amount)})
                    </option>
                  ))
                ) : (
                  <option value={feeAccount ? `fee-${feeAccount.id}` : 'default-fee'}>
                    Tuition Fee - {formatINR(feeAccount?.net_payable || 45000)} (Due: {formatINR(feeAccount?.outstanding_amount || 45000)})
                  </option>
                )}
                <option value="SERVER_FEE">Server Fee</option>
                <option value="REJOINING_FEE">Rejoining Fee</option>
              </select>
            </div>

            {payFeeId === 'SERVER_FEE' && (
              <>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Server Type *</label>
                  <select
                    required
                    value={payServerType}
                    onChange={(e) => {
                      const nextType = e.target.value as SapServerTypeCode;
                      setPayServerType(nextType);
                      if (nextType) {
                        const nextMonths = (SAP_SERVER_VALIDITY_OPTIONS as readonly number[]).includes(payServerMonths)
                          ? payServerMonths
                          : SAP_SERVER_PRICING[nextType].defaultValidityMonths;
                        setPayServerMonths(nextMonths);
                        setPayAmount(calculateServerFeeAmount(nextType, nextMonths));
                      }
                    }}
                    className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
                  >
                    <option value="">Select Server Type...</option>
                    <option value="SAP_ECC">SAP ECC</option>
                    <option value="SAP_S4HANA">SAP S/4HANA</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Server Validity *</label>
                  <select
                    required
                    disabled={!payServerType}
                    value={payServerMonths}
                    onChange={(e) => {
                      const nextMonths = Number(e.target.value);
                      setPayServerMonths(nextMonths);
                      if (payServerType) {
                        setPayAmount(calculateServerFeeAmount(payServerType, nextMonths));
                      }
                    }}
                    className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
                  >
                    {(payServerType ? SAP_SERVER_PRICING[payServerType].validityOptions : SAP_SERVER_VALIDITY_OPTIONS).map((m) => (
                      <option key={m} value={m}>
                        {getServerValidityLabel(m)}{payServerType ? ` â€” ${formatINR(calculateServerFeeAmount(payServerType, m))}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Server Start Date *</label>
                  <Input
                    type="date"
                    value={payServerStartDate}
                    onChange={(e) => setPayServerStartDate(e.target.value)}
                    className="text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Server Expiry Date (Auto)</label>
                  <Input
                    type="date"
                    value={payServerType && payServerStartDate ? addCalendarMonthsYmd(payServerStartDate, payServerMonths) : ''}
                    readOnly
                    disabled
                    className="text-xs bg-slate-50"
                  />
                </div>
              </>
            )}

            <div>
              <label className="font-semibold text-slate-700 block mb-1">
                Payment Amount (₹){' '}
                <span className="text-amber-600 font-normal">
                  {payFeeId === 'SERVER_FEE'
                    ? `(Auto-calculated â€” Course Due remains ${formatINR(authoritativeFinancials.outstandingDue)})`
                    : payFeeId === 'REJOINING_FEE'
                    ? `(Manual entry â€” Course Due remains ${formatINR(authoritativeFinancials.outstandingDue)})`
                    : `(Outstanding: ${formatINR(authoritativeFinancials.outstandingDue)})`}
                </span>
              </label>
              <Input
                type="number"
                min="1"
                value={payFeeId === 'SERVER_FEE' && payServerType ? calculateServerFeeAmount(payServerType, payServerMonths) : payAmount}
                readOnly={payFeeId === 'SERVER_FEE'}
                disabled={payFeeId === 'SERVER_FEE'}
                onChange={(e) => {
                  if (payFeeId === 'SERVER_FEE') return;
                  setPayAmount(Number(e.target.value));
                }}
                placeholder="Enter amount"
                className="text-xs"
                required
              />
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Payment Mode</label>
              <select
                value={payMode}
                onChange={(e) => {
                  const nextMode = e.target.value as PaymentMethod;
                  const prevMode = payMode;
                  setPayMode(nextMode);
                  if (nextMode === 'Credit Card') {
                    if (payAmount > 0 && payCharges === '') {
                      setPayCharges(Number((payAmount * 0.02).toFixed(2)));
                    }
                  } else if (prevMode === 'Credit Card') {
                    setPayCharges('');
                  }
                }}
                className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              >
                <option value="UPI">UPI (Google Pay / PhonePe / Paytm)</option>
                <option value="Net Banking">Net Banking / NEFT / RTGS / IMPS</option>
                <option value="Credit Card">Credit Card</option>
                <option value="Debit Card">Debit Card</option>
                <option value="Card">Debit / Credit Card</option>
                <option value="Cash">Cash at Counter</option>
                <option value="Bank Transfer">Direct Bank Transfer</option>
                <option value="Cheque">Cheque / Demand Draft</option>
              </select>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Charges (₹)</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={payCharges}
                onChange={(e) => {
                  const val = e.target.value;
                  setPayCharges(val === '' ? '' : Math.max(0, Number(val)));
                }}
                placeholder="0"
                className="text-xs"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                {payMode === 'Credit Card' || payMode === 'Card'
                  ? '2% credit card transaction fee'
                  : 'Optional transaction / processing fee'}
              </p>
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Payment Date *</label>
              <Input
                type="date"
                max={actualPaymentDate()}
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="text-xs"
                required
              />
            </div>

            {payFeeId !== 'SERVER_FEE' &&
              payFeeId !== 'REJOINING_FEE' &&
              Math.max(
                0,
                authoritativeFinancials.outstandingDue -
                  pendingCoursePaymentsTotal -
                  (Number(payAmount) || 0)
              ) > 0 && (
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Next Due Date *{' '}
                    <span className="text-[11px] font-normal text-amber-700">
                      (Remaining:{' '}
                      {formatINR(
                        Math.max(
                          0,
                          authoritativeFinancials.outstandingDue -
                            pendingCoursePaymentsTotal -
                            (Number(payAmount) || 0)
                        )
                      )}
                      )
                    </span>
                  </label>
                  <Input
                    type="date"
                    min={payDate || new Date().toISOString().slice(0, 10)}
                    value={payNextDueDate}
                    onChange={(e) => setPayNextDueDate(e.target.value)}
                    className="text-xs"
                  />
                </div>
              )}

            {payMode !== 'Cash' && (
              <div>
                <PaymentReferenceField
                  id="student-record-payment-ref"
                  value={payTxnRef}
                  onChange={setPayTxnRef}
                  required
                  className="text-xs"
                  duplicatePayments={findPotentialDuplicatePayments(store.studentPayments || [], {
                    reference: payTxnRef,
                    amount: payAmount,
                    paymentDate: payDate,
                  })}
                />
              </div>
            )}
          </div>

          {payMode !== 'Cash' && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Receiving Bank Account *</label>
                <BankAccountSearchableDropdown
                  accounts={authorizedBankAccounts}
                  selectedId={payBankProfileId}
                  mode="fee-collection"
                  allowCustom={false}
                  onSelect={(acc) => {
                    if (acc !== 'custom') {
                      setPayBankProfileId(acc.id);
                      setPayBankName(acc.bank_name);
                      setPayBankAccountName(acc.account_holder_name);
                      setPayBankAccountId(acc.account_number);
                      setPayBankUpiDetails(acc.upi_id || '');
                    }
                  }}
                />
              </div>

              {payBankProfileId && (
                <div className="text-[11px] text-slate-600 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                  <span>Bank: <strong className="text-slate-900">{payBankName}</strong></span>
                  <span>Account Name: <strong className="text-slate-900">{payBankAccountName}</strong></span>
                  <span>Account #: <strong className="text-slate-900">{payBankAccountId}</strong></span>
                  {payBankUpiDetails && (
                    <span>UPI: <strong className="text-slate-900">{payBankUpiDetails}</strong></span>
                  )}
                </div>
              )}
            </div>
          )}

          <FileUpload
            bucket="payment-proofs"
            label={payMode === 'Cash' ? 'Payment Proof / Counter Voucher' : 'Payment Proof (Bank / UPI Slip) *'}
            value={payProofUrl}
            onChange={setPayProofUrl}
            onUploadingChange={setPayProofUploading}
          />

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Internal Notes / Remarks</label>
            <Input
              type="text"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="e.g. Initial payment collected at front desk"
              className="text-xs"
            />
          </div>

          {role === 'counsellor' && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-[11px] space-y-1">
              <p className="font-semibold">âš ï¸ Sales Submission Policy:</p>
              <p>
                This payment will be saved with status <strong>Pending Approval</strong> and forwarded to the Accounts Team at <strong>/accounts/approvals</strong>. Official receipt generation, fee ledger clearance, and onboarding progression occur upon Accounts verification.
              </p>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end space-x-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={() => setIsPaymentModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="sap"
              size="sm"
              className="text-xs"
              disabled={payLoading || payProofUploading || (!payProofUrl && payMode !== 'Cash')}
            >
              {payLoading ? 'Submitting...' : role === 'counsellor' ? 'Submit Payment for Approval' : 'Record Payment'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Revise Due Date (Moves Student to Hard Balance & Notifies Onboarding Team) */}
      <Modal
        isOpen={isReviseDueModalOpen}
        onClose={() => setIsReviseDueModalOpen(false)}
        title="Revise Fee Due Date"
        description="Revising the due date moves this student to Hard Balance and notifies the Onboarding Team."
        maxWidth="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reviseDueDate) {
              setHbActionError('Please select a revised due date.');
              return;
            }
            const todayYmd = getTodayInInstituteTimezone();
            if (reviseDueDate <= todayYmd) {
              setHbActionError('Revised due date must be a future date (after today).');
              return;
            }
            setHbActionLoading(true);
            setHbActionError(null);
            try {
              const res = await fetch('/api/fees/hard-balance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'revise_due_date',
                  student_id: student.id,
                  fee_account_id: feeAccount?.id,
                  new_due_date: reviseDueDate,
                  reason: reviseReason,
                }),
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Failed to revise due date.');
              }
              setIsReviseDueModalOpen(false);
              setHbActionMsg(
                json?.movedToHardBalance
                  ? 'Due date revised. Student moved to Hard Balance and Onboarding Team notified.'
                  : `Fee due date revised (${json?.dueDateRevisedCount ?? (feeAccount?.due_date_revised_count || 0) + 1} of 3 revisions before Hard Balance).`
              );
              await reloadData();
            } catch (err: any) {
              setHbActionError(err?.message || 'Failed to revise due date.');
            } finally {
              setHbActionLoading(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {hbActionError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700">{hbActionError}</div>
          )}
          <div>
            <label className="font-semibold text-slate-700 block mb-1">New Due Date *</label>
            <Input
              type="date"
              min={(() => {
                const [y, m, d] = getTodayInInstituteTimezone().split('-').map(Number);
                const next = new Date(Date.UTC(y, m - 1, d + 1));
                return next.toISOString().slice(0, 10);
              })()}
              value={reviseDueDate}
              onChange={(e) => setReviseDueDate(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Reason</label>
            <Input
              type="text"
              value={reviseReason}
              onChange={(e) => setReviseReason(e.target.value)}
              placeholder="e.g. Student requested extension due to personal reasons"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsReviseDueModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm" disabled={hbActionLoading}>
              {hbActionLoading
                ? 'Saving...'
                : (feeAccount?.due_date_revised_count || 0) + 1 > 3
                ? 'Save & Move to Hard Balance'
                : 'Save Due Date'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Revoke Student Access Modal */}
      <Modal
        isOpen={isRevokeModalOpen}
        onClose={() => setIsRevokeModalOpen(false)}
        title="Revoke Student Portal Access"
        description="Immediately revokes student portal access and notifies Onboarding to finalize access termination. Fees and academic records remain unchanged."
        maxWidth="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!studentRecordId) return;
            setRevokingAccess(true);
            setRevokeError(null);
            try {
              const res = await fetch(
                `/api/students/${encodeURIComponent(studentRecordId)}/revoke-access`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  credentials: 'same-origin',
                  body: JSON.stringify({
                    planned_rejoin_date: revokePlannedRejoinDate || null,
                    note: revokeNote.trim() || null,
                  }),
                }
              );
              const json = await res.json().catch(() => ({}));
              if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Failed to revoke student access.');
              }
              setActiveRejoinCase(json.caseRecord || null);
              setIsRevokeModalOpen(false);
              setRevokeSuccessMsg('Student portal access revoked and Access Revocation task created for Onboarding.');
              void reloadData();
            } catch (err: any) {
              setRevokeError(err?.message || 'Unable to revoke student access.');
            } finally {
              setRevokingAccess(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {revokeError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700">
              {revokeError}
            </div>
          )}
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Student Name</label>
            <Input value={student.full_name} readOnly disabled className="bg-slate-100 text-slate-800 font-medium" />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Rejoin Date</label>
            <Input
              type="date"
              value={revokePlannedRejoinDate}
              onChange={(e) => setRevokePlannedRejoinDate(e.target.value)}
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Note</label>
            <textarea
              rows={3}
              value={revokeNote}
              onChange={(e) => setRevokeNote(e.target.value)}
              placeholder="Reason for revocation or planned rejoining remarks..."
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/20 focus:border-[#0A6ED1]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsRevokeModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={revokingAccess}
              className="bg-rose-600 hover:bg-rose-700 text-white"
            >
              {revokingAccess ? 'Revoking...' : 'Confirm Revoke'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Student Rejoining Modal */}
      <Modal
        isOpen={isRejoinConfirmModalOpen}
        onClose={() => setIsRejoinConfirmModalOpen(false)}
        title="Confirm Student Rejoining"
        description="Restores student portal access and marks this rejoining case as Rejoined."
        maxWidth="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeRejoinCase) return;
            setConfirmingRejoin(true);
            setRevokeError(null);
            try {
              const res = await fetch(
                `/api/rejoin-cases/${encodeURIComponent(activeRejoinCase.id)}/rejoin`,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  credentials: 'same-origin',
                  body: JSON.stringify({
                    actual_rejoin_date: actualRejoinDate || null,
                    note: rejoinConfirmNote.trim() || null,
                  }),
                }
              );
              const json = await res.json().catch(() => ({}));
              if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Failed to confirm rejoining.');
              }
              setActiveRejoinCase(null);
              setIsRejoinConfirmModalOpen(false);
              setRevokeSuccessMsg('Student rejoining confirmed and portal access restored.');
              void reloadData();
              void loadRevokeStatus();
            } catch (err: any) {
              setRevokeError(err?.message || 'Unable to confirm rejoining.');
            } finally {
              setConfirmingRejoin(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {revokeError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700">
              {revokeError}
            </div>
          )}
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <p><span className="text-slate-500">Student Name:</span> <strong>{student.full_name}</strong></p>
            <p><span className="text-slate-500">Course:</span> <strong>{course?.course_name || student.course_name || 'â€”'}</strong></p>
            <p><span className="text-slate-500">Institute:</span> <strong>{student.institute_name || 'â€”'}</strong></p>
            <p><span className="text-slate-500">Existing Access Status:</span> <Badge variant="danger" className="text-[10px]">Revoked</Badge></p>
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Rejoin Date</label>
            <Input
              type="date"
              value={actualRejoinDate}
              onChange={(e) => setActualRejoinDate(e.target.value)}
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Note</label>
            <textarea
              rows={2}
              value={rejoinConfirmNote}
              onChange={(e) => setRejoinConfirmNote(e.target.value)}
              placeholder="Optional rejoining remarks..."
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-800"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsRejoinConfirmModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm" disabled={confirmingRejoin}>
              {confirmingRejoin ? 'Restoring Access...' : 'Confirm Rejoining'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Set Rejoining Date (Wants to Rejoin) */}
      <Modal
        isOpen={isRejoinModalOpen}
        onClose={() => setIsRejoinModalOpen(false)}
        title="Set Rejoining Date"
        description="Marks this Hard Balance student as Wants to Rejoin with a reminder date."
        maxWidth="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!rejoinDate) {
              setHbActionError('Please select a rejoining date.');
              return;
            }
            setHbActionLoading(true);
            setHbActionError(null);
            try {
              const res = await fetch('/api/fees/hard-balance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'set_rejoin_date',
                  student_id: student.id,
                  fee_account_id: feeAccount?.id,
                  rejoin_date: rejoinDate,
                  notes: rejoinNotes,
                }),
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Failed to save rejoining date.');
              }
              setIsRejoinModalOpen(false);
              setHbActionMsg('Rejoining date saved. Student updated to Wants to Rejoin.');
              await reloadData();
            } catch (err: any) {
              setHbActionError(err?.message || 'Failed to save rejoining date.');
            } finally {
              setHbActionLoading(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {hbActionError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700">{hbActionError}</div>
          )}
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Rejoining Reminder Date *</label>
            <Input type="date" value={rejoinDate} onChange={(e) => setRejoinDate(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Notes</label>
            <Input
              type="text"
              value={rejoinNotes}
              onChange={(e) => setRejoinNotes(e.target.value)}
              placeholder="e.g. Will rejoin next month batch"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsRejoinModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm" disabled={hbActionLoading}>
              {hbActionLoading ? 'Saving...' : 'Save Rejoining Date'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Close Hard Balance */}
      <Modal
        isOpen={isCloseHbModalOpen}
        onClose={() => setIsCloseHbModalOpen(false)}
        title="Mark Hard Balance - Closed"
        description="Closes this Hard Balance case if the student does not want to rejoin. Historical fee amounts are preserved."
        maxWidth="md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setHbActionLoading(true);
            setHbActionError(null);
            try {
              const res = await fetch('/api/fees/hard-balance', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'close_hard_balance',
                  student_id: student.id,
                  fee_account_id: feeAccount?.id,
                  reason: closeHbReason,
                }),
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Failed to close Hard Balance case.');
              }
              setIsCloseHbModalOpen(false);
              setHbActionMsg('Student marked as Hard Balance - Closed.');
              await reloadData();
            } catch (err: any) {
              setHbActionError(err?.message || 'Failed to close Hard Balance case.');
            } finally {
              setHbActionLoading(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          {hbActionError && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700">{hbActionError}</div>
          )}
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Closure Reason</label>
            <Input
              type="text"
              value={closeHbReason}
              onChange={(e) => setCloseHbReason(e.target.value)}
              placeholder="e.g. Student confirmed they do not want to rejoin"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsCloseHbModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" size="sm" disabled={hbActionLoading}>
              {hbActionLoading ? 'Closing...' : 'Confirm Hard Balance - Closed'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Student Personal Details Modal (Alternate Mobile Number & Photograph) */}
      <Modal
        isOpen={isEditProfileModalOpen}
        onClose={() => setIsEditProfileModalOpen(false)}
        title="Edit Student Personal Details"
        description="Update student contact information and official photograph."
        maxWidth="md"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
          {editAltPhoneError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-center space-x-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{editAltPhoneError}</span>
            </div>
          )}
          {editProfileSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 flex items-center space-x-2">
              <CheckCircle className="h-4 w-4 shrink-0" />
              <span>{editProfileSuccess}</span>
            </div>
          )}

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Student Unique ID</label>
            <Input
              value={student.student_unique_id || student.student_code}
              disabled
              className="bg-slate-100 font-mono"
            />
          </div>

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Primary Mobile Number</label>
            <Input value={student.phone} disabled className="bg-slate-100" />
          </div>

          <PhoneInput
            label="Alternate Mobile Number"
            countryCode={editAltPhoneCountryCode}
            onCountryCodeChange={(code) => setEditAltPhoneCountryCode(code)}
            phoneNumber={editAltPhone}
            onPhoneNumberChange={(val) => {
              setEditAltPhone(val);
              if (editAltPhoneError) setEditAltPhoneError('');
            }}
            error={editAltPhoneError}
            placeholder="98765 43211"
          />

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <label className="font-semibold text-slate-700 block">
              Student Photograph
            </label>
            <div className="flex items-center space-x-4">
              {editPhotoPreview ? (
                <div className="relative group">
                  <Image
                    src={editPhotoPreview}
                    alt="Preview"
                    width={64}
                    height={64}
                    className="h-16 w-16 rounded-xl object-cover border border-slate-200"
                    unoptimized
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setEditPhotoUrl('');
                      setEditPhotoPreview('');
                    }}
                    className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full p-0.5 shadow-sm hover:bg-rose-700"
                    title="Remove Photo"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div className="h-16 w-16 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
                  <Camera className="h-6 w-6" />
                </div>
              )}
              <div className="flex-1 space-y-1">
                <label className="inline-flex items-center px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 cursor-pointer">
                  <span>{isEditPhotoUploading ? 'Uploading...' : editPhotoPreview ? 'Change Photo' : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={isEditPhotoUploading}
                    onChange={handleEditPhotoSelect}
                  />
                </label>
                <p className="text-[10px] text-slate-400">
                  JPG, JPEG, PNG, or WEBP (Max 2 MB).
                </p>
                {editPhotoError && (
                  <p className="text-[11px] text-rose-600">{editPhotoError}</p>
                )}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end space-x-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={() => setIsEditProfileModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="sap"
              size="sm"
              className="text-xs"
              disabled={editProfileSaving || isEditPhotoUploading}
            >
              {editProfileSaving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Transfer Student Batch Cohort */}
      <Modal
        isOpen={isTransferModalOpen}
        onClose={() => setIsTransferModalOpen(false)}
        title="Transfer Student Batch Cohort"
        description={`Student: ${student.full_name} | Current Batch: ${batch?.batch_name || 'Unassigned'}`}
      >
        <form onSubmit={handleBatchTransferSubmit} className="space-y-4 text-xs">
          {transferError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-center space-x-2">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{transferError}</span>
            </div>
          )}
          {transferSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 flex items-center space-x-2">
              <CheckCircle className="h-4 w-4 flex-shrink-0" />
              <span>{transferSuccess}</span>
            </div>
          )}

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Select Target Batch</label>
            {availableBatches.length === 0 ? (
              <p className="text-amber-600 text-xs py-2">
                No alternative active batches found for course &quot;{course?.course_name}&quot;. Create an additional batch before transferring.
              </p>
            ) : (
              <select
                value={targetBatchId}
                onChange={(e) => setTargetBatchId(e.target.value)}
                className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
                required
              >
                {availableBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.batch_name} ({b.start_time} - {b.end_time} | Trainer: {b.trainer_name} | Seats: {b.current_enrolled}/{b.maximum_capacity || 30})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Transfer Reason / Academic Justification *</label>
            <textarea
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              placeholder="e.g. Student requested weekend cohort due to weekday employment shift"
              rows={3}
              className="w-full text-xs p-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              required
            />
          </div>

          <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-blue-800 text-[11px]">
            <p className="font-semibold">Audit Notice:</p>
            <p className="mt-0.5">
              This action transfers the student immediately, updates current enrolled seats in both batches, and registers an immutable entry into the Batch Transfer Audit log.
            </p>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end space-x-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs"
              onClick={() => setIsTransferModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="sap"
              size="sm"
              className="text-xs"
              disabled={transferLoading || availableBatches.length === 0}
            >
              {transferLoading ? 'Transferring...' : 'Confirm Cohort Transfer'}
            </Button>
          </div>
        </form>
      </Modal>

      {isEditEnrollmentOpen && (admission?.id || student.admission_id) && (
        <NewAdmissionModal
          isOpen={true}
          onClose={() => setIsEditEnrollmentOpen(false)}
          mode="edit"
          initialAdmissionId={admission?.id || student.admission_id || ''}
          onSuccess={() => {
            setIsEditEnrollmentOpen(false);
            void reloadData();
          }}
        />
      )}
    </div>
  );
}
