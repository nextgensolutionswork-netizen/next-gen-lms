'use client';

import * as React from 'react';
import Image from 'next/image';
import { PaymentReferenceField } from '@/components/ui/payment-reference-input';
import {
  findPotentialDuplicatePayments,
  isValidPaymentReference,
  PAYMENT_REFERENCE_ERROR,
} from '@/lib/services/payment-entry-rules';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  BookOpen,
  PlayCircle,
  CheckCircle,
  Clock,
  Calendar,
  CreditCard,
  Award,
  Briefcase,
  FileText,
  User,
  ExternalLink,
  ChevronRight,
  ArrowLeft,
  Volume2,
  Video,
  Server,
  Key,
  GraduationCap,
  Copy,
  Check,
  Download,
  QrCode,
  CheckCircle2,
  Building,
  ShieldCheck,
  HelpCircle,
  MessageSquare,
  Send,
  PlusCircle,
  ChevronDown,
  LogOut,
  Paperclip,
  FileCheck,
  UploadCloud,
  Lock,
  AlertTriangle,
  AlertCircle,
  X,
  Receipt as ReceiptIcon,
  Printer,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input } from '@/components/ui/input';
import { FileUpload } from '@/components/ui/file-upload';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import {
  updateVideoProgress,
  getStudentCourseProgress,
  submitAssignment,
  isLessonUnlocked,
} from '@/lib/services/academics-service';
import {
  getSapAllocations,
  generateSapGuiShortcutContent,
  getEffectiveSapAllocationStatus,
  revealSapCredentials,
} from '@/lib/services/sap-lab-service';
import type { SapServerAllocation } from '@/types';
import { recordPaymentAtomic } from '@/lib/services/finance-service';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { getDoubts, createStudentDoubt, replyToDoubt } from '@/lib/services/doubt-service';
import { uploadStudentResume } from '@/lib/services/placement-service';
import { useRealtime } from '@/lib/hooks/use-realtime';
import {
  StudentDoubt,
  DoubtCategory,
  DoubtPriority,
  Assignment,
  AssignmentSubmission,
  Quiz,
  QuizAttempt,
  Payment,
  Receipt,
} from '@/types';
import { formatINR, formatDate, formatDateTime } from '@/lib/utils/formatters';
import { formatPaymentBankDetailsDisplay } from '@/lib/utils/bank-autofill';

const HlsVideoPlayer = dynamic(
  () => import('@/components/ui/hls-video-player').then((mod) => mod.HlsVideoPlayer),
  {
    ssr: false,
    loading: () => (
      <div className="aspect-video w-full bg-slate-900 rounded-xl flex items-center justify-center text-slate-400">
        <div className="flex flex-col items-center space-y-2">
          <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          <span className="text-sm">Loading player...</span>
        </div>
      </div>
    ),
  }
);

const QuizRunnerModal = dynamic(
  () => import('@/components/portal/quiz-runner-modal').then((mod) => mod.QuizRunnerModal),
  { ssr: false }
);

const StudentPlacementHub = dynamic(
  () => import('@/components/portal/student-placement-hub').then((mod) => mod.StudentPlacementHub),
  {
    ssr: false,
    loading: () => (
      <div className="p-8 text-center text-slate-500 bg-white border border-slate-200 rounded-xl animate-pulse">
        Loading placement hub...
      </div>
    ),
  }
);

const StudentPersonalTrainingPanel = dynamic(
  () => import('@/components/portal/student-personal-training-panel').then((mod) => mod.StudentPersonalTrainingPanel),
  {
    ssr: false,
    loading: () => (
      <div className="p-8 text-center text-slate-500 bg-white border border-slate-200 rounded-xl animate-pulse">
        Loading 1-on-1 Personal Training...
      </div>
    ),
  }
);

