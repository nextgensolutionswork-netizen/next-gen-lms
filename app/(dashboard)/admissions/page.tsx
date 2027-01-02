'use client';
import Image from 'next/image';
import { PaymentReferenceField } from '@/components/ui/payment-reference-input';
import {
  findPotentialDuplicatePayments,
  isValidPaymentReference,
  PAYMENT_REFERENCE_ERROR,
} from '@/lib/services/payment-entry-rules';

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  UserCheck,
  Search,
  Phone,
  Mail,
  Calendar,
  CheckCircle2,
  FileText,
  Building,
  GraduationCap,
  Download,
  ShieldAlert,
  CreditCard,
  CheckCircle,
  ExternalLink,
  Receipt as ReceiptIcon,
  ArrowRight,
  UploadCloud,
  Image as ImageIcon,
  User,
  X,
  RefreshCw,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import { SuperAdminDeleteModal, type DeleteTargetRecord } from '@/components/ui/super-admin-delete-modal';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton, TableSkeleton, ActionButtonsSkeleton } from '@/components/ui/skeleton';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { FileUpload } from '@/components/ui/file-upload';
import { Modal } from '@/components/ui/modal';
const NewAdmissionModal = dynamic(
  () => import('@/components/admissions/new-admission-modal').then((m) => m.NewAdmissionModal),
  { ssr: false }
);
import { InstituteFilterDropdown, matchesInstituteFilter } from '@/components/ui/institute-filter-dropdown';
import { store } from '@/lib/services/data-store';
import { Admission, AdmissionStatus, Lead } from '@/types';
import {
  AdmissionPaginationMeta,
  createAdmissionWorkflow,
  getAdmissionsPaginated,
  validateFeeDueDate,
} from '@/lib/services/admission-service';
import { useDataSync } from '@/lib/hooks/use-data-sync';
import { type DashboardPeriod, type DateRange } from '@/lib/utils/dashboard-metrics';
import { getCourses, createBatch } from '@/lib/services/academics-service';
import { paymentWorkflowClient } from '@/lib/services/payment-workflow-client';
import {
  getEligibleAdmissionsCounsellors,
  resolveCanonicalCounsellorId,
  fetchAuthoritativeCounsellors,
  EligibleCounsellorOption,
} from '@/lib/services/counsellor-service';
import { tenantId } from '@/lib/auth/tenant';
import { isLeadConverted } from '@/lib/services/crm-service';
import { formatINR, formatDate, exportToCSV, maskBankAccountId } from '@/lib/utils/formatters';
import { resolveState, INDIAN_STATE_CODES } from '@/lib/services/finance-formatters';
import { actualPaymentDate } from '@/lib/services/payment-entry-rules';
import { validatePhoneNumber, validateAlternatePhoneNumber, getCanonicalPhoneDigits, parseStoredPhone } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { useAuth } from '@/components/providers/auth-provider';
import { getAuthorizedBankAccounts, formatBankAccountPresetLabel } from '@/lib/utils/bank-autofill';
import { BankAccountSearchableDropdown } from '@/components/ui/bank-account-searchable-dropdown';
import { CounsellorSearchableDropdown } from '@/components/ui/counsellor-searchable-dropdown';
import {
  TrainingCategory,
  getStandardFeeForCourseAndTraining,
  calculateEnrollmentFinancials,
} from '@/lib/services/fee-config-service';
import {
  AdmissionsErrorInfo,
  classifyAdmissionsError,
  deriveAdmissionsViewState,
  filterAdmissions,
} from '@/lib/services/admissions-loading-state';
import {
  formatCourseBatchCombined,
  formatCourseOptionLabel,
  formatBatchOptionLabel,
  formatCourseDisplay,
  formatTrainingMode,
} from '@/lib/utils/course-batch-display';

