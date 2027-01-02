'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  CheckCircle,
  CreditCard,
  ExternalLink,
  Image as ImageIcon,
  Receipt as ReceiptIcon,
  ArrowRight,
  UploadCloud,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { FileUpload } from '@/components/ui/file-upload';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { PaymentReferenceField } from '@/components/ui/payment-reference-input';
import { BankAccountSearchableDropdown } from '@/components/ui/bank-account-searchable-dropdown';
import { CounsellorSearchableDropdown } from '@/components/ui/counsellor-searchable-dropdown';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import { getCourses, createBatch } from '@/lib/services/academics-service';
import { validateFeeDueDate } from '@/lib/services/admission-service';
import { paymentWorkflowClient } from '@/lib/services/payment-workflow-client';
import {
  getEligibleAdmissionsCounsellors,
  fetchAuthoritativeCounsellors,
  EligibleCounsellorOption,
} from '@/lib/services/counsellor-service';
import {
  fetchAuthoritativeConsultants,
  type EligibleConsultantOption,
} from '@/lib/services/consultant-service';
import {
  findPotentialDuplicatePayments,
  isValidPaymentReference,
  PAYMENT_REFERENCE_ERROR,
  actualPaymentDate,
} from '@/lib/services/payment-entry-rules';
import {
  TrainingCategory,
  getStandardFeeForCourseAndTraining,
} from '@/lib/services/fee-config-service';
import { resolveState, INDIAN_STATE_CODES } from '@/lib/services/finance-formatters';
import { isLeadConverted } from '@/lib/services/crm-service';
import { tenantId } from '@/lib/auth/tenant';
import { formatINR, maskBankAccountId } from '@/lib/utils/formatters';
import {
  validatePhoneNumber,
  parseStoredPhone,
} from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import {
  NORMAL_BATCH_TIMING_OPTIONS,
  PERSONAL_TRAINING_AVAILABILITY_NOTE,
  PERSONAL_TRAINING_DEFAULT_SENTINEL,
  filterBatchesByCourseAndInstitute,
  isPersonalTrainingBatch,
  isPersonalTrainingCourse,
  mapLeadStatusToEmployment,
  parseLeadExperienceYears,
  resolveBatchTimingPreset,
  resolvePersonalTrainingBatchForCourse,
} from '@/lib/utils/batch-slots';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import {
  formatCourseOptionLabel,
  formatBatchOptionLabel,
  formatCourseDisplay,
  formatTrainingMode,
  detectTrainingCategory,
} from '@/lib/utils/course-batch-display';
import type { Admission, Course, Lead, PaymentMethod, Receipt } from '@/types';

export interface NewAdmissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialLead?: Lead | null;
  mode?: 'create' | 'edit';
  initialAdmissionId?: string | null;
  onSuccess?: (result: any) => void | Promise<void>;
}

export function NewAdmissionModal(props: NewAdmissionModalProps) {
  if (!props.isOpen) return null;
  const modalKey =
    props.mode === 'edit' && props.initialAdmissionId
      ? `edit-${props.initialAdmissionId}`
      : props.initialLead?.id || 'manual';
  return <NewAdmissionModalInner key={modalKey} {...props} />;
}

