'use client';

import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { formatDate, formatINR } from '@/lib/utils/formatters';
import { buildXmlSpreadsheet, downloadExcelFile, downloadSafeCsv } from '@/lib/utils/excel-export';
import { SAP_SERVER_PRICING, type SapServerTypeCode } from '@/lib/utils/payment-categories';
import type {
  OnboardingAuditEvent,
  OnboardingCase,
  OnboardingNotificationRecord,
  SapRenewalRegisterRow,
  SapServerAllocation,
  SapServerSystem,
} from '@/types';

type WorkspaceView = 'overview' | 'register' | 'admissions' | 'activities' | 'renewals' | 'reconciliation';
let latestEnterpriseReqSeq = 0;

interface EnterpriseDashboardPayload {
  kpis: {
    total: number;
    completed: number;
    pending: number;
    inProgress: number;
    blocked: number;
    thisMonthPending: number;
    overdue: number;
    totalServerRenewals: number;
    serverRenewalsThisMonth: number;
    activeServers?: number;
    pendingServerActivations: number;
    upcomingServerRenewals: number;
    expiredServerAccess: number;
  };
  completionPercentage: number;
  activityPendingCounts: Array<{
    key: string;
    title: string;
    pending: number;
    completed?: number;
    applicable?: number;
  }>;
  institutePerformance: Array<{ name: string; total: number; completed: number; pending: number }>;
  coursePerformance: Array<{ name: string; total: number; completed: number; pending: number }>;
  employeePerformance: Array<{
    staffId: string;
    staffName: string;
    pending: number;
    completed: number;
    assignedStudents?: number;
    completedStudents?: number;
    pendingStudents?: number;
    completedToday?: number;
    completedThisMonth?: number;
    overdueStudents?: number;
    blockedCases?: number;
    sapActivations?: number;
    serverRenewals?: number;
    completionRate?: number;
    avgCompletionDays?: number;
    lastActivityAt?: string;
  }>;
  recentActivities: OnboardingAuditEvent[];
  oldestPendingCases: OnboardingCase[];
  cases: OnboardingCase[];
  renewals: SapRenewalRegisterRow[];
  reconciliation: Array<{
    student_id: string;
    student_name: string;
    student_code: string;
    admission_number: string;
    course_name: string;
    proposed_activities: Record<string, string>;
  }>;
  historicalReconciliation?: {
    rows: Array<{
      student_id: string;
      student_name: string;
      lms_id: string;
      admission_id: string;
      admission_number: string;
      admission_date: string;
      mobile: string;
      email: string;
      institute_id: string;
      institute_name: string;
      course_id: string;
      course_name: string;
      training_type: string;
      assigned_batch: string;
      assigned_trainer: string;
      assigned_consultant: string;
      counsellor: string;
      onboarding_owner: string;
      onboarding_owner_id: string;
      case_id: string;
      case_status: string;
      activities: Record<string, string>;
      sap_ecc_status: string;
      sap_s4_status: string;
      verification_status: string;
      priority: string;
      pending_activities: number;
      last_verified_date: string;
      verified_by: string;
      evidence: string;
      remarks: string;
    }>;
    kpis: {
      totalStudents: number;
      requiringReconciliation: number;
      verificationCompleted: number;
      verificationPending: number;
      missingInformation: number;
      actionRequired: number;
      unassignedStudents: number;
      batchPending: number;
      consultantPending: number;
      sapVerificationPending: number;
      fullyCompletedOnboarding: number;
    };
    employeeProductivity: Array<{
      staffId: string;
      staffName: string;
      assigned: number;
      verified: number;
      pending: number;
      blocked: number;
      completedOnboarding: number;
      pendingSap: number;
    }>;
    proposedCorrections: Array<{
      student_id: string;
      student_name: string;
      table_field: string;
      existing_value: string;
      proposed_value: string;
      reason: string;
      evidence: string;
      approval_required: boolean;
    }>;
  };
  notifications: OnboardingNotificationRecord[];
  registerPagination?: {
    items: OnboardingCase[];
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  admissionsRegister?: Array<{
    admission_id: string;
    admission_number: string;
    admission_date: string;
    student_id: string;
    student_name: string;
    lms_id: string;
    mobile: string;
    email: string;
    institute_id: string;
    institute_name: string;
    course_id: string;
    course_name: string;
    training_type: string;
    batch_id: string;
    batch_name: string;
    case_id: string | null;
    sap_ecc_status: string;
    sap_ecc_allocation_id: string | null;
    sap_ecc_notification_status: string;
    sap_s4_status: string;
    sap_s4_allocation_id: string | null;
    sap_s4_notification_status: string;
  }>;
  admissionsPagination?: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
  sapSystems?: SapServerSystem[];
  sapAllocations?: SapServerAllocation[];
  filtersMeta?: {
    institutes: Array<{ id: string; name: string }>;
    courses: Array<{ id: string; name: string }>;
    batches: Array<{ id: string; name: string }>;
    consultants: Array<{ id: string; name: string }>;
    counsellors: Array<{ id: string; name: string }>;
    onboardingStaff: Array<{ id: string; name: string }>;
  };
}

export function EnterpriseOnboardingWorkspace() {
  const searchParams = useSearchParams();
  const [view, setView] = React.useState<WorkspaceView>('overview');
  const [data, setData] = React.useState<EnterpriseDashboardPayload | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Register filters
  const [searchInput, setSearchInput] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [sortBy, setSortBy] = React.useState<'oldest_pending' | 'admission_newest' | 'progress_asc' | 'last_updated'>('oldest_pending');
  const [selectedActivityCell, setSelectedActivityCell] = React.useState<{
    caseItem: OnboardingCase;
    activityKey: string;
  } | null>(null);
  const [instituteFilter, setInstituteFilter] = React.useState('All');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [trainingTypeFilter, setTrainingTypeFilter] = React.useState('All');
  const [admissionMonthFilter, setAdmissionMonthFilter] = React.useState('');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [counsellorFilter, setCounsellorFilter] = React.useState('All');
  const [staffFilter, setStaffFilter] = React.useState('All');
  const [batchFilter, setBatchFilter] = React.useState('All');
  const [consultantFilter, setConsultantFilter] = React.useState('All');
  const [activityStatusFilter, setActivityStatusFilter] = React.useState('All');
  const [activityKeyFilter, setActivityKeyFilter] = React.useState('All');
  const [overallStatusFilter, setOverallStatusFilter] = React.useState('All');
  const [serverStatusFilter, setServerStatusFilter] = React.useState('All');

  // Renewal filter
  const [renewalFilter, setRenewalFilter] = React.useState('all');
  const [dispatchingReminders, setDispatchingReminders] = React.useState(false);

  // Historical Reconciliation state
  const [histVerFilter, setHistVerFilter] = React.useState('All');
  const [histSelectedCaseIds, setHistSelectedCaseIds] = React.useState<string[]>([]);
  const [histBulkStaffId, setHistBulkStaffId] = React.useState('');
  const [histBulkReason, setHistBulkReason] = React.useState('');
  const [perfInstitute, setPerfInstitute] = React.useState('All');
  const [perfEmployee, setPerfEmployee] = React.useState('All');
  const [perfDateFrom, setPerfDateFrom] = React.useState('');
  const [perfDateTo, setPerfDateTo] = React.useState('');
  const [histBusy, setHistBusy] = React.useState(false);
  const [histVerifyCaseId, setHistVerifyCaseId] = React.useState<string | null>(null);
  const [histVerifyStatus, setHistVerifyStatus] = React.useState('Verified');
  const [histPriority, setHistPriority] = React.useState('Normal');
  const [histPriorityReason, setHistPriorityReason] = React.useState('');
  const [histEvidence, setHistEvidence] = React.useState('');
  const [histRemarks, setHistRemarks] = React.useState('');

  const registerPagination = usePagination({ defaultPageSize: 25, paramPrefix: 'reg_' });
  const admissionsPagination = usePagination({ defaultPageSize: 25, paramPrefix: 'adm_' });
  const renewalPagination = usePagination({ defaultPageSize: 25, paramPrefix: 'ren_' });

  // Admissions Register & SAP Server Allocation Modal state
  const [allocModalStudent, setAllocModalStudent] = React.useState<{
    student_id: string;
    student_name: string;
    mobile: string;
    email: string;
    course_id: string;
    course_name: string;
    institute_id: string;
    institute_name: string;
    sap_ecc_allocation_id: string | null;
    sap_s4_allocation_id: string | null;
  } | null>(null);
  const [allocServerType, setAllocServerType] = React.useState<SapServerTypeCode>('SAP_ECC');
  const [allocSystemId, setAllocSystemId] = React.useState('');
  const [allocClientNumber, setAllocClientNumber] = React.useState('100');
  const [allocSapUserId, setAllocSapUserId] = React.useState('');
  const [allocTempPassword, setAllocTempPassword] = React.useState('');
  const [allocActivationDate, setAllocActivationDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [allocValidityMonths, setAllocValidityMonths] = React.useState<1 | 3 | 6 | 12>(3);
  const [allocPackageMode, setAllocPackageMode] = React.useState<'complimentary' | 'paid'>('complimentary');
  const [allocAccountCreated, setAllocAccountCreated] = React.useState(false);
  const [allocBusy, setAllocBusy] = React.useState(false);
  const [allocFeedback, setAllocFeedback] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [sendingAccessId, setSendingAccessId] = React.useState<string | null>(null);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const urlView = searchParams?.get('view') as WorkspaceView | null;
  const urlStatus = searchParams?.get('status');
  const urlFilter = searchParams?.get('filter');

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (urlView && ['overview', 'register', 'admissions', 'activities', 'renewals', 'reconciliation'].includes(urlView)) {
        setView(urlView);
      }
      if (urlStatus !== null) setOverallStatusFilter(urlStatus || 'All');
      if (urlFilter !== null) setRenewalFilter(urlFilter || 'all');
    });
    return () => {
      active = false;
    };
  }, [urlView, urlStatus, urlFilter]);

  const loadEnterpriseData = React.useCallback(async (activeRenewalFilter = renewalFilter) => {
    const reqId = ++latestEnterpriseReqSeq;
    setIsLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('view', view);
      qs.set('renewalFilter', activeRenewalFilter);
      qs.set('registerPage', String(registerPagination.page));
      qs.set('registerPageSize', String(registerPagination.pageSize));
      qs.set('admissionsPage', String(admissionsPagination.page));
      qs.set('admissionsPageSize', String(admissionsPagination.pageSize));
      if (search.trim()) qs.set('search', search.trim());
      if (instituteFilter !== 'All') qs.set('instituteId', instituteFilter);
      else if (perfInstitute !== 'All') qs.set('instituteId', perfInstitute);
      if (courseFilter !== 'All') qs.set('courseId', courseFilter);
      if (trainingTypeFilter !== 'All') qs.set('trainingType', trainingTypeFilter);
      if (batchFilter !== 'All') qs.set('batchId', batchFilter);
      if (admissionMonthFilter) qs.set('admissionMonth', admissionMonthFilter);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      else if (perfDateFrom) qs.set('dateFrom', perfDateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      else if (perfDateTo) qs.set('dateTo', perfDateTo);
      if (counsellorFilter !== 'All') qs.set('counsellorId', counsellorFilter);
      if (staffFilter !== 'All') qs.set('staffId', staffFilter);
      if (consultantFilter !== 'All') qs.set('consultantId', consultantFilter);
      if (overallStatusFilter !== 'All') qs.set('status', overallStatusFilter);
      if (activityKeyFilter !== 'All') qs.set('activityKey', activityKeyFilter);
      if (serverStatusFilter !== 'All') qs.set('serverStatus', serverStatusFilter);
      if (perfEmployee !== 'All') qs.set('employeeId', perfEmployee);
      qs.set('sortBy', sortBy);

      const res = await fetch(`/api/onboarding/enterprise?${qs.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json();
      if (reqId !== latestEnterpriseReqSeq) return;
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load onboarding workspace.');
      }
      setData(json);
    } catch (err: any) {
      if (reqId === latestEnterpriseReqSeq) {
        setError(err?.message || 'Unable to load enterprise onboarding workspace.');
      }
    } finally {
      if (reqId === latestEnterpriseReqSeq) {
        setIsLoading(false);
      }
    }
  }, [
    renewalFilter,
    registerPagination.page,
    registerPagination.pageSize,
    admissionsPagination.page,
    admissionsPagination.pageSize,
    search,
    instituteFilter,
    courseFilter,
    trainingTypeFilter,
    batchFilter,
    admissionMonthFilter,
    dateFrom,
    dateTo,
    counsellorFilter,
    staffFilter,
    consultantFilter,
    overallStatusFilter,
    activityKeyFilter,
    serverStatusFilter,
    sortBy,
    perfInstitute,
    perfEmployee,
    perfDateFrom,
    perfDateTo,
    view,
  ]);

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadEnterpriseData(renewalFilter);
    });
    return () => {
      active = false;
    };
  }, [loadEnterpriseData, renewalFilter]);

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setSortBy('oldest_pending');
    setInstituteFilter('All');
    setCourseFilter('All');
    setTrainingTypeFilter('All');
    setAdmissionMonthFilter('');
    setDateFrom('');
    setDateTo('');
    setCounsellorFilter('All');
    setStaffFilter('All');
    setBatchFilter('All');
    setConsultantFilter('All');
    setActivityStatusFilter('All');
    setActivityKeyFilter('All');
    setOverallStatusFilter('All');
    setServerStatusFilter('All');
    registerPagination.resetPage();
  };

  const filteredCases = React.useMemo(() => {
    const list = data?.cases || [];
    const q = search.trim().toLowerCase();
    return list.filter((c) => {
      if (q) {
        const match =
          c.student_name.toLowerCase().includes(q) ||
          (c.lms_id || '').toLowerCase().includes(q) ||
          c.admission_number.toLowerCase().includes(q) ||
          c.student_phone.toLowerCase().includes(q) ||
          (c.student_email || '').toLowerCase().includes(q) ||
          c.course_name.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (instituteFilter !== 'All' && c.institute_id !== instituteFilter) return false;
      if (courseFilter !== 'All' && c.course_id !== courseFilter) return false;
      if (trainingTypeFilter !== 'All' && c.training_type !== trainingTypeFilter) return false;
      if (admissionMonthFilter && !String(c.admission_date || c.created_at).startsWith(admissionMonthFilter)) {
        return false;
      }
      if (dateFrom && String(c.admission_date || c.created_at).slice(0, 10) < dateFrom) return false;
      if (dateTo && String(c.admission_date || c.created_at).slice(0, 10) > dateTo) return false;
      if (counsellorFilter !== 'All' && c.counsellor_id !== counsellorFilter) return false;
      if (staffFilter === '__unassigned__') {
        if (c.assigned_staff_id) return false;
      } else if (staffFilter !== 'All' && c.assigned_staff_id !== staffFilter) {
        return false;
      }
      if (batchFilter !== 'All' && c.batch_id !== batchFilter) return false;
      if (consultantFilter !== 'All' && c.consultant_id !== consultantFilter) return false;
      if (overallStatusFilter !== 'All') {
        if (overallStatusFilter === 'incomplete') {
          if (c.status === 'completed') return false;
        } else if (overallStatusFilter === 'overdue') {
          const today = new Date().toISOString().slice(0, 10);
          if (c.status === 'completed' || !c.due_date || c.due_date >= today) return false;
        } else if (c.status !== overallStatusFilter) {
          return false;
        }
      }
      if (activityKeyFilter !== 'All') {
        const targetAct = c.activities?.find((a) => a.activity_key === activityKeyFilter);
        if (!targetAct) return false;
        if (activityStatusFilter === 'incomplete') {
          if (targetAct.status === 'completed' || targetAct.status === 'not_applicable') return false;
        } else if (activityStatusFilter !== 'All' && targetAct.status !== activityStatusFilter) {
          return false;
        }
      } else if (activityStatusFilter !== 'All') {
        if (activityStatusFilter === 'incomplete') {
          if (!c.activities?.some((a) => a.status !== 'completed' && a.status !== 'not_applicable')) return false;
        } else if (!c.activities?.some((a) => a.status === activityStatusFilter)) {
          return false;
        }
      }
      if (serverStatusFilter !== 'All') {
        const sapAct = c.activities?.find((a) => a.activity_key === 'sap_server_access');
        if (serverStatusFilter === 'incomplete') {
          if (!sapAct || sapAct.status === 'completed' || sapAct.status === 'not_applicable') return false;
        } else if (sapAct?.status !== serverStatusFilter) {
          return false;
        }
      }
      return true;
    });
  }, [
    data?.cases,
    search,
    instituteFilter,
    courseFilter,
    trainingTypeFilter,
    admissionMonthFilter,
    dateFrom,
    dateTo,
    counsellorFilter,
    staffFilter,
    batchFilter,
    consultantFilter,
    activityKeyFilter,
    activityStatusFilter,
    overallStatusFilter,
    serverStatusFilter,
  ]);

  const computePendingDays = (c: OnboardingCase): number => {
    if (c.status === 'completed') return 0;
    const base = c.admission_date || c.created_at;
    const ts = Date.parse(base);
    if (Number.isNaN(ts)) return 0;
    return Math.max(0, Math.floor((Date.now() - ts) / 86400000));
  };

  const sortedFilteredCases = React.useMemo(() => {
    const arr = [...filteredCases];
    arr.sort((a, b) => {
      if (sortBy === 'oldest_pending') {
        const aDone = a.status === 'completed' ? 1 : 0;
        const bDone = b.status === 'completed' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        return String(a.admission_date || a.created_at).localeCompare(String(b.admission_date || b.created_at));
      }
      if (sortBy === 'admission_newest') {
        return String(b.admission_date || b.created_at).localeCompare(String(a.admission_date || a.created_at));
      }
      if (sortBy === 'progress_asc') {
        return (a.completion_percentage ?? 0) - (b.completion_percentage ?? 0);
      }
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });
    return arr;
  }, [filteredCases, sortBy]);

  const pagedCases = data?.registerPagination
    ? {
        items: data.registerPagination.items,
        page: data.registerPagination.page,
        pageSize: data.registerPagination.pageSize,
        totalItems: data.registerPagination.totalItems,
        totalPages: data.registerPagination.totalPages,
      }
    : paginateItems(sortedFilteredCases, registerPagination.page, registerPagination.pageSize);
  const pagedRenewals = paginateItems(
    data?.renewals || [],
    renewalPagination.page,
    renewalPagination.pageSize
  );

  const exportRegisterCsv = () => {
    const headers = [
      'Student Name',
      'LMS ID',
      'Admission Date',
      'Mobile Number',
      'Institute',
      'Course',
      'Assigned Counsellor',
      'Assigned Onboarding Employee',
      'Batch Assignment',
      'Welcome Notification',
      'Drive / LMS Access',
      'SAP Server Access',
      'Class & Consultant Assignment',
      'WhatsApp Community',
      'WhatsApp Group',
      'Completion %',
      'Pending Activities',
      'Pending Duration (Days)',
      'Overall Status',
      'Last Updated',
    ];
    const actStatus = (c: OnboardingCase, key: string) =>
      c.activities?.find((a) => a.activity_key === key)?.status || 'pending';
    const rows = sortedFilteredCases.map((c) => [
      c.student_name,
      c.lms_id || '',
      c.admission_date || '',
      c.student_phone,
      c.institute_name || '',
      c.course_name,
      c.counsellor_name || '',
      c.assigned_staff_name || '',
      actStatus(c, 'batch_assignment'),
      actStatus(c, 'welcome_notification'),
      actStatus(c, 'drive_lms_access'),
      actStatus(c, 'sap_server_access'),
      actStatus(c, 'class_consultant_assignment'),
      actStatus(c, 'whatsapp_community'),
      actStatus(c, 'whatsapp_batch_group'),
      String(c.completion_percentage ?? 0),
      String((c.activities || []).filter((a) => a.status !== 'completed' && a.status !== 'not_applicable').length),
      String(computePendingDays(c)),
      c.status,
      c.updated_at,
    ]);
    downloadSafeCsv(`student-onboarding-register-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows);
  };

  const exportRegisterExcel = () => {
    const actStatus = (c: OnboardingCase, key: string) =>
      c.activities?.find((a) => a.activity_key === key)?.status || 'pending';
    const headers = [
      'Student Name',
      'LMS ID',
      'Admission Date',
      'Mobile Number',
      'Institute',
      'Course',
      'Counsellor',
      'Onboarding Employee',
      'Batch',
      'Welcome',
      'Drive/LMS',
      'SAP Access',
      'Consultant',
      'WA Community',
      'WA Batch Group',
      'Completion %',
      'Pending Duration (Days)',
      'Overall Status',
    ];
    const rows = sortedFilteredCases.map((c) => [
      c.student_name,
      c.lms_id || '',
      c.admission_date || '',
      c.student_phone,
      c.institute_name || '',
      c.course_name,
      c.counsellor_name || '',
      c.assigned_staff_name || '',
      actStatus(c, 'batch_assignment'),
      actStatus(c, 'welcome_notification'),
      actStatus(c, 'drive_lms_access'),
      actStatus(c, 'sap_server_access'),
      actStatus(c, 'class_consultant_assignment'),
      actStatus(c, 'whatsapp_community'),
      actStatus(c, 'whatsapp_batch_group'),
      `${c.completion_percentage ?? 0}%`,
      computePendingDays(c),
      c.status,
    ]);
    const xml = buildXmlSpreadsheet([{ name: 'Onboarding Register', headers, rows }]);
    downloadExcelFile(`student-onboarding-register-${new Date().toISOString().slice(0, 10)}.xls`, xml);
  };

  const handleDispatchReminders = async () => {
    setDispatchingReminders(true);
    try {
      await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dispatch_reminders', dryRun: false }),
      });
      await loadEnterpriseData(renewalFilter);
    } finally {
      setDispatchingReminders(false);
    }
  };

  if (isLoading && !data) {
    return (
      <Card className="mb-6">
        <CardContent className="p-6 space-y-3 animate-pulse">
          <div className="h-5 w-72 bg-slate-200 rounded" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 bg-slate-100 rounded-lg" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  const kpis = data?.kpis;

  return (
    <div className="space-y-4 mb-6">
      {/* View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['overview', 'Onboarding Overview'],
              ['register', 'Student Register'],
              ['admissions', 'Admissions Register'],
              ['activities', 'Activity Tracker'],
              ['renewals', 'Server Renewals'],
              ['reconciliation', 'Historical Sync Report'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                view === id
                  ? 'bg-[#0A6ED1] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={dispatchingReminders}
            onClick={() => void handleDispatchReminders()}
          >
            <Bell className="h-3.5 w-3.5 mr-1" />
            {dispatchingReminders ? 'Checking Reminders...' : 'Check Reminders'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadEnterpriseData(renewalFilter)}>
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Compact 6 Primary KPI Cards + Activity Progress Bars + Server Access Overview */}
      {view === 'overview' && kpis && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: 'Total Students',
                val: kpis.total,
                accent: 'text-slate-900',
                onClick: () => {
                  resetFilters();
                  setView('register');
                },
              },
              {
                label: 'Completed Onboarding',
                val: kpis.completed,
                accent: 'text-emerald-700',
                onClick: () => {
                  resetFilters();
                  setOverallStatusFilter('completed');
                  setView('register');
                },
              },
              {
                label: 'Pending Onboarding',
                val: kpis.pending,
                accent: 'text-amber-700',
                onClick: () => {
                  resetFilters();
                  setOverallStatusFilter('incomplete');
                  setView('register');
                },
              },
              {
                label: 'This Month Pending Onboarding',
                val: kpis.thisMonthPending,
                accent: 'text-orange-700',
                onClick: () => {
                  resetFilters();
                  setAdmissionMonthFilter(new Date().toISOString().slice(0, 7));
                  setOverallStatusFilter('incomplete');
                  setView('register');
                },
              },
              {
                label: 'Total Server Renewals',
                val: kpis.totalServerRenewals,
                accent: 'text-[#0A6ED1]',
                onClick: () => {
                  setRenewalFilter('all');
                  setView('renewals');
                },
              },
              {
                label: 'Pending Server Access',
                val: kpis.pendingServerActivations,
                accent: 'text-rose-700',
                onClick: () => {
                  resetFilters();
                  setActivityKeyFilter('sap_server_access');
                  setActivityStatusFilter('incomplete');
                  setView('register');
                },
              },
            ].map((card) => (
              <button key={card.label} type="button" onClick={card.onClick} className="text-left group">
                <Card className="hover:border-[#0A6ED1] transition-colors cursor-pointer h-full">
                  <CardContent className="p-3">
                    <p className="text-[11px] font-semibold text-slate-500 group-hover:text-[#0A6ED1] transition-colors">
                      {card.label}
                    </p>
                    <p className={`text-xl font-bold mt-1 ${card.accent}`}>{card.val}</p>
                  </CardContent>
                </Card>
              </button>
            ))}
          </div>

          {/* Seven Mandatory Onboarding Activities — Horizontal Progress Bars */}
          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-[#0A6ED1]" /> Seven Mandatory Onboarding Activities
              </CardTitle>
              <span className="text-xs font-semibold text-[#0A6ED1]">
                Overall Avg: {data?.completionPercentage ?? 0}%
              </span>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {(data?.activityPendingCounts || []).length === 0 ? (
                <p className="text-slate-500 py-2">No onboarding activities recorded yet.</p>
              ) : (
                data?.activityPendingCounts.map((a) => {
                  const completed = a.completed ?? 0;
                  const applicable = a.applicable ?? completed + a.pending;
                  const pct = applicable === 0 ? 0 : Math.round((completed / applicable) * 100);
                  const openPendingForActivity = () => {
                    resetFilters();
                    setActivityKeyFilter(a.key);
                    setActivityStatusFilter('incomplete');
                    setView('register');
                  };
                  return (
                    <div
                      key={a.key}
                      onClick={openPendingForActivity}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openPendingForActivity();
                        }
                      }}
                      className="p-2 rounded-lg border border-slate-100 hover:border-[#0A6ED1]/50 hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <span className="font-semibold text-slate-800">{a.title}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-emerald-700 font-medium">Completed: {completed}</span>
                          <Badge variant="outline" className="text-amber-700 border-amber-200 bg-amber-50">
                            Pending: {a.pending}
                          </Badge>
                          <span className="text-[11px] font-semibold text-slate-500 w-9 text-right">{pct}%</span>
                        </div>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#0A6ED1] rounded-full transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Separate Server Access Overview */}
          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Server className="h-3.5 w-3.5 text-[#0A6ED1]" /> Server Access Overview
              </CardTitle>
              <Link
                href="/academics/sap-servers"
                className="text-xs font-semibold text-[#0A6ED1] hover:underline flex items-center gap-1"
              >
                Open SAP Lab Servers <ExternalLink className="h-3 w-3" />
              </Link>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Active Servers',
                    val: kpis.activeServers ?? 0,
                    accent: 'text-emerald-700',
                    onClick: () => {
                      setRenewalFilter('all');
                      setView('renewals');
                    },
                  },
                  {
                    label: 'Pending Activation',
                    val: kpis.pendingServerActivations,
                    accent: 'text-amber-700',
                    onClick: () => {
                      resetFilters();
                      setActivityKeyFilter('sap_server_access');
                      setActivityStatusFilter('incomplete');
                      setView('register');
                    },
                  },
                  {
                    label: 'Upcoming Renewals',
                    val: kpis.upcomingServerRenewals,
                    accent: 'text-[#0A6ED1]',
                    onClick: () => {
                      setRenewalFilter('expiring_30d');
                      setView('renewals');
                    },
                  },
                  {
                    label: 'Expired Servers',
                    val: kpis.expiredServerAccess,
                    accent: 'text-rose-700',
                    onClick: () => {
                      setRenewalFilter('expired');
                      setView('renewals');
                    },
                  },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={item.onClick}
                    className="text-left p-3 rounded-lg border border-slate-200 hover:border-[#0A6ED1] transition-colors bg-slate-50/50"
                  >
                    <p className="text-[11px] font-semibold text-slate-500">{item.label}</p>
                    <p className={`text-lg font-bold mt-1 ${item.accent}`}>{item.val}</p>
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Institute & Course Performance */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-teal-600" /> Institute &amp; Course Performance
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs space-y-2 max-h-64 overflow-y-auto">
                {data?.institutePerformance.map((inst) => (
                  <div key={inst.name} className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="font-medium text-slate-800">{inst.name}</span>
                    <span className="text-slate-600">
                      {inst.completed}/{inst.total} done ({inst.pending} pending)
                    </span>
                  </div>
                ))}
                {data?.coursePerformance.slice(0, 5).map((crs) => (
                  <div key={crs.name} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                    <span className="text-slate-700 truncate max-w-[180px]">{crs.name}</span>
                    <span className="text-slate-500">{crs.completed}/{crs.total}</span>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Oldest Pending & Notification Center */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-amber-600" /> Oldest Pending &amp; Notifications
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs space-y-2 max-h-64 overflow-y-auto">
                {(data?.oldestPendingCases || []).slice(0, 5).map((c) => (
                  <Link
                    key={c.id}
                    href={`/onboarding/${c.id}`}
                    className="flex items-center justify-between p-1.5 rounded hover:bg-slate-50 border border-slate-100"
                  >
                    <span className="font-medium text-slate-800">{c.student_name}</span>
                    <span className="text-[11px] text-amber-700">{c.completion_percentage ?? 0}%</span>
                  </Link>
                ))}
                {(data?.notifications || []).slice(0, 4).map((n) => (
                  <div key={n.id} className="p-1.5 rounded bg-slate-50 text-[11px] text-slate-600">
                    {n.subject || n.notification_type} ({n.status})
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Employee-Wise Performance Report */}
          <Card>
            <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-[#0A6ED1]" /> Employee-Wise Onboarding Performance
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="Filter performance by institute"
                  value={perfInstitute}
                  onChange={(e) => setPerfInstitute(e.target.value)}
                  className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                >
                  <option value="All">All Institutes</option>
                  {data?.filtersMeta?.institutes.map((i) => (
                    <option key={i.id} value={i.id}>{i.name}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter performance by employee"
                  value={perfEmployee}
                  onChange={(e) => setPerfEmployee(e.target.value)}
                  className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                >
                  <option value="All">All Employees</option>
                  {data?.filtersMeta?.onboardingStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <input
                  type="date"
                  aria-label="Performance from date"
                  value={perfDateFrom}
                  onChange={(e) => setPerfDateFrom(e.target.value)}
                  className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                />
                <input
                  type="date"
                  aria-label="Performance to date"
                  value={perfDateTo}
                  onChange={(e) => setPerfDateTo(e.target.value)}
                  className="h-7 border border-slate-300 rounded px-2 bg-white text-[11px]"
                />
              </div>
            </CardHeader>
            <CardContent className="text-xs">
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th className="p-2">Employee</th>
                      <th className="p-2">Assigned</th>
                      <th className="p-2">Completed</th>
                      <th className="p-2">Pending</th>
                      <th className="p-2">Today</th>
                      <th className="p-2">This Month</th>
                      <th className="p-2">Overdue</th>
                      <th className="p-2">Blocked</th>
                      <th className="p-2">Completion Rate</th>
                      <th className="p-2">Avg Days</th>
                      <th className="p-2">SAP Activations</th>
                      <th className="p-2">Server Renewals</th>
                      <th className="p-2">Activities Done</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.employeePerformance || []).map((emp) => (
                      <tr key={emp.staffId} className="hover:bg-slate-50/70">
                        <td className="p-2 font-semibold text-slate-900">{emp.staffName}</td>
                        <td className="p-2">{emp.assignedStudents ?? 0}</td>
                        <td className="p-2 text-emerald-700 font-medium">{emp.completedStudents ?? 0}</td>
                        <td className="p-2 text-amber-700 font-medium">{emp.pendingStudents ?? 0}</td>
                        <td className="p-2">{emp.completedToday ?? 0}</td>
                        <td className="p-2">{emp.completedThisMonth ?? 0}</td>
                        <td className="p-2 text-rose-700">{emp.overdueStudents ?? 0}</td>
                        <td className="p-2 text-rose-700">{emp.blockedCases ?? 0}</td>
                        <td className="p-2 font-bold text-[#0A6ED1]">{emp.completionRate ?? 0}%</td>
                        <td className="p-2">{emp.avgCompletionDays ?? 0}d</td>
                        <td className="p-2">{emp.sapActivations ?? 0}</td>
                        <td className="p-2">{emp.serverRenewals ?? 0}</td>
                        <td className="p-2">{emp.completed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Student Onboarding Register & Activity Tracker Matrix */}
      {(view === 'register' || view === 'activities') && (
        <div className="space-y-4">
          {kpis && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Total Students', val: kpis.total, accent: 'text-slate-900', onClick: () => resetFilters() },
                { label: 'Completed Onboarding', val: kpis.completed, accent: 'text-emerald-700', onClick: () => { resetFilters(); setOverallStatusFilter('completed'); } },
                { label: 'Pending Onboarding', val: kpis.pending, accent: 'text-amber-700', onClick: () => { resetFilters(); setOverallStatusFilter('incomplete'); } },
                { label: 'This Month Pending', val: kpis.thisMonthPending, accent: 'text-orange-700', onClick: () => { resetFilters(); setAdmissionMonthFilter(new Date().toISOString().slice(0, 7)); setOverallStatusFilter('incomplete'); } },
                { label: 'Overdue Onboarding', val: kpis.overdue, accent: 'text-rose-700', onClick: () => { resetFilters(); setOverallStatusFilter('overdue'); } },
                {
                  label: 'Unassigned Onboarding',
                  val: (data?.cases || []).filter((c) => !c.assigned_staff_id).length,
                  accent: 'text-indigo-700',
                  onClick: () => { resetFilters(); setStaffFilter('__unassigned__'); },
                },
              ].map((card) => (
                <button key={card.label} type="button" onClick={card.onClick} className="text-left group">
                  <Card className="hover:border-[#0A6ED1] transition-colors cursor-pointer h-full">
                    <CardContent className="p-3">
                      <p className="text-[11px] font-semibold text-slate-500 group-hover:text-[#0A6ED1]">{card.label}</p>
                      <p className={`text-xl font-bold mt-1 ${card.accent}`}>{card.val}</p>
                    </CardContent>
                  </Card>
                </button>
              ))}
            </div>
          )}

          <Card>
            <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm font-bold text-slate-900">
                {view === 'activities' ? 'Seven-Activity Tracker Matrix' : 'Student Onboarding Register'} ({sortedFilteredCases.length})
              </CardTitle>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                  <RotateCcw className="h-3.5 w-3.5 mr-1" /> Clear / Reset Filters
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={exportRegisterCsv}>
                  <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
                </Button>
                <Button type="button" variant="sap" size="sm" onClick={exportRegisterExcel}>
                  <Download className="h-3.5 w-3.5 mr-1" /> Export Excel
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Dynamic Filter Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
                <Input
                  placeholder="Search name, LMS ID, admission, phone, email..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className="h-8 text-xs col-span-2"
                />
                <select aria-label="Filter by institute" value={instituteFilter} onChange={(e) => setInstituteFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Institutes</option>
                  {data?.filtersMeta?.institutes.map((i) => (
                    <option key={i.id} value={i.id}>{i.name}</option>
                  ))}
                </select>
                <select aria-label="Filter by course" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Courses</option>
                  {data?.filtersMeta?.courses.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select aria-label="Filter by training type" value={trainingTypeFilter} onChange={(e) => setTrainingTypeFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Training Types</option>
                  <option value="Personal Training">Personal Training</option>
                  <option value="Normal Training">Normal Training</option>
                </select>
                <select aria-label="Filter by batch" value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Batches</option>
                  {data?.filtersMeta?.batches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <input
                  type="month"
                  aria-label="Filter by admission month"
                  value={admissionMonthFilter}
                  onChange={(e) => setAdmissionMonthFilter(e.target.value)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                />
                <input
                  type="date"
                  aria-label="Admission date from"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                />
                <input
                  type="date"
                  aria-label="Admission date to"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                />
                <select aria-label="Filter by counsellor" value={counsellorFilter} onChange={(e) => setCounsellorFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Counsellors</option>
                  {data?.filtersMeta?.counsellors.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select aria-label="Filter by assigned employee" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Onboarding Owners</option>
                  <option value="__unassigned__">Unassigned</option>
                  {data?.filtersMeta?.onboardingStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                <select aria-label="Filter by consultant" value={consultantFilter} onChange={(e) => setConsultantFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Consultants</option>
                  {data?.filtersMeta?.consultants.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select aria-label="Filter by status" value={overallStatusFilter} onChange={(e) => setOverallStatusFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="in_progress">In Progress</option>
                  <option value="blocked">Blocked</option>
                  <option value="completed">Completed</option>
                  <option value="incomplete">All Incomplete</option>
                  <option value="overdue">Overdue</option>
                </select>
                <select
                  aria-label="Filter by pending activity"
                  value={activityKeyFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setActivityKeyFilter(val);
                    setActivityStatusFilter(val === 'All' ? 'All' : 'incomplete');
                  }}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                >
                  <option value="All">All Pending Activities</option>
                  {data?.activityPendingCounts.map((a) => (
                    <option key={a.key} value={a.key}>{a.title}</option>
                  ))}
                </select>
                <select aria-label="Filter by server status" value={serverStatusFilter} onChange={(e) => setServerStatusFilter(e.target.value)} className="h-8 border border-slate-300 rounded-md px-2 bg-white">
                  <option value="All">All Server Statuses</option>
                  <option value="pending">SAP Pending</option>
                  <option value="in_progress">SAP In Progress</option>
                  <option value="completed">SAP Completed</option>
                  <option value="blocked">SAP Blocked</option>
                  <option value="incomplete">SAP Incomplete</option>
                </select>
                <select
                  aria-label="Sort register"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white font-medium"
                >
                  <option value="oldest_pending">Sort: Oldest Pending First</option>
                  <option value="admission_newest">Sort: Admission Date (Newest)</option>
                  <option value="progress_asc">Sort: Progress (Lowest)</option>
                  <option value="last_updated">Sort: Last Activity Update</option>
                </select>
              </div>

              {pagedCases.items.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                  No students match the selected onboarding filters.
                </div>
              ) : view === 'register' ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Admission Date</th>
                        <th className="p-2.5">Student</th>
                        <th className="p-2.5">LMS ID</th>
                        <th className="p-2.5">Institute</th>
                        <th className="p-2.5">Course &amp; Type</th>
                        <th className="p-2.5">Batch</th>
                        <th className="p-2.5">Counsellor</th>
                        <th className="p-2.5">Owner</th>
                        <th className="p-2.5">Consultant</th>
                        <th className="p-2.5">Progress</th>
                        <th className="p-2.5">Pending</th>
                        <th className="p-2.5">SAP Status</th>
                        <th className="p-2.5">Pending Age</th>
                        <th className="p-2.5">Updated</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedCases.items.map((c) => {
                        const pendingCount = (c.activities || []).filter(
                          (a) => a.status !== 'completed' && a.status !== 'not_applicable'
                        ).length;
                        const sapStatus = c.activities?.find((a) => a.activity_key === 'sap_server_access')?.status || 'pending';
                        const pendingDays = computePendingDays(c);
                        const todayStr = new Date().toISOString().slice(0, 10);
                        const isOverdue = c.status !== 'completed' && Boolean(c.due_date && c.due_date < todayStr);
                        return (
                          <tr key={c.id} className={isOverdue ? 'bg-rose-50/40 hover:bg-rose-50/70' : 'hover:bg-slate-50/70'}>
                            <td className="p-2.5 whitespace-nowrap">{c.admission_date ? formatDate(c.admission_date) : '—'}</td>
                            <td className="p-2.5 font-semibold text-slate-900">
                              <div>{c.student_name}</div>
                              <div className="text-[10px] text-slate-500 font-normal">{c.student_phone}</div>
                            </td>
                            <td className="p-2.5 font-mono text-[11px]">{c.lms_id || '—'}</td>
                            <td className="p-2.5">{c.institute_name || 'Main'}</td>
                            <td className="p-2.5">
                              <div>{c.course_name}</div>
                              <div className="text-[10px] text-slate-500">{c.training_type || 'Normal Training'}</div>
                            </td>
                            <td className="p-2.5">{c.batch_name || 'Pending'}</td>
                            <td className="p-2.5">{c.counsellor_name || '—'}</td>
                            <td className="p-2.5">{c.assigned_staff_name || 'Unassigned'}</td>
                            <td className="p-2.5">{c.consultant_name || 'Unassigned'}</td>
                            <td className="p-2.5 font-bold text-[#0A6ED1]">{c.completion_percentage ?? 0}%</td>
                            <td className="p-2.5">{pendingCount}</td>
                            <td className="p-2.5 capitalize">{sapStatus.replace('_', ' ')}</td>
                            <td className="p-2.5 font-semibold">{c.status === 'completed' ? 'Done' : `${pendingDays}d`}</td>
                            <td className="p-2.5 whitespace-nowrap text-slate-500">{c.updated_at ? formatDate(c.updated_at) : '—'}</td>
                            <td className="p-2.5">
                              <Badge variant="outline" className={isOverdue ? 'border-rose-300 text-rose-800 bg-rose-50' : ''}>
                                {isOverdue ? 'Overdue' : c.status.replace('_', ' ')}
                              </Badge>
                            </td>
                            <td className="p-2.5 text-right whitespace-nowrap space-x-1">
                              <Link href={`/students/${c.student_id}`}>
                                <Button type="button" size="sm" variant="ghost" className="h-7 text-[11px] px-2">
                                  View
                                </Button>
                              </Link>
                              <Link href={`/onboarding/${c.id}`}>
                                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px] px-2">
                                  Update <ExternalLink className="h-3 w-3 ml-1" />
                                </Button>
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Student</th>
                        <th className="p-2.5">Batch</th>
                        <th className="p-2.5">Welcome</th>
                        <th className="p-2.5">Drive / LMS</th>
                        <th className="p-2.5">SAP Server</th>
                        <th className="p-2.5">Consultant</th>
                        <th className="p-2.5">WA Comm</th>
                        <th className="p-2.5">WA Group</th>
                        <th className="p-2.5">Progress</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedCases.items.map((c) => {
                        const todayStr = new Date().toISOString().slice(0, 10);
                        const pillStyle = (status: string, due?: string | null) => {
                          if (status === 'completed') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
                          if (status === 'blocked' || (status !== 'not_applicable' && due && due < todayStr)) {
                            return 'bg-rose-50 text-rose-800 border-rose-200';
                          }
                          if (status === 'in_progress') return 'bg-blue-50 text-blue-800 border-blue-200';
                          if (status === 'not_applicable') return 'bg-slate-100 text-slate-600 border-slate-200';
                          return 'bg-amber-50 text-amber-800 border-amber-200';
                        };
                        const keys = [
                          'batch_assignment',
                          'welcome_notification',
                          'drive_lms_access',
                          'sap_server_access',
                          'class_consultant_assignment',
                          'whatsapp_community',
                          'whatsapp_batch_group',
                        ] as const;
                        return (
                          <tr key={c.id} className="hover:bg-slate-50/70">
                            <td className="p-2.5 font-semibold text-slate-900">
                              <Link href={`/onboarding/${c.id}`} className="hover:text-[#0A6ED1] underline-offset-2 hover:underline">
                                {c.student_name}
                              </Link>
                              <div className="text-[10px] text-slate-500 font-normal">{c.lms_id || c.admission_number}</div>
                            </td>
                            {keys.map((k) => {
                              const act = c.activities?.find((a) => a.activity_key === k);
                              const st = act?.status || 'pending';
                              const overdue = st !== 'completed' && st !== 'not_applicable' && Boolean(act?.due_date && act.due_date < todayStr);
                              return (
                                <td key={k} className="p-2">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedActivityCell({ caseItem: c, activityKey: k })}
                                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold capitalize ${pillStyle(st, act?.due_date)}`}
                                  >
                                    {overdue ? 'Overdue' : st.replace('_', ' ')}
                                  </button>
                                </td>
                              );
                            })}
                            <td className="p-2.5 font-bold text-[#0A6ED1]">{c.completion_percentage ?? 0}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <Pagination
                page={pagedCases.page}
                pageSize={pagedCases.pageSize}
                totalItems={pagedCases.totalItems}
                pageSizeOptions={[25, 50, 100]}
                onPageChange={registerPagination.setPage}
                onPageSizeChange={registerPagination.setPageSize}
                itemLabel="onboarding cases"
              />
            </CardContent>
          </Card>

          {selectedActivityCell && (() => {
            const act = selectedActivityCell.caseItem.activities?.find(
              (a) => a.activity_key === selectedActivityCell.activityKey
            );
            return (
              <Card className="border-[#0A6ED1]">
                <CardHeader className="pb-2 flex flex-row items-center justify-between">
                  <CardTitle className="text-sm font-bold">
                    {selectedActivityCell.caseItem.student_name} — {act?.title || selectedActivityCell.activityKey}
                  </CardTitle>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedActivityCell(null)}>
                    Close
                  </Button>
                </CardHeader>
                <CardContent className="text-xs space-y-2">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div>Status: <strong className="capitalize">{act?.status || 'pending'}</strong></div>
                    <div>Owner: <strong>{act?.assigned_staff_name || selectedActivityCell.caseItem.assigned_staff_name || 'Unassigned'}</strong></div>
                    <div>Completed: <strong>{act?.completed_at ? formatDate(act.completed_at) : '—'}</strong></div>
                    <div>By: <strong>{act?.completed_by_name || '—'}</strong></div>
                  </div>
                  {act?.remarks && <div>Remarks: {act.remarks}</div>}
                  {act?.evidence && <div>Evidence: {act.evidence}</div>}
                  {act?.blocking_reason && <div className="text-rose-700">Blocking Reason: {act.blocking_reason}</div>}
                  <div className="pt-1">
                    <Link href={`/onboarding/${selectedActivityCell.caseItem.id}`}>
                      <Button type="button" size="sm" variant="sap">
                        Open Full Checklist &amp; Audit History <ExternalLink className="h-3 w-3 ml-1" />
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })()}
        </div>
      )}

      {/* Server Renewal Register */}
      {view === 'renewals' && (
        <Card>
          <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-bold flex items-center gap-1.5">
              <Server className="h-4 w-4 text-[#0A6ED1]" /> SAP Server Renewal Register ({data?.renewals.length || 0})
            </CardTitle>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['expiring_today', 'Expiring Today'],
                  ['expiring_7d', 'Within 7 Days'],
                  ['expiring_15d', 'Within 15 Days'],
                  ['expiring_30d', 'Within 30 Days'],
                  ['expired', 'Expired'],
                  ['renewed_this_month', 'Renewed This Month'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRenewalFilter(key)}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold ${
                    renewalFilter === key
                      ? 'bg-[#0A6ED1] text-white border-[#0A6ED1]'
                      : 'bg-white text-slate-600 border-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Student</th>
                    <th className="p-2.5">Course</th>
                    <th className="p-2.5">SAP System</th>
                    <th className="p-2.5">SAP User ID</th>
                    <th className="p-2.5">Expiry</th>
                    <th className="p-2.5">Remaining</th>
                    <th className="p-2.5">Package</th>
                    <th className="p-2.5">Amount</th>
                    <th className="p-2.5">Payment Status</th>
                    <th className="p-2.5">Renewal Status</th>
                    <th className="p-2.5">Count</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRenewals.items.map((r) => (
                    <tr key={r.allocation_id}>
                      <td className="p-2.5 font-semibold text-slate-900">
                        <div>{r.student_name}</div>
                        <div className="text-[10px] text-slate-500 font-normal">{r.student_code}</div>
                      </td>
                      <td className="p-2.5">{r.course_name}</td>
                      <td className="p-2.5">{r.sap_system}</td>
                      <td className="p-2.5 font-mono text-[11px]">{r.sap_user_id}</td>
                      <td className="p-2.5">{r.current_expiry_date || '—'}</td>
                      <td className="p-2.5">{r.remaining_days}d</td>
                      <td className="p-2.5">{r.renewal_package}</td>
                      <td className="p-2.5">{r.renewal_amount > 0 ? formatINR(r.renewal_amount) : '—'}</td>
                      <td className="p-2.5">{r.payment_verification_status}</td>
                      <td className="p-2.5">
                        <Badge variant="outline">{r.renewal_status}</Badge>
                      </td>
                      <td className="p-2.5 font-semibold">{r.renewal_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagedRenewals.page}
              pageSize={pagedRenewals.pageSize}
              totalItems={pagedRenewals.totalItems}
              onPageChange={renewalPagination.setPage}
              onPageSizeChange={renewalPagination.setPageSize}
              itemLabel="server allocations"
            />
          </CardContent>
        </Card>
      )}

      {/* Historical Student Reconciliation Register, Employee Productivity & Proposed Corrections */}
      {view === 'reconciliation' && (() => {
        const hist = data?.historicalReconciliation;
        const histRows = (hist?.rows || []).filter((r) => {
          if (histVerFilter === 'All') return true;
          if (histVerFilter === 'unassigned') return !r.onboarding_owner_id;
          if (histVerFilter === 'batch_pending') return !r.assigned_batch;
          if (histVerFilter === 'consultant_pending') return !r.assigned_consultant;
          if (histVerFilter === 'sap_pending') return r.activities.sap_server_access !== 'completed';
          if (histVerFilter === 'completed_onboarding') return r.case_status === 'completed';
          return r.verification_status === histVerFilter;
        });

        const handleBulkAssignHistorical = async () => {
          if (!histBulkStaffId || histSelectedCaseIds.length === 0) return;
          setHistBusy(true);
          setError(null);
          try {
            const res = await fetch('/api/onboarding/enterprise', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'bulk_assign_historical',
                caseIds: histSelectedCaseIds,
                assignedStaffId: histBulkStaffId,
                reason: histBulkReason || undefined,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Bulk assignment failed.');
            setHistSelectedCaseIds([]);
            await loadEnterpriseData(renewalFilter);
          } catch (err: any) {
            setError(err?.message || 'Bulk assignment failed.');
          } finally {
            setHistBusy(false);
          }
        };

        const handleSaveHistoricalVerification = async () => {
          if (!histVerifyCaseId) return;
          setHistBusy(true);
          setError(null);
          try {
            const res = await fetch('/api/onboarding/enterprise', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'update_historical_verification',
                caseId: histVerifyCaseId,
                verification_status: histVerifyStatus,
                priority: histPriority,
                priority_reason: histPriorityReason || undefined,
                evidence: histEvidence || undefined,
                remarks: histRemarks || undefined,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Verification update failed.');
            setHistVerifyCaseId(null);
            await loadEnterpriseData(renewalFilter);
          } catch (err: any) {
            setError(err?.message || 'Verification update failed.');
          } finally {
            setHistBusy(false);
          }
        };

        const exportHistoricalCsv = () => {
          const headers = [
            'Student Name',
            'LMS ID',
            'Admission #',
            'Admission Date',
            'Institute',
            'Course',
            'Batch',
            'Consultant',
            'Counsellor',
            'Onboarding Owner',
            'SAP ECC',
            'SAP S/4HANA',
            'Verification Status',
            'Priority',
            'Pending Activities',
            'Last Verified',
            'Remarks',
          ];
          const csvRows = histRows.map((r) => [
            r.student_name,
            r.lms_id,
            r.admission_number,
            r.admission_date,
            r.institute_name,
            r.course_name,
            r.assigned_batch || 'Unassigned',
            r.assigned_consultant || 'Unassigned',
            r.counsellor || '',
            r.onboarding_owner || 'Unassigned',
            r.sap_ecc_status,
            r.sap_s4_status,
            r.verification_status,
            r.priority,
            r.pending_activities,
            r.last_verified_date,
            r.remarks,
          ]);
          downloadSafeCsv(`historical-student-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`, headers, csvRows);
        };

        return (
          <div className="space-y-4">
            {hist?.kpis && (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {[
                  { label: 'Total Existing Students', val: hist.kpis.totalStudents, filter: 'All' },
                  { label: 'Verification Completed', val: hist.kpis.verificationCompleted, filter: 'Verified' },
                  { label: 'Verification Pending', val: hist.kpis.verificationPending, filter: 'Not Verified' },
                  { label: 'Missing Information', val: hist.kpis.missingInformation, filter: 'Missing Information' },
                  { label: 'Action Required', val: hist.kpis.actionRequired, filter: 'Action Required' },
                  { label: 'Unassigned Students', val: hist.kpis.unassignedStudents, filter: 'unassigned' },
                  { label: 'Batch Pending', val: hist.kpis.batchPending, filter: 'batch_pending' },
                  { label: 'Consultant Pending', val: hist.kpis.consultantPending, filter: 'consultant_pending' },
                  { label: 'SAP Verification Pending', val: hist.kpis.sapVerificationPending, filter: 'sap_pending' },
                  { label: 'Fully Completed Onboarding', val: hist.kpis.fullyCompletedOnboarding, filter: 'completed_onboarding' },
                ].map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    onClick={() => setHistVerFilter(k.filter)}
                    className={`text-left p-2.5 rounded-lg border transition-colors ${
                      histVerFilter === k.filter ? 'border-[#0A6ED1] bg-blue-50/50' : 'border-slate-200 bg-white hover:border-[#0A6ED1]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold text-slate-500">{k.label}</div>
                    <div className="text-lg font-bold text-slate-900 mt-0.5">{k.val}</div>
                  </button>
                ))}
              </div>
            )}

            <Card>
              <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-bold flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-amber-600" /> Historical Student Reconciliation Register ({histRows.length})
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    aria-label="Bulk assign onboarding employee"
                    value={histBulkStaffId}
                    onChange={(e) => setHistBulkStaffId(e.target.value)}
                    className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                  >
                    <option value="">Assign Selected ({histSelectedCaseIds.length}) To...</option>
                    {data?.filtersMeta?.onboardingStaff.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <Input
                    placeholder="Reassignment reason (mandatory if owned)..."
                    value={histBulkReason}
                    onChange={(e) => setHistBulkReason(e.target.value)}
                    className="h-8 w-52 text-xs bg-white"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={histBusy || !histBulkStaffId || histSelectedCaseIds.length === 0}
                    onClick={() => void handleBulkAssignHistorical()}
                  >
                    Assign Owner
                  </Button>
                  <Button type="button" size="sm" variant="sap" onClick={exportHistoricalCsv}>
                    <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                      <tr>
                        <th className="p-2">Sel</th>
                        <th className="p-2">Student / LMS ID</th>
                        <th className="p-2">Course &amp; Batch</th>
                        <th className="p-2">Consultant / Owner</th>
                        <th className="p-2">SAP ECC / S4</th>
                        <th className="p-2">Pending</th>
                        <th className="p-2">Verification Status</th>
                        <th className="p-2">Priority</th>
                        <th className="p-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {histRows.slice(0, 50).map((r) => (
                        <tr key={r.student_id} className="hover:bg-slate-50/70">
                          <td className="p-2">
                            {r.case_id && (
                              <input
                                type="checkbox"
                                checked={histSelectedCaseIds.includes(r.case_id)}
                                onChange={(e) =>
                                  setHistSelectedCaseIds((prev) =>
                                    e.target.checked ? [...prev, r.case_id] : prev.filter((id) => id !== r.case_id)
                                  )
                                }
                              />
                            )}
                          </td>
                          <td className="p-2">
                            <div className="font-semibold text-slate-900">{r.student_name}</div>
                            <div className="text-[10px] text-slate-500">{r.lms_id || r.admission_number}</div>
                          </td>
                          <td className="p-2">
                            <div>{r.course_name}</div>
                            <div className="text-[10px] text-slate-500">{r.assigned_batch || 'No Batch'}</div>
                          </td>
                          <td className="p-2">
                            <div>{r.assigned_consultant || 'No Consultant'}</div>
                            <div className="text-[10px] text-slate-500">Owner: {r.onboarding_owner || 'Unassigned'}</div>
                          </td>
                          <td className="p-2 text-[11px]">
                            <div>ECC: {r.sap_ecc_status}</div>
                            <div>S/4: {r.sap_s4_status}</div>
                          </td>
                          <td className="p-2 font-semibold">{r.pending_activities} / 7</td>
                          <td className="p-2">
                            <Badge variant="outline">{r.verification_status}</Badge>
                          </td>
                          <td className="p-2 font-semibold">{r.priority}</td>
                          <td className="p-2 text-right whitespace-nowrap space-x-1">
                            {r.case_id && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px] px-2"
                                  onClick={() => {
                                    setHistVerifyCaseId(r.case_id);
                                    setHistVerifyStatus(r.verification_status);
                                    setHistPriority(r.priority);
                                    setHistPriorityReason('');
                                    setHistEvidence(r.evidence);
                                    setHistRemarks(r.remarks);
                                  }}
                                >
                                  Verify
                                </Button>
                                <Link href={`/onboarding/${r.case_id}`}>
                                  <Button type="button" size="sm" variant="ghost" className="h-7 text-[11px] px-2">
                                    Open
                                  </Button>
                                </Link>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {histVerifyCaseId && (
                  <div className="p-3 border border-[#0A6ED1] rounded-lg bg-blue-50/30 space-y-2">
                    <div className="font-bold text-slate-800">Update Historical Verification Status (Does Not Auto-Complete Activities)</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        aria-label="Verification status"
                        value={histVerifyStatus}
                        onChange={(e) => setHistVerifyStatus(e.target.value)}
                        className="h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                      >
                        <option value="Not Verified">Not Verified</option>
                        <option value="Verification In Progress">Verification In Progress</option>
                        <option value="Verified">Verified</option>
                        <option value="Missing Information">Missing Information</option>
                        <option value="Action Required">Action Required</option>
                        <option value="Blocked">Blocked</option>
                        <option value="Not Applicable">Not Applicable</option>
                      </select>
                      <select
                        aria-label="Priority"
                        value={histPriority}
                        onChange={(e) => setHistPriority(e.target.value)}
                        className="h-8 border border-slate-300 rounded px-2 bg-white text-xs"
                      >
                        <option value="Critical">Priority: Critical</option>
                        <option value="High">Priority: High</option>
                        <option value="Normal">Priority: Normal</option>
                        <option value="Low">Priority: Low</option>
                      </select>
                      <Input
                        placeholder="Mandatory reason if changing priority..."
                        value={histPriorityReason}
                        onChange={(e) => setHistPriorityReason(e.target.value)}
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        placeholder="Supporting evidence..."
                        value={histEvidence}
                        onChange={(e) => setHistEvidence(e.target.value)}
                        className="h-8 text-xs bg-white"
                      />
                      <Input
                        placeholder="Verification remarks..."
                        value={histRemarks}
                        onChange={(e) => setHistRemarks(e.target.value)}
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Button type="button" size="sm" variant="sap" disabled={histBusy} onClick={() => void handleSaveHistoricalVerification()}>
                        Save Verification
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setHistVerifyCaseId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {hist && hist.proposedCorrections.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <div className="font-bold text-slate-700 uppercase text-[10px]">
                      Proposed Data Correction Plan ({hist.proposedCorrections.length} — Explicit Approval Required)
                    </div>
                    {hist.proposedCorrections.slice(0, 10).map((pc, idx) => (
                      <div key={`${pc.student_id}-${idx}`} className="p-2 border border-amber-200 bg-amber-50/40 rounded text-[11px]">
                        <strong>{pc.student_name}</strong> · {pc.table_field}: {pc.existing_value} → <strong>{pc.proposed_value}</strong> ({pc.reason})
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        );
      })()}

      {/* Admissions Register View (Task 1–5) */}
      {view === 'admissions' && (() => {
        const admRows = data?.admissionsRegister || [];
        const admPag = data?.admissionsPagination;
        const activeSystems = (data?.sapSystems || []).filter((s) => s.is_active !== false);

        const computeExpiryDate = (startIso: string, months: number) => {
          const d = new Date(`${startIso || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
          if (Number.isNaN(d.getTime())) return '';
          d.setUTCMonth(d.getUTCMonth() + months);
          return d.toISOString().slice(0, 10);
        };

        const openAllocateModal = (row: NonNullable<EnterpriseDashboardPayload['admissionsRegister']>[number]) => {
          const defaultType: SapServerTypeCode =
            row.sap_ecc_allocation_id && row.sap_ecc_status === 'Pending Allocation'
              ? 'SAP_ECC'
              : row.sap_s4_allocation_id && row.sap_s4_status === 'Pending Allocation'
              ? 'SAP_S4HANA'
              : 'SAP_ECC';
          const matchingSystems = activeSystems.filter((s) => (s.server_type || 'SAP_ECC') === defaultType);
          const firstSys = matchingSystems[0];
          setAllocModalStudent({
            student_id: row.student_id,
            student_name: row.student_name,
            mobile: row.mobile,
            email: row.email,
            course_id: row.course_id,
            course_name: row.course_name,
            institute_id: row.institute_id,
            institute_name: row.institute_name,
            sap_ecc_allocation_id: row.sap_ecc_allocation_id,
            sap_s4_allocation_id: row.sap_s4_allocation_id,
          });
          setAllocServerType(defaultType);
          setAllocSystemId(firstSys?.id || '');
          setAllocClientNumber(firstSys?.default_client || (defaultType === 'SAP_ECC' ? '100' : '800'));
          setAllocSapUserId('');
          setAllocTempPassword('');
          setAllocActivationDate(new Date().toISOString().slice(0, 10));
          setAllocValidityMonths(defaultType === 'SAP_ECC' ? 3 : 1);
          setAllocPackageMode('complimentary');
          setAllocAccountCreated(false);
          setAllocFeedback(null);
        };

        const handleSendAccessDetails = async (allocationId: string, resend = false) => {
          setSendingAccessId(allocationId);
          setAllocFeedback(null);
          try {
            const res = await fetch('/api/onboarding/enterprise', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({
                action: 'send_server_access_details',
                allocationId,
                resend,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
              throw new Error(json.error || 'Failed to send SAP access details.');
            }
            await loadEnterpriseData(renewalFilter);
          } catch (err: any) {
            setError(err?.message || 'Failed to send SAP access details.');
          } finally {
            setSendingAccessId(null);
          }
        };

        const modalCourseModule = /abap/i.test(allocModalStudent?.course_name || '')
          ? 'ABAP'
          : /\bmm\b/i.test(allocModalStudent?.course_name || '')
          ? 'MM'
          : /fico/i.test(allocModalStudent?.course_name || '')
          ? 'FICO'
          : null;

        const serverTypeSystems = activeSystems.filter((s) => (s.server_type || 'SAP_ECC') === allocServerType);
        const compatibleSystems = modalCourseModule
          ? serverTypeSystems.filter((s) => !s.sap_module || s.sap_module === modalCourseModule)
          : serverTypeSystems;
        const displayedSystems = compatibleSystems.length > 0 ? compatibleSystems : serverTypeSystems;
        const selectedSystem =
          displayedSystems.find((s) => s.id === allocSystemId) || displayedSystems[0] || null;
        const targetAllocationId = allocModalStudent
          ? allocServerType === 'SAP_ECC'
            ? allocModalStudent.sap_ecc_allocation_id
            : allocModalStudent.sap_s4_allocation_id
          : null;

        const handleSaveAndActivateServer = async () => {
          if (!allocModalStudent || !selectedSystem) return;
          if (!targetAllocationId) {
            setAllocFeedback({
              type: 'error',
              text: 'No pending SAP entitlement found for this server type. Submit a paid server payment request for Accountant verification first.',
            });
            return;
          }
          if (!allocAccountCreated) {
            setAllocFeedback({
              type: 'error',
              text: 'Please confirm that the actual SAP account has been created before activating.',
            });
            return;
          }
          if (!allocSapUserId.trim() || allocSapUserId.trim().length < 2) {
            setAllocFeedback({ type: 'error', text: 'Enter a valid SAP User ID.' });
            return;
          }
          if (allocTempPassword.trim().length < 6) {
            setAllocFeedback({ type: 'error', text: 'Enter a temporary password (at least 6 characters).' });
            return;
          }
          setAllocBusy(true);
          setAllocFeedback(null);
          try {
            const res = await fetch('/api/academics/sap-allocations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({
                action: 'confirm_provisioning',
                allocationId: targetAllocationId,
                sap_provisioned_confirmed: true,
                provisioning_reference: `ADM-${selectedSystem.sid}-${allocSapUserId.trim().toUpperCase()}`,
                activation_date: allocActivationDate,
                sap_user_id: allocSapUserId.trim().toUpperCase(),
                sap_password: allocTempPassword.trim(),
                system_id: selectedSystem.id,
                client_number: allocClientNumber.trim() || selectedSystem.default_client,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
              throw new Error(json.error || 'SAP server activation failed.');
            }
            setAllocFeedback({ type: 'success', text: 'SAP server allocated and activated successfully.' });
            await loadEnterpriseData(renewalFilter);
            setAllocModalStudent(null);
          } catch (err: any) {
            setAllocFeedback({ type: 'error', text: err?.message || 'SAP server activation failed.' });
          } finally {
            setAllocBusy(false);
          }
        };

        const handleRequestServerPayment = async () => {
          if (!allocModalStudent) return;
          setAllocBusy(true);
          setAllocFeedback(null);
          try {
            const res = await fetch('/api/academics/sap-allocations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({
                action: 'request_server_payment',
                studentId: allocModalStudent.student_id,
                serverType: allocServerType,
                validMonths: allocValidityMonths,
                systemId: selectedSystem?.id,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
              throw new Error(json.error || 'Failed to submit paid server payment request.');
            }
            setAllocFeedback({
              type: 'success',
              text: json.message || 'Paid server payment request submitted for Accountant verification.',
            });
          } catch (err: any) {
            setAllocFeedback({ type: 'error', text: err?.message || 'Failed to submit paid server payment request.' });
          } finally {
            setAllocBusy(false);
          }
        };

        return (
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">Admissions Register &amp; SAP Server Allocation</CardTitle>
                    <p className="text-xs text-slate-500">
                      Authoritative enrolled students ({admPag?.total ?? admRows.length} total). Allocate SAP servers and send connection details without exposing financial controls.
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                    <RotateCcw className="h-3.5 w-3.5 mr-1" />
                    Reset Filters
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                  <Input
                    placeholder="Search Name, LMS ID, Mobile, Email..."
                    value={searchInput}
                    onChange={(e) => {
                      setSearchInput(e.target.value);
                      admissionsPagination.resetPage();
                    }}
                    className="h-8 text-xs lg:col-span-2"
                  />
                  <select
                    aria-label="Admissions Institute Filter"
                    value={instituteFilter}
                    onChange={(e) => {
                      setInstituteFilter(e.target.value);
                      admissionsPagination.resetPage();
                    }}
                    className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                  >
                    <option value="All">All Institutes</option>
                    {data?.filtersMeta?.institutes.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Admissions Course Filter"
                    value={courseFilter}
                    onChange={(e) => {
                      setCourseFilter(e.target.value);
                      admissionsPagination.resetPage();
                    }}
                    className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                  >
                    <option value="All">All Courses</option>
                    {data?.filtersMeta?.courses.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Admissions Training Type Filter"
                    value={trainingTypeFilter}
                    onChange={(e) => {
                      setTrainingTypeFilter(e.target.value);
                      admissionsPagination.resetPage();
                    }}
                    className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                  >
                    <option value="All">All Training Types</option>
                    <option value="Personal Training">Personal Training</option>
                    <option value="Normal Training">Normal Training</option>
                  </select>
                  <select
                    aria-label="Admissions Server Status Filter"
                    value={serverStatusFilter}
                    onChange={(e) => {
                      setServerStatusFilter(e.target.value);
                      admissionsPagination.resetPage();
                    }}
                    className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                  >
                    <option value="All">All SAP Statuses</option>
                    <option value="Pending Allocation">Pending Allocation</option>
                    <option value="Active">Active</option>
                    <option value="Expired">Expired</option>
                    <option value="Not Allocated">Not Allocated</option>
                  </select>
                </div>

                {admRows.length === 0 ? (
                  <div className="p-8 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                    No enrolled admissions match the current filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                        <tr>
                          <th className="p-2.5">Admission Date</th>
                          <th className="p-2.5">Student Name</th>
                          <th className="p-2.5">LMS ID</th>
                          <th className="p-2.5">Mobile</th>
                          <th className="p-2.5">Email ID</th>
                          <th className="p-2.5">Institute</th>
                          <th className="p-2.5">Course</th>
                          <th className="p-2.5">Training Type</th>
                          <th className="p-2.5">Batch</th>
                          <th className="p-2.5">SAP ECC</th>
                          <th className="p-2.5">SAP S/4HANA</th>
                          <th className="p-2.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {admRows.map((row) => (
                          <tr key={row.admission_id} className="hover:bg-slate-50/70">
                            <td className="p-2.5 whitespace-nowrap text-slate-600">
                              {row.admission_date ? formatDate(row.admission_date) : '—'}
                            </td>
                            <td className="p-2.5 font-semibold text-slate-900 whitespace-nowrap">
                              {row.student_name}
                            </td>
                            <td className="p-2.5 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                              {row.lms_id || '—'}
                            </td>
                            <td className="p-2.5 whitespace-nowrap">{row.mobile || '—'}</td>
                            <td className="p-2.5 text-slate-600 whitespace-nowrap">{row.email || '—'}</td>
                            <td className="p-2.5 whitespace-nowrap">{row.institute_name}</td>
                            <td className="p-2.5 whitespace-nowrap">{row.course_name}</td>
                            <td className="p-2.5 whitespace-nowrap">{row.training_type}</td>
                            <td className="p-2.5 whitespace-nowrap">{row.batch_name}</td>
                            <td className="p-2.5 whitespace-nowrap">
                              <div className="flex flex-col gap-1">
                                <Badge
                                  variant={
                                    row.sap_ecc_status === 'Active'
                                      ? 'success'
                                      : row.sap_ecc_status === 'Pending Allocation'
                                      ? 'warning'
                                      : 'secondary'
                                  }
                                >
                                  {row.sap_ecc_status}
                                </Badge>
                                {row.sap_ecc_allocation_id && row.sap_ecc_status === 'Active' && (
                                  <span className="text-[10px] text-slate-500 uppercase">
                                    Email: {row.sap_ecc_notification_status}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 whitespace-nowrap">
                              <div className="flex flex-col gap-1">
                                <Badge
                                  variant={
                                    row.sap_s4_status === 'Active'
                                      ? 'success'
                                      : row.sap_s4_status === 'Pending Allocation'
                                      ? 'warning'
                                      : 'secondary'
                                  }
                                >
                                  {row.sap_s4_status}
                                </Badge>
                                {row.sap_s4_allocation_id && row.sap_s4_status === 'Active' && (
                                  <span className="text-[10px] text-slate-500 uppercase">
                                    Email: {row.sap_s4_notification_status}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="p-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="sap"
                                  onClick={() => openAllocateModal(row)}
                                >
                                  <Server className="h-3 w-3 mr-1" />
                                  Allocate Server
                                </Button>
                                {row.sap_ecc_allocation_id && row.sap_ecc_status === 'Active' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={sendingAccessId === row.sap_ecc_allocation_id}
                                    onClick={() =>
                                      void handleSendAccessDetails(
                                        row.sap_ecc_allocation_id!,
                                        row.sap_ecc_notification_status === 'sent' ||
                                          row.sap_ecc_notification_status === 'delivered'
                                      )
                                    }
                                  >
                                    {row.sap_ecc_notification_status === 'sent'
                                      ? 'Resend ECC'
                                      : 'Send ECC Details'}
                                  </Button>
                                )}
                                {row.sap_s4_allocation_id && row.sap_s4_status === 'Active' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={sendingAccessId === row.sap_s4_allocation_id}
                                    onClick={() =>
                                      void handleSendAccessDetails(
                                        row.sap_s4_allocation_id!,
                                        row.sap_s4_notification_status === 'sent' ||
                                          row.sap_s4_notification_status === 'delivered'
                                      )
                                    }
                                  >
                                    {row.sap_s4_notification_status === 'sent'
                                      ? 'Resend S/4'
                                      : 'Send S/4 Details'}
                                  </Button>
                                )}
                                {row.case_id && (
                                  <Link href={`/onboarding/${row.case_id}`}>
                                    <Button type="button" size="sm" variant="ghost">
                                      View
                                    </Button>
                                  </Link>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <Pagination
                  page={admPag?.page || admissionsPagination.page}
                  pageSize={admPag?.pageSize || admissionsPagination.pageSize}
                  totalItems={admPag?.total || admRows.length}
                  pageSizeOptions={[25, 50, 100]}
                  onPageChange={admissionsPagination.setPage}
                  onPageSizeChange={admissionsPagination.setPageSize}
                  itemLabel="admissions"
                />
              </CardContent>
            </Card>

            {/* Student-Wise SAP Server Allocation Modal */}
            {allocModalStudent && (
              <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        Allocate &amp; Activate SAP Server
                      </h3>
                      <p className="text-xs text-slate-500">
                        {allocModalStudent.student_name} · {allocModalStudent.course_name} · {allocModalStudent.institute_name}
                      </p>
                    </div>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setAllocModalStudent(null)}>
                      Close
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                    <div><span className="text-slate-500">Student:</span> <strong>{allocModalStudent.student_name}</strong></div>
                    <div><span className="text-slate-500">Mobile:</span> <strong>{allocModalStudent.mobile || '—'}</strong></div>
                    <div><span className="text-slate-500">Email:</span> <strong>{allocModalStudent.email || '—'}</strong></div>
                    <div><span className="text-slate-500">Course:</span> <strong>{allocModalStudent.course_name}</strong></div>
                    <div><span className="text-slate-500">Institute:</span> <strong>{allocModalStudent.institute_name}</strong></div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Server Type *</label>
                      <select
                        value={allocServerType}
                        onChange={(e) => {
                          const nextType = e.target.value as SapServerTypeCode;
                          setAllocServerType(nextType);
                          const nextList = activeSystems.filter((s) => (s.server_type || 'SAP_ECC') === nextType);
                          setAllocSystemId(nextList[0]?.id || '');
                          setAllocClientNumber(nextList[0]?.default_client || (nextType === 'SAP_ECC' ? '100' : '800'));
                          if (allocPackageMode === 'complimentary') {
                            setAllocValidityMonths(nextType === 'SAP_ECC' ? 3 : 1);
                          }
                        }}
                        className="w-full h-9 border border-slate-300 rounded-md px-2 bg-white"
                      >
                        <option value="SAP_ECC">SAP ECC (Default Client 100 · 3m Complimentary)</option>
                        <option value="SAP_S4HANA">SAP S/4HANA (Default Client 800 · 1m Complimentary)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">SAP System *</label>
                      <select
                        value={selectedSystem?.id || ''}
                        onChange={(e) => {
                          const sys = displayedSystems.find((s) => s.id === e.target.value);
                          setAllocSystemId(e.target.value);
                          if (sys?.default_client) setAllocClientNumber(sys.default_client);
                        }}
                        className="w-full h-9 border border-slate-300 rounded-md px-2 bg-white"
                      >
                        {displayedSystems.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.system_name} ({s.sid})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {selectedSystem && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-blue-50/50 p-3 rounded-lg border border-blue-200">
                      <div className="sm:col-span-2">
                        <span className="text-slate-500">Description:</span>{' '}
                        <strong>{selectedSystem.description || selectedSystem.system_name}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Application Server:</span>{' '}
                        <strong className="font-mono">{selectedSystem.server_host}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">Instance Number:</span>{' '}
                        <strong className="font-mono">{selectedSystem.instance_number}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">System ID (SID):</span>{' '}
                        <strong className="font-mono">{selectedSystem.sid}</strong>
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Client Number *</label>
                        <Input
                          value={allocClientNumber}
                          onChange={(e) => setAllocClientNumber(e.target.value)}
                          className="h-8 text-xs bg-white font-mono"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Package Type *</label>
                      <select
                        value={allocPackageMode}
                        onChange={(e) => {
                          const mode = e.target.value as 'complimentary' | 'paid';
                          setAllocPackageMode(mode);
                          if (mode === 'complimentary') {
                            setAllocValidityMonths(allocServerType === 'SAP_ECC' ? 3 : 1);
                          }
                        }}
                        className="w-full h-9 border border-slate-300 rounded-md px-2 bg-white"
                      >
                        <option value="complimentary">
                          Complimentary ({allocServerType === 'SAP_ECC' ? '3 Months Free' : '1 Month Free'})
                        </option>
                        <option value="paid">Paid Server Access (Requires Accountant Verification)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Validity Package *</label>
                      <select
                        value={allocValidityMonths}
                        disabled={allocPackageMode === 'complimentary'}
                        onChange={(e) => setAllocValidityMonths(Number(e.target.value) as 1 | 3 | 6 | 12)}
                        className="w-full h-9 border border-slate-300 rounded-md px-2 bg-white"
                      >
                        {([1, 3, 6, 12] as const).map((m) => (
                          <option key={m} value={m}>
                            {m} Month{m > 1 ? 's' : ''} — {allocPackageMode === 'complimentary' ? '₹0 (Complimentary)' : formatINR(SAP_SERVER_PRICING[allocServerType].pricingByMonths[m])}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">SAP User ID *</label>
                      <Input
                        placeholder="e.g. SAP_STUDENT01"
                        value={allocSapUserId}
                        onChange={(e) => setAllocSapUserId(e.target.value)}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Temporary Password *</label>
                      <Input
                        type="password"
                        placeholder="Minimum 6 characters"
                        value={allocTempPassword}
                        onChange={(e) => setAllocTempPassword(e.target.value)}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Activation Date *</label>
                      <Input
                        type="date"
                        value={allocActivationDate}
                        onChange={(e) => setAllocActivationDate(e.target.value)}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Expiry Date (Calculated)</label>
                      <Input
                        type="date"
                        readOnly
                        value={computeExpiryDate(allocActivationDate, allocValidityMonths)}
                        className="h-9 text-xs bg-slate-50"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={allocAccountCreated}
                      onChange={(e) => setAllocAccountCreated(e.target.checked)}
                    />
                    <span>I confirm that the actual SAP user account has been created on the target SAP system.</span>
                  </label>

                  {allocFeedback && (
                    <div
                      className={`p-2.5 rounded-lg text-xs border ${
                        allocFeedback.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {allocFeedback.text}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    {allocPackageMode === 'paid' && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={allocBusy}
                        onClick={() => void handleRequestServerPayment()}
                      >
                        Request Paid Server Payment ({formatINR(SAP_SERVER_PRICING[allocServerType].pricingByMonths[allocValidityMonths])})
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="sap"
                      disabled={allocBusy}
                      onClick={() => void handleSaveAndActivateServer()}
                    >
                      Save &amp; Activate Server
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