export default function AdmissionsPage() {
  const router = useRouter();
  const { user, role, hasPermission, isLoading: isAuthLoading } = useAuth();
  const [deleteTargets, setDeleteTargets] = React.useState<DeleteTargetRecord[]>([]);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [allAdmissions, setAllAdmissions] = React.useState<Admission[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = React.useState(false);
  const [isFetching, setIsFetching] = React.useState(false);
  const [loadError, setLoadError] = React.useState<AdmissionsErrorInfo | null>(null);
  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [statusFilter, setStatusFilter] = React.useState<string>('All');
  const [instituteFilter, setInstituteFilter] = React.useState<string>('All');
  const [counsellorFilter, setCounsellorFilter] = React.useState<string>('All');
  const [assigningAdmissionId, setAssigningAdmissionId] = React.useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = React.useState<DashboardPeriod>('all');
  const [customDateRange, setCustomDateRange] = React.useState<DateRange | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = React.useState(false);
  const [urlConvertLead, setUrlConvertLead] = React.useState<Lead | null>(null);
  const [editAdmissionId, setEditAdmissionId] = React.useState<string | null>(null);
  const [showMoreFilters, setShowMoreFilters] = React.useState(false);

  const requestGenerationRef = React.useRef(0);
  const admissionsAbortRef = React.useRef<AbortController | null>(null);
  const isMountedRef = React.useRef(true);
  const sessionKey = `${user?.id ?? 'anon'}:${user?.role ?? 'none'}`;
  const sessionKeyRef = React.useRef(sessionKey);

  React.useEffect(() => {
    sessionKeyRef.current = sessionKey;
  }, [sessionKey]);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      admissionsAbortRef.current?.abort();
    };
  }, []);

  const admissions = allAdmissions;
  const hasActiveFilters = Boolean(search.trim() || statusFilter !== 'All' || instituteFilter !== 'All' || counsellorFilter !== 'All' || periodFilter !== 'all');
  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination({ defaultPageSize: 25 });
  const [paginationMeta, setPaginationMeta] = React.useState<AdmissionPaginationMeta>({
    page: 1,
    pageSize: 25,
    totalItems: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  const isFirstFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    resetPage();
  }, [debouncedSearch, statusFilter, instituteFilter, counsellorFilter, periodFilter, customDateRange, resetPage]);
  const pagedAdmissions = React.useMemo(
    () => ({
      items: admissions,
      page: paginationMeta.page,
      pageSize: paginationMeta.pageSize,
      totalItems: paginationMeta.totalItems,
      totalPages: paginationMeta.totalPages,
    }),
    [admissions, paginationMeta]
  );

  const canAccessAdmissions =
    hasPermission('admissions:read') ||
    role === 'admin' ||
    role === 'super_admin' ||
    role === 'counsellor_lead' ||
    role === 'counsellor' ||
    role === 'onboarding_team';

  const canAssignCounsellor =
    role === 'super_admin' || role === 'admin' || role === 'counsellor_lead';

  const canExportAdmissions =
    role === 'admin' ||
    role === 'super_admin' ||
    hasPermission('admissions:read');

  const [authoritativeCounsellors, setAuthoritativeCounsellors] = React.useState<EligibleCounsellorOption[]>([]);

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

  const handleExportCSV = async () => {
    let exportRows = admissions;
    try {
      const params = new URLSearchParams({ export: 'true' });
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (instituteFilter !== 'All') params.set('institute_id', instituteFilter);
      if (counsellorFilter !== 'All') params.set('counsellor_id', counsellorFilter);
      if (periodFilter !== 'all') params.set('period', periodFilter);
      if (customDateRange?.startDate) params.set('from', customDateRange.startDate);
      if (customDateRange?.endDate) params.set('to', customDateRange.endDate);
      const res = await fetch(`/api/admissions?${params.toString()}`, { cache: 'no-store', credentials: 'same-origin' });
      const data = await res.json();
      if (res.ok && data?.success && Array.isArray(data.admissions)) {
        exportRows = data.admissions;
      }
    } catch {
      // Fall back to currently loaded rows on transient error
    }
    const exportData = exportRows.map((adm) => ({
      'Admission Number': adm.admission_number,
      'Student Name': adm.student_name,
      'Counsellor Name': adm.counsellor_name || counsellorMap.get(adm.counsellor_id || '')?.full_name || 'Not Assigned',
      'Email': adm.email,
      'Phone': adm.phone,
      'Course Name': adm.course_name,
      'Batch Name': adm.batch_name || 'Unassigned',
      'Training Mode': adm.training_mode,
      'Course Fee (INR)': adm.course_fee,
      'Discount (INR)': adm.discount,
      'Net Payable (INR)': adm.net_payable,
      'Admission Date': formatDate(adm.admission_date),
      'Admission Date (First Fee Date)': (adm as any).effective_admission_date
        ? formatDate((adm as any).effective_admission_date)
        : '—',
      'Status': adm.status,
    }));
    exportToCSV(`admissions_registry_${new Date().toISOString().slice(0, 10)}`, exportData);
  };

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const timer = setTimeout(() => {
        const params = new URLSearchParams(window.location.search);
        const searchQuery = params.get('search');
        if (searchQuery) {
          setSearch(searchQuery);
          setStatusFilter('All');
        }
        const fromParam = params.get('from');
        const toParam = params.get('to');
        if (fromParam || toParam) {
          if (fromParam && toParam) {
            setPeriodFilter('custom');
            setCustomDateRange({ startDate: fromParam, endDate: toParam });
          }
        }
        const leadId = params.get('convertLeadId');
        if (leadId) {
          const lead = store.leads.find((l) => l.id === leadId);
          if (lead) {
            if (isLeadConverted(lead, store.admissions)) {
              alert(`Lead ${lead.lead_code || lead.full_name} has already been converted to an admission.`);
              router.replace('/admissions');
              return;
            }
            setUrlConvertLead(lead);
            setIsNewModalOpen(true);
          }
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [router]);

  // Cache clearing and request generation bump on user/role switch or logout
  React.useEffect(() => {
    requestGenerationRef.current += 1;
    const timer = setTimeout(() => {
      setAllAdmissions([]);
      setHasLoadedOnce(false);
      setLoadError(null);
      paymentWorkflowClient.clearCache();
    }, 0);
    return () => clearTimeout(timer);
  }, [sessionKey]);

  const availableCounsellors = React.useMemo(() => {
    return authoritativeCounsellors;
  }, [authoritativeCounsellors]);

  const refreshList = React.useCallback(async () => {
    if (isAuthLoading) return;
    if (!user) {
      setAllAdmissions([]);
      setHasLoadedOnce(false);
      setIsFetching(false);
      return;
    }

    admissionsAbortRef.current?.abort();
    const controller = new AbortController();
    admissionsAbortRef.current = controller;
    const requestId = ++requestGenerationRef.current;
    const expectedSessionKey = sessionKeyRef.current;
    setIsFetching(true);

    try {
      const fetched = await getAdmissionsPaginated(
        user,
        {
          search: debouncedSearch,
          status: statusFilter,
          institute_id: instituteFilter,
          counsellor_id: counsellorFilter,
          period: periodFilter,
          from: customDateRange?.startDate,
          to: customDateRange?.endDate,
        },
        { page, pageSize },
        controller.signal
      );

      if (controller.signal.aborted || !isMountedRef.current || requestId !== requestGenerationRef.current || sessionKeyRef.current !== expectedSessionKey) {
        return;
      }

      setAllAdmissions(fetched.admissions);
      setPaginationMeta(fetched.pagination);
      setHasLoadedOnce(true);
      setLoadError(null);
    } catch (error: any) {
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      if (!isMountedRef.current || requestId !== requestGenerationRef.current || sessionKeyRef.current !== expectedSessionKey) {
        return;
      }

      const classified = classifyAdmissionsError(error);
      setLoadError(classified);
      if (classified.kind === 'session_expired' || classified.kind === 'unauthorized') {
        setAllAdmissions([]);
      }
    } finally {
      if (!controller.signal.aborted && isMountedRef.current && requestId === requestGenerationRef.current && sessionKeyRef.current === expectedSessionKey) {
        setIsFetching(false);
      }
    }
  }, [isAuthLoading, user, debouncedSearch, statusFilter, instituteFilter, counsellorFilter, periodFilter, customDateRange, page, pageSize]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void refreshList();
    }, 0);
    return () => clearTimeout(timer);
  }, [refreshList]);

  useDataSync({
    domain: 'admissions',
    onSync: refreshList,
  });

  const viewState = deriveAdmissionsViewState({
    isAuthLoading,
    isAuthenticated: Boolean(user),
    canAccess: canAccessAdmissions,
    hasLoadedOnce,
    isFetching,
    error: loadError,
    totalAuthorizedCount: allAdmissions.length,
    filteredCount: admissions.length,
    hasActiveFilters,
  });

  if (viewState === 'session_expired') {
    return (
      <div className="max-w-md mx-auto my-16 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Session Expired</h2>
        <p className="text-xs text-slate-500">
          {loadError?.message || 'Your session has expired. Please sign in again to access student admissions.'}
        </p>
        <div className="pt-2">
          <Link href="/login">
            <Button variant="sap" size="sm" className="text-xs">
              Sign In
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (viewState === 'unauthorized') {
    return (
      <div className="max-w-md mx-auto my-16 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Access Restricted</h2>
        <p className="text-xs text-slate-500">
          You do not have authorization to view student admissions and enrollment records. This area is restricted to Admissions Sales staff, Onboarding Team, and Administration.
        </p>
        <div className="pt-2">
          <Link href={role === 'student' ? '/portal' : '/dashboard'}>
            <Button variant="sap" size="sm" className="text-xs">
              Return to {role === 'student' ? 'Student Portal' : 'Dashboard'}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {loadError && hasLoadedOnce && allAdmissions.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              Showing previously loaded records — refresh failed ({loadError.message}). Data may be stale.
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => void refreshList()}
            className="text-xs bg-white"
          >
            {isFetching ? 'Retrying...' : 'Retry'}
          </Button>
        </div>
      )}

      {viewState === 'error' && loadError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-900">Unable to load admissions</p>
              <p className="text-xs text-rose-700 mt-0.5">{loadError.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2.5 bg-white"
                disabled={isFetching}
                onClick={() => void refreshList()}
              >
                {isFetching ? 'Retrying...' : 'Retry'}
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Student Admissions</h1>
            {viewState === 'initial_loading' ? (
              <Skeleton className="h-5 w-32 rounded-full" aria-hidden="true" />
            ) : viewState !== 'error' ? (
              <Badge variant="outline" className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
                {hasActiveFilters
                  ? `${admissions.length} of ${allAdmissions.length}`
                  : allAdmissions.length}{' '}
                {role === 'counsellor' ? 'Assigned Records' : 'Registered Records'}
              </Badge>
            ) : null}
            {viewState === 'refreshing' && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5"
              >
                <RefreshCw className="h-3 w-3 animate-spin motion-reduce:animate-none" />
                <span>Refreshing...</span>
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {viewState === 'initial_loading' ? (
            <ActionButtonsSkeleton count={3} />
          ) : (
          <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refreshList()}
            disabled={isFetching}
            className="flex items-center space-x-1.5 text-xs text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <span>{isFetching ? 'Refreshing' : 'Refresh'}</span>
          </Button>
          {canExportAdmissions && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCSV}
              disabled={admissions.length === 0}
              className="flex items-center space-x-1.5 text-xs text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          )}
          </>
          )}
        </div>
      </div>

      {/* Filter and Search Bar */}
      <Card className="p-2.5">
        {viewState === 'initial_loading' ? (
          <div aria-hidden="true" className="flex flex-col sm:flex-row gap-2.5 items-center justify-between animate-pulse motion-reduce:animate-none min-h-[32px]">
            <div className="h-8 w-full sm:w-72 bg-slate-200 rounded-lg" />
            <div className="flex flex-wrap items-center gap-2 w-full">
              <div className="h-6 w-12 bg-slate-200 rounded" />
              <div className="h-6 w-20 bg-slate-200 rounded" />
              <div className="h-6 w-16 bg-slate-200 rounded" />
              <div className="h-6 w-20 bg-slate-200 rounded" />
            </div>
          </div>
        ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col lg:flex-row gap-2.5 items-center justify-between">
            <div className="relative w-full lg:w-72 shrink-0">
              <Search className="absolute left-3 top-2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search name, admission #, phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 flex-1">
              <span className="text-xs text-slate-500 font-medium">Status:</span>
              {['All', 'Confirmed', 'Active', 'Completed', 'On Hold'].map((st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  className={`px-2 py-1 rounded text-xs font-medium transition-colors ${
                    statusFilter === st
                      ? 'bg-[#0A6ED1] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowMoreFilters((v) => !v)}
                className="text-xs h-7 px-2.5"
              >
                {showMoreFilters ? 'Hide Filters' : 'More Filters'}
                {(() => {
                  const activeCount = [
                    instituteFilter !== 'All',
                    counsellorFilter !== 'All',
                  ].filter(Boolean).length;
                  return activeCount > 0 ? (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-[#0A6ED1] text-white text-[10px] font-bold">
                      {activeCount}
                    </span>
                  ) : null;
                })()}
              </Button>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('All');
                    setInstituteFilter('All');
                    setCounsellorFilter('All');
                    setPeriodFilter('all');
                    setCustomDateRange(null);
                  }}
                  className="text-xs h-7 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                >
                  Reset
                </Button>
              )}
            </div>
          </div>

          {showMoreFilters && (
            <div className="flex flex-wrap items-center gap-2.5 pt-2.5 border-t border-slate-100 text-xs">
              <InstituteFilterDropdown value={instituteFilter} onChange={setInstituteFilter} />
              <select
                aria-label="Filter by Counsellor"
                value={counsellorFilter}
                onChange={(e) => setCounsellorFilter(e.target.value)}
                className="text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              >
                <option value="All">All Counsellors</option>
                {availableCounsellors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
                <option value="Unassigned">Unassigned</option>
              </select>
            </div>
          )}
        </div>
        )}
      </Card>

      {/* Admissions Table */}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5 min-w-[160px]">Student</th>
                  <th className="px-3.5 py-2.5 min-w-[140px]">Course</th>
                  <th className="px-3.5 py-2.5 min-w-[130px]">Counsellor Name</th>
                  <th className="px-3.5 py-2.5 min-w-[130px]">Fee Structure</th>
                  <th className="px-3.5 py-2.5 min-w-[95px]">Created Date</th>
                  <th className="px-3.5 py-2.5 min-w-[130px]">Admission Date (First Fee Date)</th>
                  <th className="px-3.5 py-2.5 min-w-[100px]">Status</th>
                  <th className="px-3.5 py-2.5 min-w-[130px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody
                className="divide-y divide-slate-100"
                aria-busy={viewState === 'initial_loading' || viewState === 'refreshing'}
              >
                {viewState === 'initial_loading' ? (
                  <>
                    <tr className="sr-only">
                      <td colSpan={8} role="status" aria-live="polite">
                        Loading student admissions...
                      </td>
                    </tr>
                    <TableSkeleton columns={8} rows={12} rowClassName="h-[58px]" cellClassName="px-3.5 py-2.5" />
                  </>
                ) : viewState === 'error' ? (
                  <tr>
                    <td colSpan={8} className="px-3.5 py-8 text-center text-slate-500">
                      <AlertCircle className="h-8 w-8 mx-auto text-rose-400 mb-2" />
                      <p className="font-semibold text-slate-700">Unable to load admissions</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {loadError?.message || "We couldn't retrieve the admission records. Please try again."}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-3 text-xs"
                        disabled={isFetching}
                        onClick={() => void refreshList()}
                      >
                        {isFetching ? 'Retrying...' : 'Retry'}
                      </Button>
                    </td>
                  </tr>
                ) : viewState === 'filtered_empty' ? (
                  <tr>
                    <td colSpan={8} className="px-3.5 py-8 text-center text-slate-500">
                      <Search className="h-8 w-8 mx-auto text-slate-400 mb-2 opacity-50" />
                      <p className="font-semibold text-slate-700">No matching admissions</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        No records match your current search or filters.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-3 text-xs"
                        onClick={() => {
                          setSearch('');
                          setStatusFilter('All');
                        }}
                      >
                        Clear Filters
                      </Button>
                    </td>
                  </tr>
                ) : viewState === 'confirmed_empty' ? (
                  <tr>
                    <td colSpan={8} className="px-3.5 py-8 text-center text-slate-500">
                      <UserCheck className="h-8 w-8 mx-auto text-slate-400 mb-2 opacity-50" />
                      <p className="font-semibold text-slate-700">No admissions yet</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {role === 'counsellor'
                          ? 'No admissions are currently assigned to your counsellor scope.'
                          : 'Converted admissions from CRM Leads will appear here.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  pagedAdmissions.items.map((adm) => {
                  const resolved = resolveState(adm.state_code || adm.state || adm.city || adm.address);
                  const isIntra = resolved.code === '36';
                  const matchingStudent = (store.students || []).find(
                    (s) =>
                      (adm.student_id && s.id === adm.student_id) ||
                      s.admission_id === adm.id ||
                      s.admission_number === adm.admission_number ||
                      (adm.phone && s.phone === adm.phone) ||
                      (adm.email && s.email?.toLowerCase() === adm.email.toLowerCase())
                  );
                  const profileId =
                    matchingStudent?.id ||
                    adm.student_id ||
                    matchingStudent?.student_code ||
                    adm.admission_number ||
                    adm.id;

                  return (
                    <tr key={adm.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <Link
                          href={`/students/${profileId}`}
                          className="font-semibold text-slate-900 text-xs hover:text-[#0A6ED1] transition-colors block"
                        >
                          {adm.student_name}
                        </Link>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 whitespace-nowrap">
                          <span className="font-medium text-slate-600">{adm.phone}</span>
                          {adm.phone && (
                            <a
                              href={`https://wa.me/${getCanonicalPhoneDigits(undefined, adm.phone)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Chat on WhatsApp (${adm.phone})`}
                              className="h-5 w-5 rounded-full bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366] hover:text-white flex items-center justify-center transition-all shrink-0 border border-[#25D366]/30 shadow-2xs"
                            >
                              <svg className="h-3 w-3 fill-current" viewBox="0 0 24 24">
                                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                              </svg>
                            </a>
                          )}
                        </div>
                      </td>
                      {(() => {
                        const { course, batch } = formatCourseBatchCombined(
                          {
                            course_name: adm.course_name,
                            course_id: adm.course_id,
                            training_category: adm.training_category,
                          },
                          {
                            batch_name: adm.batch_name,
                            batch_id: adm.batch_id,
                            training_mode: adm.training_mode,
                          }
                        );
                        return (
                          <>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <p className="font-semibold text-slate-800 text-xs">{course.baseCourseName}</p>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {course.trainingTypeBadge && (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                                      course.isPersonalTraining
                                        ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}
                                  >
                                    {course.trainingTypeBadge}
                                  </span>
                                )}
                                <span className="text-[10px] text-slate-500 font-medium">
                                  {batch.modeLabel !== 'Mode unavailable'
                                    ? batch.modeLabel
                                    : adm.training_mode || batch.modeLabel}
                                </span>
                              </div>
                            </td>
                          </>
                        );
                      })()}
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        {(() => {
                          const resolvedCounsellorName =
                            adm.counsellor_name?.trim() ||
                            (adm.counsellor_id ? counsellorMap.get(adm.counsellor_id)?.full_name : undefined);
                          if (resolvedCounsellorName) {
                            return (
                              <span className="text-xs text-slate-800 font-semibold">
                                {resolvedCounsellorName}
                              </span>
                            );
                          }
                          if (canAssignCounsellor) {
                            return (
                              <div className="flex items-center gap-1.5">
                                <select
                                  aria-label={`Assign counsellor for ${adm.student_name}`}
                                  defaultValue=""
                                  disabled={assigningAdmissionId === adm.id}
                                  onChange={async (e) => {
                                    const nextId = e.target.value;
                                    if (!nextId) return;
                                    setAssigningAdmissionId(adm.id);
                                    try {
                                      const res = await fetch('/api/admissions', {
                                        method: 'PATCH',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({ admission_id: adm.id, counsellor_id: nextId }),
                                      });
                                      const json = await res.json();
                                      if (!res.ok || !json.success) {
                                        throw new Error(json.error || 'Failed to assign counsellor');
                                      }
                                      await refreshList();
                                    } catch (err: any) {
                                      alert(err?.message || 'Failed to assign counsellor');
                                    } finally {
                                      setAssigningAdmissionId(null);
                                    }
                                  }}
                                  className="text-[11px] bg-amber-50 border border-amber-300 rounded px-2 py-1 text-amber-900 font-medium focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
                                >
                                  <option value="">Not Assigned — Assign...</option>
                                  {availableCounsellors.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.full_name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          }
                          return (
                            <span className="text-xs text-slate-400 italic">Not Assigned</span>
                          );
                        })()}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <p className="font-bold text-slate-900 text-xs">{formatINR(adm.net_payable)}</p>
                        {adm.discount > 0 && (
                          <p className="text-[10px] text-emerald-600 font-medium">Disc: -{formatINR(adm.discount)}</p>
                        )}
                        {role === 'super_admin' && (
                          <Link
                            href={`/students/${profileId}?editDiscount=1`}
                            className="text-[10px] text-indigo-700 hover:underline font-medium block mt-0.5"
                          >
                            Edit Discount
                          </Link>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-500 whitespace-nowrap">{formatDate(adm.admission_date)}</td>
                      <td className="px-3.5 py-2.5 text-slate-700 font-medium whitespace-nowrap">
                        {(adm as any).effective_admission_date
                          ? formatDate((adm as any).effective_admission_date)
                          : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        {(() => {
                          const admPayments = (store.studentPayments || [])
                            .filter(
                              (p) =>
                                p.student_id === (matchingStudent?.id || adm.student_id)
                            )
                            .sort(
                              (a, b) =>
                                new Date(b.created_at || b.payment_date || 0).getTime() -
                                new Date(a.created_at || a.payment_date || 0).getTime()
                            );
                          const latestPayment = admPayments[0];
                          const isPaymentRejected =
                            latestPayment?.verification_status === 'Rejected' ||
                            latestPayment?.status === 'Rejected';
                          const isPaymentPending =
                            latestPayment?.verification_status === 'Pending Verification' ||
                            latestPayment?.status === 'Pending Approval';
                          return (
                            <div className="flex flex-col items-start gap-1">
                              <Badge variant="success" className="whitespace-nowrap font-medium">{adm.status}</Badge>
                              {isPaymentRejected && (
                                <Badge
                                  variant="danger"
                                  className="whitespace-nowrap text-[10px] font-semibold"
                                  title={latestPayment?.rejection_reason || 'Payment rejected by finance'}
                                >
                                  Payment Rejected
                                </Badge>
                              )}
                              {isPaymentPending && (
                                <Badge
                                  variant="warning"
                                  className="whitespace-nowrap text-[10px] font-semibold"
                                >
                                  Pending Approval
                                </Badge>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {(() => {
                            const admPayments = (store.studentPayments || [])
                              .filter(
                                (p) =>
                                  p.student_id === (matchingStudent?.id || adm.student_id)
                              )
                              .sort(
                                (a, b) =>
                                  new Date(b.created_at || b.payment_date || 0).getTime() -
                                  new Date(a.created_at || a.payment_date || 0).getTime()
                              );
                            const latestPayment = admPayments[0];
                            const isPaymentRejected =
                              (adm as any).is_payment_rejected ??
                              (latestPayment?.verification_status === 'Rejected' ||
                                latestPayment?.status === 'Rejected');
                            const outstanding =
                              typeof (adm as any).outstanding_amount === 'number'
                                ? (adm as any).outstanding_amount
                                : matchingStudent?.outstanding_amount ?? adm.net_payable;
                            if (!isPaymentRejected && outstanding <= 0) return null;
                            return (
                              <Link href={`/students/${profileId}?recordPayment=1`}>
                                <Button
                                  variant={isPaymentRejected ? 'destructive' : 'sap'}
                                  size="sm"
                                  className={`h-7 px-2.5 text-xs font-semibold whitespace-nowrap shadow-xs ${
                                    isPaymentRejected
                                      ? ''
                                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                  }`}
                                  title={
                                    isPaymentRejected
                                      ? `Resubmit rejected payment (${latestPayment?.rejection_reason || 'Rejected by finance'})`
                                      : 'Collect / Record Fee Payment'
                                  }
                                >
                                  <CreditCard className="h-3 w-3 mr-1" />
                                  <span>{isPaymentRejected ? 'Resubmit Payment' : 'Collect Fee'}</span>
                                </Button>
                              </Link>
                            );
                          })()}
                          <Link className="text-blue-700 text-xs underline" href={`/accounts/invoices/${encodeURIComponent(profileId)}`}>Invoice</Link>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setEditAdmissionId(adm.id)}
                            className="h-7 w-7 p-0 text-slate-600 hover:text-[#0A6ED1] hover:bg-blue-50 border-slate-200"
                            title="Update Student Admission"
                          >
                            <User className="h-3.5 w-3.5" />
                          </Button>
                          {role === 'super_admin' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setDeleteTargets([
                                  {
                                    id: adm.id,
                                    label: adm.student_name || adm.admission_number,
                                    sublabel: `${adm.admission_number || ''} · ${adm.status}`.trim(),
                                  },
                                ])
                              }
                              className="h-7 w-7 p-0 text-rose-600 border-rose-200 hover:bg-rose-50"
                              title="Permanently Delete Admission (Super Admin)"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pagedAdmissions.page}
            pageSize={pagedAdmissions.pageSize}
            totalItems={pagedAdmissions.totalItems}
            pageSizeOptions={[25, 50]}
            onPageChange={setPage}
            onPageSizeChange={(size) => setPageSize(Math.min(50, Math.max(25, size)))}
            itemLabel="admissions"
          />
        </CardContent>
      </Card>

      {isNewModalOpen && Boolean(urlConvertLead) && (
        <NewAdmissionModal
          isOpen={true}
          onClose={() => {
            setIsNewModalOpen(false);
            setUrlConvertLead(null);
          }}
          initialLead={urlConvertLead}
          onSuccess={refreshList}
        />
      )}

      {Boolean(editAdmissionId) && (
        <NewAdmissionModal
          isOpen={true}
          mode="edit"
          initialAdmissionId={editAdmissionId}
          onClose={() => setEditAdmissionId(null)}
          onSuccess={refreshList}
        />
      )}

      <SuperAdminDeleteModal
        open={deleteTargets.length > 0}
        onClose={() => setDeleteTargets([])}
        moduleKey="admissions"
        moduleLabel="Admission"
        targets={deleteTargets}
        onDeleted={async () => {
          await refreshList();
        }}
      />
    </div>
  );
}