function NewAdmissionModalInner({
  isOpen,
  onClose,
  initialLead,
  mode = 'create',
  initialAdmissionId,
  onSuccess,
}: NewAdmissionModalProps) {
  const isEditMode = mode === 'edit' && Boolean(initialAdmissionId);
  const { user, role } = useAuth();
  const toast = useToast();
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const [authoritativeCounsellors, setAuthoritativeCounsellors] = React.useState<
    EligibleCounsellorOption[]
  >([]);
  const [consultantId, setConsultantId] = React.useState(initialLead?.consultant_id || '');
  const [consultantName, setConsultantName] = React.useState(initialLead?.consultant_name || '');
  const [consultantError, setConsultantError] = React.useState('');
  const [consultants, setConsultants] = React.useState<EligibleConsultantOption[]>([]);
  const [consultantsLoading, setConsultantsLoading] = React.useState(true);
  const [consultantsError, setConsultantsError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    if (!user?.id) return;
    fetchAuthoritativeCounsellors()
      .then((list) => {
        if (active && Array.isArray(list)) setAuthoritativeCounsellors(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);

  const counsellorMap = React.useMemo(() => {
    const map = new Map<string, { full_name: string; role: string }>();
    (store.users || []).forEach((u) => {
      map.set(u.id, { full_name: u.full_name, role: u.role });
    });
    authoritativeCounsellors.forEach((c) => {
      map.set(c.id, { full_name: c.full_name, role: c.role });
    });
    return map;
  }, [authoritativeCounsellors]);

  const availableCounsellors = React.useMemo(() => {
    if (authoritativeCounsellors.length > 0) {
      return authoritativeCounsellors;
    }
    const currentTenant = (user && tenantId(user)) || 'default';
    return getEligibleAdmissionsCounsellors(store.users || [], currentTenant);
  }, [authoritativeCounsellors, user]);

  const initialParsedPhone = React.useMemo(
    () => (initialLead?.phone ? parseStoredPhone(initialLead.phone, initialLead.country_code || '+91') : null),
    [initialLead]
  );

  const initialParsedWhatsapp = React.useMemo(() => {
    if (!initialLead?.whatsapp_number) return null;
    const waDigits = initialLead.whatsapp_number.replace(/\D/g, '');
    const phoneDigits = (initialLead.phone || '').replace(/\D/g, '');
    if (!waDigits || waDigits === phoneDigits) return null;
    return parseStoredPhone(
      initialLead.whatsapp_number,
      initialLead.whatsapp_country_code || initialLead.country_code || '+91'
    );
  }, [initialLead]);

  // Form State
  const [name, setName] = React.useState(() => initialLead?.full_name || '');
  const [phone, setPhone] = React.useState(
    () => initialParsedPhone?.nationalNumber || initialLead?.phone || ''
  );
  const [phoneCountryCode, setPhoneCountryCode] = React.useState(
    () => initialLead?.country_code || initialParsedPhone?.dialCode || '+91'
  );
  const [phoneError, setPhoneError] = React.useState('');
  const [alternatePhone, setAlternatePhone] = React.useState(
    () => initialParsedWhatsapp?.nationalNumber || ''
  );
  const [altPhoneCountryCode, setAltPhoneCountryCode] = React.useState(
    () => initialParsedWhatsapp?.dialCode || initialLead?.whatsapp_country_code || '+91'
  );
  const [alternatePhoneError, setAlternatePhoneError] = React.useState('');
  const [email, setEmail] = React.useState(() => initialLead?.email || '');
  const [emailError, setEmailError] = React.useState('');
  const [photoUrl, setPhotoUrl] = React.useState('');
  const [photoPreview, setPhotoPreview] = React.useState('');
  const [photoError, setPhotoError] = React.useState('');
  const [isPhotoUploading, setIsPhotoUploading] = React.useState(false);
  const [dob, setDob] = React.useState(() => initialLead?.dob || '');
  const [gender, setGender] = React.useState<'Male' | 'Female' | 'Other'>('Male');
  const [address, setAddress] = React.useState(() => initialLead?.address || '');
  const [city, setCity] = React.useState('Hyderabad');
  const [stateCode, setStateCode] = React.useState('36');
  const [education, setEducation] = React.useState(
    () => initialLead?.education || initialLead?.current_status || 'B.Tech / MBA / B.Com'
  );
  const [experienceYears, setExperienceYears] = React.useState<number | ''>(
    () => (initialLead ? parseLeadExperienceYears(initialLead.experience, initialLead.experience_years) : '')
  );
  const [employmentStatus, setEmploymentStatus] = React.useState<
    'Employed' | 'Unemployed' | 'Student' | 'Career Gap'
  >(() =>
    initialLead
      ? mapLeadStatusToEmployment(
          initialLead.current_status,
          parseLeadExperienceYears(initialLead.experience, initialLead.experience_years)
        )
      : 'Employed'
  );

  const isLiveMode = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL.includes('mock-sap-lms')
  );
  const initialCourses = isLiveMode ? [] : store.courses;
  const defaultCourseId = initialLead?.interested_course_id || initialCourses[0]?.id || '';
  const defaultCourseObj = initialCourses.find((c) => c.id === defaultCourseId);
  const defaultIsPt = isPersonalTrainingCourse(defaultCourseObj);
  const defaultPtBatch = defaultIsPt
    ? resolvePersonalTrainingBatchForCourse(store.batches || [], defaultCourseId, initialLead?.institute_id || user?.institute_id)
    : undefined;

  const [courses, setCourses] = React.useState<Course[]>(initialCourses);
  const [coursesLoaded, setCoursesLoaded] = React.useState<boolean>(!isLiveMode);
  const [courseError, setCourseError] = React.useState<string>('');
  const publishedCourses = React.useMemo(() => {
    return (courses || []).filter((c) => !c.status || c.status === 'Published');
  }, [courses]);

  const [courseId, setCourseId] = React.useState(defaultCourseId);

  React.useEffect(() => {
    let isMounted = true;
    async function syncAuthoritativeCourses() {
      try {
        const data = await getCourses();
        if (!isMounted) return;
        const safeList = Array.isArray(data) ? data : [];
        const activeList = safeList.filter((c) => !c.status || c.status === 'Published');
        setCourses(safeList);
        setCoursesLoaded(true);
        if (activeList.length === 0) {
          setCourseId('');
          setCourseError('No active courses available. Please configure the Course Master before registering a student.');
        } else {
          setCourseError('');
          setCourseId((prev) => {
            if (prev && activeList.some((c) => c.id === prev)) return prev;
            return activeList[0].id;
          });
        }
      } catch (err: any) {
        if (!isMounted) return;
        console.warn('[Admissions] Failed to load authoritative courses:', err);
        setCourses([]);
        setCoursesLoaded(true);
        setCourseId('');
        setCourseError(err?.message || 'Unable to load authoritative Course Master records.');
      }
    }
    syncAuthoritativeCourses();
    return () => {
      isMounted = false;
    };
  }, []);

  React.useEffect(() => {
    let active = true;
    if (!user?.id) return;
    void (async () => {
      try {
        const list = await fetchAuthoritativeConsultants({
          courseId: courseId || null,
          instituteId: initialLead?.institute_id || user?.institute_id || null,
        });
        if (!active) return;
        setConsultants(list);
        setConsultantsError(null);
        setConsultantId((prev) => {
          if (prev && !list.some((c) => c.id === prev)) {
            setConsultantName('');
            return '';
          }
          return prev;
        });
      } catch (err: any) {
        if (!active) return;
        setConsultants([]);
        setConsultantsError(err?.message || 'Unable to load consultants');
      } finally {
        if (active) setConsultantsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.id, user?.institute_id, initialLead?.institute_id, courseId]);

  const [trainingMode, setTrainingMode] = React.useState<
    'Online' | 'Offline' | 'Classroom' | 'Hybrid'
  >(() =>
    initialLead?.training_preference === 'Offline'
      ? 'Classroom'
      : initialLead?.training_preference || 'Hybrid'
  );
  const [batchId, setBatchId] = React.useState(
    () => (defaultIsPt ? defaultPtBatch?.id || PERSONAL_TRAINING_DEFAULT_SENTINEL : '')
  );
  const [batchError, setBatchError] = React.useState('');

  // Inline Create Batch Modal State
  const [isAddBatchModalOpen, setIsAddBatchModalOpen] = React.useState(false);
  const [newBatchTimingPreset, setNewBatchTimingPreset] = React.useState('10 AM');
  const [newBatchCustomTime, setNewBatchCustomTime] = React.useState('10:00');
  const [newBatchMonth, setNewBatchMonth] = React.useState(() => {
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    return months[new Date().getMonth()];
  });
  const [newBatchYear, setNewBatchYear] = React.useState(() =>
    String(new Date().getFullYear()).slice(-2)
  );
  const [newBatchStartDate, setNewBatchStartDate] = React.useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newBatchTrainerId, setNewBatchTrainerId] = React.useState('');
  const [newBatchMode, setNewBatchMode] = React.useState<'Online' | 'Offline'>('Online');
  const [newBatchCapacity, setNewBatchCapacity] = React.useState(25);
  const [newBatchName, setNewBatchName] = React.useState('10AM NOV 26');
  const [newBatchError, setNewBatchError] = React.useState('');

  const availableTrainers = React.useMemo(() => {
    return (store.users || []).filter(
      (u) => u.role === 'trainer' || u.role === 'support' || u.role === 'admin'
    );
  }, []);

  const [counsellorId, setCounsellorId] = React.useState(
    () => initialLead?.counsellor_id || (role === 'counsellor' && user?.id ? user.id : '')
  );
  const [counsellorName, setCounsellorName] = React.useState(
    () => initialLead?.counsellor_name || (role === 'counsellor' && user?.full_name ? user.full_name : '')
  );
  const [counsellorError, setCounsellorError] = React.useState('');
  const [trainingCategoryOverride, setTrainingCategoryOverride] =
    React.useState<TrainingCategory | null>(null);
  const activeSelectedCourse = React.useMemo(
    () => (courses || []).find((c) => c.id === courseId),
    [courses, courseId]
  );
  const trainingCategory: TrainingCategory =
    trainingCategoryOverride ??
    detectTrainingCategory(activeSelectedCourse?.course_name) ??
    'Normal Training';
  const setTrainingCategory = React.useCallback((next: TrainingCategory) => {
    setTrainingCategoryOverride(next);
  }, []);
  const [discount, setDiscount] = React.useState<number | ''>('');
  const [charges, setCharges] = React.useState<number | ''>('');
  const [discountError, setDiscountError] = React.useState('');
  const [feeDueDate, setFeeDueDate] = React.useState('');
  const [feeDueDateError, setFeeDueDateError] = React.useState('');
  const [discountReason, setDiscountReason] = React.useState('');
  const [discountReasonError, setDiscountReasonError] = React.useState('');
  const [convertedLeadId, setConvertedLeadId] = React.useState<string | undefined>(() => initialLead?.id);

  React.useEffect(() => {
    if (!initialLead) return;
    const timer = window.setTimeout(() => {
      const parsedP = parseStoredPhone(initialLead.phone || '', initialLead.country_code || '+91');
      setName(initialLead.full_name || '');
      setPhone(parsedP.nationalNumber || initialLead.phone || '');
      setPhoneCountryCode(initialLead.country_code || parsedP.dialCode || '+91');
      setEmail(initialLead.email || '');
      setDob(initialLead.dob || '');
      setAddress(initialLead.address || '');
      if (initialLead.interested_course_id) setCourseId(initialLead.interested_course_id);
      if (initialLead.counsellor_id) setCounsellorId(initialLead.counsellor_id);
      if (initialLead.counsellor_name) setCounsellorName(initialLead.counsellor_name);
      setConvertedLeadId(initialLead.id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialLead]);

  // Edit / Training Type Conversion State
  const [editLoading, setEditLoading] = React.useState(isEditMode);
  const [editLoadError, setEditLoadError] = React.useState<string | null>(null);
  const [editAdmission, setEditAdmission] = React.useState<Admission | null>(null);
  const [editVerifiedPaid, setEditVerifiedPaid] = React.useState(0);
  const [editPrevSummary, setEditPrevSummary] = React.useState<{
    courseFee: number;
    discount: number;
    netPayable: number;
    trainingType: TrainingCategory;
  } | null>(null);
  const [isEditingCourse, setIsEditingCourse] = React.useState(false);
  const [conversionNote, setConversionNote] = React.useState('');
  const [confirmCourseChange, setConfirmCourseChange] = React.useState(false);
  const [effectiveDate, setEffectiveDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [conversionHistory, setConversionHistory] = React.useState<any[]>([]);

  React.useEffect(() => {
    if (!isEditMode || !initialAdmissionId) return;
    let active = true;
    const loadTimer = window.setTimeout(() => {
      if (active) {
        setEditLoading(true);
        setEditLoadError(null);
      }
    }, 0);
    fetch(`/api/admissions/${encodeURIComponent(initialAdmissionId)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        if (!data?.success || !data.admission) {
          throw new Error(data?.error || 'Failed to load admission details.');
        }
        const adm: Admission = data.admission;
        const stu = data.student;
        setEditAdmission(adm);

        const parsedPhone = parseStoredPhone(adm.phone || stu?.phone || '', '+91');
        setName(adm.student_name || stu?.full_name || '');
        setPhone(parsedPhone.nationalNumber || adm.phone || '');
        setPhoneCountryCode(parsedPhone.dialCode || '+91');

        const altRaw = adm.alternate_phone || stu?.alternate_phone || '';
        if (altRaw) {
          const parsedAlt = parseStoredPhone(altRaw, parsedPhone.dialCode || '+91');
          setAlternatePhone(parsedAlt.nationalNumber || altRaw);
          setAltPhoneCountryCode(parsedAlt.dialCode || '+91');
        }

        setEmail(adm.email || stu?.email || '');
        setDob(adm.dob || '');
        if (adm.gender) setGender(adm.gender as any);
        setAddress(adm.address || stu?.address || '');
        setCity(adm.city || stu?.city || 'Hyderabad');
        if (adm.state || stu?.state) {
          const matchedState = resolveState(String(adm.state || stu?.state));
          if (matchedState?.code) setStateCode(matchedState.code);
        }
        if (adm.education) setEducation(adm.education);
        if (adm.experience_years !== undefined && adm.experience_years !== null) {
          setExperienceYears(adm.experience_years);
        }
        if (adm.current_employment_status) {
          setEmploymentStatus(adm.current_employment_status as any);
        }
        if (adm.course_id) setCourseId(adm.course_id);
        if (adm.training_mode) setTrainingMode(adm.training_mode as any);
        if (adm.batch_id) setBatchId(adm.batch_id);
        if (adm.counsellor_id) setCounsellorId(adm.counsellor_id);
        if (adm.counsellor_name) setCounsellorName(adm.counsellor_name);

        const prevType: TrainingCategory =
          (adm.training_category as TrainingCategory) ||
          detectTrainingCategory(adm.course_name) ||
          'Normal Training';
        setTrainingCategoryOverride(prevType);

        const cId = data.consultant_id || adm.consultant_id || stu?.consultant_id || '';
        const cName = data.consultant_name || adm.consultant_name || stu?.consultant_name || '';
        setConsultantId(cId || '');
        setConsultantName(cName || '');

        const prevFee = Number(data.feeSummary?.courseFee ?? adm.course_fee ?? 0);
        const prevDisc = Number(data.feeSummary?.discount ?? adm.discount ?? 0);
        const prevNet = Number(data.feeSummary?.netPayable ?? adm.net_payable ?? Math.max(0, prevFee - prevDisc));
        setDiscount(prevDisc > 0 ? prevDisc : 0);
        setFeeDueDate(adm.fee_due_date ? String(adm.fee_due_date).slice(0, 10) : '');
        setEditVerifiedPaid(Number(data.feeSummary?.verifiedPaidAmount ?? stu?.paid_amount ?? 0));
        setEditPrevSummary({
          courseFee: prevFee,
          discount: prevDisc,
          netPayable: prevNet,
          trainingType: prevType,
        });
        setConversionHistory(Array.isArray(data.conversionHistory) ? data.conversionHistory : []);
      })
      .catch((err: any) => {
        if (active) setEditLoadError(err?.message || 'Unable to load admission details.');
      })
      .finally(() => {
        window.clearTimeout(loadTimer);
        if (active) setEditLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(loadTimer);
    };
  }, [isEditMode, initialAdmissionId]);

  // Bank Details
  const authorizedAccounts = React.useMemo(() => getAuthorizedBankAccounts(role), [role]);
  const [ourBankName, setOurBankName] = React.useState('');
  const [ourBankAccountName, setOurBankAccountName] = React.useState('');
  const [ourBankAccountId, setOurBankAccountId] = React.useState('');
  const [ourUpiDetails, setOurUpiDetails] = React.useState('');
  const [bankPreset, setBankPreset] = React.useState<string>('');
  const [bankPresetError, setBankPresetError] = React.useState('');

  // Initial Payment State (no toggle: entering > 0 automatically records an initial payment)
  const [initialPaymentAmount, setInitialPaymentAmount] = React.useState<number | ''>('');
  const numericInitialPayment = Number(initialPaymentAmount) || 0;
  const collectInitialPayment = numericInitialPayment > 0;
  const [initialPaymentMode, setInitialPaymentMode] = React.useState<PaymentMethod>('UPI');
  const [initialPaymentRef, setInitialPaymentRef] = React.useState('');
  const [initialPaymentDate, setInitialPaymentDate] = React.useState(actualPaymentDate);
  const [payDateError, setPayDateError] = React.useState('');
  const paymentProofGeneration = React.useRef(0);
  const paymentProofVersion = paymentProofGeneration.current;
  const [initialPaymentProofUrl, setInitialPaymentProofUrl] = React.useState('');
  const [paymentProofError, setPaymentProofError] = React.useState('');
  const [isPaymentProofUploading, setIsPaymentProofUploading] = React.useState(false);
  const [initialPaymentNotes, setInitialPaymentNotes] = React.useState('');

  const [admissionSuccessModal, setAdmissionSuccessModal] = React.useState<{
    admission: Admission;
    student: any;
    receipt?: Receipt;
    paidAmount: number;
    paymentPending?: boolean;
  } | null>(null);

  const changeInitialPaymentMode = (mode: PaymentMethod) => {
    paymentProofGeneration.current += 1;
    setInitialPaymentMode(mode);
    setIsPaymentProofUploading(false);
    if (mode === 'Cash') {
      setInitialPaymentRef('');
      setInitialPaymentProofUrl('');
    }
    if (mode === 'Credit Card') {
      if (numericInitialPayment > 0 && charges === '') {
        setCharges(Number((numericInitialPayment * 0.02).toFixed(2)));
      }
    } else if (initialPaymentMode === 'Credit Card') {
      setCharges('');
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError('');

    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validTypes.includes(file.type.toLowerCase())) {
      setPhotoError('Supported photo formats: JPG, JPEG, PNG, WEBP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setPhotoError('Student photograph size must not exceed 2 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setPhotoPreview(reader.result as string);
    };
    reader.readAsDataURL(file);

    setIsPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('bucket', 'student-photos');
      const res = await fetch('/api/students/photo', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.success && data.url) {
        setPhotoUrl(data.url);
      } else {
        setPhotoError(data.error || 'Failed to upload photo. Please retry.');
      }
    } catch (err: any) {
      setPhotoError(err.message || 'Photo upload failed.');
    } finally {
      setIsPhotoUploading(false);
    }
  };

  const handlePhotoRemove = () => {
    setPhotoUrl('');
    setPhotoPreview('');
    setPhotoError('');
  };

  const courseBatches = filterBatchesByCourseAndInstitute(
    store.batches || [],
    courseId,
    initialLead?.institute_id || user?.institute_id
  );
  const selectedCourse = React.useMemo(() => {
    return (courses || []).find((c) => c.id === courseId);
  }, [courses, courseId]);
  const isPtCourse = isPersonalTrainingCourse(selectedCourse);
  const normalCourseBatches = React.useMemo(
    () => courseBatches.filter((b) => !isPersonalTrainingBatch(b)),
    [courseBatches]
  );
  const resolvedPtBatch = React.useMemo(
    () =>
      isPtCourse
        ? resolvePersonalTrainingBatchForCourse(
            store.batches || [],
            courseId,
            initialLead?.institute_id || user?.institute_id
          )
        : undefined,
    [isPtCourse, courseId, initialLead?.institute_id, user?.institute_id]
  );

  const feeInfo = React.useMemo(() => {
    return getStandardFeeForCourseAndTraining({
      courseId,
      trainingCategory,
      trainingMode,
      selectedCourse,
      baselineFee: selectedCourse?.price ?? (selectedCourse as any)?.fee,
      enrollmentDate: new Date().toISOString().slice(0, 10),
    });
  }, [courseId, trainingCategory, trainingMode, selectedCourse]);

  const courseFee = feeInfo.standard_fee;
  const discountAmount = typeof discount === 'number' ? discount : 0;
  const netPayable = Math.max(0, courseFee - discountAmount);
  const MIN_FEE_AFTER_DISCOUNT = 20000;
  const maxAllowedDiscount = Math.max(0, courseFee - MIN_FEE_AFTER_DISCOUNT);
  const isBelowMinFeeAfterDiscount = courseFee >= MIN_FEE_AFTER_DISCOUNT && netPayable < MIN_FEE_AFTER_DISCOUNT;
  const isFullPayment =
    (collectInitialPayment && numericInitialPayment >= netPayable) || netPayable === 0;
  const isFeeDueDateRequired = !isFullPayment;

  const handleCreateNewBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newBatchName.trim();
    if (!trimmedName) {
      setNewBatchError('Batch Name is required.');
      return;
    }
    if (!courseId) {
      setNewBatchError('Please select a course first.');
      return;
    }
    const exists = (store.batches || []).some(
      (b) =>
        b.course_id === courseId &&
        b.batch_name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (exists) {
      setNewBatchError(`A batch named "${trimmedName}" already exists for this course.`);
      return;
    }

    const { startTime, endTime } = resolveBatchTimingPreset(newBatchTimingPreset, newBatchCustomTime);

    const trainer =
      availableTrainers.find((t) => t.id === newBatchTrainerId) || availableTrainers[0];
    const batchCode = `BTC-${trimmedName.replace(/\s+/g, '-')}-${Date.now().toString().slice(-4)}`;

    try {
      const created = await createBatch({
        batch_code: batchCode,
        batch_name: trimmedName,
        course_id: courseId,
        trainer_id: trainer?.id || 'usr-trainer',
        training_mode: newBatchMode === 'Offline' ? 'Classroom' : 'Online',
        start_date: newBatchStartDate,
        end_date: new Date(new Date(newBatchStartDate).getTime() + 60 * 24 * 3600 * 1000)
          .toISOString()
          .slice(0, 10),
        start_time: startTime,
        end_time: endTime,
        days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
        maximum_capacity: newBatchCapacity || 25,
        status: 'Upcoming',
      });

      setBatchId(created.id);
      setBatchError('');
      setIsAddBatchModalOpen(false);
      setNewBatchError('');
    } catch (err: any) {
      setNewBatchError(err.message || 'Failed to create batch.');
    }
  };

  const handleUpdateAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isSubmitting || !initialAdmissionId || !editAdmission) return;

    const phoneCheck = validatePhoneNumber(phoneCountryCode, phone, 'Phone number', true);
    if (!phoneCheck.isValid) {
      setPhoneError(phoneCheck.error || 'Please enter a valid phone number.');
      return;
    }

    if (alternatePhone.trim()) {
      const altCheck = validatePhoneNumber(altPhoneCountryCode, alternatePhone, 'Alternate mobile number', false);
      if (!altCheck.isValid) {
        setAlternatePhoneError(altCheck.error || 'Please enter a valid alternate mobile number.');
        return;
      }
    }

    const emailCheck = validateEmailAddress(email, 'Email Address');
    if (!emailCheck.isValid) {
      setEmailError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }

    if (isPtCourse && !consultantId) {
      setConsultantError('Please assign a Consultant for Personal Training.');
      return;
    }

    if (discountAmount < 0 || discountAmount > courseFee) {
      setDiscountError(`Discount cannot exceed course fee (${formatINR(courseFee)}).`);
      return;
    }

    const prevCourseId = editAdmission?.course_id || '';
    const prevTrainingCategory = (editAdmission?.training_category as TrainingCategory) || 'Normal Training';
    const isCourseOrTrainingChanged =
      Boolean(prevCourseId && courseId && prevCourseId !== courseId) ||
      trainingCategory !== prevTrainingCategory;

    if (isCourseOrTrainingChanged && !confirmCourseChange) {
      toast.error('Confirmation required', 'Please confirm the course change and revised fee calculation before saving.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/admissions/${encodeURIComponent(initialAdmissionId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          student_name: name.trim(),
          country_code: phoneCountryCode,
          phone: phoneCheck.normalized || phone.trim(),
          alternate_phone: alternatePhone.trim()
            ? validatePhoneNumber(altPhoneCountryCode, alternatePhone, 'Alternate mobile', false).normalized || alternatePhone.trim()
            : null,
          email: emailCheck.normalized || email.trim(),
          dob: dob || null,
          gender,
          education: education.trim() || null,
          experience_years: experienceYears === '' ? 0 : Number(experienceYears),
          current_employment_status: employmentStatus,
          address: address.trim() || null,
          city: city.trim() || null,
          state: resolveState(stateCode)?.name || stateCode,
          course_id: courseId,
          training_category: trainingCategory,
          training_mode: trainingMode,
          batch_id: batchId || null,
          counsellor_id: counsellorId || null,
          counsellor_name: counsellorName || null,
          consultant_id: consultantId || null,
          consultant_name: consultantName || null,
          course_fee: courseFee,
          discount: discountAmount,
          discount_reason: discountReason.trim() || null,
          fee_due_date: feeDueDate || null,
          conversion_note: conversionNote.trim() || null,
          effective_date: effectiveDate || null,
          confirm_course_change: isCourseOrTrainingChanged ? confirmCourseChange : true,
          expected_updated_at: editAdmission?.updated_at || null,
          idempotency_key: isCourseOrTrainingChanged
            ? `${initialAdmissionId}-${courseId}-${trainingCategory}-${courseFee}-${discountAmount}`
            : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        throw new Error(
          json?.error ||
            'This admission was updated by another user. Refresh the admission and review the latest details before saving again.'
        );
      }
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to update student admission.');
      }
      toast.success(
        json.converted ? 'Course converted & admission updated' : 'Admission updated',
        json.message || 'Student admission saved successfully.'
      );
      onClose();
      await onSuccess?.(json);
    } catch (err: any) {
      toast.error('Update failed', err?.message || 'Unable to update student admission.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || isSubmitting) return;

    if (isPhotoUploading) {
      setPhotoError('Please wait for the student photograph to finish uploading.');
      return;
    }

    const phoneVal = validatePhoneNumber(phoneCountryCode, phone, 'Phone Number', true);
    if (!phoneVal.isValid) {
      setPhoneError(phoneVal.error || 'Please enter a valid mobile number.');
      return;
    }
    setPhoneError('');

    let finalAltPhone: string | undefined = undefined;
    if (alternatePhone.trim()) {
      const altVal = validatePhoneNumber(
        altPhoneCountryCode,
        alternatePhone,
        'Alternate mobile number',
        false
      );
      if (!altVal.isValid) {
        setAlternatePhoneError(altVal.error || 'Please enter a valid alternate mobile number.');
        return;
      }
      finalAltPhone = altVal.normalized || alternatePhone.trim();
    }
    setAlternatePhoneError('');

    const emailVal = validateEmailAddress(email, 'Email address', true);
    if (!emailVal.isValid) {
      setEmailError(emailVal.error || 'Please enter a valid email address.');
      return;
    }
    setEmailError('');

    if (collectInitialPayment && (!Number.isFinite(numericInitialPayment) || numericInitialPayment <= 0)) {
      alert('Amount to Collect must be greater than zero.');
      return;
    }

    const todayDateStr = actualPaymentDate();
    if (collectInitialPayment && initialPaymentDate && initialPaymentDate > todayDateStr) {
      setPayDateError('Pay Date cannot be a future date.');
      return;
    }
    setPayDateError('');

    if (collectInitialPayment && initialPaymentMode !== 'Cash') {
      if (
        !bankPreset.trim() ||
        !ourBankName.trim() ||
        !ourBankAccountName.trim() ||
        !ourBankAccountId.trim()
      ) {
        setBankPresetError('Please select a receiving bank.');
        return;
      }
    }
    setBankPresetError('');

    const dueValidation = validateFeeDueDate({
      feeDueDate: isFullPayment ? undefined : feeDueDate.trim() ? feeDueDate : undefined,
      admissionDate: new Date().toISOString().slice(0, 10),
      netPayable,
      collectInitialPayment,
      initialPaymentAmount: collectInitialPayment ? numericInitialPayment : 0,
    });
    if (!dueValidation.isValid) {
      setFeeDueDateError(dueValidation.error || 'Please select a valid Fee Due Date.');
      return;
    }
    setFeeDueDateError('');

    if (convertedLeadId) {
      const lead = store.leads.find((l) => l.id === convertedLeadId);
      if (lead && isLeadConverted(lead, store.admissions)) {
        alert(
          `Lead ${lead.full_name} has already been converted to an admission.`
        );
        onClose();
        setConvertedLeadId(undefined);
        return;
      }
    }
    setIsSubmitting(true);

    if (!isPtCourse && !batchId && normalCourseBatches.length > 0) {
      setBatchError(
        'Please select a batch with available seats. All full batches are disabled.'
      );
      setIsSubmitting(false);
      return;
    }

    if (batchId) {
      const selectedBatch = (store.batches || []).find((b) => b.id === batchId);
      if (selectedBatch) {
        if (selectedBatch.course_id !== courseId) {
          alert(
            `Invalid batch selection: Batch "${selectedBatch.batch_name}" belongs to another course. Please select a batch for the enrolled course.`
          );
          setIsSubmitting(false);
          return;
        }
        const cap = selectedBatch.maximum_capacity ?? 25;
        if ((selectedBatch.current_enrolled || 0) >= cap) {
          setBatchError(
            `"${selectedBatch.batch_name}" is full (${selectedBatch.current_enrolled}/${cap}). Please select another batch.`
          );
          setIsSubmitting(false);
          return;
        }
      }
    }

    if (isBelowMinFeeAfterDiscount) {
      setDiscountError(
        `Total fee after discount cannot be less than ${formatINR(MIN_FEE_AFTER_DISCOUNT)} (max discount: ${formatINR(maxAllowedDiscount)}).`
      );
      setIsSubmitting(false);
      return;
    }
    setDiscountError('');

    if (discountAmount > 0 && !discountReason.trim()) {
      setDiscountReasonError(
        'Discount reason is mandatory whenever a non-zero discount is entered.'
      );
      setIsSubmitting(false);
      return;
    }
    setDiscountReasonError('');

    if (!counsellorId) {
      setCounsellorError('Counsellor Name is mandatory for new enrollments.');
      setIsSubmitting(false);
      return;
    }
    setCounsellorError('');

    if (
      collectInitialPayment &&
      numericInitialPayment > 0 &&
      initialPaymentMode !== 'Cash' &&
      !isValidPaymentReference(initialPaymentRef)
    ) {
      alert(PAYMENT_REFERENCE_ERROR);
      setIsSubmitting(false);
      return;
    }

    if (
      collectInitialPayment &&
      numericInitialPayment > 0 &&
      initialPaymentMode !== 'Cash' &&
      !initialPaymentProofUrl.trim()
    ) {
      setPaymentProofError('Payment proof screenshot is mandatory for non-cash payments.');
      setIsSubmitting(false);
      return;
    }
    setPaymentProofError('');

    if (isPtCourse && (!consultantId || !consultantId.trim())) {
      setConsultantError('Please select an assigned consultant.');
      setIsSubmitting(false);
      return;
    }
    setConsultantError('');

    try {
      const result = await paymentWorkflowClient.createAdmission({
        student_name: name,
        country_code: phoneCountryCode,
        phone: phoneVal.normalized || phone,
        alternate_phone: finalAltPhone,
        email,
        photo_url: photoUrl || undefined,
        dob,
        gender,
        address,
        city,
        state: INDIAN_STATE_CODES[stateCode] || 'Telangana',
        state_code: stateCode,
        education,
        experience_years: Number(experienceYears) || 0,
        current_employment_status: employmentStatus,
        course_id: courseId,
        training_mode: trainingMode,
        training_category: trainingCategory,
        batch_id: batchId,
        admission_date: new Date().toISOString().slice(0, 10),
        fee_due_date: isFullPayment ? undefined : feeDueDate.trim() ? feeDueDate : undefined,
        course_fee: courseFee,
        discount: discountAmount,
        charges: typeof charges === 'number' && charges > 0 ? charges : undefined,
        discount_reason: discountReason,
        payment_plan: 'Full Payment',
        counsellor_id: counsellorId,
        counsellor_name:
          counsellorName || counsellorMap.get(counsellorId)?.full_name || user.full_name,
        consultant_id: isPtCourse ? consultantId || undefined : undefined,
        consultant_name: isPtCourse ? consultantName || undefined : undefined,
        require_consultant: isPtCourse,
        lead_id: convertedLeadId,
        collect_initial_payment: collectInitialPayment,
        initial_payment_amount: collectInitialPayment ? numericInitialPayment : 0,
        payment_mode: initialPaymentMode,
        transaction_reference: initialPaymentMode === 'Cash' ? null : initialPaymentRef,
        payment_proof_url: initialPaymentMode === 'Cash' ? undefined : initialPaymentProofUrl,
        payment_date: initialPaymentDate || actualPaymentDate(),
        initial_payment_notes: initialPaymentNotes,
        our_bank_profile_id:
          collectInitialPayment && initialPaymentMode !== 'Cash' && bankPreset !== 'custom'
            ? bankPreset
            : undefined,
        our_bank_name:
          collectInitialPayment && initialPaymentMode !== 'Cash' ? ourBankName : undefined,
        our_bank_account_name:
          collectInitialPayment && initialPaymentMode !== 'Cash'
            ? ourBankAccountName
            : undefined,
        our_bank_account_id:
          collectInitialPayment && initialPaymentMode !== 'Cash'
            ? ourBankAccountId
            : undefined,
        our_upi_details:
          collectInitialPayment && (initialPaymentMode === 'UPI' || ourUpiDetails)
            ? ourUpiDetails
            : undefined,
      });

      toast.success('Admission created successfully', result.admission?.student_name || name.trim());
      onClose();
      setAdmissionSuccessModal({
        admission: result.admission,
        student: result.student,
        receipt: result.receipt,
        paymentPending: !!result.payment,
        paidAmount: collectInitialPayment ? numericInitialPayment : 0,
      });

      setName('');
      setPhone('');
      setPhoneCountryCode('+91');
      setPhoneError('');
      setAlternatePhone('');
      setAltPhoneCountryCode('+91');
      setAlternatePhoneError('');
      setPhotoUrl('');
      setPhotoPreview('');
      setPhotoError('');
      setEmail('');
      setAddress('');
      setDiscount('');
      setCharges('');
      setDiscountError('');
      setFeeDueDate('');
      setFeeDueDateError('');
      setDiscountReason('');
      setDiscountReasonError('');
      setInitialPaymentAmount('');
      setInitialPaymentRef('');
      setInitialPaymentProofUrl('');
      setInitialPaymentDate(actualPaymentDate());
      setPayDateError('');
      setInitialPaymentNotes('');
      setConsultantId('');
      setConsultantName('');
      setConvertedLeadId(undefined);
      await onSuccess?.(result);
    } catch (err: any) {
      setCourseError(err.message || 'Unable to create admission.');
      if (typeof err?.message === 'string' && /course/i.test(err.message)) {
        setCourseId('');
        getCourses()
          .then((fresh) => {
            const list = Array.isArray(fresh) ? fresh : [];
            setCourses(list);
          })
          .catch(() => {});
      }
      toast.error('Admission failed', err.message || 'Unknown error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={isEditMode ? 'Update Student Admission' : 'Register New Student Admission'}
        description={
          isEditMode
            ? `Editing existing admission ${editAdmission?.admission_number || ''} — preserves student ID, admission ID, and existing verified payments.`
            : 'Enrolls the student, assigns course & batch, creates fee account, and tracks the outstanding balance.'
        }
        maxWidth="2xl"
        className="!max-w-[780px]"
        footer={
          <div className="flex justify-end space-x-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="new-admission-form"
              variant="sap"
              size="sm"
              disabled={
                editLoading ||
                Boolean(editLoadError) ||
                isSubmitting ||
                (!isEditMode && !courseId) ||
                (!isEditMode && publishedCourses.length === 0) ||
                (!isEditMode && isPaymentProofUploading) ||
                (!isEditMode && isBelowMinFeeAfterDiscount) ||
                (!isEditMode && Boolean(payDateError)) ||
                (!isEditMode && courseBatches.length > 0 && !batchId)
              }
            >
              {isEditMode
                ? isSubmitting
                  ? 'Saving / Converting...'
                  : 'Save / Convert'
                : isSubmitting
                  ? 'Registering Admission...'
                  : 'Confirm Admission & Submit Payment'}
            </Button>
          </div>
        }
      >
        {editLoading ? (
          <div className="py-12 text-center text-xs text-slate-500 animate-pulse">
            Loading existing admission details...
          </div>
        ) : editLoadError ? (
          <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
            {editLoadError}
          </div>
        ) : (
        <form
          id="new-admission-form"
          onSubmit={isEditMode ? handleUpdateAdmission : handleCreateAdmission}
          className="space-y-2.5 text-xs"
        >
          {/* 1. Student Identity & Contact */}
          <div>
            <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] mb-1.5">
              Student & Contact Details
            </h4>
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                <div className="md:col-span-6">
                  <Input
                    label="Student Full Name *"
                    placeholder="e.g. Ramesh Kumar"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={isEditMode}
                    required
                  />
                </div>
                <div className="md:col-span-6">
                  <Input
                    label="Email Address *"
                    type="email"
                    placeholder="student@example.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError('');
                    }}
                    disabled={isEditMode}
                    required
                  />
                  {emailError && <p className="text-[11px] text-rose-500 font-medium mt-0.5">{emailError}</p>}
                </div>
                <div className="md:col-span-6">
                  <PhoneInput
                    label="Phone Number"
                    countryCode={phoneCountryCode}
                    onCountryCodeChange={(code) => setPhoneCountryCode(code)}
                    phoneNumber={phone}
                    onPhoneNumberChange={(val) => {
                      setPhone(val);
                      if (phoneError) setPhoneError('');
                    }}
                    error={phoneError}
                    disabled={isEditMode}
                    required
                    placeholder="98765 43210"
                  />
                </div>
                <div className="md:col-span-6">
                  <PhoneInput
                    label="Alternate Mobile (Opt.)"
                    countryCode={altPhoneCountryCode}
                    onCountryCodeChange={(code) => setAltPhoneCountryCode(code)}
                    phoneNumber={alternatePhone}
                    onPhoneNumberChange={(val) => {
                      setAlternatePhone(val);
                      if (alternatePhoneError) setAlternatePhoneError('');
                    }}
                    error={alternatePhoneError}
                    disabled={isEditMode}
                    placeholder="98765 43211"
                  />
                </div>
              </div>

              {/* 2. Personal & Professional Background */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-3">
                  <Input
                    label="Date of Birth *"
                    type="date"
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    disabled={isEditMode}
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Gender *
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as any)}
                    disabled={isEditMode}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <Input
                    label="Education *"
                    placeholder="B.Tech / MBA"
                    value={education}
                    onChange={(e) => setEducation(e.target.value)}
                    disabled={isEditMode}
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <Input
                    label="Exp (Yrs)"
                    type="number"
                    min="0"
                    placeholder="0"
                    value={experienceYears}
                    onChange={(e) => {
                      const val = e.target.value;
                      setExperienceYears(val === '' ? '' : Math.max(0, Number(val)));
                    }}
                    disabled={isEditMode}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Employment
                  </label>
                  <select
                    value={employmentStatus}
                    onChange={(e) => setEmploymentStatus(e.target.value as any)}
                    disabled={isEditMode}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    <option value="Employed">Employed</option>
                    <option value="Unemployed">Unemployed</option>
                    <option value="Student">Student</option>
                    <option value="Career Gap">Career Gap</option>
                  </select>
                </div>
              </div>

              {/* 3. Residential Address & Photo */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                <div className="md:col-span-5">
                  <Input
                    label="Residential Address *"
                    placeholder="House #, Street, Locality"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    disabled={isEditMode}
                    required
                  />
                </div>
                <div className="md:col-span-3">
                  <Input
                    label="City *"
                    placeholder="Hyderabad"
                    value={city}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCity(val);
                      const resolved = resolveState(val);
                      if (resolved && resolved.code) {
                        setStateCode(resolved.code);
                      }
                    }}
                    disabled={isEditMode}
                    required
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    State *
                  </label>
                  <select
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value)}
                    disabled={isEditMode}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2 py-2 text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    {Object.entries(INDIAN_STATE_CODES).map(([code, stateName]) => (
                      <option key={code} value={code}>
                        {stateName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Photo (Opt.)
                  </label>
                  <div className="flex items-center gap-1.5 h-[34px]">
                    {(photoPreview || photoUrl) && (
                      <Image
                        src={photoPreview || photoUrl}
                        alt="Student photo"
                        width={32}
                        height={32}
                        className="h-8 w-8 rounded-md object-cover border border-slate-200 shrink-0"
                        unoptimized
                      />
                    )}
                    <label className={`${isEditMode ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} flex-1 min-w-0`}>
                      <span className="w-full px-2 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-50 border border-slate-300 text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center gap-1 truncate">
                        <UploadCloud className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span className="truncate">
                          {isPhotoUploading ? 'Uploading...' : photoUrl || photoPreview ? 'Change' : 'Upload'}
                        </span>
                      </span>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                        className="hidden"
                        disabled={isEditMode || isPhotoUploading}
                        onChange={handlePhotoSelect}
                      />
                    </label>
                    {(photoUrl || photoPreview) && !isEditMode && (
                      <button
                        type="button"
                        onClick={handlePhotoRemove}
                        title="Remove photo"
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {photoError && (
                    <p role="alert" className="text-[10px] text-rose-600 font-medium mt-0.5 truncate">
                      {photoError}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Academic Selection (3 + 2 balanced rows for 2xl modal) */}
          <div className="border-t border-slate-200 pt-2.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                Academic Course & Batch Assignment
              </h4>
              {isEditMode && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIsEditingCourse((prev) => !prev)}
                  className="h-6 px-2.5 text-[11px] border-[#0A6ED1]/40 text-[#0A6ED1] hover:bg-blue-50"
                >
                  {isEditingCourse ? 'Done Editing Course' : 'Edit Course'}
                </Button>
              )}
            </div>
            {isEditMode && isEditingCourse && (
              <div className="mb-2.5 p-2.5 rounded-lg bg-blue-50/60 border border-blue-200 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-blue-900 mb-1">
                    Training Type Conversion *
                  </label>
                  <select
                    value={trainingCategory}
                    onChange={(e) => {
                      const nextType = e.target.value as TrainingCategory;
                      setTrainingCategory(nextType);
                      const baseTokens = formatCourseDisplay({
                        course_name: activeSelectedCourse?.course_name || editAdmission?.course_name || '',
                      })
                        .baseCourseName.toLowerCase()
                        .replace(/normal\s*training|personal\s*training/gi, '')
                        .trim();
                      const matchedCourse = publishedCourses.find((c) => {
                        const cname = (c.course_name || '').toLowerCase();
                        const wantsPt = nextType === 'Personal Training';
                        const hasPt = cname.includes('personal training');
                        const hasNt = cname.includes('normal training');
                        const baseMatch = baseTokens ? cname.includes(baseTokens) : true;
                        return baseMatch && (wantsPt ? hasPt : hasNt);
                      });
                      if (matchedCourse) {
                        setCourseId(matchedCourse.id);
                        setDiscount(0);
                        setConfirmCourseChange(false);
                      }
                    }}
                    className="w-full text-xs bg-white border border-blue-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                  >
                    <option value="Normal Training">Normal Training</option>
                    <option value="Personal Training">Personal Training</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-blue-900 mb-1">
                    Conversion Note (Optional)
                  </label>
                    <Input
                    value={conversionNote}
                    onChange={(e) => setConversionNote(e.target.value)}
                    placeholder="Reason for course/training conversion..."
                    className="h-8 text-xs bg-white"
                  />
                </div>
                {(() => {
                  const prevCourseId = editAdmission?.course_id || '';
                  const prevCat = (editAdmission?.training_category as TrainingCategory) || 'Normal Training';
                  const changed =
                    Boolean(prevCourseId && courseId && prevCourseId !== courseId) ||
                    trainingCategory !== prevCat;
                  if (!changed) return null;
                  const prevNet = Number(
                    editAdmission?.net_payable ??
                      Math.max(0, Number(editAdmission?.course_fee || 0) - Number(editAdmission?.discount || 0))
                  );
                  const newNet = Math.max(0, Number(courseFee || 0) - Number(discountAmount || 0));
                  const paid = Number(editVerifiedPaid || 0);
                  const signed = Number((newNet - paid).toFixed(2));
                  return (
                    <div className="md:col-span-2 mt-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs space-y-2">
                      <p className="font-bold text-amber-900">Course Change Confirmation Summary</p>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] text-slate-700">
                        <div>
                          <span className="block text-slate-500">Previous Course / Type</span>
                          <span className="font-semibold">{editAdmission?.course_name || '—'} ({prevCat})</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">New Course / Type</span>
                          <span className="font-semibold">{activeSelectedCourse?.course_name || '—'} ({trainingCategory})</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Previous Net Fee</span>
                          <span className="font-semibold">{formatINR(prevNet)}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">New Standard Fee</span>
                          <span className="font-semibold">{formatINR(Number(courseFee || 0))}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">New Applicable Discount</span>
                          <span className="font-semibold">{formatINR(Number(discountAmount || 0))}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Revised Net Fee</span>
                          <span className="font-semibold text-blue-900">{formatINR(newNet)}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Total Verified Payments</span>
                          <span className="font-semibold text-emerald-700">{formatINR(paid)}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">
                            {signed < 0 ? 'Overpayment / Credit' : 'Additional Amount Due'}
                          </span>
                          <span className={`font-bold ${signed < 0 ? 'text-purple-700' : signed > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            {formatINR(Math.abs(signed))}
                          </span>
                        </div>
                      </div>
                      <p className="text-[11px] text-amber-800">
                        Previous course discount is not carried over automatically. Historical payments and issued receipts remain unchanged.
                      </p>
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                          Effective Date:
                          <input
                            type="date"
                            value={effectiveDate}
                            onChange={(e) => setEffectiveDate(e.target.value)}
                            className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px]"
                          />
                        </label>
                        <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmCourseChange}
                            onChange={(e) => setConfirmCourseChange(e.target.checked)}
                          />
                          I confirm this course upgrade/downgrade and revised fee calculation.
                        </label>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  SAP Course *
                </label>
                <select
                  value={courseId}
                  onChange={(e) => {
                    const newCourseId = e.target.value;
                    setCourseId(newCourseId);
                    const selected = publishedCourses.find((c) => c.id === newCourseId);
                    if (isEditMode && newCourseId !== editAdmission?.course_id) {
                      setDiscount(0);
                      setConfirmCourseChange(false);
                    }
                    if (selected) {
                      if (isPersonalTrainingCourse(selected)) {
                        setTrainingCategory('Personal Training');
                        const ptBatch = resolvePersonalTrainingBatchForCourse(
                          store.batches || [],
                          newCourseId,
                          initialLead?.institute_id || user?.institute_id
                        );
                        setBatchId(ptBatch?.id || PERSONAL_TRAINING_DEFAULT_SENTINEL);
                      } else {
                        setTrainingCategory('Normal Training');
                        setBatchId('');
                      }
                    } else {
                      setBatchId('');
                    }
                    setBatchError('');
                  }}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold"
                >
                  {publishedCourses.length === 0 ? (
                    <option value="">
                      {coursesLoaded ? 'No active courses available' : 'Loading courses...'}
                    </option>
                  ) : (
                    <>
                      <option value="">Select a course...</option>
                      {publishedCourses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {formatCourseOptionLabel(c)}
                        </option>
                      ))}
                    </>
                  )}
                </select>
                {courseError && (
                  <p className="text-[11px] text-rose-600 mt-1 font-medium">{courseError}</p>
                )}
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Training Mode *
                </label>
                <select
                  value={trainingMode}
                  onChange={(e) => setTrainingMode(e.target.value as any)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                >
                  <option value="Hybrid">Hybrid</option>
                  <option value="Offline">Offline</option>
                  <option value="Online">Online Live</option>
                  <option value="Classroom">Classroom Lab</option>
                </select>
              </div>

              {isPtCourse && (
                <div className="md:col-span-2">
                  <label
                    htmlFor="admission-assigned-consultant"
                    className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1"
                  >
                    Assigned Consultant *
                  </label>
                  <select
                    id="admission-assigned-consultant"
                    value={consultantId}
                    required={isPtCourse}
                    disabled={consultantsLoading || Boolean(consultantsError)}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const selected = consultants.find((c) => c.id === nextId);
                      setConsultantId(nextId);
                      setConsultantName(selected?.full_name || '');
                      if (consultantError) setConsultantError('');
                    }}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  >
                    <option value="">
                      {consultantsLoading
                        ? 'Loading consultants...'
                        : consultantsError
                        ? 'Unable to load consultants'
                        : consultants.length === 0
                        ? 'No active consultants'
                        : 'Select Consultant *'}
                    </option>
                    {consultants.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name}
                      </option>
                    ))}
                  </select>
                  {consultantError && (
                    <p className="mt-1 text-[10px] text-rose-600">{consultantError}</p>
                  )}
                  {consultantsError && (
                    <p className="mt-1 text-[10px] text-rose-600">{consultantsError}</p>
                  )}
                </div>
              )}

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Assign Batch * {isPtCourse && <span className="text-[10px] normal-case text-blue-700">(Auto-assigned &amp; locked)</span>}
                </label>
                {isPtCourse ? (
                  <>
                    <select
                      value={resolvedPtBatch?.id || PERSONAL_TRAINING_DEFAULT_SENTINEL}
                      disabled
                      className="w-full text-xs bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-slate-700 font-semibold cursor-not-allowed"
                    >
                      <option value={resolvedPtBatch?.id || PERSONAL_TRAINING_DEFAULT_SENTINEL}>
                        Personal Training
                      </option>
                    </select>
                    <p className="text-[10px] text-blue-700 mt-1">{PERSONAL_TRAINING_AVAILABILITY_NOTE}</p>
                  </>
                ) : (
                  <select
                    value={batchId}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_NEW_BATCH__') {
                        setIsAddBatchModalOpen(true);
                      } else {
                        setBatchId(e.target.value);
                        setBatchError('');
                      }
                    }}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                    required={normalCourseBatches.length > 0}
                  >
                    <option value="" disabled>
                      {normalCourseBatches.length > 0
                        ? 'Select a batch timing (9 AM – 4 PM)'
                        : 'No active batches for this course'}
                    </option>
                    {normalCourseBatches.map((b) => {
                      const cap = b.maximum_capacity ?? 25;
                      const enrolled = b.current_enrolled || 0;
                      const isFull = enrolled >= cap;
                      const selectedCourseName = courses.find(
                        (c) => c.id === courseId
                      )?.course_name;
                      return (
                        <option key={b.id} value={b.id} disabled={isFull}>
                          {formatBatchOptionLabel(b, selectedCourseName)}
                        </option>
                      );
                    })}
                    <option value="__ADD_NEW_BATCH__" className="text-blue-600 font-bold">
                      + Add New Batch
                    </option>
                  </select>
                )}
                {!isPtCourse &&
                  normalCourseBatches.length > 0 &&
                  !normalCourseBatches.some(
                    (b) => (b.current_enrolled || 0) < (b.maximum_capacity ?? 25)
                  ) && (
                    <p role="alert" className="mt-2 text-xs text-rose-700">
                      All batches for this course are full. Add a batch or update its capacity in
                      Batch Management before registering.
                    </p>
                  )}
                {batchError && (
                  <p role="alert" className="mt-2 text-xs text-rose-700">
                    {batchError}
                  </p>
                )}
              </div>

              <div className="md:col-span-3">
                <CounsellorSearchableDropdown
                  counsellors={availableCounsellors}
                  selectedId={counsellorId}
                  disabled={role === 'counsellor'}
                  onSelect={(c) => {
                    setCounsellorId(c.id);
                    setCounsellorName(c.full_name);
                    setCounsellorError('');
                  }}
                  required
                  error={counsellorError}
                  label={
                    role === 'counsellor' ? 'Assigned Counsellor (Locked) *' : 'Counsellor Name *'
                  }
                />
                {role === 'counsellor' && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Locked to your verified counsellor profile.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Fee Details & Initial Payment (Compact) */}
          <div className="border-t border-slate-200 pt-2.5 space-y-2.5">
            {isEditMode && editPrevSummary && (
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Previous Training Fee</span>
                  <strong className="text-slate-800">{formatINR(editPrevSummary.courseFee)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Previous Discount</span>
                  <strong className="text-slate-800">{formatINR(editPrevSummary.discount)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Previous Net Fee</span>
                  <strong className="text-slate-900">{formatINR(editPrevSummary.netPayable)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Verified Paid</span>
                  <strong className="text-emerald-700">{formatINR(editVerifiedPaid)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">New Training Fee</span>
                  <strong className="text-[#0A6ED1]">{formatINR(courseFee)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">New Discount</span>
                  <strong className="text-slate-800">{formatINR(discountAmount)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">New Net Fee</span>
                  <strong className="text-slate-900">{formatINR(netPayable)}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Revised Balance</span>
                  <strong className={netPayable - editVerifiedPaid > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                    {formatINR(Math.max(0, netPayable - editVerifiedPaid))}
                  </strong>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                  {isEditMode ? 'Fee & Discount Summary' : 'Fee & Initial Payment'}
                </h4>
                <span className="text-[11px] font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                  Net: {formatINR(netPayable)}
                </span>
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                  Paid: {formatINR(isEditMode ? editVerifiedPaid : numericInitialPayment)}
                </span>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                    netPayable - (isEditMode ? editVerifiedPaid : numericInitialPayment) > 0
                      ? 'text-amber-700 bg-amber-50 border-amber-200'
                      : 'text-slate-600 bg-slate-50 border-slate-200'
                  }`}
                >
                  Due: {formatINR(Math.max(0, netPayable - (isEditMode ? editVerifiedPaid : numericInitialPayment)))}
                </span>
              </div>
              {!isEditMode && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-semibold text-slate-400 uppercase mr-0.5">
                  Quick Pay:
                </span>
                <button
                  type="button"
                  onClick={() => setInitialPaymentAmount('')}
                  className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-200 text-slate-700 hover:bg-slate-300 transition-colors"
                >
                  ₹0 (Later)
                </button>
                <button
                  type="button"
                  onClick={() => setInitialPaymentAmount(Math.round(netPayable / 2))}
                  className="px-2 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-800 hover:bg-blue-200 border border-blue-300 transition-colors"
                >
                  50% ({formatINR(Math.round(netPayable / 2))})
                </button>
                <button
                  type="button"
                  onClick={() => setInitialPaymentAmount(netPayable)}
                  className="px-2 py-0.5 rounded text-[10px] font-medium bg-purple-100 text-purple-800 hover:bg-purple-200 border border-purple-300 transition-colors"
                >
                  Full ({formatINR(netPayable)})
                </button>
              </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Input
                label="Standard Fee"
                value={`₹${courseFee.toLocaleString('en-IN')}`}
                disabled
              />
              <Input
                label="Discount (₹)"
                type="number"
                placeholder="0"
                value={discount}
                min="0"
                max={courseFee}
                error={
                  discountError ||
                  (isBelowMinFeeAfterDiscount
                    ? `Total fee after discount cannot be less than ${formatINR(MIN_FEE_AFTER_DISCOUNT)} (max discount: ${formatINR(maxAllowedDiscount)}).`
                    : '')
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '') {
                    setDiscount('');
                    setDiscountError('');
                    setDiscountReasonError('');
                  } else {
                    const num = Number(val);
                    const clamped = num < 0 ? 0 : num > courseFee ? courseFee : num;
                    setDiscount(clamped);
                    if (
                      courseFee >= MIN_FEE_AFTER_DISCOUNT &&
                      courseFee - clamped < MIN_FEE_AFTER_DISCOUNT
                    ) {
                      setDiscountError(
                        `Total fee after discount cannot be less than ${formatINR(MIN_FEE_AFTER_DISCOUNT)} (max discount: ${formatINR(maxAllowedDiscount)}).`
                      );
                    } else {
                      setDiscountError('');
                    }
                    if (clamped <= 0) setDiscountReasonError('');
                  }
                }}
              />
              {!isEditMode && (
              <>
              <Input
                label="Collect Now (₹)"
                type="number"
                min="0"
                step="0.01"
                max={netPayable}
                placeholder="0 (Pay Later)"
                value={initialPaymentAmount}
                onChange={(e) => {
                  const val = e.target.value;
                  setInitialPaymentAmount(
                    val === '' ? '' : Math.min(netPayable, Math.max(0, Number(val)))
                  );
                }}
              />
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Pay Mode {collectInitialPayment ? '*' : ''}
                </label>
                <select
                  value={initialPaymentMode}
                  onChange={(e) => changeInitialPaymentMode(e.target.value as PaymentMethod)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800 font-semibold"
                >
                  <option value="UPI">UPI</option>
                  <option value="Credit Card">Credit Card</option>
                  <option value="Debit Card">Debit Card</option>
                  <option value="Net Banking">Net Banking</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <div>
                <Input
                  label="Charges (₹) (Optional)"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0"
                  value={charges}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCharges(val === '' ? '' : Math.max(0, Number(val)));
                  }}
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  {initialPaymentMode === 'Credit Card'
                    ? '2% credit card transaction fee'
                    : 'Optional transaction / processing fee'}
                </p>
              </div>
              <Input
                label={`Pay Date ${collectInitialPayment ? '*' : ''}`}
                type="date"
                value={initialPaymentDate}
                max={actualPaymentDate()}
                error={payDateError}
                onChange={(e) => {
                  const val = e.target.value;
                  setInitialPaymentDate(val);
                  if (val && val > actualPaymentDate()) {
                    setPayDateError('Pay Date cannot be a future date.');
                  } else {
                    setPayDateError('');
                  }
                }}
                required={collectInitialPayment}
              />
              </>
              )}
              {isEditMode ? (
                <Input
                  label="Fee Due Date (Optional)"
                  type="date"
                  value={feeDueDate}
                  onChange={(e) => {
                    setFeeDueDate(e.target.value);
                    if (feeDueDateError) setFeeDueDateError('');
                  }}
                  error={feeDueDateError}
                />
              ) : isFeeDueDateRequired ? (
                <Input
                  label="Fee Due Date *"
                  type="date"
                  value={feeDueDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => {
                    setFeeDueDate(e.target.value);
                    if (feeDueDateError) setFeeDueDateError('');
                  }}
                  required
                  error={feeDueDateError}
                />
              ) : (
                <Input label="Fee Due Date" value="Fully Paid" disabled />
              )}
            </div>

            {discountAmount > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Discount Reason *
                  </label>
                  <select
                    value={discountReason}
                    onChange={(e) => {
                      setDiscountReason(e.target.value);
                      if (discountReasonError) setDiscountReasonError('');
                    }}
                    required
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-slate-800"
                  >
                    <option value="">Select Discount Reason...</option>
                    <option value="Sales Target">Sales Target</option>
                    <option value="Festival Discount">Festival Discount</option>
                    <option value="Month-End Offer">Month-End Offer</option>
                    <option value="Management Approval">Management Approval</option>
                  </select>
                  {discountReasonError && (
                    <p className="text-[11px] text-rose-600 font-medium mt-1">
                      {discountReasonError}
                    </p>
                  )}
                </div>
              </div>
            )}

            {collectInitialPayment && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                {initialPaymentMode !== 'Cash' && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                      <PaymentReferenceField
                        id="admission-initial-payment-ref"
                        required={collectInitialPayment}
                        value={initialPaymentRef}
                        onChange={setInitialPaymentRef}
                        duplicatePayments={findPotentialDuplicatePayments(
                          store.studentPayments || [],
                          {
                            reference: initialPaymentRef,
                            amount: numericInitialPayment,
                            paymentDate: initialPaymentDate,
                          }
                        )}
                      />
                      <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                          Receiving Bank Preset *
                        </label>
                        <BankAccountSearchableDropdown
                          accounts={authorizedAccounts}
                          selectedId={bankPreset}
                          mode="fee-collection"
                          placeholder="Select bank..."
                          onSelect={(acc) => {
                            setOurBankName('');
                            setOurBankAccountName('');
                            setOurBankAccountId('');
                            setOurUpiDetails('');
                            setBankPresetError('');
                            if (acc === 'custom') {
                              setBankPreset('custom');
                            } else {
                              setBankPreset(acc.id);
                              setOurBankName(acc.bank_name);
                              setOurBankAccountName(acc.account_holder_name);
                              setOurBankAccountId(acc.account_number);
                              setOurUpiDetails(acc.upi_id || '');
                            }
                          }}
                        />
                        {bankPresetError && (
                          <p className="text-[11px] font-medium text-rose-600 mt-1">
                            {bankPresetError}
                          </p>
                        )}
                      </div>
                    </div>

                    <FileUpload
                      key={initialPaymentMode}
                      bucket="payment-proofs"
                      label="Payment Proof / Screenshot *"
                      value={initialPaymentProofUrl}
                      onChange={(url) => {
                        if (paymentProofVersion === paymentProofGeneration.current) {
                          setInitialPaymentProofUrl(url);
                          if (url && paymentProofError) setPaymentProofError('');
                        }
                      }}
                      onUploadingChange={(uploading) => {
                        if (paymentProofVersion === paymentProofGeneration.current)
                          setIsPaymentProofUploading(uploading);
                      }}
                    />
                    {paymentProofError && (
                      <p className="text-[11px] font-medium text-rose-600 mt-1">{paymentProofError}</p>
                    )}
                  </>
                )}

                <Input
                  label="Payment Remarks / Notes"
                  placeholder="e.g. Initial downpayment collected during admission registration"
                  value={initialPaymentNotes}
                  onChange={(e) => setInitialPaymentNotes(e.target.value)}
                />
              </div>
            )}
            {isEditMode && conversionHistory.length > 0 && (
              <div className="border-t border-slate-200 pt-2.5">
                <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px] mb-1.5">
                  Conversion & Update History
                </h4>
                <div className="max-h-28 overflow-y-auto space-y-1.5">
                  {conversionHistory.map((h: any) => (
                    <div key={h.id} className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px]">
                      <span className="font-semibold text-slate-800">
                        {h.old_value?.training_category || '—'} → {h.new_value?.training_category || '—'}
                      </span>
                      <span className="text-slate-500 ml-2">
                        by {h.user_name || 'Staff'} ({String(h.created_at || '').slice(0, 10)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </form>
        )}
      </Modal>

      {/* Admission Success & Receipt Confirmation Modal */}
      {admissionSuccessModal && (
        <Modal
          isOpen={!!admissionSuccessModal}
          onClose={() => setAdmissionSuccessModal(null)}
          title="Student Admission Confirmed!"
          description="The student has been successfully enrolled in the academic cohort."
          maxWidth="lg"
        >
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start space-x-3">
              <div className="h-10 w-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h3 className="font-bold text-sm text-emerald-950">
                  {admissionSuccessModal.admission.student_name}
                </h3>
                <p className="text-emerald-800">
                  Admission Number:{' '}
                  <strong className="font-mono">
                    {admissionSuccessModal.admission.admission_number}
                  </strong>
                </p>
                <p className="text-emerald-900 font-medium">
                  Student Unique ID:{' '}
                  <strong className="font-mono bg-emerald-100/90 text-emerald-900 px-2 py-0.5 rounded border border-emerald-300">
                    {admissionSuccessModal.student.student_unique_id ||
                      admissionSuccessModal.admission.student_unique_id ||
                      admissionSuccessModal.student.student_code}
                  </strong>
                </p>
                <p className="text-emerald-700 text-[11px]">
                  Course:{' '}
                  {
                    formatCourseDisplay({
                      course_name: admissionSuccessModal.admission.course_name,
                    }).baseCourseName
                  }{' '}
                  | Mode:{' '}
                  {formatTrainingMode(admissionSuccessModal.admission.training_mode) ||
                    'Mode unavailable'}{' '}
                  | Counsellor Name:{' '}
                  <strong className="font-semibold text-emerald-950">
                    {admissionSuccessModal.admission.counsellor_name ||
                      counsellorMap.get(admissionSuccessModal.admission.counsellor_id || '')
                        ?.full_name ||
                      'Not Assigned'}
                  </strong>
                </p>
              </div>
            </div>

            {admissionSuccessModal.receipt ? (
              <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-1.5 text-blue-900 font-bold">
                    <ReceiptIcon className="h-4 w-4 text-blue-600" />
                    <span>Official Payment Receipt Generated</span>
                  </div>
                  <Badge variant="success" className="text-[10px]">
                    Payment Verified
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-blue-100">
                  <div>
                    <span className="text-slate-500 text-[10px] block">Receipt Number:</span>
                    <span className="font-mono font-bold text-slate-800">
                      {admissionSuccessModal.receipt.receipt_number}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">Amount Paid Upfront:</span>
                    <span className="font-bold text-emerald-700">
                      {formatINR(admissionSuccessModal.receipt.payment_amount)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">Payment Mode:</span>
                    <span className="font-medium text-slate-800">
                      {admissionSuccessModal.receipt.payment_mode}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 text-[10px] block">Remaining Arrears:</span>
                    <span className="font-bold text-amber-700">
                      {formatINR(admissionSuccessModal.receipt.remaining_balance)}
                    </span>
                  </div>
                </div>

                {admissionSuccessModal.admission.our_bank_name && (
                  <div className="pt-2 border-t border-blue-100 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">Credited To:</span>
                    <span className="font-semibold text-slate-800">
                      {admissionSuccessModal.admission.our_bank_name}
                      {admissionSuccessModal.admission.our_bank_account_id &&
                        ` (${maskBankAccountId(admissionSuccessModal.admission.our_bank_account_id)})`}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
                <p className="font-semibold text-xs">
                  {admissionSuccessModal.paymentPending
                    ? 'Payment Pending Approval'
                    : 'No Upfront Payment Recorded'}
                </p>
                <p className="text-[11px] text-amber-700 mt-0.5">
                  {admissionSuccessModal.paymentPending
                    ? 'Payment proof has been sent to Accounts for approval. Verified balances and the receipt will update after approval.'
                    : 'The student is enrolled. Record a payment from the Accounts Desk to begin fee approval.'}{' '}
                  LMS access remains inactive until onboarding checks are completed.
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-3 border-t border-slate-100">
              {admissionSuccessModal.receipt && (
                <Link href={`/accounts/receipts/${admissionSuccessModal.receipt.id}`} target="_blank">
                  <Button
                    variant="sap"
                    size="sm"
                    className="w-full sm:w-auto text-xs flex items-center space-x-1"
                  >
                    <ReceiptIcon className="h-3.5 w-3.5" />
                    <span>View & Print Official Receipt</span>
                    <ExternalLink className="h-3 w-3 ml-1" />
                  </Button>
                </Link>
              )}
              <Link href={`/students/${admissionSuccessModal.student.id}`}>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full sm:w-auto text-xs flex items-center space-x-1"
                >
                  <span>Open Student 360° Profile</span>
                  <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </Link>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAdmissionSuccessModal(null)}
                className="text-xs"
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Create New Training Batch Modal */}
      {isAddBatchModalOpen && (
        <Modal
          isOpen={isAddBatchModalOpen}
          onClose={() => {
            setIsAddBatchModalOpen(false);
            setNewBatchError('');
          }}
          title="Create New Training Batch"
          description={`Add a new batch for ${selectedCourse?.course_name || 'selected course'} without losing any student admission details.`}
        >
          <form onSubmit={handleCreateNewBatch} className="space-y-4 text-xs">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Course (Auto-Matched)
              </label>
              <Input
                value={selectedCourse?.course_name || 'SAP S/4HANA Finance'}
                disabled
                className="bg-slate-50 text-slate-700 font-medium"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Batch Timing *
                </label>
                <select
                  value={newBatchTimingPreset}
                  onChange={(e) => setNewBatchTimingPreset(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  {NORMAL_BATCH_TIMING_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  <option value="Custom">Custom Timing...</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Month *
                </label>
                <select
                  value={newBatchMonth}
                  onChange={(e) => setNewBatchMonth(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  {['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].map(
                    (m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Year *
                </label>
                <select
                  value={newBatchYear}
                  onChange={(e) => setNewBatchYear(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  <option value="26">2026 (26)</option>
                  <option value="27">2027 (27)</option>
                  <option value="28">2028 (28)</option>
                </select>
              </div>
            </div>

            {newBatchTimingPreset === 'Custom' && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Custom Start Time *
                </label>
                <Input
                  type="time"
                  value={newBatchCustomTime}
                  onChange={(e) => setNewBatchCustomTime(e.target.value)}
                  required
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Batch Name (Auto-Suggested) *
              </label>
              <Input
                placeholder="e.g. 10AM NOV 26"
                value={newBatchName}
                onChange={(e) => {
                  setNewBatchName(e.target.value);
                  if (newBatchError) setNewBatchError('');
                }}
                required
              />
              <p className="text-[11px] text-slate-500 mt-0.5">
                Format: <code>[Time] [Month] [Year]</code> (e.g. 9AM NOV 26, 10AM NOV 26, 11AM DEC
                26, 12PM JAN 27).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Start Date *"
                type="date"
                value={newBatchStartDate}
                onChange={(e) => setNewBatchStartDate(e.target.value)}
                required
              />

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Training Mode *
                </label>
                <select
                  value={newBatchMode}
                  onChange={(e) => setNewBatchMode(e.target.value as 'Online' | 'Offline')}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  <option value="Online">Online</option>
                  <option value="Offline">Offline</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                  Assigned Trainer *
                </label>
                <select
                  value={newBatchTrainerId}
                  onChange={(e) => setNewBatchTrainerId(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  <option value="">Select Trainer...</option>
                  {availableTrainers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name} ({t.role})
                    </option>
                  ))}
                </select>
              </div>

              <Input
                label="Batch Capacity *"
                type="number"
                min={1}
                max={200}
                value={newBatchCapacity}
                onChange={(e) => setNewBatchCapacity(Number(e.target.value))}
                required
              />
            </div>

            {newBatchError && <p className="text-xs text-rose-600 font-medium">{newBatchError}</p>}

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setIsAddBatchModalOpen(false);
                  setNewBatchError('');
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm">
                Create Batch
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

