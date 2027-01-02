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
import { MoveToPlacementCard } from '@/components/students/move-to-placement-card';
import { issueCertificate } from '@/lib/services/certificate-service';
import { PaymentMethod } from '@/types';
import { useRecordLoad } from '@/lib/hooks/use-record-load';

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
    const timer = window.setTimeout(() => {
      void loadRevokeStatus();
    }, 0);
    return () => window.clearTimeout(timer);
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
  const [targetBatchId, setTargetBatchId] = React.useState('');
  const [transferReason, setTransferReason] = React.useState('');
  const [transferLoading, setTransferLoading] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  const [transferSuccess, setTransferSuccess] = React.useState<string | null>(null);

  // Certificate Issuance state
  const [isIssuingCert, setIsIssuingCert] = React.useState(false);
  const [certMsg, setCertMsg] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [sapAllocations, setSapAllocations] = React.useState<any[]>([]);

  React.useEffect(() => {
    const targetStudentId = data?.student?.id;
    if (!targetStudentId) return;
    let active = true;
    fetch('/api/academics/sap-allocations', { credentials: 'same-origin' })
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

  // BUG-CO-002: Invariant hook execution - calculate financials above all early returns
  // and effects that read authoritativeFinancialsMemo.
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
      const timer = window.setTimeout(() => {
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
          const due = authoritativeFinancialsMemo?.outstandingDue ?? 0;
          setPayAmount(due > 0 ? due : 5000);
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
      }, 0);
      return () => window.clearTimeout(timer);
    } else if (params.get('editDiscount') === '1' && role === 'super_admin') {
      autoOpenedPaymentRef.current = true;
      const currentDiscount = Number(
        data.admission?.discount ?? data.feeAccount?.discount ?? data.studentFees?.[0]?.discount_amount ?? 0
      );
      const timer = window.setTimeout(() => {
        setEditDiscountAmount(currentDiscount);
        setEditDiscountReason(data.studentFees?.[0]?.discount_reason || '');
        setEditDiscountError(null);
        setIsDiscountModalOpen(true);
      }, 0);
      return () => window.clearTimeout(timer);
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
  const canIssueCertificate =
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
    const due = defaultAmt ?? authoritativeFinancials.outstandingDue;
    setPayAmount(due > 0 ? due : 5000);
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
    if (!payProofUrl && payMode !== 'Cash') {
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
      const proofToUse = payProofUrl.trim() || (payMode === 'Cash' ? `/api/fees/proof?path=cash-counter-receipt-${student.id}.pdf` : '');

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
          ? `Payment of ${formatINR(effectivePayAmount)} submitted with status "Pending Approval" — awaiting Finance verification at /accounts/approvals.`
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

  const handleIssueCertificate = async () => {
    if (!user) return;
    setIsIssuingCert(true);
    setCertMsg(null);
    try {
      const res = await issueCertificate(student.id, student.course_id, user.id);
      if (res.eligible && res.certificate) {
        store.persist();
        await reloadData();
        setCertMsg({ type: 'success', text: `Certificate #${res.certificate.certificate_id} successfully issued!` });
      } else {
        setCertMsg({
          type: 'error',
          text: `Ineligible: ${res.reasons.join(', ')}`,
        });
      }
    } catch (err: any) {
      setCertMsg({ type: 'error', text: err.message || 'Error generating certificate' });
    } finally {
      setIsIssuingCert(false);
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
        title: `Cohort Transferred: ${t.from_batch_name} → ${t.to_batch_name}`,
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
        description: `${s.submission_text || 'Completed Assignment submission'}${s.feedback ? ` • Feedback: "${s.feedback}"` : ''}`,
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
        description: `Score: ${qa.score}/${qa.total_points} (${qa.percentage}%) • Result: ${qa.passed ? 'PASSED' : 'NEEDS RETAKE'}`,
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
                <Link
                  href={`/accounts/fees?search=${encodeURIComponent(
                    admission?.admission_number ||
                      student.admission_number ||
                      student.student_code ||
                      student.id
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
            ×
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
              ×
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
        canEvaluateMocks={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'].includes(role || '')}
        onConsultantStatusChange={setConsultantStudentStatus}
        onStudentContactUpdated={() => {
          void reloadData();
        }}
      />

      {Boolean(0) && (
      <>
      {/* 12-Tab Navigation Bar */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex space-x-1 min-w-max pb-px">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg transition-colors border-b-2 ${
                activeTab === tab.id
                  ? 'border-[#0A6ED1] text-[#0A6ED1] bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="md:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Academic & Enrollment Snapshot</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              {/* Onboarding Checklist Summary Card */}
              {onboardingCase ? (
                <div className="p-4 bg-gradient-to-r from-blue-50/70 via-indigo-50/50 to-slate-50 border border-blue-200/80 rounded-xl shadow-xs space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start sm:items-center space-x-3">
                      <div className={`h-9 w-9 rounded-xl flex items-center justify-center font-bold text-xs shadow-xs flex-shrink-0 ${
                        onboardingCase.status === 'completed'
                          ? 'bg-emerald-600 text-white'
                          : onboardingCase.status === 'blocked'
                          ? 'bg-rose-600 text-white'
                          : 'bg-[#0A6ED1] text-white'
                      }`}>
                        {onboardingCase.status === 'completed' ? '✓' : '⚡'}
                      </div>
                      <div>
                        <div className="flex items-center space-x-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-xs">Onboarding & Induction:</span>
                          <Badge
                            variant={
                              onboardingCase.status === 'completed'
                                ? 'success'
                                : onboardingCase.status === 'in_progress'
                                ? 'info'
                                : onboardingCase.status === 'blocked'
                                ? 'destructive'
                                : 'warning'
                            }
                            className="text-[10px] capitalize font-semibold"
                          >
                            {onboardingCase.status === 'in_progress' ? 'In Progress' : onboardingCase.status.replace('_', ' ')}
                          </Badge>
                          <span className="text-[10px] text-slate-500 font-medium">
                            Case #{onboardingCase.case_number}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Specialist: <span className="font-semibold text-slate-800">{onboardingCase.assigned_staff_name || 'Unassigned'}</span>
                          {onboardingCase.orientation_date && (
                            <> • Orientation: <span className="font-semibold text-slate-800">{formatDate(onboardingCase.orientation_date)}</span></>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center space-x-2 flex-shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-xs bg-white text-blue-600 border-blue-200 hover:bg-blue-50"
                        onClick={() => setActiveTab('onboarding')}
                      >
                        Open Onboarding Tab
                      </Button>
                      <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || onboardingCase.case_number)}`}>
                        <Button
                          variant="sap"
                          size="sm"
                          className="text-xs flex items-center space-x-1"
                        >
                          <span>View Onboarding Case</span>
                          <ExternalLink className="h-3 w-3 ml-1" />
                        </Button>
                      </Link>
                    </div>
                  </div>

                  {/* Progress Bar & Step Metrics */}
                  <div className="space-y-1.5 pt-2 border-t border-blue-100">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 font-medium">Checklist Verification Progress</span>
                      <span className="font-bold text-slate-900">
                        {Object.values(onboardingCase.checklist).filter((i) => i.completed).length} of{' '}
                        {Object.values(onboardingCase.checklist).length} Steps Completed (
                        {Math.round(
                          (Object.values(onboardingCase.checklist).filter((i) => i.completed).length /
                            Math.max(1, Object.values(onboardingCase.checklist).length)) *
                            100
                        )}
                        %)
                      </span>
                    </div>
                    <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          onboardingCase.status === 'completed' ? 'bg-emerald-600' : 'bg-[#0A6ED1]'
                        }`}
                        style={{
                          width: `${Math.round(
                            (Object.values(onboardingCase.checklist).filter((i) => i.completed).length /
                              Math.max(1, Object.values(onboardingCase.checklist).length)) *
                              100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
                  <div className="flex items-center space-x-2.5">
                    <div className="h-8 w-8 rounded-lg bg-slate-200 text-slate-600 flex items-center justify-center font-bold text-xs">
                      ℹ
                    </div>
                    <div>
                      <p className="font-semibold text-slate-800 text-xs">Onboarding Case Not Generated</p>
                      <p className="text-[11px] text-slate-500">
                        No active onboarding case was linked to Admission #{student.admission_number || 'N/A'}.
                      </p>
                    </div>
                  </div>
                  <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || '')}`}>
                    <Button variant="outline" size="sm" className="text-xs">
                      Check Onboarding Workspace
                    </Button>
                  </Link>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3 rounded-lg border border-slate-100">
                <div>
                  <p className="text-slate-400 uppercase font-semibold text-[10px]">Enrolled Course</p>
                  <p className="text-slate-800 font-bold text-sm mt-0.5">{course?.course_name}</p>
                  <p className="text-slate-500 mt-0.5">Code: {course?.course_code} | Duration: {course?.duration_weeks} Weeks</p>
                </div>
                <div>
                  <p className="text-slate-400 uppercase font-semibold text-[10px]">Batch Assignment</p>
                  <p className="text-slate-800 font-bold text-sm mt-0.5">{batch?.batch_name || 'Batch Not Assigned'}</p>
                  <p className="text-slate-500 mt-0.5">Trainer: {batch?.trainer_name || 'Not Assigned'}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-slate-500 font-semibold text-[11px]">Primary Phone</p>
                  <p className="text-slate-900 font-bold mt-1 text-xs">{student.phone}</p>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-slate-500 font-semibold text-[11px]">Alternate Phone</p>
                  <p className="text-slate-900 font-bold mt-1 text-xs">
                    {student.alternate_phone || (
                      <span className="text-slate-400 font-normal italic">Not specified</span>
                    )}
                  </p>
                </div>
                <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg">
                  <p className="text-blue-600 font-semibold text-[11px]">Training Mode</p>
                  <p className="text-slate-800 font-bold mt-1 text-xs">
                    {admission?.training_mode || student?.training_mode || 'Not Specified'}
                  </p>
                </div>
                <div className="p-3 bg-purple-50 border border-purple-100 rounded-lg">
                  <p className="text-purple-600 font-semibold text-[11px]">Education</p>
                  <p className="text-slate-800 font-bold mt-1 text-xs">{admission?.education || 'Graduate'}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Fee Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Original Course Fee:</span>
                <span className="font-semibold text-slate-800">{formatINR(feeAccount?.original_fee)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 text-emerald-600">
                <span>Discount Applied:</span>
                <span className="font-semibold">-{formatINR(feeAccount?.discount)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 font-bold">
                <span className="text-slate-800">Net Payable:</span>
                <span className="text-slate-900">{formatINR(authoritativeFinancials.totalPayable)}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 text-blue-600 font-bold">
                <span>Amount Paid:</span>
                <span>{formatINR(authoritativeFinancials.paidAmount)}</span>
              </div>
              <div className="flex justify-between py-1 font-bold text-amber-600">
                <span>Outstanding Balance:</span>
                <span>{formatINR(authoritativeFinancials.outstandingDue)}</span>
              </div>
              <div className="pt-2 flex flex-col space-y-2">
                {canRecordPayment && (
                  <Button
                    variant="sap"
                    size="sm"
                    className="w-full text-xs"
                    onClick={() => openRecordPaymentModal()}
                  >
                    Record Fee Payment
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm">SAP Server Entitlements</CardTitle>
              <Badge variant="outline" className="text-[10px]">
                {sapAllocations.length} Entitlement{sapAllocations.length === 1 ? '' : 's'}
              </Badge>
            </CardHeader>
            <CardContent className="text-xs">
              {sapAllocations.length === 0 ? (
                <p className="text-slate-500 italic">
                  No SAP server entitlements visible for this student or current role.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {sapAllocations.map((alloc: any) => {
                    const todayYmd = new Date().toISOString().slice(0, 10);
                    const daysLeft =
                      alloc.valid_to && alloc.valid_to >= todayYmd
                        ? Math.ceil((Date.parse(`${alloc.valid_to}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / 86400000)
                        : 0;
                    const planLabel =
                      alloc.server_type === 'SAP_ECC' || alloc.sid === 'DEV'
                        ? 'SAP ECC (3 Months Complimentary)'
                        : alloc.server_type === 'SAP_S4HANA' || alloc.sid === 'S4H'
                        ? 'SAP S/4HANA (1 Month Complimentary)'
                        : alloc.system_name || alloc.sid;
                    return (
                      <div key={alloc.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800">{planLabel}</span>
                          <Badge variant={alloc.status === 'Pending Allocation' ? 'warning' : 'success'} className="text-[10px]">
                            {alloc.status}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                          <span>Type: <strong>{alloc.is_complimentary ? 'Complimentary (₹0)' : 'Paid'}</strong></span>
                          <span>Activation: <strong>{alloc.activated_at ? formatDate(alloc.activated_at) : alloc.valid_from ? formatDate(alloc.valid_from) : 'Pending Activation'}</strong></span>
                          <span>Expiry: <strong>{alloc.valid_to ? formatDate(alloc.valid_to) : 'Pending'}</strong></span>
                          <span>Remaining: <strong>{alloc.valid_to ? `${daysLeft}d` : `${alloc.entitlement_months || (alloc.sid === 'DEV' ? 3 : 1)}m unactivated`}</strong></span>
                        </div>
                        {Array.isArray(alloc.applied_payment_ids) && alloc.applied_payment_ids.length > 0 && (
                          <p className="text-[10px] text-indigo-700">
                            Renewals applied: {alloc.applied_payment_ids.length} payment(s)
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab: Onboarding & Induction */}
      {activeTab === 'onboarding' && (
        <div className="space-y-6">
          {!onboardingCase ? (
            <Card>
              <CardContent className="py-12 text-center space-y-4">
                <div className="h-14 w-14 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
                  <AlertCircle className="h-8 w-8" />
                </div>
                <div className="max-w-md mx-auto">
                  <h3 className="text-base font-bold text-slate-800">No Onboarding Case Found</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    There is no active onboarding workflow case associated with Student ID {student.student_code} (Admission #{student.admission_number}). This usually occurs if the student was admitted prior to the onboarding system rollout.
                  </p>
                </div>
                <div className="pt-2">
                  <Link href="/onboarding">
                    <Button variant="sap" size="sm" className="text-xs">
                      Open Onboarding Workspace
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Header / Case Snapshot Card */}
              <Card>
                <CardHeader className="pb-3 border-b border-slate-100">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center space-x-2">
                        <CardTitle className="text-base">Onboarding & Induction Case #{onboardingCase.case_number}</CardTitle>
                        <Badge
                          variant={
                            onboardingCase.status === 'completed'
                              ? 'success'
                              : onboardingCase.status === 'in_progress'
                              ? 'info'
                              : onboardingCase.status === 'blocked'
                              ? 'destructive'
                              : 'warning'
                          }
                          className="text-[10px] capitalize font-semibold"
                        >
                          {onboardingCase.status === 'in_progress' ? 'In Progress' : onboardingCase.status.replace('_', ' ')}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Created on {formatDate(onboardingCase.created_at)} • Target SLA Due: {onboardingCase.due_date ? formatDate(onboardingCase.due_date) : 'Standard 3-Day SLA'}
                      </p>
                    </div>
                    <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || onboardingCase.case_number)}`}>
                      <Button variant="sap" size="sm" className="text-xs flex items-center space-x-1.5">
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open in Onboarding Workspace &rarr;</span>
                      </Button>
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="pt-4 space-y-4">
                  {onboardingCase.blocked_reason && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-start space-x-2 text-rose-800 text-xs">
                      <AlertTriangle className="h-4 w-4 text-rose-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">Workflow Blocked: </span>
                        <span>{onboardingCase.blocked_reason}</span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <p className="text-slate-400 font-semibold text-[10px] uppercase">Assigned Specialist</p>
                      <p className="font-bold text-slate-800 text-sm mt-0.5">{onboardingCase.assigned_staff_name || 'Unassigned'}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">Academic Operations</p>
                    </div>
                    <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg">
                      <p className="text-blue-600 font-semibold text-[10px] uppercase">Checklist Progress</p>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">
                        {Object.values(onboardingCase.checklist).filter((i) => i.completed).length} / {Object.values(onboardingCase.checklist).length} Steps
                      </p>
                      <p className="text-[10px] text-blue-700 mt-0.5">
                        {Math.round((Object.values(onboardingCase.checklist).filter((i) => i.completed).length / Math.max(1, Object.values(onboardingCase.checklist).length)) * 100)}% Completed
                      </p>
                    </div>
                    <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-lg">
                      <p className="text-indigo-600 font-semibold text-[10px] uppercase">Orientation Schedule</p>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">
                        {onboardingCase.orientation_date ? formatDate(onboardingCase.orientation_date) : 'Pending Schedule'}
                      </p>
                      <p className="text-[10px] text-indigo-700 mt-0.5">Mode: {onboardingCase.orientation_mode || 'Hybrid'}</p>
                    </div>
                    <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-lg">
                      <p className="text-emerald-600 font-semibold text-[10px] uppercase">LMS & Handover</p>
                      <p className="font-bold text-slate-900 text-sm mt-0.5">
                        {onboardingCase.lms_account_created ? 'LMS Provisioned' : 'LMS Pending'}
                      </p>
                      <p className="text-[10px] text-emerald-700 mt-0.5">
                        {onboardingCase.academic_handover_confirmed ? 'Handover Complete' : 'Handover Pending'}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* 10-Point Checklist Card */}
              <Card>
                <CardHeader className="pb-3 border-b border-slate-100">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base">
                        {Object.keys(onboardingCase.checklist).length}-Point Onboarding Verification Checklist
                      </CardTitle>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Mandatory compliance and verification gates required before final academic handover.
                      </p>
                    </div>
                    <Badge variant="outline" className="text-xs bg-slate-50 font-semibold">
                      {Object.values(onboardingCase.checklist).filter((i) => i.completed).length} of {Object.values(onboardingCase.checklist).length} Completed
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="divide-y divide-slate-100">
                    {Object.values(onboardingCase.checklist).map((item, idx) => (
                      <div key={item.key} className="p-4 flex items-start justify-between hover:bg-slate-50/50 transition-colors">
                        <div className="flex items-start space-x-3">
                          <div
                            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5 ${
                              item.completed
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {item.completed ? '✓' : idx + 1}
                          </div>
                          <div>
                            <div className="flex items-center space-x-2">
                              <span className="font-semibold text-slate-800 text-xs">{item.title}</span>
                              {item.mandatory && (
                                <span className="text-[9px] uppercase px-1.5 py-0.5 bg-slate-100 text-slate-600 font-bold rounded">
                                  Mandatory
                                </span>
                              )}
                            </div>
                            <p className="text-slate-500 text-[11px] mt-0.5">{item.description}</p>
                            {item.notes && (
                              <p className="text-blue-600 text-[11px] mt-1 bg-blue-50/60 p-1.5 rounded border border-blue-100">
                                Note: {item.notes}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0 ml-4">
                          <Badge variant={item.completed ? 'success' : 'outline'} className="text-[10px]">
                            {item.completed ? 'Verified & Completed' : 'Pending'}
                          </Badge>
                          {item.completed && item.completed_at && (
                            <p className="text-[10px] text-slate-400 mt-1">
                              {formatDateTime(item.completed_at)}
                              {item.completed_by_name ? ` • ${item.completed_by_name}` : ''}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Uploaded Verification Documents Card */}
              <Card>
                <CardHeader className="pb-3 border-b border-slate-100">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base">Uploaded Verification Documents</CardTitle>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Government ID proof, degree certificates, and academic records attached to this case.
                      </p>
                    </div>
                    <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || onboardingCase.case_number)}`}>
                      <Button variant="outline" size="sm" className="text-xs">
                        Manage Documents
                      </Button>
                    </Link>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {onboardingCase.documents && onboardingCase.documents.length > 0 ? (
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                        <tr>
                          <th className="px-4 py-3">Document Name</th>
                          <th className="px-4 py-3">Type</th>
                          <th className="px-4 py-3">Uploaded</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {onboardingCase.documents.map((doc) => (
                          <tr key={doc.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-4 py-3 font-medium text-slate-800">
                              <div className="flex items-center space-x-2">
                                <FileText className="h-4 w-4 text-blue-600" />
                                <span>{doc.name}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 capitalize text-slate-600">{doc.doc_type.replace('_', ' ')}</td>
                            <td className="px-4 py-3 text-slate-500">{formatDate(doc.uploaded_at)}</td>
                            <td className="px-4 py-3">
                              <Badge
                                variant={
                                  doc.status === 'verified'
                                    ? 'success'
                                    : doc.status === 'rejected'
                                    ? 'destructive'
                                    : 'warning'
                                }
                                className="text-[10px] capitalize"
                              >
                                {doc.status}
                              </Badge>
                              {doc.rejection_reason && (
                                <p className="text-[10px] text-rose-600 mt-0.5">{doc.rejection_reason}</p>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {doc.file_url ? (
                                <a
                                  href={doc.file_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center space-x-1 text-blue-600 hover:text-blue-800 font-medium"
                                >
                                  <span>View File</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : (
                                <span className="text-slate-400 italic">No link</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      <FileCheck className="h-8 w-8 mx-auto mb-2 opacity-40 text-slate-400" />
                      <p className="font-semibold text-slate-600">No verification documents attached yet</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Student identity documents can be uploaded in the Onboarding Workspace drawer.
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Handover & Induction Snapshot */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">Orientation & Student Induction Status</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Scheduled Date:</span>
                      <span className="font-semibold text-slate-800">
                        {onboardingCase.orientation_date ? formatDate(onboardingCase.orientation_date) : 'Not Scheduled'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Delivery Mode:</span>
                      <span className="font-semibold text-slate-800">{onboardingCase.orientation_mode || 'Hybrid'}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">LMS Account Provisioning:</span>
                      <Badge variant={onboardingCase.lms_account_created ? 'success' : 'warning'} className="text-[10px]">
                        {onboardingCase.lms_account_created ? 'Provisioned & Active' : 'Pending Activation'}
                      </Badge>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">LMS Activated At:</span>
                      <span className="font-medium text-slate-700">
                        {onboardingCase.lms_account_activated_at ? formatDateTime(onboardingCase.lms_account_activated_at) : 'Pending'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-slate-500">Portal Access Confirmed:</span>
                      <Badge variant={onboardingCase.portal_access_confirmed ? 'success' : 'outline'} className="text-[10px]">
                        {onboardingCase.portal_access_confirmed ? 'Confirmed' : 'Pending Verification'}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">Academic Operations Handover</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Academic Handover Status:</span>
                      <Badge variant={onboardingCase.academic_handover_confirmed ? 'success' : 'warning'} className="text-[10px]">
                        {onboardingCase.academic_handover_confirmed ? 'Handed Over' : 'Pending Handover'}
                      </Badge>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Date of Birth:</span>
                      <span className="font-semibold text-slate-800">
                        {formatDateDdMmYyyy(admission?.dob || student.dob)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Assigned Batch:</span>
                      <span className="font-semibold text-slate-800">
                        {batch?.batch_name || onboardingCase.batch_name || 'Batch not assigned'}
                        {batch?.start_time ? ` (${batch.start_time}${batch.end_time ? ` – ${batch.end_time}` : ''})` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Designated Faculty Lead:</span>
                      <span className="font-semibold text-slate-800">{batch?.trainer_name || onboardingCase.trainer_name || 'Unassigned'}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Workflow Completion Date:</span>
                      <span className="font-medium text-slate-700">
                        {onboardingCase.completed_at ? formatDateTime(onboardingCase.completed_at) : 'In Progress'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-slate-500">Case Internal Notes:</span>
                      <span className="font-medium text-slate-600 truncate max-w-[200px]">
                        {onboardingCase.notes || 'No notes added'}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 2: Courses */}
      {activeTab === 'courses' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Enrolled SAP Courses & Syllabus</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-800">{course?.course_name}</h3>
                  <p className="text-slate-500 mt-0.5">{course?.description}</p>
                </div>
                <Badge variant="success">Active</Badge>
              </div>
              <div className="mt-4 flex items-center space-x-3">
                <span className="text-slate-600 font-medium">Syllabus Completion: {student.course_progress}%</span>
                <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div className="bg-[#0A6ED1] h-full" style={{ width: `${student.course_progress}%` }} />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab 3: Batch */}
      {activeTab === 'batch' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Assigned Batch & Timetable</CardTitle>
              {canTransferBatch && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs flex items-center space-x-1"
                  onClick={() => {
                    setTransferError(null);
                    setTransferSuccess(null);
                    setTargetBatchId(availableBatches[0]?.id || '');
                    setTransferReason('');
                    setIsTransferModalOpen(true);
                  }}
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  <span>Transfer Batch Cohort</span>
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              {batch ? (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
                  <div>
                    <p className="text-slate-400 font-semibold text-[10px] uppercase">Batch Name</p>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">{batch.batch_name}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-semibold text-[10px] uppercase">Class Timings</p>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">{batch.start_time} - {batch.end_time}</p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-semibold text-[10px] uppercase">Days</p>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">
                      {Array.isArray(batch.days) ? batch.days.join(', ') : 'Flexible Schedule'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400 font-semibold text-[10px] uppercase">Batch Trainer</p>
                    <p className="font-bold text-slate-800 text-sm mt-0.5">{batch.trainer_name}</p>
                  </div>
                </div>
              ) : (
                <div className="py-6 text-center text-slate-400">
                  No active batch cohort assigned to this student.
                </div>
              )}
            </CardContent>
          </Card>

          {/* Batch Transfer History Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Batch Transfer Audit History</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Transfer Date</th>
                    <th className="px-4 py-3">From Batch</th>
                    <th className="px-4 py-3">To Batch</th>
                    <th className="px-4 py-3">Transfer Reason</th>
                    <th className="px-4 py-3">Transferred By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(!transfers || transfers.length === 0) ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                        No batch transfers recorded. Student remains in initial cohort.
                      </td>
                    </tr>
                  ) : (
                    transfers.map((t: any) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium text-slate-800">{formatDateTime(t.transferred_at)}</td>
                        <td className="px-4 py-3 text-slate-600 font-medium">{t.from_batch_name}</td>
                        <td className="px-4 py-3 font-bold text-blue-600">{t.to_batch_name}</td>
                        <td className="px-4 py-3 text-slate-700">{t.reason}</td>
                        <td className="px-4 py-3 text-slate-500">{t.transferred_by}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 4: Attendance */}
      {activeTab === 'attendance' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Attendance Ledger ({student.attendance_percentage}% Overall)</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Marked By</th>
                  <th className="px-4 py-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendance.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                      No attendance records logged for this student yet.
                    </td>
                  </tr>
                ) : (
                  attendance.map((att: any) => (
                    <tr key={att.id}>
                      <td className="px-4 py-3 font-medium text-slate-800">{formatDate(att.attendance_date)}</td>
                      <td className="px-4 py-3">
                        <Badge variant={att.status === 'Present' ? 'success' : 'destructive'}>{att.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{att.marked_by_name || 'Faculty'}</td>
                      <td className="px-4 py-3 text-slate-500">{formatDateTime(att.marked_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab 5: Assignments */}
      {activeTab === 'assignments' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Submitted Academic Assignments</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Submission Details</th>
                  <th className="px-4 py-3">Submitted At</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Marks</th>
                  <th className="px-4 py-3">Trainer Feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {submissions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      No assignment submissions found for this student.
                    </td>
                  </tr>
                ) : (
                  submissions.map((sub: any) => (
                    <tr key={sub.id}>
                      <td className="px-4 py-3 font-medium text-slate-800 max-w-[200px] truncate">{sub.submission_text}</td>
                      <td className="px-4 py-3 text-slate-500">{formatDateTime(sub.submitted_at)}</td>
                      <td className="px-4 py-3"><Badge variant="success">{sub.status}</Badge></td>
                      <td className="px-4 py-3 font-bold text-slate-900">{sub.marks_obtained} / 100</td>
                      <td className="px-4 py-3 text-slate-600 italic">&ldquo;{sub.feedback}&rdquo;</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab 6: Assessments */}
      {activeTab === 'assessments' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Quizzes & Exam Attempts</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Exam Title</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Percentage</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quizAttempts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      No quiz or exam attempts recorded for this student.
                    </td>
                  </tr>
                ) : (
                  quizAttempts.map((qa: any) => (
                    <tr key={qa.id}>
                      <td className="px-4 py-3 font-medium text-slate-800">{qa.quiz_title}</td>
                      <td className="px-4 py-3 font-bold text-slate-900">{qa.score} / {qa.total_points}</td>
                      <td className="px-4 py-3 font-bold text-blue-600">{qa.percentage}%</td>
                      <td className="px-4 py-3">
                        <Badge variant={qa.passed ? 'success' : 'destructive'}>
                          {qa.passed ? 'Passed' : 'Failed'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-500">{formatDateTime(qa.completed_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab 6b: Module Mock Interviews */}
      {activeTab === 'mock_interviews' && (
        <StudentMockInterviewsCard
          studentId={student.id}
          studentName={student.full_name}
          courseId={student.course_id}
          batchId={student.batch_id}
          canEvaluate={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'].includes(role || '')}
        />
      )}

      {/* Tab 6c: Consultant Course Plan, Shift & Portal Profile */}
      {activeTab === 'course_plan' && (
        <ConsultantStudentPlanCard
          studentId={student.id}
          courseId={student.course_id}
          courseName={course?.course_name}
          instituteId={student.institute_id}
          canEdit={['super_admin', 'admin', 'consultant', 'trainer', 'placement_coordinator'].includes(role || '')}
        />
      )}

      {/* Tab 6d: Follow-up Notes */}
      {activeTab === 'follow_up_notes' && (
        <StudentFollowUpNotesCard studentId={student.id} />
      )}

      {/* Tab 7: Payments */}
      {activeTab === 'payments' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base">Payment History</CardTitle>
            <div className="flex items-center space-x-2">
              {canRecordPayment && (
                <Button
                  variant="sap"
                  size="sm"
                  className="text-xs"
                  onClick={() => openRecordPaymentModal()}
                >
                  Record Payment
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-4 py-3">Receipt / Ref #</th>
                  <th className="px-4 py-3">Category / Details</th>
                  <th className="px-4 py-3">Amount Paid</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Transaction Reference</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Recorded By</th>
                  <th className="px-4 py-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(!studentPayments || studentPayments.length === 0) && (!payments || payments.length === 0) ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                      No payment records found for this student.
                    </td>
                  </tr>
                ) : (
                  ((studentPayments && studentPayments.length > 0) ? studentPayments : payments).map((p: any) => {
                    const isVerified = p.verification_status === 'Verified' || p.status === 'Success';
                    const isRejected = p.verification_status === 'Rejected' || p.status === 'Failed';
                    const isPending = !isVerified && !isRejected;
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-semibold text-blue-600">
                          {isVerified ? (p.receipt_number || p.id) : (p.id || 'Pending Ref')}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800">{p.fee_category || 'Course Fee'}</div>
                          {p.server_type && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {p.server_type === 'SAP_ECC' ? 'SAP ECC' : 'SAP S/4HANA'}
                              {p.server_validity_months ? ` • ${p.server_validity_months}m` : ''}
                              {p.server_start_date && p.server_expiry_date ? ` (${formatDate(p.server_start_date)} → ${formatDate(p.server_expiry_date)})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-bold text-emerald-600">
                          {formatINR(p.amount_paid ?? p.amount)}
                        </td>
                        <td className="px-4 py-3"><Badge variant="outline">{p.payment_mode}</Badge></td>
                        <td className="px-4 py-3 font-mono text-slate-600">
                          {p.transaction_reference || p.bank_upi_reference || '—'}
                        </td>
                        <td className="px-4 py-3">
                          {isVerified ? (
                            <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                              Verified
                            </Badge>
                          ) : isRejected ? (
                            <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200">
                              Rejected
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                              Pending Approval
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {p.recorded_by_name || p.collected_by_name || 'Finance Staff'}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{formatDate(p.payment_date)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* Tab 8: Receipts */}
      {activeTab === 'receipts' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Official Signed Fee Receipts</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {receipts.length === 0 ? (
              <p className="py-6 text-center text-slate-400 text-xs">
                No official fee receipts found for this student.
              </p>
            ) : (
              receipts.map((r: any) => (
                <div key={r.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-200 bg-slate-50">
                  <div>
                    <p className="font-bold text-slate-800 text-xs">{r.receipt_number}</p>
                    <p className="text-[11px] text-slate-500">Amount: {formatINR(r.payment_amount)} | Date: {formatDate(r.payment_date)}</p>
                  </div>
                  <Link href={`/accounts/receipts/${r.id}`}>
                    <Button variant="outline" size="sm" className="text-xs">
                      View / Print Receipt
                    </Button>
                  </Link>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* Tab: Centralized Finance & Ledger */}
      {activeTab === 'finance' && (
        <div className="space-y-6">
          <StudentFeeStatement studentId={student.id} />
          {/* Financial Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Card className="border-l-4 border-l-blue-500 shadow-xs">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Approved Fees</p>
                <h4 className="text-xl font-bold text-slate-900 mt-1">
                  {formatINR(authoritativeFinancials.totalPayable)}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">{authoritativeFinancials.feePlansCount} Fee Category Plan(s)</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-emerald-500 shadow-xs">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Verified Paid</p>
                <h4 className="text-xl font-bold text-emerald-700 mt-1">
                  {formatINR(authoritativeFinancials.paidAmount)}
                </h4>
                <p className="text-[11px] text-emerald-600 mt-0.5 font-medium">
                  {authoritativeFinancials.outstandingDue <= 0 ? 'Financially Cleared' : 'Course Fee Verified'}
                </p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-amber-500 shadow-xs">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Outstanding Due</p>
                <h4 className="text-xl font-bold text-amber-700 mt-1">
                  {formatINR(authoritativeFinancials.outstandingDue)}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">Remaining balance</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-indigo-500 shadow-xs">
              <CardContent className="p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Clearance Standing</p>
                <h4 className="text-sm font-bold text-indigo-700 mt-1">
                  {authoritativeFinancials.outstandingDue === 0 && authoritativeFinancials.totalPayable > 0 ? (
                    <Badge variant="success">Financially Cleared ✓</Badge>
                  ) : (
                    <Badge variant="warning">Payment Pending</Badge>
                  )}
                </h4>
                <p className="text-[11px] text-slate-400 mt-1">Placement & Certificate gate</p>
              </CardContent>
            </Card>
          </div>

          {/* Centralized Student Fees */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base font-bold text-slate-800">
                Course & Module Fee Plans
              </CardTitle>
              <Link href="/accounts/approvals">
                <Button variant="outline" size="sm" className="text-xs">
                  Fee Approvals Desk →
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Course / Module</th>
                    <th className="px-4 py-3 text-right">Standard</th>
                    <th className="px-4 py-3 text-right">Discount</th>
                    
                    <th className="px-4 py-3 text-right">Final Total</th>
                    <th className="px-4 py-3 text-right">Outstanding</th>
                    
                    <th className="px-4 py-3">Sales</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {studentFees.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                        No centralized fee plan configured yet for this student.
                      </td>
                    </tr>
                  ) : (
                    studentFees.map((fee: any) => (
                      <tr key={fee.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-semibold text-indigo-700">{fee.fee_category}</td>
                        <td className="px-4 py-3 text-slate-700">{fee.course_name || fee.sap_module || '—'}</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-500">{formatINR(fee.standard_fee)}</td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-700">
                          {fee.discount_amount > 0 ? `-${formatINR(fee.discount_amount)} (${fee.discount_percentage}%)` : '—'}
                        </td>
                        
                        <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">{formatINR(fee.final_payable)}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-amber-700">{formatINR(fee.outstanding_amount)}</td>
                        
                        <td className="px-4 py-3 text-slate-600">{fee.counsellor_name}</td>
                        <td className="px-4 py-3">
                          <Badge variant={fee.approval_status === 'Approved' ? 'success' : fee.approval_status === 'Pending Accountant Approval' ? 'warning' : 'destructive'}>
                            {fee.approval_status}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Student Financial Ledger */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-bold text-slate-800">
                Student Financial Audit Ledger
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Entry Type</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3 text-right">Debit (₹)</th>
                    <th className="px-4 py-3 text-right">Credit (₹)</th>
                    <th className="px-4 py-3 text-right">Running Balance (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {studentLedger.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-400 font-sans">
                        No financial ledger entries posted yet.
                      </td>
                    </tr>
                  ) : (
                    studentLedger.map((entry: any) => (
                      <tr key={entry.id} className="hover:bg-slate-50 font-sans">
                        <td className="px-4 py-3 text-slate-500 font-mono">{entry.entry_date}</td>
                        <td className="px-4 py-3">
                          <Badge variant={entry.debit > 0 ? 'destructive' : 'success'}>
                            {entry.entry_type}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{entry.description}</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-800">
                          {entry.debit > 0 ? formatINR(entry.debit) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-emerald-700 font-semibold">
                          {entry.credit > 0 ? formatINR(entry.credit) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                          {formatINR(entry.running_balance)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab: Certificates */}
      {activeTab === 'certificates' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Course Completion Certificate</CardTitle>
              {canIssueCertificate && !certificate && isCertEligible && (
                <Button
                  variant="sap"
                  size="sm"
                  className="text-xs"
                  onClick={handleIssueCertificate}
                  disabled={isIssuingCert}
                >
                  {isIssuingCert ? 'Issuing...' : 'Issue Graduation Certificate'}
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {certMsg && (
                <div
                  className={`p-3 rounded-lg text-xs flex items-center space-x-2 ${
                    certMsg.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {certMsg.type === 'success' ? (
                    <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
                  )}
                  <span>{certMsg.text}</span>
                </div>
              )}

              {certificate ? (
                <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2">
                      <Award className="h-5 w-5 text-amber-600" />
                      <h4 className="font-bold text-slate-800 text-sm">{certificate.certificate_id}</h4>
                      <Badge variant="success" className="text-[10px]">Official Ledger Verified</Badge>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      Program: <span className="font-semibold text-slate-800">{certificate.course_name}</span> | Grade: <span className="font-bold text-amber-700">{certificate.grade}</span>
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Issued On: {formatDate(certificate.issue_date)} • Completion: {formatDate(certificate.completion_date || certificate.issue_date)}
                    </p>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Link href={`/certificate/verify/${certificate.certificate_id}`} target="_blank">
                      <Button variant="sap" size="sm" className="text-xs">
                        Public Verification Page &rarr;
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                    <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Certificate Issuance Eligibility Matrix
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between">
                        <div>
                          <p className="text-[11px] text-slate-500 font-medium">1. Attendance Standard (≥ 80%)</p>
                          <p className="text-sm font-bold text-slate-800 mt-0.5">{student.attendance_percentage}%</p>
                        </div>
                        <Badge variant={student.attendance_percentage >= 80 ? 'success' : 'destructive'} className="text-[10px]">
                          {student.attendance_percentage >= 80 ? 'Requirement Met ✓' : 'Below 80%'}
                        </Badge>
                      </div>

                      <div className="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between">
                        <div>
                          <p className="text-[11px] text-slate-500 font-medium">2. LMS Progress (≥ 80%)</p>
                          <p className="text-sm font-bold text-slate-800 mt-0.5">{student.course_progress}%</p>
                        </div>
                        <Badge variant={student.course_progress >= 80 ? 'success' : 'destructive'} className="text-[10px]">
                          {student.course_progress >= 80 ? 'Requirement Met ✓' : 'Below 80%'}
                        </Badge>
                      </div>

                      <div className="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between">
                        <div>
                          <p className="text-[11px] text-slate-500 font-medium">3. Fee Balance (₹0 Remaining)</p>
                          <p className="text-sm font-bold text-slate-800 mt-0.5">{formatINR(authoritativeFinancials.outstandingDue)}</p>
                        </div>
                        <Badge variant={authoritativeFinancials.outstandingDue <= 0 ? 'success' : 'destructive'} className="text-[10px]">
                          {authoritativeFinancials.outstandingDue <= 0 ? 'Financially Cleared ✓' : 'Fee Pending'}
                        </Badge>
                      </div>
                    </div>
                  </div>

                  {!isCertEligible ? (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs flex items-center space-x-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" />
                      <span>
                        Student does not yet meet all graduation criteria. All 3 thresholds (attendance &ge; 80%, syllabus &ge; 80%, and zero outstanding dues) must be satisfied.
                      </span>
                    </div>
                  ) : (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs flex items-center justify-between">
                      <div className="flex items-center space-x-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                        <span>All academic and financial eligibility criteria met! Student is eligible for certification.</span>
                      </div>
                      {canIssueCertificate && (
                        <Button
                          variant="sap"
                          size="sm"
                          className="text-xs"
                          onClick={handleIssueCertificate}
                          disabled={isIssuingCert}
                        >
                          {isIssuingCert ? 'Issuing...' : 'Issue Graduation Certificate'}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 10: Placement */}
      {activeTab === 'placement' && (
        <div className="space-y-6">
          <MoveToPlacementCard
            studentId={student.id}
            studentName={student.full_name}
            canTransfer={
              role === 'consultant' ||
              role === 'admin' ||
              role === 'super_admin' ||
              role === 'placement_coordinator'
            }
            onTransferred={() => void reloadData()}
          />
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle className="text-base">Placement Profile & Interview Readiness</CardTitle>
              <Link href={role === 'consultant' ? '/consultant/placement' : '/placement'}>
                <Button variant="outline" size="sm" className="text-xs">
                  Placement Workspace &rarr;
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
                <div>
                  <p className="text-slate-400 font-semibold text-[10px] uppercase">Placement Stage</p>
                  <Badge variant="default" className="mt-1">{placement?.placement_status || 'Not Started'}</Badge>
                </div>
                <div>
                  <p className="text-slate-400 font-semibold text-[10px] uppercase">Resume Status</p>
                  <Badge variant={placement?.resume_status === 'Reviewed & Approved' ? 'success' : 'warning'} className="mt-1">
                    {placement?.resume_status || 'Pending'}
                  </Badge>
                </div>
                <div>
                  <p className="text-slate-400 font-semibold text-[10px] uppercase">Tech Interview Score</p>
                  <p className="font-bold text-slate-800 text-sm mt-1">
                    {typeof placement?.technical_interview_score === 'number'
                      ? `${placement.technical_interview_score} / 100`
                      : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400 font-semibold text-[10px] uppercase">HR Interview Score</p>
                  <p className="font-bold text-slate-800 text-sm mt-1">
                    {typeof placement?.hr_interview_score === 'number'
                      ? `${placement.hr_interview_score} / 100`
                      : '—'}
                  </p>
                </div>
              </div>

              {placement?.skills && placement.skills.length > 0 && (
                <div className="pt-2">
                  <p className="text-[11px] font-semibold text-slate-600 mb-1.5">Verified Core Competencies & Skills:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {placement.skills.map((skill: string, idx: number) => (
                      <span key={idx} className="bg-blue-50 text-blue-700 border border-blue-200 text-[10px] px-2 py-0.5 rounded-md font-medium">
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Job Applications Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Applied Placement Opportunities</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Applied Date</th>
                    <th className="px-4 py-3">Company</th>
                    <th className="px-4 py-3">Job Role</th>
                    <th className="px-4 py-3">Application Status</th>
                    <th className="px-4 py-3">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(!jobApplications || jobApplications.length === 0) ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                        No job applications submitted yet.
                      </td>
                    </tr>
                  ) : (
                    jobApplications.map((app: any) => (
                      <tr key={app.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-slate-500">{formatDate(app.applied_at)}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">{app.company_name || 'SAP Partner Corp'}</td>
                        <td className="px-4 py-3 text-slate-700">{app.job_title || 'SAP Consultant'}</td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={
                              app.status === 'Selected'
                                ? 'success'
                                : app.status === 'Rejected'
                                ? 'destructive'
                                : app.status === 'Interview Scheduled'
                                ? 'info'
                                : 'default'
                            }
                            className="text-[10px]"
                          >
                            {app.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-slate-500">{app.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 11: Documents */}
      {activeTab === 'documents' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base">Submitted Student Documents & Verification</CardTitle>
            {onboardingCase && (
              <Link href={`/onboarding?search=${encodeURIComponent(student.admission_number || onboardingCase.case_number)}`}>
                <Button variant="outline" size="sm" className="text-xs">
                  Manage in Onboarding Workspace &rarr;
                </Button>
              </Link>
            )}
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {onboardingCase && onboardingCase.documents && onboardingCase.documents.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {onboardingCase.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="p-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between shadow-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-800 text-xs">{doc.name}</p>
                      <p className="text-[10px] text-slate-400 capitalize">{doc.doc_type.replace('_', ' ')}</p>
                      {doc.uploaded_at && (
                        <p className="text-[10px] text-slate-400">
                          Uploaded: {formatDate(doc.uploaded_at)}
                        </p>
                      )}
                      {doc.verified_by && (
                        <p className="text-[10px] text-emerald-700">
                          Verified by {doc.verified_by}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end space-y-1">
                      <Badge
                        variant={
                          doc.status === 'verified'
                            ? 'success'
                            : doc.status === 'rejected'
                            ? 'destructive'
                            : 'warning'
                        }
                        className="text-[10px] capitalize"
                      >
                        {doc.status}
                      </Badge>
                      {doc.file_url && (
                        <a
                          href={doc.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] text-blue-600 hover:underline flex items-center space-x-0.5"
                        >
                          <span>View Doc</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center space-y-3">
                <div className="h-12 w-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
                  <FileText className="h-6 w-6" />
                </div>
                <div className="max-w-md mx-auto">
                  <h4 className="font-semibold text-slate-700 text-sm">No Documents Uploaded Yet</h4>
                  <p className="text-xs text-slate-500 mt-1">
                    Identity proofs (Aadhaar/Passport), graduation certificates, and work experience documents have not been attached to this student record.
                  </p>
                </div>
                <div className="pt-2">
                  <Link href={onboardingCase ? `/onboarding?search=${encodeURIComponent(student.admission_number || onboardingCase.case_number)}` : '/onboarding'}>
                    <Button variant="sap" size="sm" className="text-xs">
                      Open Onboarding Upload Desk
                    </Button>
                  </Link>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Tab 12: Activity */}
      {activeTab === 'activity' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Student Timeline & Audit Log</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            {activityTimeline.length === 0 ? (
              <div className="py-8 text-center text-slate-400">
                No activity records found for this student.
              </div>
            ) : (
              activityTimeline.map((evt) => (
                <div key={evt.id} className="border-l-2 border-[#0A6ED1] pl-3 py-1 space-y-0.5">
                  <div className="flex items-center space-x-2 flex-wrap">
                    <span className="font-bold text-slate-800 text-xs">{evt.title}</span>
                    <Badge variant={evt.badgeVariant} className="text-[10px]">
                      {evt.badge}
                    </Badge>
                  </div>
                  <p className="text-slate-600 text-xs">{evt.description}</p>
                  <p className="text-slate-400 text-[10px]">{formatDateTime(evt.date)}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
      </>
      )}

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
              label="Discount Amount (₹) *"
              type="number"
              min="0"
              max={admission?.course_fee ?? feeAccount?.original_fee ?? authoritativeFinancials.totalPayable}
              value={editDiscountAmount}
              onChange={(e) => setEditDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
              required
            />

            <Input
              label="Discount Reason (Optional)"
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
                    setPayAmount(matchedFee ? matchedFee.outstanding_amount : 0);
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
                        {getServerValidityLabel(m)}{payServerType ? ` — ${formatINR(calculateServerFeeAmount(payServerType, m))}` : ''}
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
                    ? `(Auto-calculated — Course Due remains ${formatINR(authoritativeFinancials.outstandingDue)})`
                    : payFeeId === 'REJOINING_FEE'
                    ? `(Manual entry — Course Due remains ${formatINR(authoritativeFinancials.outstandingDue)})`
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
              <label className="font-semibold text-slate-700 block mb-1">Charges (₹) (Optional)</label>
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
            label="Payment Proof (Bank / UPI Slip or Counter Voucher) *"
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
              <p className="font-semibold">⚠️ Sales Submission Policy:</p>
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
              setHbActionMsg('Due date revised. Student moved to Hard Balance and Onboarding Team notified.');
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
            <Input type="date" value={reviseDueDate} onChange={(e) => setReviseDueDate(e.target.value)} required />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Reason (Optional)</label>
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
              {hbActionLoading ? 'Saving...' : 'Save & Move to Hard Balance'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Revoke Student Access Modal */}
      <Modal
        isOpen={isRevokeModalOpen}
        onClose={() => setIsRevokeModalOpen(false)}
        title="Revoke Student Portal Access"
        description="Immediately revokes student portal access and notifies Onboarding to remove from active checklist. Fees and academic records remain unchanged."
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
              setRevokeSuccessMsg('Student portal access revoked and Onboarding checklist removal task created.');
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
            <label className="font-semibold text-slate-700 block mb-1">Rejoin Date (Optional)</label>
            <Input
              type="date"
              value={revokePlannedRejoinDate}
              onChange={(e) => setRevokePlannedRejoinDate(e.target.value)}
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Note (Optional)</label>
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
            <p><span className="text-slate-500">Course:</span> <strong>{course?.course_name || student.course_name || '—'}</strong></p>
            <p><span className="text-slate-500">Institute:</span> <strong>{student.institute_name || '—'}</strong></p>
            <p><span className="text-slate-500">Existing Access Status:</span> <Badge variant="danger" className="text-[10px]">Revoked</Badge></p>
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Rejoin Date (Optional)</label>
            <Input
              type="date"
              value={actualRejoinDate}
              onChange={(e) => setActualRejoinDate(e.target.value)}
            />
          </div>
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Note (Optional)</label>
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
            <label className="font-semibold text-slate-700 block mb-1">Notes (Optional)</label>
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
            <label className="font-semibold text-slate-700 block mb-1">Closure Reason (Optional)</label>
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
            label="Alternate Mobile Number (Optional)"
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
              Student Photograph (Optional)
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
    </div>
  );
}