export default function StudentPortalPage() {
  const { user, logout } = useAuth();
  const mounted = React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const [activePortalTab, setActivePortalTab] = React.useState<'curriculum' | 'placement' | 'personal_training'>('curriculum');
  const student = React.useMemo(() => {
    if (!user) return null;
    const found = (store.students || []).find(
      (s) =>
        s.email?.toLowerCase() === user.email?.toLowerCase() ||
        s.id === user.id ||
        s.user_id === user.id
    );
    if (found) return found;
    // Only non-student administrative/trainer staff can preview store.students[0] in demo/dev mode
    if (user.role !== 'student' && store.students && store.students.length > 0) {
      return store.students[0];
    }
    return null;
  }, [user]);

  const studentEnrollment = student
    ? (store.placementEnrollments || []).find((e) => e.student_id === student.id)
    : undefined;
  const course = student?.course_id
    ? (store.courses || []).find((c) => c.id === student.course_id)
    : undefined;
  const modules = student?.course_id
    ? (store.modules || []).filter((m) => m.course_id === student.course_id)
    : [];
  const lessons = student?.course_id
    ? (store.lessons || []).filter((l) => l.course_id === student.course_id && l.is_published)
    : [];
  const feeAccount = student
    ? (store.feeAccounts || []).find((f) => f.student_id === student.id)
    : undefined;
  const payments = student
    ? (store.payments || []).filter((p) => p.student_id === student.id)
    : [];
  const assignments = student?.course_id
    ? (store.assignments || []).filter((a) => a.course_id === student.course_id)
    : [];
  const submissions = student
    ? (store.submissions || []).filter((s) => s.student_id === student.id)
    : [];
  const certificate = student
    ? (store.certificates || []).find((c) => c.student_id === student.id)
    : undefined;
  const sessions = student?.course_id
    ? (store.classSessions || []).filter((cs) => cs.course_id === student.course_id)
    : [];
  const placementProfile = student
    ? (store.placementProfiles || []).find((p) => p.student_id === student.id)
    : undefined;
  const [studentResumeUrl, setStudentResumeUrl] = React.useState<string>(
    placementProfile?.resume_url || (student as any)?.resume_url || ''
  );
  const [isResumeModalOpen, setIsResumeModalOpen] = React.useState(false);

  // Active Lesson for Video Player
  const sortedLessons = [...lessons].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));

  const [selectedLesson, setSelectedLesson] = React.useState<any>(null);
  const activeLesson = (selectedLesson && sortedLessons.some((l) => l.id === selectedLesson.id))
    ? selectedLesson
    : (sortedLessons[0] || null);
  const [videoPosition, setVideoPosition] = React.useState(0);
  const [videoDuration, setVideoDuration] = React.useState(2700); // 45 mins
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [courseProgress, setCourseProgress] = React.useState(student?.course_progress ?? 0);

  // Quizzes & Academic Assessments
  const courseQuizzes = (store.quizzes || []).filter((q) => q.course_id === student?.course_id);
  const [quizAttemptsList, setQuizAttemptsList] = React.useState<QuizAttempt[]>(
    (store.quizAttempts || []).filter((a) => a.student_id === student?.id)
  );
  const [selectedQuizForRunner, setSelectedQuizForRunner] = React.useState<Quiz | null>(null);
  const [isQuizModalOpen, setIsQuizModalOpen] = React.useState(false);

  // Lesson Prerequisite Toast Notice
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);
  const [paymentsList, setPaymentsList] = React.useState(
    (store.payments || []).filter((p) => p.student_id === student?.id)
  );
  const [outstandingAmount, setOutstandingAmount] = React.useState(student?.outstanding_amount ?? 0);
  const [paidAmount, setPaidAmount] = React.useState(student?.paid_amount ?? 0);
  const [isPayModalOpen, setIsPayModalOpen] = React.useState(false);
  const [payAmount, setPayAmount] = React.useState(10000);
  const [payMode, setPayMode] = React.useState<'UPI' | 'Card' | 'Net Banking'>('UPI');
  const [upiId, setUpiId] = React.useState('amit.gupta@okaxis');
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [successReceipt, setSuccessReceipt] = React.useState<any>(null);
  const [payType, setPayType] = React.useState<'online' | 'offline'>('online');
  const [offlineTxnRef, setOfflineTxnRef] = React.useState('');
  const [offlineDate, setOfflineDate] = React.useState(new Date().toISOString().slice(0, 10));
  const [offlineNotes, setOfflineNotes] = React.useState('');
  const [offlineSubmittedMsg, setOfflineSubmittedMsg] = React.useState<string | null>(null);

  // In-Portal Fee Receipt Viewer Modal state
  const [selectedReceiptForModal, setSelectedReceiptForModal] = React.useState<{
    id: string;
    receipt_number: string;
    student_name: string;
    student_email?: string;
    admission_number: string;
    course_name: string;
    payment_amount: number;
    payment_mode: string;
    transaction_reference?: string;
    payment_date: string;
    remaining_balance: number;
    authorized_by: string;
  } | null>(null);

  const handleOpenReceiptModal = (p: Payment, r?: Receipt) => {
    setSelectedReceiptForModal({
      id: r?.id || p.id,
      receipt_number: r?.receipt_number || p.receipt_number || `REC-${p.id.slice(-6)}`,
      student_name: r?.student_name || student?.full_name || 'Enrolled Student',
      student_email: r?.student_email || student?.email,
      admission_number: r?.admission_number || student?.admission_number || student?.student_code || 'N/A',
      course_name: r?.course_name || p.course_name || student?.course_name || 'SAP Enterprise Program',
      payment_amount: r?.payment_amount ?? p.amount ?? 0,
      payment_mode: r?.payment_mode || p.payment_mode || 'UPI',
      transaction_reference: r?.transaction_reference || p.transaction_reference || 'N/A',
      payment_date: r?.payment_date || p.payment_date || new Date().toISOString(),
      remaining_balance: r?.remaining_balance ?? student?.outstanding_amount ?? 0,
      authorized_by: r?.authorized_by || 'Finance & Accounts Office',
    });
  };

  // Student Doubts & Academic Support
  const [doubtsList, setDoubtsList] = React.useState<StudentDoubt[]>([]);
  const [expandedDoubtId, setExpandedDoubtId] = React.useState<string | null>('dbt-01');
  const [isAskModalOpen, setIsAskModalOpen] = React.useState(false);
  const [doubtTitle, setDoubtTitle] = React.useState('');
  const [doubtCategory, setDoubtCategory] = React.useState<DoubtCategory>('SAP Configuration');
  const [doubtPriority, setDoubtPriority] = React.useState<DoubtPriority>('Medium');
  const [doubtSapTcode, setDoubtSapTcode] = React.useState('');
  const [doubtDescription, setDoubtDescription] = React.useState('');
  const [doubtAttachmentUrl, setDoubtAttachmentUrl] = React.useState('');
  const [isSubmittingDoubt, setIsSubmittingDoubt] = React.useState(false);
  const [replyText, setReplyText] = React.useState('');
  const [replyAttachmentUrl, setReplyAttachmentUrl] = React.useState('');
  const [isReplying, setIsReplying] = React.useState(false);

  // Homework Submissions Desk
  const [submissionsList, setSubmissionsList] = React.useState<AssignmentSubmission[]>(
    (store.submissions || []).filter((s) => s.student_id === student?.id)
  );
  const [activeAssignmentToSubmit, setActiveAssignmentToSubmit] = React.useState<Assignment | null>(null);
  const [homeworkText, setHomeworkText] = React.useState('');
  const [homeworkFileUrl, setHomeworkFileUrl] = React.useState('');
  const [isSubmittingHomework, setIsSubmittingHomework] = React.useState(false);

  const handleSubmitHomework = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAssignmentToSubmit || !student) return;
    setIsSubmittingHomework(true);
    try {
      const sub = await submitAssignment(
        activeAssignmentToSubmit.id,
        student.id,
        homeworkText.trim() || 'Attached homework file submission',
        homeworkFileUrl || undefined
      );
      setSubmissionsList((prev) => {
        const filtered = prev.filter((s) => s.assignment_id !== activeAssignmentToSubmit.id);
        return [sub, ...filtered];
      });
      setActiveAssignmentToSubmit(null);
      setHomeworkText('');
      setHomeworkFileUrl('');
    } catch (err: any) {
      alert(err.message || 'Failed to submit homework');
    } finally {
      setIsSubmittingHomework(false);
    }
  };

  const studentId = student?.id;
  const fetchStudentDoubts = React.useCallback(async () => {
    if (!studentId) return;
    const list = await getDoubts({ student_id: studentId });
    setDoubtsList(list);
    if (list.length > 0) {
      setExpandedDoubtId((current) => current || list[0].id);
    }
  }, [studentId]);

  React.useEffect(() => {
    void (async () => {
      await fetchStudentDoubts();
    })();
  }, [fetchStudentDoubts]);

  // Realtime Live Stream for Student Helpdesk
  const { isConnected: isRealtimeConnected } = useRealtime({
    topics: student ? ['doubts', `doubt:${expandedDoubtId || ''}`, `notifications:${student.user_id || student.id}`] : [],
    onEvent: (event) => {
      if (event.event === 'doubt_reply') {
        const { doubtId, message, status } = event.payload;
        setDoubtsList((prevList) =>
          prevList.map((d) =>
            d.id === doubtId
              ? {
                  ...d,
                  status: status || d.status,
                  messages: d.messages.some((m) => m.id === message.id)
                    ? d.messages
                    : [...d.messages, message],
                }
              : d
          )
        );
      } else if (event.event === 'doubt_resolved') {
        const { doubtId } = event.payload;
        setDoubtsList((prevList) =>
          prevList.map((d) => (d.id === doubtId ? { ...d, status: 'Resolved' } : d))
        );
      }
    },
  });

  const handleAskDoubtSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!student || !doubtTitle.trim() || !doubtDescription.trim()) return;
    setIsSubmittingDoubt(true);
    try {
      const created = await createStudentDoubt(
        {
          student_id: student.id,
          title: doubtTitle.trim(),
          description: doubtDescription.trim(),
          category: doubtCategory,
          priority: doubtPriority,
          sap_tcode: doubtSapTcode.trim() ? doubtSapTcode.trim() : undefined,
          attachment_url: doubtAttachmentUrl || undefined,
        },
        student.user_id || student.id
      );
      setDoubtTitle('');
      setDoubtDescription('');
      setDoubtSapTcode('');
      setDoubtAttachmentUrl('');
      setIsAskModalOpen(false);
      await fetchStudentDoubts();
      setExpandedDoubtId(created.id);
    } catch (err: any) {
      alert(err.message || 'Error submitting doubt ticket');
    } finally {
      setIsSubmittingDoubt(false);
    }
  };

  const handleSendStudentReply = async (doubtId: string) => {
    if (!student || (!replyText.trim() && !replyAttachmentUrl)) return;
    setIsReplying(true);
    try {
      await replyToDoubt(
        doubtId,
        replyText.trim() || 'Attachment shared:',
        student.user_id || student.id,
        'student',
        student.full_name,
        replyAttachmentUrl || undefined
      );
      setReplyText('');
      setReplyAttachmentUrl('');
      await fetchStudentDoubts();
    } catch (err: any) {
      alert(err.message || 'Error posting reply');
    } finally {
      setIsReplying(false);
    }
  };

  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined') return resolve(false);
      if ((window as any).Razorpay) return resolve(true);
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const verifyAndCompletePayment = async (payload: {
    order_id: string;
    payment_id: string;
    signature: string;
    student_id: string;
    course_id: string;
    fee_account_id: string;
    amount: number;
  }) => {
    setIsProcessing(true);
    try {
      const verifyRes = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const verifyData = await verifyRes.json();
      if (!verifyData.success) {
        throw new Error(verifyData.error || 'Payment signature verification failed');
      }

      setOutstandingAmount(verifyData.feeAccount.outstanding_amount);
      setPaidAmount(verifyData.feeAccount.paid_amount);
      if (student?.id) {
        setPaymentsList([...store.payments.filter((p) => p.student_id === student.id)]);
      }
      setSuccessReceipt(verifyData.receipt);
    } catch (err: any) {
      alert(err.message || 'Payment verification failed');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleOnlinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!student || !feeAccount || payAmount <= 0) return;
    setIsProcessing(true);
    try {
      const chargeAmount = Math.min(payAmount, outstandingAmount);

      // 1. Create order on Payment Gateway API
      const orderRes = await fetch('/api/payments/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: chargeAmount,
          currency: 'INR',
          student_id: student.id,
          course_id: student.course_id,
          fee_account_id: feeAccount.id,
          student_name: student.full_name,
          student_email: student.email,
          notes: {
            pay_mode: payMode,
            source: 'student_portal',
          },
        }),
      });

      const orderData = await orderRes.json();
      if (!orderData.success) {
        throw new Error(orderData.error || 'Failed to initialize payment gateway order');
      }

      // 2. Load Razorpay Checkout Script and open modal
      const isLoaded = await loadRazorpayScript();
      if (isLoaded && typeof (window as any).Razorpay !== 'undefined') {
        const options = {
          key: orderData.order.key_id,
          amount: orderData.order.amount,
          currency: orderData.order.currency || 'INR',
          name: 'Next-Gen ERP Solutions',
          description: `Tuition Fee Payment — ${student.course_name}`,
          order_id: orderData.order.order_id,
          prefill: {
            name: student.full_name,
            email: student.email,
            contact: student.phone,
          },
          theme: {
            color: '#0A6ED1',
          },
          modal: {
            ondismiss: () => {
              setIsProcessing(false);
            },
          },
          handler: async function (response: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) {
            await verifyAndCompletePayment({
              order_id: response.razorpay_order_id || orderData.order.order_id,
              payment_id: response.razorpay_payment_id,
              signature: response.razorpay_signature,
              student_id: student.id,
              course_id: student.course_id,
              fee_account_id: feeAccount.id,
              amount: chargeAmount,
            });
          },
        };

        const rzp = new (window as any).Razorpay(options);
        rzp.on('payment.failed', function (resp: any) {
          alert(`Payment Failed: ${resp.error?.description || 'Gateway transaction declined'}`);
          setIsProcessing(false);
        });
        rzp.open();
      } else {
        throw new Error(
          'Online payment checkout script could not be loaded. Please refresh or submit your UPI/Bank transfer receipt offline for verification.'
        );
      }
    } catch (err: any) {
      alert(err.message || 'Payment processing error');
      setIsProcessing(false);
    }
  };

  const handleOfflinePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!student || payAmount <= 0) return;
    if (!isValidPaymentReference(offlineTxnRef)) {
      alert(PAYMENT_REFERENCE_ERROR);
      return;
    }
    setIsProcessing(true);
    try {
      const targetFee =
        (store.studentFees || []).find(
          (f) => f.student_id === student.id && f.approval_status === 'Approved' && f.outstanding_amount > 0
        ) ||
        (store.studentFees || []).find((f) => f.student_id === student.id);

      if (!targetFee) {
        throw new Error('No active fee record found for payment allocation.');
      }

      const rec = feeWorkflowService.recordPayment(
        {
          fee_id: targetFee.id,
          amount_paid: Math.min(payAmount, outstandingAmount > 0 ? outstandingAmount : payAmount),
          payment_mode: payMode === 'UPI' ? 'UPI' : payMode === 'Card' ? 'Card' : 'Bank Transfer',
          transaction_reference: offlineTxnRef.trim(),
          payment_date: offlineDate,
          notes: offlineNotes.trim() || 'Direct bank/UPI transfer submitted by student',
        },
        student.user_id || student.id,
        'student'
      );

      // Store persistence without render-time dual-ledger reconciliation
      store.persist();

      setPaymentsList([...(store.payments || []).filter((p) => p.student_id === student.id)]);
      setOfflineSubmittedMsg(
        `Payment record of ${formatINR(rec.amount_paid)} submitted successfully!\n\nStatus: Pending Verification.\nOur admissions counsellor will review the transaction details (${rec.transaction_reference || 'N/A'}), and the accountant will approve it to issue your official payment receipt.`
      );
      setOfflineTxnRef('');
      setOfflineNotes('');
    } catch (err: any) {
      alert(err.message || 'Failed to submit payment details');
    } finally {
      setIsProcessing(false);
    }
  };

  const [portalSapAllocations, setPortalSapAllocations] = React.useState<SapServerAllocation[]>(() =>
    (store.sapAllocations || []).filter((a) => a.student_id === student?.id)
  );

  React.useEffect(() => {
    if (!student?.id) return;
    let active = true;
    void getSapAllocations()
      .then((rows) => {
        if (!active) return;
        setPortalSapAllocations(rows.filter((a) => a.student_id === student.id));
      })
      .catch(() => {
        if (!active) return;
        setPortalSapAllocations((store.sapAllocations || []).filter((a) => a.student_id === student.id));
      });
    return () => {
      active = false;
    };
  }, [student?.id]);

  const sapAllocations = React.useMemo(() => {
    const list = portalSapAllocations.length > 0
      ? portalSapAllocations
      : (store.sapAllocations || []).filter((a) => a.student_id === student?.id);
    return [...list].sort((a, b) => {
      const aRank = a.server_type === 'SAP_ECC' ? 0 : 1;
      const bRank = b.server_type === 'SAP_ECC' ? 0 : 1;
      return aRank - bRank;
    });
  }, [portalSapAllocations, student?.id]);

  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [revealedSapPasswords, setRevealedSapPasswords] = React.useState<Record<string, string>>({});
  const [nowMs] = React.useState(() => Date.now());

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handlePortalRevealOrCopyPassword = async (alloc: SapServerAllocation, copyOnly = false) => {
    const eff = getEffectiveSapAllocationStatus(alloc);
    if (eff !== 'Active' || alloc.provisioning_status !== 'provisioned') {
      setToastMessage('Credentials are available only for active, provisioned, and unexpired SAP allocations.');
      return;
    }
    try {
      if (!copyOnly && revealedSapPasswords[alloc.id]) {
        setRevealedSapPasswords((prev) => {
          const next = { ...prev };
          delete next[alloc.id];
          return next;
        });
        return;
      }
      const creds = await revealSapCredentials(alloc.id);
      if (copyOnly) {
        handleCopy(creds.sap_password, `portal-pwd-${alloc.id}`);
      } else {
        setRevealedSapPasswords((prev) => ({ ...prev, [alloc.id]: creds.sap_password }));
      }
    } catch (err: any) {
      setToastMessage(err?.message || 'Unable to retrieve SAP password');
    }
  };

  const handleDownloadShortcut = (alloc: SapServerAllocation) => {
    const eff = getEffectiveSapAllocationStatus(alloc);
    if (eff !== 'Active' || alloc.provisioning_status !== 'provisioned') return;
    const content = generateSapGuiShortcutContent(alloc);
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${alloc.sid}_${alloc.sap_user_id}.sap`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleLessonSelect = (les: any, isLocked: boolean = false) => {
    if (isLocked) {
      setToastMessage('Please complete previous lesson first');
      return;
    }
    setSelectedLesson(les);
    const existingProgress = student
      ? (store.lessonProgress || []).find(
          (lp) => lp.student_id === student.id && lp.lesson_id === les.id
        )
      : null;
    setVideoPosition(existingProgress?.last_watched_seconds || 0);
  };

  if (!mounted) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="flex flex-col items-center space-y-4">
          <div className="w-10 h-10 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-sm text-slate-300 font-medium">Loading Learning Portal...</p>
        </div>
      </div>
    );
  }

  if (!student) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <Card className="max-w-md w-full bg-slate-900 border-slate-800 text-white p-6 text-center space-y-4">
          <div className="h-14 w-14 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold">No Active Enrollment Found</h2>
          <p className="text-xs text-slate-300">
            Your user account is not currently associated with an active student enrollment. If you recently registered or enrolled, please contact admissions or administrative support to activate your portal.
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Button variant="outline" size="sm" onClick={() => logout()} className="text-xs text-slate-300 border-slate-700 hover:bg-slate-800">
              Sign Out
            </Button>
            <Link href="/login">
              <Button variant="sap" size="sm" className="text-xs">
                Back to Login
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      {/* Student Portal Navigation Bar */}
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            {user?.role && user.role !== 'student' && (
              <Link href="/dashboard" className="text-slate-400 hover:text-white mr-2" title="Return to Admin Panel">
                <ArrowLeft className="h-4 w-4" />
              </Link>
            )}
            <div className="h-9 w-9 rounded-lg bg-[#0A6ED1] flex items-center justify-center font-bold text-white text-base shadow">
              SAP
            </div>
            <div>
              <h1 className="font-bold text-sm tracking-wide text-white leading-tight">Student Learning Portal</h1>
              <p className="text-[10px] text-blue-300">Next-Gen ERP Solutions</p>
            </div>
          </div>

          <div className="flex items-center space-x-3 text-xs">
            <span className="hidden sm:inline-block text-slate-300">
              Welcome back, <strong className="text-white">{student.full_name}</strong> ({student.student_code})
            </span>
            {user?.role && user.role !== 'student' && (
              <Link href="/dashboard">
                <Button variant="outline" size="sm" className="text-xs bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700">
                  Staff Admin Panel
                </Button>
              </Link>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => logout()}
              className="text-xs bg-slate-800 text-red-300 border-slate-700 hover:bg-red-950/60 hover:text-red-200 hover:border-red-800 flex items-center space-x-1.5"
              title="Sign out of student account"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Student Navigation Sub-Bar */}
      <div className="bg-slate-900 border-b border-slate-800 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center space-x-2 py-2.5">
          <button
            onClick={() => setActivePortalTab('curriculum')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-2 transition-all ${
              activePortalTab === 'curriculum'
                ? 'bg-[#0A6ED1] text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Learning & Curriculum</span>
          </button>

          <button
            onClick={() => setActivePortalTab('placement')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-2 transition-all ${
              activePortalTab === 'placement'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Briefcase className="h-4 w-4 text-purple-400" />
            <span>Placement Support</span>
            {studentEnrollment ? (
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                  studentEnrollment.is_placement_eligible
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-purple-500/20 text-purple-200 border border-purple-500/30'
                }`}
              >
                {studentEnrollment.enrollment_status}
              </span>
            ) : (
              <span className="text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded font-bold">
                Enroll for Placement
              </span>
            )}
          </button>

          <button
            onClick={() => setActivePortalTab('personal_training')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-2 transition-all ${
              activePortalTab === 'personal_training'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
            }`}
          >
            <GraduationCap className="h-4 w-4 text-sky-400" />
            <span>1-on-1 Personal Training</span>
          </button>
        </div>
      </div>

      {/* Main Student Dashboard Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {/* Welcome Banner */}
        <div className="rounded-2xl bg-gradient-to-r from-blue-900 via-indigo-950 to-slate-950 text-white p-6 md:p-8 shadow-md">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <span className="text-xs font-semibold text-blue-300 uppercase tracking-wider">
                Active Enrolled Program
              </span>
              <h2 className="text-2xl md:text-3xl font-extrabold mt-1">{course?.course_name}</h2>
              <p className="text-xs text-slate-300 mt-1">Batch: {student.batch_name} | Faculty: {student.trainer_name}</p>
            </div>

            <div className="flex items-center space-x-4 bg-white/10 p-4 rounded-xl border border-white/15">
              <div>
                <p className="text-[10px] uppercase font-bold text-blue-200">Overall Course Progress</p>
                <div className="flex items-baseline space-x-2 mt-0.5">
                  <span className="text-3xl font-black text-white">{courseProgress}%</span>
                  <span className="text-xs text-emerald-300 font-semibold">On Track</span>
                </div>
                <div className="w-36 bg-white/20 h-2 rounded-full overflow-hidden mt-1.5">
                  <div className="bg-[#10B981] h-full transition-all duration-300" style={{ width: `${courseProgress}%` }} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Quick KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="p-4 border-l-4 border-l-blue-600">
            <p className="text-[10px] font-bold text-slate-400 uppercase">Class Attendance</p>
            <h3 className="text-xl font-bold text-slate-800 mt-1">{student.attendance_percentage}%</h3>
            <p className="text-[11px] text-emerald-600 font-medium">Benchmark: 80%</p>
          </Card>

          <Card className="p-4 border-l-4 border-l-emerald-600">
            <p className="text-[10px] font-bold text-slate-400 uppercase">Assignments Graded</p>
            <h3 className="text-xl font-bold text-slate-800 mt-1">{submissionsList.length} / {assignments.length}</h3>
            <p className="text-[11px] text-slate-500 font-medium">Avg Score: 95/100</p>
          </Card>

          <Card className="p-4 border-l-4 border-l-amber-500 flex flex-col justify-between">
            <div>
              <p className="text-[10px] font-bold text-slate-400 uppercase">Outstanding Fee Due</p>
              <h3 className="text-xl font-bold text-amber-700 mt-1">{formatINR(outstandingAmount)}</h3>
              <p className="text-[11px] text-slate-500 font-medium">Paid: {formatINR(paidAmount)}</p>
            </div>
            {outstandingAmount > 0 && (
              <Button
                variant="sap"
                size="sm"
                onClick={() => {
                  setSuccessReceipt(null);
                  setIsPayModalOpen(true);
                }}
                className="mt-2 text-[11px] py-1 h-7 bg-amber-600 hover:bg-amber-700 w-full"
              >
                Pay Online (UPI / Card)
              </Button>
            )}
          </Card>

          <Card
            className="p-4 border-l-4 border-l-purple-600 flex flex-col justify-between cursor-pointer hover:shadow-md transition-shadow"
            onClick={() => setActivePortalTab('placement')}
          >
            <div>
              <p className="text-[10px] font-bold text-slate-400 uppercase">Placement & Career</p>
              <h3 className="text-xl font-bold text-purple-900 mt-1">
                {studentEnrollment?.enrollment_status || 'Not Enrolled'}
              </h3>
              <p className="text-[11px] text-purple-600 font-medium">
                {studentEnrollment
                  ? studentEnrollment.is_placement_eligible
                    ? 'Placement Eligible ✓'
                    : 'Action Pending'
                  : 'Enroll for Placement Support'}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                setActivePortalTab('placement');
              }}
              className="mt-2 text-[11px] py-1 h-7 border-purple-200 text-purple-700 hover:bg-purple-50 w-full flex items-center justify-center space-x-1"
            >
              <Briefcase className="h-3 w-3" />
              <span>{studentEnrollment ? 'Placement Hub' : 'Enroll for Placement'}</span>
            </Button>
          </Card>
        </div>

        {activePortalTab === 'placement' ? (
          <StudentPlacementHub
            student={student}
            onOpenResumeModal={() => setIsResumeModalOpen(true)}
          />
        ) : activePortalTab === 'personal_training' ? (
          <StudentPersonalTrainingPanel />
        ) : (
          <>
        {/* LMS Interactive Video Player & Lesson Curriculum Section */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Video Player Column */}
          <div className="lg:col-span-2 space-y-4">
            {!activeLesson ? (
              <Card className="overflow-hidden shadow-md border-slate-200">
                <div className="bg-slate-900 text-white aspect-video flex flex-col items-center justify-center p-8 text-center">
                  <PlayCircle className="h-14 w-14 text-slate-600 mb-3" />
                  <h4 className="text-base font-semibold text-slate-200">No Video Lessons Available</h4>
                  <p className="text-xs text-slate-400 mt-1 max-w-md">
                    There are currently no published video lectures for this course curriculum. Please check back later or consult your batch trainer.
                  </p>
                </div>
                <CardContent className="p-5">
                  <p className="text-xs text-slate-500">
                    Course curriculum modules will appear here as soon as your trainer publishes lecture content.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <Card className="overflow-hidden shadow-md border-slate-200">
                {/* Dynamic Watermarked HLS Video Player */}
                <HlsVideoPlayer
                  src={
                    activeLesson?.content_url ||
                    'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
                  }
                  title={activeLesson?.title || 'Course Lecture'}
                  student={{
                    id: student?.id || '',
                    full_name: student?.full_name || 'Student',
                    admission_number: student?.admission_number || '',
                    student_code: student?.student_code || '',
                    email: student?.email || '',
                    phone: student?.phone || '',
                    ip: '103.24.120.45',
                  }}
                  initialPosition={videoPosition}
                  onProgress={async (currTime, dur, pct) => {
                    setVideoPosition(currTime);
                    setVideoDuration(dur);
                    if (activeLesson?.id && student?.id && (Math.floor(currTime) % 5 === 0 || pct >= 90)) {
                      await updateVideoProgress(
                        student.id,
                        activeLesson.id,
                        student.course_id || activeLesson.course_id || '',
                        Math.floor(currTime),
                        Math.floor(dur)
                      );
                      if (student.course_id) {
                        const updated = await getStudentCourseProgress(student.id, student.course_id);
                        setCourseProgress(updated.overallProgress);
                      }
                    }
                  }}
                  onComplete={async () => {
                    if (activeLesson?.id && student?.id) {
                      await updateVideoProgress(
                        student.id,
                        activeLesson.id,
                        student.course_id || activeLesson.course_id || '',
                        Math.floor(videoDuration),
                        Math.floor(videoDuration)
                      );
                      if (student.course_id) {
                        const updated = await getStudentCourseProgress(student.id, student.course_id);
                        setCourseProgress(updated.overallProgress);
                      }
                    }
                  }}
                />

                <CardContent className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">{activeLesson?.title || 'Course Lecture'}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Duration: {activeLesson?.duration_minutes ?? 0} Minutes | Module: Enterprise Structure
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Badge variant="success">Published</Badge>
                    </div>
                  </div>
                  {activeLesson?.text_content && (
                    <div className="p-3 bg-slate-50 rounded-lg text-xs text-slate-700 leading-relaxed border border-slate-100">
                      <p className="font-bold text-slate-800 mb-1">Lesson Brief:</p>
                      {activeLesson.text_content}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          {/* Course Playlist / Curriculum Sidebar */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Course Syllabus & Lessons</CardTitle>
              </CardHeader>
              <CardContent className="p-3 space-y-2 max-h-[500px] overflow-y-auto">
                {sortedLessons.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    No curriculum lessons published yet for this course.
                  </div>
                ) : (
                  sortedLessons.map((les, idx) => {
                  if (!les) return null;
                  const prog = student?.id ? (store.lessonProgress || []).find(
                    (lp) => lp.student_id === student.id && lp.lesson_id === les.id
                  ) : null;
                  const isCompleted = Boolean(
                    prog &&
                      (prog.is_completed === true ||
                        (typeof prog.completed_percentage === 'number' && prog.completed_percentage >= 90))
                  );
                  const isSelected = activeLesson?.id === les.id;
                  const isUnlocked = isLessonUnlocked(idx, sortedLessons, student?.id || '', store.lessonProgress);
                  const isLocked = !isUnlocked;

                  return (
                    <div
                      key={les.id}
                      onClick={() => handleLessonSelect(les, isLocked)}
                      title={isLocked ? 'Please complete previous lesson first' : undefined}
                      className={`p-3 rounded-xl border transition-all text-xs flex items-center justify-between ${
                        isLocked
                          ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-75'
                          : isSelected
                          ? 'bg-blue-50 border-[#0A6ED1] shadow-xs cursor-pointer'
                          : 'bg-white border-slate-200 hover:border-slate-300 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center space-x-2.5 overflow-hidden">
                        {isLocked ? (
                          <Lock className="h-4 w-4 text-slate-400 shrink-0" />
                        ) : isCompleted ? (
                          <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                        ) : (
                          <PlayCircle className="h-4 w-4 text-blue-600 flex-shrink-0" />
                        )}
                        <div className="truncate">
                          <div className="flex items-center space-x-1.5">
                            <p
                              className={`font-semibold truncate ${
                                isLocked ? 'text-slate-400' : isSelected ? 'text-[#0A6ED1]' : 'text-slate-800'
                              }`}
                            >
                              {les.title}
                            </p>
                            {isLocked && <Lock className="h-3 w-3 text-slate-400 shrink-0 inline" />}
                          </div>
                          <p className="text-[10px] text-slate-400">{les.duration_minutes} mins</p>
                        </div>
                      </div>
                      {isLocked ? (
                        <span className="text-[10px] font-bold text-slate-500 bg-slate-200 px-1.5 py-0.5 rounded flex items-center space-x-0.5">
                          <Lock className="h-2.5 w-2.5" />
                          <span>Locked</span>
                        </span>
                      ) : isCompleted ? (
                        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                          Done
                        </span>
                      ) : null}
                    </div>
                  );
                }))}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Classes & Assignments Two-Column Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Today's & Upcoming Classes */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Scheduled Live Classes & Labs</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-slate-100 text-xs">
                {sessions.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No scheduled live classes or labs for your batch at this time.
                  </div>
                ) : (
                  sessions.map((sess) => (
                  <div key={sess.id} className="p-4 flex items-center justify-between hover:bg-slate-50">
                    <div>
                      <h4 className="font-bold text-slate-800">{sess.topic}</h4>
                      <p className="text-slate-500 mt-0.5">
                        {formatDate(sess.session_date)} ({sess.start_time} - {sess.end_time})
                      </p>
                      <p className="text-[11px] text-blue-600 font-medium mt-0.5">Faculty: {sess.trainer_name}</p>
                    </div>
                    {sess.meeting_link && (
                      <a href={sess.meeting_link} target="_blank" rel="noreferrer">
                        <Button variant="sap" size="sm" className="text-xs px-2.5 py-1">
                          Join Live
                        </Button>
                      </a>
                    )}
                  </div>
                )))}
              </div>
            </CardContent>
          </Card>

          {/* Recent Payments & Receipts */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">My Fee Receipts</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="divide-y divide-slate-100 text-xs">
                {paymentsList.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    No fee payment records found.
                  </div>
                ) : (
                  paymentsList.map((p) => {
                    const r = (store.receipts || []).find((rec) => rec.payment_id === p.id);
                    const isPending = p.status === 'Pending' || p.receipt_number === 'PENDING-VERIFY';
                    const isFailed = p.status === 'Failed';
                    return (
                      <div key={p.id} className="p-4 flex items-center justify-between hover:bg-slate-50">
                        <div>
                          <div className="flex items-center space-x-2">
                            <p className="font-bold text-blue-600">
                              {isPending ? 'Payment Reference (Under Review)' : p.receipt_number}
                            </p>
                            {isPending ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                                Pending Approval
                              </span>
                            ) : isFailed ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-800 border border-rose-200">
                                Rejected
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                Verified
                              </span>
                            )}
                          </div>
                          <p className="text-slate-500 mt-0.5">
                            Date: {formatDate(p.payment_date)} | Mode: {p.payment_mode}
                            {(p.our_bank_account_name || p.verified_our_bank_account_name || p.payment_mode === 'Cash') &&
                              ` | Bank: ${formatPaymentBankDetailsDisplay(p)}`}
                          </p>
                          <p className="font-bold text-emerald-600 mt-0.5">{formatINR(p.amount)}</p>
                          {isPending && (
                            <p className="text-[11px] text-amber-700 mt-0.5">
                              Payment submitted. Our accounts team will verify bank credit and issue the official payment receipt.
                            </p>
                          )}
                        </div>
                        {!isPending && !isFailed && (
                          <div className="flex items-center space-x-1.5">
                            <a
                              href={`/api/receipts/${r?.id || p.id}/pdf?download=true`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Button variant="sap" size="sm" className="text-xs px-2.5 py-1 flex items-center space-x-1 shadow-xs">
                                <Download className="h-3 w-3" />
                                <span>PDF</span>
                              </Button>
                            </a>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenReceiptModal(p, r)}
                              className="text-xs px-2.5 py-1 flex items-center space-x-1"
                            >
                              <ReceiptIcon className="h-3 w-3 text-slate-500" />
                              <span>View</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* SAP GUI Practice Sandbox Access (Separate ECC & S/4HANA Entitlements) */}
        {sapAllocations.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {sapAllocations.map((alloc) => {
              const effStatus = getEffectiveSapAllocationStatus(alloc);
              const isProvisionedActive = effStatus === 'Active' && alloc.provisioning_status === 'provisioned';
              const isPending = effStatus === 'Pending Allocation' || alloc.provisioning_status !== 'provisioned';
              const isRevokedOrSuspended = effStatus === 'Revoked' || effStatus === 'Suspended' || effStatus === 'Cancelled';
              const remainingDays =
                isProvisionedActive && alloc.valid_to
                  ? Math.max(0, Math.ceil((new Date(`${alloc.valid_to}T23:59:59`).getTime() - nowMs) / 86400000))
                  : 0;
              const isEcc = alloc.server_type === 'SAP_ECC' || alloc.sid === 'DEV';
              const serverTitle = isEcc ? 'SAP ECC 6.0 Sandbox' : 'SAP S/4HANA Sandbox';
              const renewalRuleText = isEcc ? '₹1,000 for 3 Months (ECC)' : '₹1,000 for 1 Month (S/4HANA)';
              const freeEntitlementText = isEcc ? '3 Months Complimentary' : '1 Month Complimentary';
              const allocPayments = (store.studentPayments || []).filter(
                (p) =>
                  p.student_id === student?.id &&
                  p.payment_category === 'SERVER_FEE' &&
                  (alloc.applied_payment_ids?.includes(p.id) ||
                    (alloc.server_type && p.server_type === alloc.server_type))
              );
              const revealedPwd = revealedSapPasswords[alloc.id] || null;

              const headerGrad = isProvisionedActive
                ? 'bg-gradient-to-r from-blue-900 to-indigo-950'
                : isRevokedOrSuspended
                ? 'bg-gradient-to-r from-rose-950 via-slate-900 to-stone-900'
                : isPending
                ? 'bg-gradient-to-r from-slate-800 to-slate-900'
                : 'bg-gradient-to-r from-amber-950 via-slate-900 to-stone-900';

              return (
                <Card
                  key={alloc.id}
                  className={`border-2 shadow-sm overflow-hidden ${
                    isProvisionedActive
                      ? 'border-[#0A6ED1]/40'
                      : isRevokedOrSuspended
                      ? 'border-rose-300'
                      : 'border-amber-400/50'
                  }`}
                >
                  <CardHeader className={`text-white p-4 ${headerGrad}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center space-x-3">
                        <div className="h-9 w-9 rounded-lg flex items-center justify-center bg-white/10 border border-white/20 text-blue-200">
                          <Server className="h-5 w-5" />
                        </div>
                        <div>
                          <CardTitle className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
                            <span>{serverTitle}</span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                                isProvisionedActive
                                  ? 'bg-emerald-500/30 text-emerald-200 border-emerald-400/40'
                                  : isRevokedOrSuspended
                                  ? 'bg-rose-500/30 text-rose-200 border-rose-400/40'
                                  : isPending
                                  ? 'bg-slate-500/30 text-slate-200 border-slate-400/40'
                                  : 'bg-amber-500/30 text-amber-200 border-amber-400/40'
                              }`}
                            >
                              {alloc.status === 'Pending Allocation' ? 'Pending Allocation' : effStatus.toUpperCase()}
                            </span>
                          </CardTitle>
                          <p className="text-[11px] mt-0.5 text-slate-200">{alloc.system_name}</p>
                        </div>
                      </div>

                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleDownloadShortcut(alloc)}
                        disabled={!isProvisionedActive}
                        className={`text-xs flex items-center space-x-1.5 self-start sm:self-auto ${
                          isProvisionedActive
                            ? 'bg-white/10 text-white hover:bg-white/20 border-white/20'
                            : 'bg-white/5 text-slate-400 border-white/10 cursor-not-allowed opacity-60'
                        }`}
                        title={
                          isProvisionedActive
                            ? 'Download 1-Click SAP GUI Shortcut'
                            : 'Shortcut available only for active, provisioned accounts'
                        }
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>.sap Shortcut</span>
                      </Button>
                    </div>
                  </CardHeader>

                  <CardContent className="p-4 text-xs space-y-3">
                    {isPending && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs">
                        <strong>Pending Allocation ({freeEntitlementText}):</strong> Your complimentary entitlement is reserved and will start from the date Academic Support provisions your SAP account.
                      </div>
                    )}
                    {!isPending && effStatus === 'Expired' && (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs flex items-center space-x-2">
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                        <span>
                          Access expired on <strong>{formatDate(alloc.valid_to)}</strong>. Renewal rate: <strong>{renewalRuleText}</strong>.
                        </span>
                      </div>
                    )}
                    {isRevokedOrSuspended && (
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs flex items-center space-x-2">
                        <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                        <span>
                          This SAP entitlement is currently <strong>{effStatus}</strong>. Contact Academic Support or Administration.
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                        <p className="text-[10px] uppercase font-bold text-slate-400">Server / SID</p>
                        <p className="font-mono font-bold text-slate-800 text-sm mt-0.5">{alloc.sid}</p>
                        <p className="font-mono text-[10px] text-slate-500 truncate">{alloc.server_host}</p>
                      </div>

                      <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                        <p className="text-[10px] uppercase font-bold text-slate-400">Client / Instance</p>
                        <p className="font-mono font-bold text-slate-800 text-sm mt-0.5">Client {alloc.client_number}</p>
                        <p className="text-[10px] text-slate-500">Instance: {alloc.instance_number}</p>
                      </div>

                      <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                        <p className="text-[10px] uppercase font-bold text-blue-600">SAP User ID</p>
                        <div className="flex items-center justify-between mt-0.5">
                          <span className="font-mono font-bold text-blue-900 text-sm">
                            {isPending ? 'PENDING' : alloc.sap_user_id}
                          </span>
                          {isProvisionedActive && (
                            <button
                              onClick={() => handleCopy(alloc.sap_user_id, `portal-usr-${alloc.id}`)}
                              className="text-blue-500 hover:text-blue-700 p-1"
                              title="Copy User ID"
                            >
                              {copiedKey === `portal-usr-${alloc.id}` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                        <p className="text-[10px] uppercase font-bold text-blue-600">SAP Password</p>
                        {isProvisionedActive ? (
                          <div className="flex items-center justify-between mt-0.5">
                            <span className="font-mono font-bold text-blue-900 text-sm">
                              {revealedPwd || '••••••••••••'}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handlePortalRevealOrCopyPassword(alloc, false)}
                                className="text-blue-500 hover:text-blue-700 p-1 text-[11px] font-semibold"
                              >
                                {revealedPwd ? 'Hide' : 'Reveal'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handlePortalRevealOrCopyPassword(alloc, true)}
                                className="text-blue-500 hover:text-blue-700 p-1"
                                title="Copy Password"
                              >
                                {copiedKey === `portal-pwd-${alloc.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500 italic mt-1">
                            {isPending ? 'Awaiting activation' : 'Unavailable'}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-100 text-[11px] text-slate-600 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Activation: <strong className="text-slate-800">{alloc.valid_from ? formatDate(alloc.valid_from) : 'Not Activated'}</strong>
                          {' • '}
                          Expiry: <strong className="text-slate-800">{alloc.valid_to ? formatDate(alloc.valid_to) : 'Pending'}</strong>
                        </span>
                        {isProvisionedActive && (
                          <span className="text-emerald-700 font-semibold">{remainingDays} day(s) remaining</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                        <span>Renewal Plan: <strong>{renewalRuleText}</strong></span>
                        <span>Payments Applied: <strong>{allocPayments.length}</strong></span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* Academic Doubts & 1-on-1 Support Desk */}
        <Card className="border border-slate-200 shadow-sm overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="h-9 w-9 rounded-lg bg-cyan-500/20 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
                  <HelpCircle className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-sm font-bold text-white flex items-center space-x-2">
                    <span>My Academic Doubts & Mentor Helpdesk</span>
                    <span className="text-[10px] bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 px-2 py-0.5 rounded-full font-semibold">
                      Student Direct Support
                    </span>
                  </CardTitle>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Ask questions directly to your assigned faculty and SAP support mentors
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2 self-start sm:self-auto">
                <div
                  className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold border ${
                    isRealtimeConnected
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                      : 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isRealtimeConnected ? 'bg-cyan-400 animate-pulse' : 'bg-amber-400'
                    }`}
                  />
                  <span>{isRealtimeConnected ? 'Live Realtime' : 'Connecting...'}</span>
                </div>

                <Button
                  variant="sap"
                  size="sm"
                  onClick={() => setIsAskModalOpen(true)}
                  className="bg-cyan-600 hover:bg-cyan-700 text-white text-xs flex items-center space-x-1.5 shadow"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>Ask a Doubt</span>
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {doubtsList.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-xs">
                <HelpCircle className="h-10 w-10 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-700">No doubt tickets submitted yet</p>
                <p className="text-slate-400 mt-1">
                  Encountering an issue in SAP GUI, transaction configuration, or lecture concepts?
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsAskModalOpen(true)}
                  className="mt-3 text-xs"
                >
                  Create Your First Doubt Ticket
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Tickets list */}
                <div className="space-y-3">
                  {doubtsList.map((d) => {
                    const isExpanded = expandedDoubtId === d.id;
                    return (
                      <div
                        key={d.id}
                        className={`border rounded-xl transition-all ${
                          isExpanded ? 'border-cyan-300 bg-cyan-50/20 shadow-xs' : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        {/* Header bar */}
                        <div
                          onClick={() => setExpandedDoubtId(isExpanded ? null : d.id)}
                          className="p-4 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-slate-700">{d.ticket_number}</span>
                              <Badge
                                variant={
                                  d.status === 'Resolved'
                                    ? 'success'
                                    : d.status === 'In Progress'
                                    ? 'info'
                                    : d.status === 'Assigned'
                                    ? 'warning'
                                    : 'secondary'
                                }
                              >
                                {d.status}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] text-slate-600">
                                {d.category}
                              </Badge>
                              {d.sap_tcode && (
                                <span className="font-mono text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded">
                                  T-Code: {d.sap_tcode}
                                </span>
                              )}
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                  d.priority === 'Urgent'
                                    ? 'bg-rose-100 text-rose-800'
                                    : d.priority === 'High'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {d.priority} Priority
                              </span>
                            </div>
                            <h4 className="text-sm font-bold text-slate-900 leading-snug">{d.title}</h4>
                            <p className="text-[11px] text-slate-500">
                              Assigned Mentor: <strong className="text-slate-700">{d.assigned_to_name || 'SAP Support Desk'}</strong> · Created {formatDateTime(d.created_at)}
                            </p>
                          </div>

                          <div className="flex items-center space-x-3 text-xs text-slate-500 self-end sm:self-center">
                            <span className="flex items-center space-x-1">
                              <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                              <span>{d.messages.length} replies</span>
                            </span>
                            <ChevronDown
                              className={`h-4 w-4 text-slate-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                            />
                          </div>
                        </div>

                        {/* Thread Expanded View */}
                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-white p-4 rounded-b-xl space-y-4">
                            {/* Messages */}
                            <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                              {d.messages.map((m) => {
                                const isFromStudent = m.sender_role === 'student';
                                return (
                                  <div
                                    key={m.id}
                                    className={`flex flex-col ${isFromStudent ? 'items-end' : 'items-start'}`}
                                  >
                                    <div
                                      className={`max-w-[85%] rounded-2xl p-3 text-xs space-y-1 shadow-2xs ${
                                        isFromStudent
                                          ? 'bg-blue-600 text-white rounded-br-xs'
                                          : 'bg-slate-100 text-slate-800 border border-slate-200 rounded-bl-xs'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between gap-4 text-[10px] opacity-80">
                                        <span className="font-semibold">{m.sender_name}</span>
                                        <span>{formatDateTime(m.created_at)}</span>
                                      </div>
                                      <p className="leading-relaxed whitespace-pre-wrap">{m.message}</p>
                                      {m.attachment_url && (
                                        <div className={`mt-2 pt-2 border-t ${isFromStudent ? 'border-white/20' : 'border-slate-200'}`}>
                                          <a
                                            href={m.attachment_url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="block group overflow-hidden rounded-lg border border-slate-200/50 bg-black/10 hover:bg-black/20 transition-all p-1"
                                          >
                                            {m.attachment_url.match(/\.(jpeg|jpg|png|webp|gif)($|\?)/i) ||
                                            m.attachment_url.startsWith('data:image/') ||
                                            m.attachment_url.includes('doubt-attachments') ||
                                            m.attachment_url.includes('screenshots') ? (
                                              <Image
                                                width={640}
                                                height={192}
                                                unoptimized
                                                src={m.attachment_url}
                                                alt="Attached Screenshot"
                                                className="h-auto w-auto max-w-full max-h-48 rounded object-contain mx-auto"
                                              />
                                            ) : (
                                              <div className="flex items-center space-x-1.5 text-[11px] p-1 font-medium">
                                                <Paperclip className="h-3.5 w-3.5" />
                                                <span>View Attached File</span>
                                                <ExternalLink className="h-3 w-3" />
                                              </div>
                                            )}
                                          </a>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Reply Input Form */}
                            {d.status !== 'Resolved' && d.status !== 'Closed' ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleSendStudentReply(d.id);
                                }}
                                className="space-y-2 pt-2 border-t border-slate-100"
                              >
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={replyText}
                                    onChange={(e) => setReplyText(e.target.value)}
                                    placeholder="Type your follow-up reply or query..."
                                    className="flex-1 text-xs bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                                  />
                                  <Button
                                    type="submit"
                                    variant="sap"
                                    size="sm"
                                    disabled={isReplying || (!replyText.trim() && !replyAttachmentUrl)}
                                    className="text-xs px-3 h-8 flex items-center space-x-1"
                                  >
                                    <Send className="h-3 w-3" />
                                    <span>{isReplying ? 'Sending...' : 'Reply'}</span>
                                  </Button>
                                </div>
                                <div className="flex items-center justify-between">
                                  <FileUpload
                                    bucket="doubt-attachments"
                                    compact
                                    value={replyAttachmentUrl}
                                    onChange={(url) => setReplyAttachmentUrl(url)}
                                    onRemove={() => setReplyAttachmentUrl('')}
                                  />
                                  <span className="text-[10px] text-slate-400">
                                    Attach SAP error screenshot (PNG, JPG, max 10MB)
                                  </span>
                                </div>
                              </form>
                            ) : (
                              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center space-x-2">
                                <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                                <span>This doubt has been marked as <strong>Resolved</strong> by the mentor. If you have a new question, please open a new ticket.</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* My Assignments & Homework Desk */}
        <Card className="border border-slate-200 shadow-sm overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="h-9 w-9 rounded-lg bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-blue-300">
                  <FileCheck className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-sm font-bold text-white flex items-center space-x-2">
                    <span>My Assignments & Homework Desk</span>
                    <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded-full font-semibold">
                      Hands-on Practice
                    </span>
                  </CardTitle>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Download faculty blueprints, submit your homework files, and review configuration evaluation grades.
                  </p>
                </div>
              </div>
              <div className="text-xs text-blue-200 font-medium">
                Submitted: <span className="font-bold text-white">{submissionsList.length}</span> / {assignments.length} Challenges
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {assignments.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-xs">
                <FileCheck className="h-10 w-10 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-700">No course assignments posted yet</p>
                <p className="text-slate-400 mt-1">
                  Your batch trainer has not published any homework challenges yet.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {assignments.map((asg) => {
                  const sub = submissionsList.find((s) => s.assignment_id === asg.id);
                  const isGraded = sub?.status === 'Graded';
                  const isSubmitted = !!sub;

                  return (
                    <div
                      key={asg.id}
                      className="border border-slate-200 rounded-xl p-4 hover:border-blue-300 transition-all bg-white"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center space-x-2">
                            <h4 className="font-bold text-slate-900 text-sm">{asg.title}</h4>
                            <Badge
                              variant={
                                isGraded
                                  ? 'success'
                                  : isSubmitted
                                  ? 'warning'
                                  : 'outline'
                              }
                            >
                              {isGraded ? 'Graded' : isSubmitted ? 'Submitted (Under Review)' : 'Pending Submission'}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{asg.description}</p>
                          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-500">
                            <span className="flex items-center space-x-1">
                              <Calendar className="h-3 w-3 text-slate-400" />
                              <span>Due: {formatDate(asg.due_date)}</span>
                            </span>
                            <span>&bull;</span>
                            <span className="font-medium text-slate-700">Max Marks: {asg.maximum_marks}</span>
                            {asg.attachment_url && (
                              <>
                                <span>&bull;</span>
                                <a
                                  href={asg.attachment_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  download
                                  className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 hover:text-blue-900 font-semibold border border-blue-200 transition-colors"
                                >
                                  <Download className="h-3 w-3 text-blue-600" />
                                  <span>Download Blueprint / Practice File</span>
                                  <ExternalLink className="h-2.5 w-2.5 text-blue-400" />
                                </a>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                          {isGraded && (
                            <div className="text-right">
                              <span className="text-xs text-slate-400 font-medium">Score:</span>{' '}
                              <span className="text-sm font-black text-emerald-700">
                                {sub.marks_obtained} / {asg.maximum_marks}
                              </span>
                              {asg.maximum_marks > 0 && (
                                <span className="ml-1.5 text-[10px] font-bold text-emerald-800 bg-emerald-100 px-1.5 py-0.5 rounded-full">
                                  {Math.round(((sub.marks_obtained || 0) / asg.maximum_marks) * 100)}%
                                </span>
                              )}
                            </div>
                          )}
                          <Button
                            variant={isSubmitted ? 'outline' : 'sap'}
                            size="sm"
                            onClick={() => {
                              setActiveAssignmentToSubmit(asg);
                              setHomeworkText(sub?.submission_text || '');
                              setHomeworkFileUrl(sub?.attachment_url || '');
                            }}
                            className="text-xs flex items-center space-x-1.5"
                          >
                            <UploadCloud className="h-3.5 w-3.5" />
                            <span>{isSubmitted ? 'Update Submission' : 'Submit Homework'}</span>
                          </Button>
                        </div>
                      </div>

                      {/* If Submitted or Graded, display submission details */}
                      {sub && (
                        <div className="mt-3 pt-3 border-t border-slate-100 bg-slate-50/70 -mx-4 -mb-4 p-4 rounded-b-xl space-y-2 text-xs">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between text-slate-500 text-[11px] gap-1">
                            <span>
                              Submitted on: <strong className="text-slate-700">{formatDateTime(sub.submitted_at)}</strong>
                            </span>
                            {sub.attachment_url && (
                              <a
                                href={sub.attachment_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center space-x-1 text-blue-600 hover:text-blue-800 font-semibold"
                              >
                                <Download className="h-3 w-3 text-blue-500" />
                                <span>View Your Submitted File</span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                          </div>

                          {sub.submission_text && (
                            <p className="text-slate-700 italic bg-white p-2 rounded border border-slate-200">
                              &ldquo;{sub.submission_text}&rdquo;
                            </p>
                          )}

                          {isGraded && (
                            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[11px] text-emerald-800 font-bold uppercase tracking-wider gap-1">
                                <span>Faculty Evaluation & Feedback:</span>
                                {sub.graded_by && (
                                  <span className="font-medium text-emerald-700 capitalize">
                                    Trainer: {sub.graded_by}
                                  </span>
                                )}
                              </div>
                              {sub.feedback ? (
                                <p className="mt-0.5 text-xs text-emerald-950 font-medium leading-relaxed">{sub.feedback}</p>
                              ) : (
                                <p className="mt-0.5 text-xs text-emerald-700 italic">No remarks provided.</p>
                              )}
                              {sub.graded_at && (
                                <p className="text-[10px] text-emerald-600">Graded on: {formatDateTime(sub.graded_at)}</p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Academic Assessments & Quizzes Card */}
        <Card className="border border-slate-200 shadow-sm overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-blue-900 to-indigo-950 text-white p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="h-10 w-10 rounded-xl bg-blue-500/20 border border-blue-400/40 flex items-center justify-center shrink-0">
                  <Award className="h-5 w-5 text-blue-300" />
                </div>
                <div>
                  <CardTitle className="text-sm sm:text-base font-bold text-white flex items-center space-x-2">
                    <span>Academic Assessments & Quizzes</span>
                    <span className="text-[10px] bg-blue-500/30 text-blue-200 border border-blue-400/40 px-2 py-0.5 rounded-full font-semibold">
                      Objective Grading
                    </span>
                  </CardTitle>
                  <p className="text-xs text-blue-200 mt-0.5">
                    Test your knowledge with timed modular assessments, instant scoring, and complete answer keys.
                  </p>
                </div>
              </div>
              <div className="text-xs text-blue-200 font-medium shrink-0">
                Course Quizzes: <span className="font-bold text-white">{courseQuizzes.length}</span> Published
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {courseQuizzes.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-xs">
                <Award className="h-10 w-10 text-slate-300 mx-auto mb-2" />
                <p className="font-semibold text-slate-700">No assessments scheduled</p>
                <p className="text-slate-400 mt-1">
                  There are currently no active quizzes published for your enrolled course.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {courseQuizzes.map((quiz) => {
                  const studentAttempts = quizAttemptsList.filter(
                    (qa) => qa.quiz_id === quiz.id && qa.student_id === student.id
                  );
                  const latestAttempt = studentAttempts[0];
                  const hasPassed = studentAttempts.some((a) => a.passed);
                  const hasAttempted = studentAttempts.length > 0;
                  const durationMins = quiz.time_limit_minutes ?? quiz.duration_minutes ?? 30;
                  const passingScore = quiz.passing_percentage ?? quiz.pass_percentage ?? 70;

                  return (
                    <div
                      key={quiz.id}
                      className="p-4 rounded-xl border border-slate-200 hover:border-slate-300 bg-white transition-all shadow-xs"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                            <h4 className="font-bold text-slate-900 text-sm sm:text-base">
                              {quiz.title}
                            </h4>
                            {hasPassed && (
                              <Badge variant="success" className="text-[10px]">
                                Passed
                              </Badge>
                            )}
                            {hasAttempted && !hasPassed && (
                              <Badge variant="destructive" className="text-[10px]">
                                Retake Needed
                              </Badge>
                            )}
                          </div>

                          <p className="text-xs text-slate-600 leading-relaxed">
                            {quiz.description}
                          </p>

                          {/* Assessment Metadata */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
                            <span className="flex items-center space-x-1">
                              <Clock className="h-3.5 w-3.5 text-slate-400" />
                              <span>
                                Duration: <strong className="text-slate-700">{durationMins} mins</strong>
                              </span>
                            </span>
                            <span>&bull;</span>
                            <span className="flex items-center space-x-1">
                              <Award className="h-3.5 w-3.5 text-slate-400" />
                              <span>
                                Passing Benchmark: <strong className="text-slate-700">{passingScore}%</strong>
                              </span>
                            </span>
                            {quiz.questions_count && (
                              <>
                                <span>&bull;</span>
                                <span>
                                  Questions: <strong className="text-slate-700">{quiz.questions_count}</strong>
                                </span>
                              </>
                            )}
                          </div>

                          {/* Previous Attempts Summary */}
                          {hasAttempted && (
                            <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
                              <span className="font-medium text-slate-500">
                                Previous Attempts ({studentAttempts.length}):
                              </span>
                              {studentAttempts.slice(0, 3).map((att) => (
                                <div
                                  key={att.id}
                                  className="flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200"
                                >
                                  <span className="font-bold text-slate-700">
                                    Score: {att.score}/{att.total_points} ({att.percentage}%)
                                  </span>
                                  <Badge
                                    variant={att.passed ? 'success' : 'destructive'}
                                    className="text-[9px] px-1 py-0 h-4"
                                  >
                                    {att.passed ? 'Pass' : 'Fail'}
                                  </Badge>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="shrink-0 flex sm:flex-col items-center sm:items-end justify-between gap-2">
                          <Button
                            variant={hasPassed ? 'outline' : 'sap'}
                            size="sm"
                            onClick={() => {
                              setSelectedQuizForRunner(quiz);
                              setIsQuizModalOpen(true);
                            }}
                            className="text-xs px-3.5 py-1.5 flex items-center space-x-1.5"
                          >
                            <PlayCircle className="h-3.5 w-3.5" />
                            <span>{hasAttempted ? 'Retake Assessment' : 'Take Assessment'}</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Certificate Banner if Issued */}
        {certificate && (
          <div className="p-6 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center space-x-4">
              <div className="h-12 w-12 rounded-xl bg-amber-600 text-white flex items-center justify-center">
                <Award className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">Graduation Certificate Available!</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Your official SAP certificate <strong className="font-mono">{certificate.certificate_id}</strong> is issued and verified.
                </p>
              </div>
            </div>
            <div className="flex items-center space-x-2">
              <a
                href={`/api/certificates/${certificate.certificate_id}/pdf?download=true`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="sap" size="sm" className="text-xs flex items-center space-x-1 shadow-xs">
                  <Download className="h-3.5 w-3.5" />
                  <span>Download PDF Certificate</span>
                </Button>
              </a>
              <Link href={`/certificate/verify/${certificate.certificate_id}`} target="_blank">
                <Button variant="outline" size="sm" className="text-xs bg-white text-slate-800 hover:bg-slate-50">
                  View & Verify
                </Button>
              </Link>
            </div>
          </div>
        )}
          </>
        )}

        {/* Online Payment Modal */}
        <Modal
          isOpen={isPayModalOpen}
          onClose={() => setIsPayModalOpen(false)}
          title="Student Fee Self-Service Payment"
          description="Pay your tuition payment online via UPI, Credit/Debit Card, or Net Banking."
        >
          {offlineSubmittedMsg ? (
            <div className="space-y-4 text-xs text-center py-4">
              <div className="h-14 w-14 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto">
                <Clock className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Payment Reference Submitted!</h3>
                <p className="text-xs text-slate-600 mt-2 whitespace-pre-line leading-relaxed">
                  {offlineSubmittedMsg}
                </p>
              </div>
              <div className="flex justify-center pt-2">
                <Button
                  variant="sap"
                  size="sm"
                  onClick={() => {
                    setOfflineSubmittedMsg(null);
                    setIsPayModalOpen(false);
                  }}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : successReceipt ? (
            <div className="space-y-4 text-xs text-center py-4">
              <div className="h-14 w-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Payment Successfully Processed!</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Your tuition payment has been recorded and credited to your ledger.
                </p>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-left space-y-1.5 max-w-sm mx-auto">
                <div className="flex justify-between">
                  <span className="text-slate-500">Official Receipt #:</span>
                  <span className="font-mono font-bold text-blue-600">{successReceipt.receipt_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Amount Paid:</span>
                  <span className="font-bold text-emerald-600">{formatINR(successReceipt.payment_amount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Remaining Balance:</span>
                  <span className="font-bold text-amber-700">{formatINR(successReceipt.remaining_balance)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Transaction Ref:</span>
                  <span className="font-mono text-slate-700">{successReceipt.transaction_reference}</span>
                </div>
                
                
              </div>

              <div className="flex flex-wrap justify-center gap-2 pt-2">
                <a
                  href={`/api/receipts/${successReceipt.id}/pdf?download=true`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button variant="sap" size="sm" className="text-xs flex items-center space-x-1 shadow-xs">
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Official PDF</span>
                  </Button>
                </a>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    handleOpenReceiptModal({
                      id: successReceipt.payment_id || successReceipt.id,
                      receipt_number: successReceipt.receipt_number,
                      amount: successReceipt.payment_amount,
                      payment_date: successReceipt.payment_date,
                      payment_mode: successReceipt.payment_mode,
                      course_name: successReceipt.course_name,
                      status: 'Success',
                    } as any, successReceipt);
                  }}
                  className="text-xs flex items-center space-x-1"
                >
                  <ReceiptIcon className="h-3.5 w-3.5 text-slate-500" />
                  <span>View Receipt</span>
                </Button>
                <Button variant="outline" size="sm" onClick={() => setIsPayModalOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <div>
              {/* Pay Mode Tabs: Online Gateway vs Offline Transfer Proof */}
              <div className="flex border-b border-slate-200 mb-4">
                <button
                  type="button"
                  onClick={() => setPayType('online')}
                  className={`pb-2.5 px-3 text-xs font-semibold border-b-2 transition-all ${
                    payType === 'online'
                      ? 'border-[#0A6ED1] text-[#0A6ED1]'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  ⚡ Pay Online (Instant Gateway)
                </button>
                <button
                  type="button"
                  onClick={() => setPayType('offline')}
                  className={`pb-2.5 px-3 text-xs font-semibold border-b-2 transition-all ${
                    payType === 'offline'
                      ? 'border-[#0A6ED1] text-[#0A6ED1]'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  🏦 Submit Direct Transfer / UTR Proof
                </button>
              </div>

              {payType === 'online' ? (
                <form onSubmit={handleOnlinePayment} className="space-y-4 text-xs">
                  {/* Outstanding Summary */}
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between">
                    <div>
                      <p className="text-[10px] text-blue-600 uppercase font-bold">Total Remaining Balance</p>
                      <p className="text-base font-extrabold text-slate-900">{formatINR(outstandingAmount)}</p>
                    </div>
                    <span className="text-xs bg-white text-blue-800 px-2 py-1 rounded font-semibold border border-blue-200">
                      {student.admission_number}
                    </span>
                  </div>

                  {/* Amount Selection */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                      Payment Amount (₹) *
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        value={payAmount}
                        onChange={(e) => setPayAmount(Math.min(outstandingAmount, Math.max(100, Number(e.target.value))))}
                        min={100}
                        max={outstandingAmount}
                        className="w-full text-sm font-bold bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
                        required
                      />
                    </div>
                    <div className="flex gap-2 mt-2">
                      {[5000, 10000, outstandingAmount].map((amt) => (
                        <button
                          type="button"
                          key={amt}
                          onClick={() => setPayAmount(amt)}
                          className="px-2.5 py-1 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md font-medium"
                        >
                          {amt === outstandingAmount ? `Full Balance (${formatINR(amt)})` : formatINR(amt)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Payment Mode Selector */}
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                      Select Payment Method *
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(['UPI', 'Card', 'Net Banking'] as const).map((mode) => (
                        <button
                          type="button"
                          key={mode}
                          onClick={() => setPayMode(mode)}
                          className={`p-2.5 rounded-lg border text-center transition-all ${
                            payMode === mode
                              ? 'border-[#0A6ED1] bg-blue-50 text-[#0A6ED1] font-bold shadow-xs'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Conditional Mode Inputs */}
                  {payMode === 'UPI' && (
                    <div className="space-y-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="flex items-center space-x-2">
                        <QrCode className="h-4 w-4 text-blue-600" />
                        <span className="font-semibold text-slate-800">Instant UPI Checkout</span>
                      </div>
                      <Input
                        label="Enter VPA / UPI ID"
                        placeholder="student@okaxis / phone@upi"
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        required
                      />
                      <p className="text-[10px] text-slate-400">
                        Supports Google Pay, PhonePe, Paytm, BHIM, and Cred UPI.
                      </p>
                    </div>
                  )}

                  {payMode === 'Card' && (
                    <div className="space-y-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                      <Input label="Card Number" placeholder="4111 2222 3333 4444" defaultValue="4111 •••• •••• 4242" required />
                      <div className="grid grid-cols-2 gap-2">
                        <Input label="Expiry Date" placeholder="MM/YY" defaultValue="12/28" required />
                        <Input label="CVV" placeholder="123" defaultValue="888" type="password" required />
                      </div>
                    </div>
                  )}

                  {payMode === 'Net Banking' && (
                    <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                      <label className="block text-[11px] font-semibold text-slate-600">Popular Banks</label>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {['HDFC Bank', 'ICICI Bank', 'State Bank of India', 'Axis Bank'].map((bank, idx) => (
                          <label key={bank} className="flex items-center space-x-2 p-2 rounded border border-slate-200 bg-white cursor-pointer">
                            <input type="radio" name="bank" defaultChecked={idx === 0} />
                            <span className="text-slate-700">{bank}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                    <span className="flex items-center space-x-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      <span>256-Bit SSL Encrypted</span>
                    </span>
                    <div className="flex space-x-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => setIsPayModalOpen(false)}>
                        Cancel
                      </Button>
                      <Button type="submit" variant="sap" size="sm" disabled={isProcessing}>
                        {isProcessing ? 'Processing Payment...' : `Pay ${formatINR(payAmount)}`}
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleOfflinePaymentSubmit} className="space-y-4 text-xs">
                  {/* Outstanding Summary */}
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between">
                    <div>
                      <p className="text-[10px] text-amber-700 uppercase font-bold">Outstanding Tuition Balance</p>
                      <p className="text-base font-extrabold text-slate-900">{formatINR(outstandingAmount)}</p>
                    </div>
                    <span className="text-xs bg-white text-amber-800 px-2 py-1 rounded font-semibold border border-amber-200">
                      {student.admission_number}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <Input
                      label="Amount Paid (₹) *"
                      type="number"
                      min={100}
                      max={outstandingAmount > 0 ? outstandingAmount : 100000}
                      value={payAmount}
                      onChange={(e) => setPayAmount(Number(e.target.value))}
                      required
                    />
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                        Transfer Mode *
                      </label>
                      <select
                        value={payMode}
                        onChange={(e) => setPayMode(e.target.value as any)}
                        className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold"
                      >
                        <option value="UPI">Direct UPI (PhonePe / GPay / Paytm)</option>
                        <option value="Net Banking">Bank Transfer (NEFT / IMPS / RTGS)</option>
                        <option value="Card">Debit / Credit Card</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <PaymentReferenceField
                      id="portal-offline-ref"
                      value={offlineTxnRef}
                      onChange={setOfflineTxnRef}
                      required
                      duplicatePayments={findPotentialDuplicatePayments(store.studentPayments || [], {
                        reference: offlineTxnRef,
                        amount: payAmount,
                        paymentDate: offlineDate,
                      })}
                    />
                    <Input
                      label="Transfer Date *"
                      type="date"
                      value={offlineDate}
                      onChange={(e) => setOfflineDate(e.target.value)}
                      required
                    />
                  </div>

                  <Input
                    label="Bank / Account Notes"
                    placeholder="e.g. Transferred from HDFC A/C ending in 4019"
                    value={offlineNotes}
                    onChange={(e) => setOfflineNotes(e.target.value)}
                  />

                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-blue-800 text-[11px] leading-relaxed">
                    ℹ️ <strong>Workflow Verification:</strong> Your payment submission will be marked as &ldquo;Pending Verification&rdquo;. Your admissions counsellor will review the transaction details, and our finance team will verify the bank deposit to generate your official payment receipt.
                  </div>

                  <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-100">
                    <Button type="button" variant="outline" size="sm" onClick={() => setIsPayModalOpen(false)}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="sap"
                      size="sm"
                      disabled={isProcessing || !offlineTxnRef.trim()}
                      className="bg-amber-600 hover:bg-amber-700 text-white"
                    >
                      {isProcessing ? 'Submitting...' : 'Submit for Verification'}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}
        </Modal>

        {/* Manage Resume Modal */}
        <Modal
          isOpen={isResumeModalOpen}
          onClose={() => setIsResumeModalOpen(false)}
          title="Student Placement Resume / CV"
          description="Upload your updated resume for corporate interview drives and employer vetting."
        >
          <div className="space-y-4 text-xs">
            <FileUpload
              bucket="resumes"
              entityId={student.id}
              value={studentResumeUrl}
              onChange={async (url) => {
                setStudentResumeUrl(url);
                await uploadStudentResume(student.id, url, student.user_id);
              }}
              onRemove={async () => {
                setStudentResumeUrl('');
                await uploadStudentResume(student.id, '', student.user_id);
              }}
              label="Official Student Resume (PDF or DOCX)"
              description="Your resume is automatically reviewed by Sunita Reddy (Placement Head) for corporate referrals."
            />

            <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl space-y-1 text-purple-900">
              <p className="font-semibold text-xs">Placement Status: {student.placement_status}</p>
              <p className="text-[11px] text-purple-700">Preferred Locations: Bengaluru, Hyderabad, Pune, Mumbai</p>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button type="button" variant="sap" size="sm" onClick={() => setIsResumeModalOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </Modal>

        {/* Ask a Doubt Modal */}
        <Modal
          isOpen={isAskModalOpen}
          onClose={() => setIsAskModalOpen(false)}
          title="Submit Academic or Technical Doubt"
          description="Your ticket will be assigned directly to our SAP faculty and support mentors."
        >
          <form onSubmit={handleAskDoubtSubmit} className="space-y-4 text-xs">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Doubt Title / Subject *
              </label>
              <input
                type="text"
                value={doubtTitle}
                onChange={(e) => setDoubtTitle(e.target.value)}
                placeholder="e.g. Error in T-Code FB50 during GL Posting"
                required
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Category *
                </label>
                <select
                  value={doubtCategory}
                  onChange={(e) => setDoubtCategory(e.target.value as DoubtCategory)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
                >
                  <option value="SAP Configuration">SAP Configuration</option>
                  <option value="Academic Concept">Academic Concept</option>
                  <option value="Lab / Server Error">Lab / Server Error</option>
                  <option value="Assignment Doubt">Assignment Doubt</option>
                  <option value="General Query">General Query</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  SAP T-Code (Optional)
                </label>
                <input
                  type="text"
                  value={doubtSapTcode}
                  onChange={(e) => setDoubtSapTcode(e.target.value.toUpperCase())}
                  placeholder="e.g. FB50, MIRO, OX02"
                  className="w-full text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Priority *
                </label>
                <select
                  value={doubtPriority}
                  onChange={(e) => setDoubtPriority(e.target.value as DoubtPriority)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Detailed Description & Error Message *
              </label>
              <textarea
                value={doubtDescription}
                onChange={(e) => setDoubtDescription(e.target.value)}
                rows={4}
                placeholder="Describe what steps you performed, the exact error number (e.g. F5151), and what expected result you are trying to achieve..."
                required
                className="w-full text-xs bg-white border border-slate-300 rounded-lg p-3 text-slate-900 focus:ring-2 focus:ring-[#0A6ED1]"
              />
            </div>

            <div>
              <FileUpload
                bucket="doubt-attachments"
                entityId={student.id}
                value={doubtAttachmentUrl}
                onChange={(url) => setDoubtAttachmentUrl(url)}
                onRemove={() => setDoubtAttachmentUrl('')}
                label="Error Screenshot / Image Attachment (Optional)"
                description="Upload screenshot of your SAP GUI screen, error dialog, or log (PNG, JPG, PDF, max 15MB)"
              />
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between text-[11px] text-blue-900">
              <span>Program: <strong>{course?.course_name}</strong></span>
              <span>Mentor Lead: <strong>Ananya Deshmukh (Support)</strong></span>
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsAskModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm" disabled={isSubmittingDoubt}>
                {isSubmittingDoubt ? 'Submitting...' : 'Submit Doubt Ticket'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Submit Homework Modal */}
        {activeAssignmentToSubmit && (
          <Modal
            isOpen={!!activeAssignmentToSubmit}
            onClose={() => setActiveAssignmentToSubmit(null)}
            title={`Submit Homework: ${activeAssignmentToSubmit.title}`}
            description="Upload your SAP configuration blueprint, solution PDF, or practice files."
          >
            <form onSubmit={handleSubmitHomework} className="space-y-4 text-xs">
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl space-y-1 text-blue-950">
                <p className="font-semibold text-xs">{activeAssignmentToSubmit.title}</p>
                <p className="text-[11px] text-blue-700 leading-relaxed">{activeAssignmentToSubmit.description}</p>
                <div className="flex items-center gap-3 pt-1 text-[10px] text-blue-800 font-medium">
                  <span>Due: {formatDate(activeAssignmentToSubmit.due_date)}</span>
                  <span>&bull;</span>
                  <span>Maximum Marks: {activeAssignmentToSubmit.maximum_marks}</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Submission Notes / Description
                </label>
                <textarea
                  rows={3}
                  value={homeworkText}
                  onChange={(e) => setHomeworkText(e.target.value)}
                  placeholder="Outline the steps you completed, test accounts configured, or any remarks for the faculty..."
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg p-2.5 text-slate-800 focus:ring-2 focus:ring-[#0A6ED1] focus:outline-none"
                />
              </div>

              <div>
                <FileUpload
                  bucket="assignments"
                  entityId={student.id}
                  value={homeworkFileUrl}
                  onChange={(url) => setHomeworkFileUrl(url)}
                  onRemove={() => setHomeworkFileUrl('')}
                  label="Homework Solution Document (PDF, ZIP, DOCX, XLSX)"
                  description="Upload your solution document or archive (Max 25MB). Supported: PDF, DOCX, ZIP, XLSX, RAR."
                />
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActiveAssignmentToSubmit(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="sap"
                  size="sm"
                  disabled={isSubmittingHomework || (!homeworkText.trim() && !homeworkFileUrl)}
                >
                  {isSubmittingHomework ? 'Submitting...' : 'Upload & Submit Assignment'}
                </Button>
              </div>
            </form>
          </Modal>
        )}

        {/* Student Quiz / Assessment Runner Modal */}
        {selectedQuizForRunner && (
          <QuizRunnerModal
            isOpen={isQuizModalOpen}
            onClose={() => {
              setIsQuizModalOpen(false);
              setSelectedQuizForRunner(null);
            }}
            quiz={selectedQuizForRunner}
            questions={store.quizQuestions.filter(
              (q) => q.quiz_id === selectedQuizForRunner.id
            )}
            studentId={student?.id || ''}
            courseId={student?.course_id || selectedQuizForRunner.course_id || ''}
            onQuizCompleted={() => {
              if (student?.id) {
                setQuizAttemptsList([...store.quizAttempts.filter((a) => a.student_id === student.id)]);
                setCourseProgress(student.course_progress ?? 0);
              }
            }}
          />
        )}

        {/* In-Portal Fee Receipt Viewer Modal */}
        {selectedReceiptForModal && (
          <Modal
            isOpen={Boolean(selectedReceiptForModal)}
            onClose={() => setSelectedReceiptForModal(null)}
            title="Official Tuition Fee Receipt"
            className="max-w-xl"
          >
            <div className="space-y-5 p-1 text-slate-800">
              {/* Receipt Header Badge */}
              <div className="flex items-start justify-between border-b border-slate-100 pb-4">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Receipt Number</span>
                  <h3 className="text-lg font-bold text-blue-600 font-mono mt-0.5">
                    {selectedReceiptForModal.receipt_number}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Date: {formatDate(selectedReceiptForModal.payment_date)}
                  </p>
                </div>
                <div className="text-right">
                  <Badge variant="success" className="text-xs px-2.5 py-0.5 flex items-center space-x-1">
                    <CheckCircle2 className="h-3 w-3 mr-1" />
                    <span>Payment Verified</span>
                  </Badge>
                  <p className="text-[10px] text-slate-400 mt-1">Signed Digital Voucher</p>
                </div>
              </div>

              {/* Student & Course Details Grid */}
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200/80 text-xs">
                <div>
                  <span className="text-slate-400 font-medium">Student Name:</span>
                  <p className="font-semibold text-slate-800 mt-0.5">{selectedReceiptForModal.student_name}</p>
                </div>
                <div>
                  <span className="text-slate-400 font-medium">Admission / Roll No:</span>
                  <p className="font-semibold text-slate-800 mt-0.5 font-mono">{selectedReceiptForModal.admission_number}</p>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400 font-medium">Enrolled Course:</span>
                  <p className="font-semibold text-slate-800 mt-0.5">{selectedReceiptForModal.course_name}</p>
                </div>
                <div>
                  <span className="text-slate-400 font-medium">Payment Mode:</span>
                  <p className="font-semibold text-slate-800 mt-0.5">{selectedReceiptForModal.payment_mode}</p>
                </div>
                <div>
                  <span className="text-slate-400 font-medium">Transaction Reference:</span>
                  <p className="font-semibold text-slate-800 mt-0.5 font-mono truncate">{selectedReceiptForModal.transaction_reference}</p>
                </div>
              </div>

              {/* Financial Breakdown Card */}
              <div className="bg-blue-50/70 border border-blue-200/80 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase font-bold text-blue-700">Amount Paid</span>
                  <h4 className="text-2xl font-black text-blue-900 mt-0.5">
                    {formatINR(selectedReceiptForModal.payment_amount)}
                  </h4>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-medium text-slate-500">Remaining Balance</span>
                  <p className="text-sm font-bold text-slate-700 mt-0.5">
                    {formatINR(selectedReceiptForModal.remaining_balance)}
                  </p>
                </div>
              </div>

              {/* Authorized Signatory Footer */}
              <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100">
                <div className="flex items-center space-x-1.5 text-slate-600">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>Authorized by: <strong>{selectedReceiptForModal.authorized_by}</strong></span>
                </div>
                <span className="text-[10px] text-slate-400">Next-Gen ERP Institute</span>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 flex flex-wrap items-center justify-end gap-2">
                <a
                  href={`/api/receipts/${selectedReceiptForModal.id}/pdf?download=true`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button variant="sap" size="sm" className="text-xs flex items-center space-x-1.5">
                    <Download className="h-3.5 w-3.5" />
                    <span>Download PDF</span>
                  </Button>
                </a>
                <Link
                  href={`/accounts/receipts/${selectedReceiptForModal.id}`}
                  target="_blank"
                >
                  <Button variant="outline" size="sm" className="text-xs flex items-center space-x-1.5">
                    <Printer className="h-3.5 w-3.5" />
                    <span>Print Page</span>
                  </Button>
                </Link>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedReceiptForModal(null)}
                  className="text-xs"
                >
                  Close
                </Button>
              </div>
            </div>
          </Modal>
        )}

        {/* Lesson Prerequisite Toast Notification */}
        {toastMessage && (
          <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-2xl flex items-center space-x-3 border border-slate-700 animate-in fade-in slide-in-from-bottom-4 duration-200 max-w-md">
            <div className="h-7 w-7 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Lock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="flex-1">
              <p className="text-xs font-semibold text-slate-100">{toastMessage}</p>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="text-slate-400 hover:text-white p-1 rounded-md"
              aria-label="Close notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
