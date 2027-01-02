'use client';

import { getRoleLabel } from '@/lib/utils/role-labels';
import * as React from 'react';
import { useDataSync } from '@/lib/hooks/use-data-sync';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Search,
  ShieldCheck,
  Key,
  Upload,
  RefreshCw,
  CheckSquare,
  AlertCircle,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { FileUpload } from '@/components/ui/file-upload';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import {
  OnboardingCase,
  OnboardingChecklistKey,
  OnboardingDocument,
  OnboardingAuditEvent,
  OnboardingSummaryCounts,
  UserProfile,
} from '@/types';
import {
  getOnboardingAuditLogs,
} from '@/lib/services/onboarding-client';
import { formatINR, formatDate } from '@/lib/utils/formatters';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { useToast } from '@/components/ui/toast';

export default function OnboardingPage() {
  const { user, role } = useAuth();
  const toast = useToast();

  // State
  const [cases, setCases] = React.useState<OnboardingCase[]>([]);
  const [summaryCounts, setSummaryCounts] = React.useState<OnboardingSummaryCounts | null>(null);
  const [eligibleStaff, setEligibleStaff] = React.useState<UserProfile[]>([]);
  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<string>('pending');
  const [courseFilter, setCourseFilter] = React.useState<string>('All');
  const [staffFilter, setStaffFilter] = React.useState<string>('All');

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const hasLoadedOnceRef = React.useRef(false);
  const [trainingTab, setTrainingTab] = React.useState<'normal' | 'personal'>('personal');
  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination();
  const isFirstFilterRun = React.useRef(true);

  React.useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    resetPage();
  }, [search, statusFilter, courseFilter, staffFilter, trainingTab, resetPage]);

  const isPersonalTrainingCase = React.useCallback(
    (c: OnboardingCase) =>
      Boolean(c.course_name && c.course_name.trim().toUpperCase().includes('PERSONAL TRAINING')),
    []
  );
  const normalTrainingCases = React.useMemo(
    () => cases.filter((c) => !isPersonalTrainingCase(c)),
    [cases, isPersonalTrainingCase]
  );
  const personalTrainingCases = React.useMemo(
    () => cases.filter((c) => isPersonalTrainingCase(c)),
    [cases, isPersonalTrainingCase]
  );
  const tabCases = trainingTab === 'personal' ? personalTrainingCases : normalTrainingCases;
  const fallbackCounts = React.useMemo(() => {
    const compute = (list: OnboardingCase[]) => {
      const completed = list.filter((c) => c.status === 'completed');
      const now = Date.now();
      let totalDays = 0;
      for (const c of completed) {
        const created = new Date(c.created_at).getTime();
        const finished = c.completed_at ? new Date(c.completed_at).getTime() : now;
        totalDays += Math.max(1, Math.round((finished - created) / (24 * 60 * 60 * 1000)));
      }
      return {
        all: list.length,
        pending: list.filter((c) => c.status === 'pending').length,
        in_progress: list.filter((c) => c.status === 'in_progress').length,
        blocked: list.filter((c) => c.status === 'blocked').length,
        completed: completed.length,
        avgCompletionDays: completed.length > 0 ? Number((totalDays / completed.length).toFixed(1)) : 0,
      };
    };
    return {
      personal: compute(personalTrainingCases),
      normal: compute(normalTrainingCases),
    };
  }, [personalTrainingCases, normalTrainingCases]);
  const counts = summaryCounts || fallbackCounts;
  const statusCounts = trainingTab === 'personal' ? counts.personal : counts.normal;
  const avgCompletionDays = statusCounts.avgCompletionDays;
  const pagedCases = React.useMemo(() => paginateItems(tabCases, page, pageSize), [tabCases, page, pageSize]);
  const [pageErrorMsg, setPageErrorMsg] = React.useState<string | null>(null);
  const mounted = React.useSyncExternalStore(
    () => () => { },
    () => true,
    () => false
  );

  // Selected Case Modal
  const [selectedCase, setSelectedCase] = React.useState<OnboardingCase | null>(null);
  const [caseAuditLogs, setCaseAuditLogs] = React.useState<OnboardingAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = React.useState(false);
  const [actionSuccessMsg, setActionSuccessMsg] = React.useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = React.useState<string | null>(null);
  const [togglingChecklistKeys, setTogglingChecklistKeys] = React.useState<Record<string, boolean>>({});
  const [isCompletingOnboarding, setIsCompletingOnboarding] = React.useState(false);
  const [isUploadingDoc, setIsUploadingDoc] = React.useState(false);

  // Reassignment Modal (Admin only)
  const [isReassignModal, setIsReassignModal] = React.useState(false);
  const [selectedStaffId, setSelectedStaffId] = React.useState('');

  // Block Modal
  const [isBlockModal, setIsBlockModal] = React.useState(false);
  const [blockReason, setBlockReason] = React.useState('');

  // Upload Document Modal
  const [isUploadDocModal, setIsUploadDocModal] = React.useState(false);
  const [docName, setDocName] = React.useState('');
  const [docType, setDocType] = React.useState<OnboardingDocument['doc_type']>('id_proof');
  const [docUrl, setDocUrl] = React.useState('');

  const currentUserProfile = React.useMemo<UserProfile>(() => user || {
    id: 'usr-admin',
    email: 'admin@next-generpsolutions.com',
    full_name: 'Priya Nair (Operations Head)',
    role: (role as any) || 'admin',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, [user, role]);

  const isAdmin = currentUserProfile.role === 'super_admin' || currentUserProfile.role === 'admin';
  const staffLoadedRef = React.useRef(false);

  const loadData = React.useCallback(async () => {
    setPageErrorMsg(null);
    if (hasLoadedOnceRef.current) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    try {
      const params = new URLSearchParams({ includeCounts: 'true' });
      if (isAdmin && !staffLoadedRef.current) params.set('includeStaff', 'true');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter && statusFilter !== 'All' && statusFilter !== 'all') params.set('status', statusFilter);
      if (courseFilter && courseFilter !== 'All' && courseFilter !== 'all') params.set('courseId', courseFilter);
      if (staffFilter && staffFilter !== 'All' && staffFilter !== 'all') params.set('staffId', staffFilter);

      const queryStr = params.toString();
      const res = await fetch(`/api/onboarding/cases${queryStr ? `?${queryStr}` : ''}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Failed to load onboarding cases (HTTP ${res.status}).`);
      }
      const data = await res.json();
      setCases(Array.isArray(data.cases) ? data.cases : []);
      if (data.counts) {
        setSummaryCounts(data.counts);
      }
      if (Array.isArray(data.eligibleStaff)) {
        staffLoadedRef.current = true;
        setEligibleStaff(data.eligibleStaff);
        if (data.eligibleStaff.length > 0) {
          setSelectedStaffId((current) => current || data.eligibleStaff[0].id);
        }
      }
    } catch (err: any) {
      setPageErrorMsg(err?.message || 'Failed to load onboarding cases from database.');
    } finally {
      hasLoadedOnceRef.current = true;
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [debouncedSearch, statusFilter, courseFilter, staffFilter, isAdmin]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  useDataSync({
    domain: 'onboarding',
    onSync: loadData,
  });

  const patchOnboardingCase = async (
    caseId: string,
    payload: Record<string, unknown>
  ): Promise<{ case?: OnboardingCase; message?: string }> => {
    const res = await fetch(`/api/onboarding/cases/${encodeURIComponent(caseId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Failed to update onboarding case.');
    }
    return json;
  };

  const openCaseDetails = async (c: OnboardingCase) => {
    setSelectedCase(c);
    setActionSuccessMsg(null);
    setActionErrorMsg(null);
    setAuditLoading(true);
    try {
      const res = await fetch(`/api/onboarding/cases/${encodeURIComponent(c.id)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success) {
        if (json.case) {
          setSelectedCase((prev) =>
            prev && prev.id === json.case.id ? { ...prev, ...json.case } : json.case
          );
        }
        setCaseAuditLogs(Array.isArray(json.auditEvents) ? json.auditEvents : []);
      } else {
        const logs = await getOnboardingAuditLogs(c.id, currentUserProfile);
        setCaseAuditLogs(logs);
      }
    } catch {
      setCaseAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  };

  const refreshCurrentCase = async (caseId: string, updatedCase?: OnboardingCase) => {
    if (updatedCase) {
      setSelectedCase((prev) => (prev && prev.id === updatedCase.id ? { ...prev, ...updatedCase } : updatedCase));
      setCases((prev) => prev.map((item) => (item.id === updatedCase.id ? { ...item, ...updatedCase } : item)));
      return;
    }
    try {
      const res = await fetch(`/api/onboarding/cases/${encodeURIComponent(caseId)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success) {
        if (json.case) {
          setSelectedCase((prev) =>
            prev && prev.id === json.case.id ? { ...prev, ...json.case } : json.case
          );
          setCases((prev) => prev.map((item) => (item.id === json.case.id ? { ...item, ...json.case } : item)));
        }
        if (Array.isArray(json.auditEvents)) {
          setCaseAuditLogs(json.auditEvents);
        }
      }
    } catch {
      // Keep optimistic/returned case if detail refresh fails
    }
  };

  // Checklist Item Toggle Handler
  const handleToggleChecklist = async (
    itemKey: OnboardingChecklistKey,
    currentCompleted: boolean
  ) => {
    if (!selectedCase || togglingChecklistKeys[itemKey]) return;
    if (itemKey === 'lms_account_activation' && !selectedCase.lms_account_created && !currentCompleted) {
      setActionErrorMsg('Please use "Provision LMS Access" / "Provision Drive" to activate access first.');
      return;
    }
    const prevCase = selectedCase;
    const nextCompleted = !currentCompleted;
    const nowIso = new Date().toISOString();

    setActionErrorMsg(null);
    setActionSuccessMsg(null);
    setTogglingChecklistKeys((prev) => ({ ...prev, [itemKey]: true }));

    // Optimistic update so user gets instant visual feedback and cannot spam-click
    const optimisticCase: OnboardingCase = {
      ...selectedCase,
      checklist: {
        ...selectedCase.checklist,
        [itemKey]: {
          ...selectedCase.checklist[itemKey],
          completed: nextCompleted,
          completed_at: nextCompleted ? nowIso : undefined,
          completed_by: nextCompleted ? currentUserProfile.id : undefined,
          completed_by_name: nextCompleted ? currentUserProfile.full_name : undefined,
        },
      },
    };
    setSelectedCase(optimisticCase);
    setCases((prev) => prev.map((c) => (c.id === optimisticCase.id ? optimisticCase : c)));

    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'update_checklist',
        itemKey,
        completed: nextCompleted,
      });
      const updated = json.case!;
      setSelectedCase((prev) => {
        if (!prev || prev.id !== updated.id) return updated;
        const mergedChecklist = { ...prev.checklist, ...updated.checklist };
        // Preserve any concurrent in-flight optimistic toggles in the UI
        for (const k of Object.keys(togglingChecklistKeys)) {
          if (k !== itemKey && prev.checklist[k as OnboardingChecklistKey]) {
            mergedChecklist[k as OnboardingChecklistKey] = prev.checklist[k as OnboardingChecklistKey];
          }
        }
        return { ...prev, ...updated, checklist: mergedChecklist };
      });
      setCases((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      const msg = `✓ "${updated.checklist[itemKey]?.title || itemKey}" marked as ${nextCompleted ? 'Completed' : 'Pending'}.`;
      setActionSuccessMsg(msg);
      toast.success(
        `${updated.checklist[itemKey]?.title || 'Checklist item'} updated`,
        nextCompleted ? 'Marked as Completed' : 'Marked as Pending'
      );
    } catch (err: any) {
      setSelectedCase(prevCase);
      setCases((prev) => prev.map((c) => (c.id === prevCase.id ? prevCase : c)));
      const errMsg = err?.message || 'Failed to update checklist item';
      setActionErrorMsg(errMsg);
      toast.error('Error updating checklist', errMsg);
    } finally {
      setTogglingChecklistKeys((prev) => {
        const next = { ...prev };
        delete next[itemKey];
        return next;
      });
    }
  };

  // LMS Account Provisioning Handler
  const handleProvisionLms = async () => {
    if (!selectedCase) return;
    setActionErrorMsg(null);
    setActionSuccessMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, { action: 'provision_lms' });
      await refreshCurrentCase(selectedCase.id, json.case);
      setActionSuccessMsg(json.message || 'LMS portal account provisioned.');
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to provision LMS account');
    }
  };

  // Multi-Channel Welcome Notification Dispatch Handler
  const handleDispatchWelcomeNotification = async () => {
    if (!selectedCase) return;
    setActionErrorMsg(null);
    setActionSuccessMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'dispatch_welcome_notification',
        orientationDate: selectedCase.orientation_date,
        orientationMode: selectedCase.orientation_mode,
      });
      await refreshCurrentCase(selectedCase.id, json.case);
      setActionSuccessMsg(json.message || 'Welcome notification dispatched.');
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to dispatch welcome notification');
    }
  };

  // Document Verification Handler
  const handleVerifyDoc = async (docId: string, status: 'verified' | 'rejected') => {
    if (!selectedCase) return;
    setActionErrorMsg(null);
    setActionSuccessMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'verify_document',
        documentId: docId,
        status,
        rejectionReason: status === 'rejected' ? 'Document image unreadable or expired' : undefined,
      });
      await refreshCurrentCase(selectedCase.id, json.case);
      setActionSuccessMsg(`✓ Document marked as ${status}.`);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to update document status');
    }
  };

  // Upload Document Handler
  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !docUrl || isUploadingDoc) return;
    const finalDocName = docName.trim() || `${docType.replace(/_/g, ' ').toUpperCase()}`;
    setActionErrorMsg(null);
    setIsUploadingDoc(true);
    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'upload_document',
        name: finalDocName,
        doc_type: docType,
        file_url: docUrl,
      });
      await refreshCurrentCase(selectedCase.id, json.case);
      setIsUploadDocModal(false);
      setDocName('');
      setDocUrl('');
      setActionSuccessMsg(`✓ Document "${finalDocName}" uploaded and attached successfully.`);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to upload document');
    } finally {
      setIsUploadingDoc(false);
    }
  };

  // Block Case Handler
  const handleBlockCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !blockReason.trim()) return;
    setActionErrorMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'block_case',
        reason: blockReason.trim(),
      });
      const updated = json.case!;
      await refreshCurrentCase(updated.id, updated);
      setIsBlockModal(false);
      setBlockReason('');
      setActionSuccessMsg(`✓ Case placed on hold: "${updated.blocked_reason}".`);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to block case');
    }
  };

  // Unblock Case Handler
  const handleUnblockCase = async () => {
    if (!selectedCase) return;
    setActionErrorMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, { action: 'unblock_case' });
      await refreshCurrentCase(selectedCase.id, json.case);
      setActionSuccessMsg('✓ Onboarding case unblocked and resumed.');
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to unblock case');
    }
  };

  // Reassign Case Handler (Admin)
  const handleReassignStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || !selectedStaffId) return;
    setActionErrorMsg(null);
    try {
      const json = await patchOnboardingCase(selectedCase.id, {
        action: 'assign_staff',
        staffId: selectedStaffId,
      });
      const updated = json.case!;
      await refreshCurrentCase(updated.id, updated);
      setIsReassignModal(false);
      setActionSuccessMsg(`✓ Case assigned to ${updated.assigned_staff_name}.`);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to assign staff');
    }
  };

  // Complete Onboarding Handler
  const handleCompleteOnboarding = async () => {
    if (!selectedCase || isCompletingOnboarding) return;
    setActionErrorMsg(null);
    setIsCompletingOnboarding(true);
    try {
      const json = await patchOnboardingCase(selectedCase.id, { action: 'complete_workflow' });
      const updated = json.case!;
      setCases((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      setSelectedCase(null);
      const msg = `Onboarding for ${updated.student_name} is completed and handed over to Academic Operations.`;
      setActionSuccessMsg(`✓ ${msg}`);
      toast.success('Onboarding completed', msg);
      void loadData();
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to complete onboarding';
      setActionErrorMsg(errMsg);
      toast.error('Error completing onboarding', errMsg);
    } finally {
      setIsCompletingOnboarding(false);
    }
  };

  // Find fee account for read-only financial verification (prefer live API clearance summary)
  const selectedStudentFeeAccount = selectedCase
    ? selectedCase.financial_clearance ??
    store.feeAccounts.find(
      (fa) =>
        fa.admission_id === selectedCase.admission_id ||
        fa.student_id === selectedCase.student_id
    )
    : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Onboarding
          </h1>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-full px-3 py-1">
            <Clock className="h-3.5 w-3.5 text-indigo-600" />
            <span>
              Avg Completion Time:{' '}
              <strong className="font-bold">
                {avgCompletionDays > 0 ? `${avgCompletionDays} days` : '—'}
              </strong>
            </span>
          </span>
          {isRefreshing && (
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

        <div className="flex items-center space-x-2">
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={isLoading || isRefreshing}
            className="text-xs flex items-center space-x-1"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${(isLoading || isRefreshing) ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </Button>
        </div>
      </div>

      {/* Page-Level Error Message */}
      {pageErrorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs font-medium flex items-center justify-between shadow-sm">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{pageErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 font-bold ml-2 text-sm leading-none"
          >
            ×
          </button>
        </div>
      )}

      <Card>
        {/* Unified Filter & Tab Toolbar */}
        <div className="p-3.5 border-b border-slate-100 space-y-3">
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${isAdmin ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Search name, email, or phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 text-xs"
              />
            </div>

            <div>
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="All">All SAP Courses</option>
                {mounted &&
                  store.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.course_name}
                    </option>
                  ))}
              </select>
            </div>

            {isAdmin && (
              <div>
                <select
                  value={staffFilter}
                  onChange={(e) => setStaffFilter(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                >
                  <option value="All">All Onboarding Staff</option>
                  {eligibleStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({getRoleLabel(s.role)})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Training Tabs + Clickable Status Pills */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTrainingTab('personal')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${trainingTab === 'personal'
                  ? 'bg-[#0A6ED1] text-white border-[#0A6ED1] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
              >
                Personal Training ({counts.personal.all})
              </button>
              <button
                type="button"
                onClick={() => setTrainingTab('normal')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${trainingTab === 'normal'
                  ? 'bg-[#0A6ED1] text-white border-[#0A6ED1] shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
              >
                Normal Training ({counts.normal.all})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'pending', label: 'Pending', count: statusCounts.pending },
                { key: 'in_progress', label: 'In Progress', count: statusCounts.in_progress },
                { key: 'blocked', label: 'Blocked', count: statusCounts.blocked },
                { key: 'completed', label: 'Completed', count: statusCounts.completed },
                { key: 'All', label: 'All', count: statusCounts.all },
              ].map((pill) => {
                const active = statusFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setStatusFilter(pill.key)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                  >
                    {pill.label} ({pill.count})
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold text-[10px]">
                <tr>
                  <th className="px-3.5 py-2.5">Student</th>
                  <th className="px-3.5 py-2.5 whitespace-nowrap">Enroll Date</th>
                  <th className="px-3.5 py-2.5">
                    {trainingTab === 'personal' ? 'Assigned Consultant' : 'Assigned Staff'}
                  </th>
                  <th className="px-3.5 py-2.5">Sales Person</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <tr key={i} className="animate-pulse">
                      <td className="px-3.5 py-2"><div className="h-3.5 w-32 bg-slate-200 rounded" /></td>
                      <td className="px-3.5 py-2"><div className="h-3.5 w-20 bg-slate-200 rounded" /></td>
                      <td className="px-3.5 py-2"><div className="h-3.5 w-24 bg-slate-200 rounded" /></td>
                      <td className="px-3.5 py-2"><div className="h-3.5 w-24 bg-slate-200 rounded" /></td>
                      <td className="px-3.5 py-2"><div className="h-5 w-24 bg-slate-200 rounded-full" /></td>
                      <td className="px-3.5 py-2 text-right"><div className="h-7 w-16 bg-slate-200 rounded ml-auto" /></td>
                    </tr>
                  ))
                ) : tabCases.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3.5 py-6 text-center text-slate-400">
                      No onboarding cases match your current filters.
                    </td>
                  </tr>
                ) : (
                  pagedCases.items.map((c) => {
                    const isPersonalTraining = isPersonalTrainingCase(c);
                    const accessLabel = isPersonalTraining ? 'LMS' : 'Drive';

                    return (
                      <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-3.5 py-2">
                          <p className="font-semibold text-slate-900 leading-tight">{c.student_name}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 leading-tight">
                            <span>{c.student_email}</span>
                            {/* {c.student_phone && (
                                <>
                                  <span className="text-slate-300">•</span>
                                  <span>{c.student_phone}</span>
                                </>
                              )} */}
                          </p>
                        </td>
                        <td className="px-3.5 py-2 text-slate-700 font-medium whitespace-nowrap">
                          {c.enrollment_date ? formatDate(c.enrollment_date) : '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          {isPersonalTraining ? (
                            c.consultant_name ? (
                              <span className="font-medium text-slate-800">{c.consultant_name}</span>
                            ) : (
                              <span className="text-amber-700 italic font-semibold">Unassigned</span>
                            )
                          ) : c.assigned_staff_name ? (
                            <span className="font-medium text-slate-800">{c.assigned_staff_name}</span>
                          ) : (
                            <span className="text-amber-700 italic font-semibold">Unassigned</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2 text-slate-700 font-medium whitespace-nowrap">
                          {c.counsellor_name || '—'}
                        </td>
                        <td className="px-3.5 py-2 whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <Badge
                              variant={
                                c.status === 'completed'
                                  ? 'success'
                                  : c.status === 'in_progress'
                                    ? 'info'
                                    : c.status === 'blocked'
                                      ? 'destructive'
                                      : 'secondary'
                              }
                              className="capitalize text-[10px]"
                            >
                              {c.status.replace('_', ' ')}
                            </Badge>
                            <span
                              className={`inline-flex items-center gap-1 text-[10px] font-medium ${c.lms_account_created ? 'text-blue-700' : 'text-slate-400'
                                }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${c.lms_account_created ? 'bg-blue-600' : 'bg-slate-300'
                                  }`}
                              />
                              <span>
                                {accessLabel}: {c.lms_account_created ? 'Active' : 'Not Provisioned'}
                              </span>
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2 text-right whitespace-nowrap">
                          <Button
                            variant="sap"
                            size="sm"
                            onClick={() => openCaseDetails(c)}
                            className="h-7 px-2.5 text-[11px] inline-flex items-center space-x-1"
                          >
                            <span>Onboard</span>
                            <ChevronRight className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pagedCases.page}
            pageSize={pagedCases.pageSize}
            totalItems={pagedCases.totalItems}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="cases"
          />
        </CardContent>
      </Card>

      {/* Onboard Drawer / Modal */}
      {selectedCase && (
        <Modal
          isOpen={Boolean(selectedCase)}
          onClose={() => setSelectedCase(null)}
          title={`Onboard — ${selectedCase.student_name}`}
          description={selectedCase.course_name}
        >
          <div className="space-y-4 text-xs max-h-[80vh] overflow-y-auto pr-1">
            {/* Alerts */}
            {actionSuccessMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 font-medium flex items-center space-x-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                <span>{actionSuccessMsg}</span>
              </div>
            )}
            {actionErrorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 font-medium flex items-center space-x-2">
                <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
                <span>{actionErrorMsg}</span>
              </div>
            )}

            {/* Status & Assignment Header Bar */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                <Badge
                  variant={
                    selectedCase.status === 'completed'
                      ? 'success'
                      : selectedCase.status === 'in_progress'
                        ? 'info'
                        : selectedCase.status === 'blocked'
                          ? 'destructive'
                          : 'secondary'
                  }
                  className="text-xs uppercase font-bold"
                >
                  Status: {selectedCase.status.replace('_', ' ')}
                </Badge>
                {selectedCase.status === 'blocked' && (
                  <span className="text-rose-700 font-semibold text-xs">
                    Hold Reason: {selectedCase.blocked_reason}
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-2">
                {selectedCase.status === 'blocked' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleUnblockCase}
                    className="text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                  >
                    Unblock Case
                  </Button>
                ) : selectedCase.status !== 'completed' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsBlockModal(true)}
                    className="text-amber-700 border-amber-300 hover:bg-amber-50"
                  >
                    Place On Hold
                  </Button>
                ) : null}

                {isAdmin && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setIsReassignModal(true)}
                  >
                    Reassign Staff
                  </Button>
                )}

                {selectedCase.status !== 'completed' && (
                  <Button
                    size="sm"
                    variant="sap"
                    disabled={isCompletingOnboarding}
                    onClick={handleCompleteOnboarding}
                    className="flex items-center space-x-1"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    <span>{isCompletingOnboarding ? 'Completing...' : 'Complete Onboarding'}</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Read-Only Financial Clearance Card */}
            <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-xl space-y-2">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="h-4 w-4 text-blue-700" />
                <span className="font-bold text-slate-800 text-xs">
                  Accounts Clearance Status
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-blue-100 text-[11px]">
                <div>
                  <span className="text-slate-500 block text-[10px]">Net Course Fee</span>
                  <span className="font-bold text-slate-900">
                    {formatINR(selectedStudentFeeAccount?.net_payable || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Paid Amount</span>
                  <span className="font-bold text-emerald-700">
                    {formatINR(selectedStudentFeeAccount?.paid_amount || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">Outstanding Balance</span>
                  <span className="font-bold text-amber-800">
                    {formatINR(selectedStudentFeeAccount?.outstanding_amount || 0)}
                  </span>
                </div>
              </div>
            </div>

            {/* Interactive Onboarding Checklist */}
            {(() => {
              const isPersonalSelected = isPersonalTrainingCase(selectedCase);
              const visibleChecklistItems = Object.values(selectedCase.checklist).filter((item) => {
                if (isPersonalSelected && item.key === 'batch_allocation') return false;
                if (!isPersonalSelected && item.key === 'class_consultant_assignment') return false;
                return true;
              });
              return (
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900 uppercase tracking-wider text-xs">
                    Onboarding Verification Checklist ({visibleChecklistItems.length} Steps)
                  </h4>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white overflow-hidden">
                    {visibleChecklistItems.map((item, idx) => {
                      const isCompleted = item.completed;
                      const isSavingItem = Boolean(togglingChecklistKeys[item.key]);
                      const displayTitle =
                        item.key === 'lms_account_activation'
                          ? isPersonalSelected
                            ? 'LMS Access'
                            : 'Drive'
                          : item.title;
                      const displayDescription =
                        item.key === 'lms_account_activation'
                          ? isPersonalSelected
                            ? 'Provide the required LMS access.'
                            : 'Provide the required Google Drive access.'
                          : item.description;

                      return (
                        <div
                          key={item.key}
                          className={`p-3 transition-colors ${isCompleted ? 'bg-emerald-50/30' : 'bg-white hover:bg-slate-50'
                            }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start space-x-2.5">
                              <button
                                type="button"
                                disabled={
                                  isSavingItem ||
                                  Object.keys(togglingChecklistKeys).length > 0 ||
                                  (item.key === 'lms_account_activation' && !selectedCase.lms_account_created && !isCompleted)
                                }
                                title={
                                  item.key === 'lms_account_activation' && !selectedCase.lms_account_created && !isCompleted
                                    ? 'Click Provision LMS Access / Provision Drive to complete this step'
                                    : undefined
                                }
                                onClick={() => handleToggleChecklist(item.key, isCompleted)}
                                className="mt-0.5 text-slate-700 hover:text-blue-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {isSavingItem ? (
                                  <RefreshCw className="h-4 w-4 text-[#0A6ED1] animate-spin" />
                                ) : isCompleted ? (
                                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                ) : (
                                  <div className="h-4 w-4 rounded border border-slate-300 bg-white" />
                                )}
                              </button>
                              <div>
                                <div className="flex items-center space-x-2">
                                  <span className="text-xs font-bold text-slate-900">
                                    {idx + 1}. {displayTitle}
                                  </span>
                                  {isSavingItem && (
                                    <span className="text-[10px] font-semibold text-[#0A6ED1] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                                      Saving...
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 mt-0.5">{displayDescription}</p>
                                {item.notes && (
                                  <p className="text-[10px] text-slate-600 font-mono mt-1 bg-slate-100 px-2 py-0.5 rounded w-fit">
                                    Note: {item.notes}
                                  </p>
                                )}
                                {isCompleted && item.completed_at && (
                                  <p className="text-[10px] text-emerald-700 mt-0.5">
                                    ✓ Verified by {item.completed_by_name || 'Staff'} on{' '}
                                    {formatDate(item.completed_at)}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Step-specific Interactive Actions */}
                            <div className="flex items-center space-x-2 flex-shrink-0">
                              {item.key === 'lms_account_activation' && !selectedCase.lms_account_created && (
                                <Button
                                  type="button"
                                  variant="sap"
                                  size="sm"
                                  onClick={handleProvisionLms}
                                  className="text-[10px] h-7 px-2 flex items-center space-x-1"
                                >
                                  <Key className="h-3 w-3" />
                                  <span>{isPersonalSelected ? 'Provision LMS Access' : 'Provision Drive'}</span>
                                </Button>
                              )}

                              {item.key === 'welcome_notification' && (
                                <Button
                                  type="button"
                                  variant={isCompleted ? "outline" : "sap"}
                                  size="sm"
                                  onClick={handleDispatchWelcomeNotification}
                                  className="text-[10px] h-7 px-2 flex items-center space-x-1"
                                >
                                  <Sparkles className="h-3 w-3 mr-1" />
                                  <span>{isCompleted ? 'Resend Welcome Kit' : 'Send Welcome & Orientation Kit'}</span>
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Uploaded Documents Verification Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-slate-900 uppercase tracking-wider text-xs">
                  Submitted Student Documents ({selectedCase.documents.length})
                </h4>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIsUploadDocModal(true)}
                  className="text-xs h-7"
                >
                  <Upload className="h-3 w-3 mr-1" />
                  <span>Add Document</span>
                </Button>
              </div>

              {selectedCase.documents.length === 0 ? (
                <div className="p-4 border border-dashed border-slate-300 rounded-xl text-center text-slate-400 text-xs">
                  No documents uploaded yet. Upload government ID or degree certificate.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {selectedCase.documents.map((d) => (
                    <div
                      key={d.id}
                      className="p-2.5 border border-slate-200 rounded-lg bg-white flex items-center justify-between"
                    >
                      <div className="overflow-hidden pr-2">
                        <p className="font-semibold text-slate-800 truncate">{d.name}</p>
                        <p className="text-[10px] text-slate-400 uppercase">{d.doc_type}</p>
                        {d.rejection_reason && (
                          <p className="text-[10px] text-rose-600">Reason: {d.rejection_reason}</p>
                        )}
                      </div>

                      <div className="flex items-center space-x-1.5 flex-shrink-0">
                        {d.status === 'verified' ? (
                          <Badge
                            variant="outline"
                            className="bg-emerald-50 text-emerald-800 border-emerald-300 text-[10px]"
                          >
                            Verified ✓
                          </Badge>
                        ) : d.status === 'rejected' ? (
                          <Badge
                            variant="outline"
                            className="bg-rose-50 text-rose-800 border-rose-300 text-[10px]"
                          >
                            Rejected ✗
                          </Badge>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleVerifyDoc(d.id, 'verified')}
                              className="px-2 py-1 bg-emerald-600 text-white rounded text-[10px] font-semibold hover:bg-emerald-700"
                            >
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => handleVerifyDoc(d.id, 'rejected')}
                              className="px-2 py-1 bg-rose-600 text-white rounded text-[10px] font-semibold hover:bg-rose-700"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Collapsible Activity History */}
            <details className="border border-slate-200 rounded-xl bg-slate-50">
              <summary className="px-3.5 py-2.5 text-xs font-bold text-slate-800 uppercase tracking-wider cursor-pointer select-none">
                Activity History ({caseAuditLogs.length})
              </summary>
              <div className="px-3.5 pb-3 pt-1 space-y-2 max-h-48 overflow-y-auto border-t border-slate-200">
                {auditLoading ? (
                  <div className="space-y-2 py-1 animate-pulse" aria-hidden="true">
                    <div className="h-6 w-full bg-white rounded border border-slate-200" />
                    <div className="h-6 w-full bg-white rounded border border-slate-200" />
                  </div>
                ) : caseAuditLogs.length === 0 ? (
                  <p className="text-slate-400 text-center py-2 text-xs">No activity recorded yet.</p>
                ) : (
                  caseAuditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="text-[11px] pb-1.5 border-b border-slate-200 last:border-b-0"
                    >
                      <div className="flex items-center justify-between text-slate-500 text-[10px]">
                        <span className="font-semibold text-slate-800">{log.action}</span>
                        <span>{formatDate(log.timestamp)}</span>
                      </div>
                      <p className="text-slate-700 mt-0.5">{log.details}</p>
                      <p className="text-[10px] text-slate-400">
                        By {log.actor_name} ({getRoleLabel(log.actor_role)})
                      </p>
                    </div>
                  ))
                )}
              </div>
            </details>
          </div>
        </Modal>
      )}

      {/* Admin Reassign Staff Modal */}
      {isReassignModal && (
        <Modal
          isOpen={isReassignModal}
          onClose={() => setIsReassignModal(false)}
          title="Reassign Onboarding Specialist"
          description={`Reassign ${selectedCase?.student_name || 'student'}`}
        >
          <form onSubmit={handleReassignStaff} className="space-y-3 text-xs">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-700 mb-1">
                Select Staff Member *
              </label>
              <select
                value={selectedStaffId}
                onChange={(e) => setSelectedStaffId(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold"
              >
                {eligibleStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({getRoleLabel(s.role)})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsReassignModal(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm">
                Confirm Assignment
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Block / Place on Hold Modal */}
      {isBlockModal && (
        <Modal
          isOpen={isBlockModal}
          onClose={() => setIsBlockModal(false)}
          title="Place Onboarding Case on Hold"
          description="Provide a mandatory reason explaining why onboarding is blocked."
        >
          <form onSubmit={handleBlockCase} className="space-y-3 text-xs">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-700 mb-1">
                Hold Reason *
              </label>
              <Input
                placeholder="e.g. Student requested batch postponement / Documents unverified"
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                required
              />
            </div>
            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsBlockModal(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" size="sm">
                Place on Hold
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Upload Document Modal */}
      {isUploadDocModal && (
        <Modal
          isOpen={isUploadDocModal}
          onClose={() => setIsUploadDocModal(false)}
          title="Upload Student Onboarding Document"
          description="Directly upload student identity proof, marksheets, degree certificates, or photograph into secure cloud storage."
        >
          <form onSubmit={handleUploadDoc} className="space-y-3.5 text-xs">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-700 mb-1">
                Document Type *
              </label>
              <select
                value={docType}
                onChange={(e) => {
                  const newType = e.target.value as any;
                  setDocType(newType);
                  if (!docName.trim()) {
                    const typeLabels: Record<string, string> = {
                      id_proof: 'Government ID / Passport / Aadhaar',
                      degree_certificate: 'Highest Degree Certificate',
                      marksheets: 'Academic Marksheets',
                      photo: 'Student Photograph',
                      experience_letter: 'Experience Letter',
                      other: 'Supporting Document',
                    };
                    setDocName(`${typeLabels[newType] || 'Document'} - ${selectedCase?.student_name || ''}`);
                  }
                }}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="id_proof">Government ID / Passport / Aadhaar</option>
                <option value="degree_certificate">Highest Degree Certificate</option>
                <option value="marksheets">Academic Marksheets</option>
                <option value="photo">Passport Size Photograph</option>
                <option value="experience_letter">Experience / Relieving Letter</option>
                <option value="other">Other Supporting Document</option>
              </select>
            </div>

            {/* Direct File Uploader (Multipart /api/upload integration) */}
            <div className="space-y-1">
              <label className="block text-xs font-semibold uppercase text-slate-700">
                Upload File from Device *
              </label>
              <FileUpload
                bucket="documents"
                entityId={selectedCase?.id}
                value={docUrl}
                onChange={(url, result) => {
                  setDocUrl(url);
                  if (result?.fileName && !docName.trim()) {
                    setDocName(result.fileName);
                  }
                }}
                onRemove={() => setDocUrl('')}
                description="Drag & drop or browse PDF, PNG, JPG, or WEBP up to 20MB."
              />
            </div>

            <Input
              label="Document Label / Title *"
              placeholder="e.g. Aadhaar_Card.pdf"
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
              required
            />

            {/* Optional / Fallback Direct Storage URI input */}
            <div>
              <details className="text-[11px] text-slate-500 cursor-pointer">
                <summary className="hover:text-slate-700 select-none">
                  Manual Storage URL fallback
                </summary>
                <div className="pt-2">
                  <Input
                    label="Direct File URL / Storage URI"
                    placeholder="https://storage.next-gen.com/docs/..."
                    value={docUrl}
                    onChange={(e) => setDocUrl(e.target.value)}
                  />
                </div>
              </details>
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={() => setIsUploadDocModal(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="sap" size="sm" disabled={!docUrl || isUploadingDoc}>
                {isUploadingDoc ? 'Uploading...' : 'Upload & Attach'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
